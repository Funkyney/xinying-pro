import fs from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import type { XinyingDatabase } from "../../core/database";
import type { AiFileInfo, AiFileOperation, AiFileOperationConfirmation, AiFileOperationInput, AiFolderInfo } from "../../shared/ai-contracts";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { aiFileOperationSchema } from "./file-operation-schema";
import { assertAiFolderCopy, assertAiFolderSnapshot, copyAiFolder, scanAiFolder } from "./workspace-folders";
import { aiFileEntryVersion, publishAiFileSnapshot, unavailableAiHardLink } from "./file-snapshot-publish";

type Access = <T>(candidate: string | undefined, operation: string, write: boolean, action: (file: string, requested: string) => T, allowMissing?: boolean) => T;
type NativeFiles = { confirm(input: AiFileOperationConfirmation, signal: AbortSignal): Promise<boolean>; trash(file: string): Promise<void> };
type SourceInfo = AiFileInfo & { stat: fs.Stats };
const stamp = (stat: fs.Stats) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.mode}`;
const version = aiFileEntryVersion;
const exists = (file: string) => { try { fs.lstatSync(file); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; } };
const message = (error: unknown) => (error instanceof Error ? error.message : "文件操作失败").slice(0, 1200);

/** Local bytes never pass through the model. No recursive delete, overwriting
 * rename, or filesystem/Shell fallback for a failed native recycle operation. */
export class AiWorkspaceFiles {
  private native?: NativeFiles;
  private readonly busy = new Set<string>();
  private readonly pathLocks = new Map<string, string[]>();
  private readonly pendingRequests = new Map<string, { conversationId: string; signature: string }>();
  private folderRunning = 0;
  constructor(private readonly database: XinyingDatabase, private readonly invalidate: (conversationId: string) => void) {
    database.migrateSchema("ai-file-operations", () => {
      database.db.exec("CREATE TABLE IF NOT EXISTS ai_file_operations (request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, signature TEXT NOT NULL, record TEXT NOT NULL)");
      database.db.exec("CREATE INDEX IF NOT EXISTS ai_file_operations_by_conversation ON ai_file_operations (conversation_id)");
      database.db.exec("CREATE INDEX IF NOT EXISTS ai_file_operations_by_status ON ai_file_operations (json_extract(record, '$.status'))");
    });
    for (const row of database.db.prepare("SELECT record FROM ai_file_operations WHERE json_extract(record, '$.status') IN ('running', 'awaiting-confirmation')").all() as { record: string }[]) {
      const record = JSON.parse(row.record) as AiFileOperation;
      if (record.status === "running") this.update(record, "unknown", "上次运行中断，操作结果待核对；不会自动重试，请检查源文件、目标和系统回收站。");
      if (record.status === "awaiting-confirmation") this.update(record, "cancelled", "上次确认未完成，未自动继续。");
    }
  }
  setNative(native: NativeFiles): () => void { this.native = native; return () => { if (this.native === native) this.native = undefined; }; }
  hasNative(): boolean { return Boolean(this.native); }
  info(candidate: string, access: Access): AiFileInfo {
    return access(candidate, "file-info", false, (file, requested) => {
      if (fs.lstatSync(requested).isSymbolicLink()) throw new Error("文件整理不跟随符号链接，请选择实际文件");
      const stat = fs.lstatSync(file);
      if (!stat.isFile() && !stat.isDirectory()) throw new Error("仅支持普通文件或目录");
      return { path: file, name: path.basename(file), directory: stat.isDirectory(), size: stat.isFile() ? stat.size : 0, version: version(file, stat), modifiedAt: stat.mtime.toISOString() };
    });
  }
  async folderInfo(candidate: string, access: Access, current: () => void): Promise<AiFolderInfo> {
    if (this.folderRunning >= 2) throw new Error("已有两项文件夹扫描或整理，请等待完成后再检查");
    this.folderRunning++;
    try { return (await scanAiFolder(candidate, access, current)).info; }
    finally { this.folderRunning--; }
  }
  list(conversationId: string, access: Access, requestId?: string): AiFileOperation[] {
    access(undefined, "file-operations", false, () => undefined);
    const rows = requestId ? this.database.db.prepare("SELECT record FROM ai_file_operations WHERE conversation_id = ? AND request_id = ?").all(conversationId, requestId)
      : this.database.db.prepare("SELECT record FROM ai_file_operations WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 30").all(conversationId);
    return (rows as { record: string }[]).flatMap(row => {
      const record = JSON.parse(row.record) as AiFileOperation;
      try { this.authorizeRecord(record, access); return [record]; } catch { return []; }
    });
  }
  private authorizeRecord(record: AiFileOperation, access: Access): void {
    access(record.path, "file-operation-record", false, () => undefined, true);
    if (record.destination) access(record.destination, "file-operation-record", false, () => undefined, true);
  }
  async organize(conversationId: string, raw: AiFileOperationInput, access: Access, signal: AbortSignal, assertCurrent?: () => void): Promise<AiFileOperation> {
    const input = aiFileOperationSchema.parse(raw);
    const signature = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const existing = this.database.db.prepare("SELECT conversation_id AS conversationId, signature, record FROM ai_file_operations WHERE request_id = ?").get(input.requestId) as { conversationId: string; signature: string; record: string } | undefined;
    if (existing) {
      if (existing.conversationId !== conversationId || existing.signature !== signature) throw new Error("此文件操作编号已用于不同请求；未执行新操作");
      const record = JSON.parse(existing.record) as AiFileOperation;
      this.authorizeRecord(record, access); return record;
    }
    const current = () => { throwIfAiAborted(signal); assertCurrent?.(); };
    current();
    const pending = this.pendingRequests.get(input.requestId);
    if (pending) throw new Error(pending.conversationId !== conversationId || pending.signature !== signature ? "此文件操作编号已用于不同请求；未执行新操作" : "此编号正在验证文件夹，尚未修改；请等待后查询原编号，不要重复提交");
    if (this.busy.has(conversationId)) throw new Error("此对话已有文件整理待完成，请勿重复提交");
    const native = this.native;
    if (!native) throw new Error("文件整理需要 Pro 主窗口的原生确认，当前不可用");
    if (input.action !== "mkdir" && input.directory) return this.organizeDirectory(conversationId, input, signature, access, signal, current, native);
    // Validate all paths before persisting a record or opening a human dialog.
    const source = input.action === "mkdir" ? null : this.source(input, access);
    const target = input.action === "trash" ? undefined : this.destination(input.action === "mkdir" ? input.path : input.destination, access);
    if (source && target === source.path) throw new Error("目标与源文件相同，未执行操作");
    if (source && input.action === "rename" && path.dirname(source.path) !== path.dirname(target!)) throw new Error("重命名不能更换文件夹；跨目录请使用移动");
    const paths = [source?.path, target].filter((file): file is string => Boolean(file));
    this.assertUnlocked(input.requestId, paths);
    const now = new Date().toISOString();
    const record: AiFileOperation = { requestId: input.requestId, action: input.action, path: source?.path ?? target!,
      ...(source && target ? { destination: target } : {}), status: "awaiting-confirmation", message: "等待本机确认，尚未修改文件", createdAt: now, updatedAt: now };
    this.database.db.prepare("INSERT INTO ai_file_operations (request_id, conversation_id, signature, record) VALUES (?, ?, ?, ?)").run(input.requestId, conversationId, signature, JSON.stringify(record));
    this.pathLocks.set(input.requestId, paths);
    this.busy.add(conversationId);
    let temporary: string | undefined; let descriptor: FileHandle | undefined; let ownsTemporary = false; let published = false; let dispatchedTrash = false;
    let temporaryIdentity: fs.Stats | undefined;
    const removeTemporary = () => {
      if (!temporary || !ownsTemporary) return;
      const actual = fs.lstatSync(temporary);
      if (!temporaryIdentity || !actual.isFile() || actual.isSymbolicLink() || actual.dev !== temporaryIdentity.dev
        || actual.ino !== temporaryIdentity.ino || actual.mode !== temporaryIdentity.mode) throw Error("临时副本位置已被其他文件替换，已保留该条目和源文件");
      fs.unlinkSync(temporary); temporary = undefined; ownsTemporary = false;
    };
    try {
      let unwatch = () => {};
      let approved: boolean;
      try {
        const cancelled = new Promise<boolean>((_resolve, reject) => { unwatch = watchAiAbort(signal, reject); });
        approved = await Promise.race([native.confirm({ action: input.action, path: record.path, destination: record.destination, size: source?.size ?? 0 }, signal), cancelled]);
      } finally { unwatch(); }
      current();
      if (!approved) return this.update(record, "cancelled", "已取消，未修改文件");
      if (this.native !== native) throw new Error("主窗口确认处理器已变化，未执行操作");
      const recheck = () => {
        current();
        if (source && this.source(input as Exclude<AiFileOperationInput, { action: "mkdir" }>, access).path !== source.path) throw new Error("源文件实际路径已变化");
        if (target && this.destination(input.action === "mkdir" ? input.path : (input as { destination: string }).destination, access) !== target) throw new Error("目标实际路径已变化");
      };
      recheck();
      this.update(record, "running", "已确认，正在本机处理；请勿重复提交");
      if (input.action === "mkdir") {
        // Nonrecursive and exclusive: never silently create outside parents.
        fs.mkdirSync(target!, { mode: 0o700 }); published = true;
        return this.update(record, "completed", "已创建文件夹");
      }
      if (input.action === "trash") {
        recheck(); dispatchedTrash = true;
        // Native recycle is not cancellable once dispatched. Drain waits for
        // its actual resolution, and interruption never starts a second trash.
        await native.trash(source!.path);
        if (exists(source!.path)) return this.update(record, "partial", "系统已返回回收成功，但原路径仍存在（可能被其他程序重建）；请核对，不会自动再次删除");
        return this.update(record, "completed", "已移入系统回收站；可从系统回收站恢复，不会永久删除");
      }
      // Same-volume file move: atomically create a non-overwriting hard link,
      // then remove only the still-identical source directory entry. No rename
      // call that could overwrite a concurrently-created destination.
      if (input.action !== "copy") {
        try {
          recheck(); fs.linkSync(source!.path, target!); published = true;
          return this.finishMove(input, source!, target!, record, access, true);
        } catch (error) {
          if (published || !unavailableAiHardLink(error)) throw error;
          // Cross-device/no-hardlink volume: stream a private same-directory
          // snapshot, publish exclusively, then conditionally remove source.
        }
      }
      recheck();
      descriptor = await fs.promises.open(source!.path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      recheck();
      const before = fs.fstatSync(descriptor.fd);
      if (version(source!.path, before) !== source!.version) throw new Error("源文件在复制前已变化，未复制");
      temporary = path.join(path.dirname(target!), `.xinying-file-${randomUUID()}.tmp`);
      const output = await fs.promises.open(temporary, "wx", before.mode & 0o777); ownsTemporary = true;
      temporaryIdentity = fs.fstatSync(output.fd);
      const snapshotHash = createHash("sha256");
      let inputStream: fs.ReadStream | undefined; let outputStream: fs.WriteStream | undefined;
      try {
        recheck();
        if (before.size) {
          inputStream = descriptor.createReadStream({ autoClose: false, start: 0, end: before.size - 1 });
          outputStream = output.createWriteStream({ autoClose: false });
          const hashing = new Transform({ transform(chunk, _encoding, callback) { snapshotHash.update(chunk); callback(null, chunk); } });
          await pipeline(inputStream, hashing, outputStream, { signal });
        }
        const after = fs.fstatSync(descriptor.fd);
        if (stamp(after) !== stamp(before) || fs.fstatSync(output.fd).size !== before.size) throw new Error("复制期间源文件变化，未发布目标文件");
        await output.sync();
        temporaryIdentity = fs.fstatSync(output.fd);
      } finally {
        // A FileHandle stream retains a reference even after normal end/finish
        // with autoClose=false. Release the streams before awaiting close;
        // FileHandle owns closure, so abort cannot double-close a reused fd.
        inputStream?.destroy(); outputStream?.destroy();
        await output.close();
      }
      await descriptor.close(); descriptor = undefined;
      recheck();
      // Prefer atomic link publication, or an exclusive streaming/readback
      // publication on FAT/exFAT. Failure keeps the source and visible partial
      // destination; it never falls back to overwriting rename or copyFile.
      const publication = await publishAiFileSnapshot(temporary, target!, current, () => {
        access((input as { destination: string }).destination, "file-destination-publish", true, file => {
          if (file !== target) throw new Error("目标实际路径已变化，未继续发布");
        }, true);
      }, () => { published = true; }, { stat: temporaryIdentity, sha256: snapshotHash.digest("hex") });
      current();
      removeTemporary();
      const targetVersion = access((input as { destination: string }).destination, "file-destination-verified", true, file => {
        current();
        if (file !== target) throw new Error("已发布目标实际路径变化，保留源文件");
        const actual = fs.lstatSync(file), expected = publication.stat;
        // Unlinking our extra temporary hard link legitimately updates ctime.
        // It must not change inode, size, mtime, mode or the approved location.
        if (!actual.isFile() || actual.isSymbolicLink() || actual.dev !== expected.dev || actual.ino !== expected.ino
          || actual.size !== expected.size || actual.mtimeMs !== expected.mtimeMs || actual.mode !== expected.mode
          || !publication.linked && actual.ctimeMs !== expected.ctimeMs) throw new Error("已发布目标被替换或变化，保留源文件供核对");
        return version(file, actual);
      });
      if (input.action !== "copy") return this.finishMove(input, source!, target!, record, access, false, targetVersion);
      return this.update(record, "completed", "已复制原文件，源文件保留；未压缩、未上传");
    } catch (error) {
      return this.update(record, dispatchedTrash ? "unknown" : published ? "partial" : signal.aborted ? "cancelled" : "failed",
        `${message(error)}${dispatchedTrash ? "；系统回收结果未确认，请核对回收站，不自动重试" : published ? "；目标可能已存在，请核对两端，不自动重试" : "；未发布目标或删除源文件"}`);
    } finally {
      try { if (descriptor) await descriptor.close(); }
      finally {
        if (temporary && ownsTemporary) { try { removeTemporary(); } catch { /* Retain an orphan/replacement; never delete another file. */ } }
        this.pathLocks.delete(input.requestId); this.busy.delete(conversationId); this.invalidate(conversationId);
      }
    }
  }
  private async organizeDirectory(conversationId: string, input: Exclude<AiFileOperationInput, { action: "mkdir" }>, signature: string,
    access: Access, signal: AbortSignal, current: () => void, native: NativeFiles): Promise<AiFileOperation> {
    // Acquire before the first asynchronous tree read. A second request cannot
    // race validation/confirmation in this conversation.
    if (this.folderRunning >= 2) throw new Error("已有两项文件夹扫描或整理，请等待完成后再操作");
    this.pendingRequests.set(input.requestId, { conversationId, signature });
    this.folderRunning++; this.busy.add(conversationId);
    let record: AiFileOperation | undefined, published = false, dispatchedTrash = false;
    try {
      const lockedRoot = access(input.path, "folder-root", input.action !== "copy", file => file);
      this.assertUnlocked(input.requestId, [lockedRoot]); this.pathLocks.set(input.requestId, [lockedRoot]);
      const source = await scanAiFolder(input.path, access, current, input.action !== "copy");
      if (source.info.path !== lockedRoot) throw new Error("扫描前源目录实际位置变化，请重新检查");
      if (source.info.version !== input.expectedVersion) throw new Error("文件夹已变化或版本不是folder_info整树版本，请重新检查后确认");
      const target = input.action === "trash" ? undefined : this.destination(input.destination, access);
      if (target) {
        const relative = path.relative(source.info.path, target);
        if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) throw new Error("不能把文件夹放入自身或其子目录");
        if (input.action === "rename" && path.dirname(source.info.path) !== path.dirname(target)) throw new Error("重命名不能更换文件夹；跨目录请使用移动");
        this.assertUnlocked(input.requestId, [target]); this.pathLocks.set(input.requestId, [lockedRoot, target]);
      }
      const parent = target ? fs.lstatSync(path.dirname(target)) : undefined;
      const now = new Date().toISOString();
      const planned: AiFileOperation = { requestId: input.requestId, action: input.action, path: source.info.path, ...(target ? { destination: target } : {}), directory: true,
        status: "awaiting-confirmation", message: "整份文件夹已检查，等待本机确认，尚未修改", createdAt: now, updatedAt: now };
      this.database.db.prepare("INSERT INTO ai_file_operations (request_id, conversation_id, signature, record) VALUES (?, ?, ?, ?)").run(input.requestId, conversationId, signature, JSON.stringify(planned));
      record = planned;
      let unwatch = () => {}, approved: boolean;
      try {
        const cancelled = new Promise<boolean>((_resolve, reject) => { unwatch = watchAiAbort(signal, reject); });
        approved = await Promise.race([native.confirm({ action: input.action, path: record.path, destination: target, size: source.info.size,
          directory: true, fileCount: source.info.fileCount, directoryCount: source.info.directoryCount }, signal), cancelled]);
      } finally { unwatch(); }
      current();
      if (!approved) return this.update(record, "cancelled", "已取消，未修改文件夹");
      if (this.native !== native) throw new Error("主窗口确认处理器已变化，未操作文件夹");
      const rechecked = await scanAiFolder(input.path, access, current, input.action !== "copy");
      if (rechecked.info.version !== source.info.version) throw new Error("确认期间文件夹内容变化，请重新检查；未继续操作");
      if (target) {
        if (this.destination((input as { destination: string }).destination, access) !== target) throw new Error("目标实际路径已变化");
        const actual = fs.lstatSync(path.dirname(target));
        if (actual.dev !== parent!.dev || actual.ino !== parent!.ino || actual.mode !== parent!.mode) throw new Error("确认期间目标父文件夹变化");
      }
      this.update(record, "running", input.action === "trash" ? "正在移入系统回收站；请勿重复提交" : "正在复制并逐文件校验，原文件夹暂时保留；请勿重复提交");
      if (target) {
        await copyAiFolder(source, target, access, signal, current, () => { published = true; });
        const copied = await scanAiFolder(target, access, current, true);
        assertAiFolderCopy(source, copied);
        assertAiFolderSnapshot(source, access, current, input.action !== "copy");
        if (input.action === "copy") return this.update(record, "completed", "已完整复制文件夹并校验内容，源文件夹保留；不上传，不合并或覆盖目标");
        // Recycle only after both trees were verified, and after a fresh full
        // source scan. Never permanently delete a recursive source tree.
        const latest = await scanAiFolder(input.path, access, current, true);
        if (latest.info.version !== source.info.version) throw new Error("源文件夹在复制期间变化，保留两端供核对");
        assertAiFolderSnapshot(copied, access, current, true);
      }
      assertAiFolderSnapshot(source, access, current, true);
      dispatchedTrash = true;
      // Native recycle cannot be cancelled after dispatch; drain waits for its
      // actual settlement and the durable receipt, never observational timeout.
      await native.trash(source.info.path);
      if (exists(source.info.path)) return this.update(record, "partial", "系统返回回收完成，但源路径仍存在；请核对两端和回收站，不会自动再次删除");
      return this.update(record, "completed", target ? `文件夹已${input.action === "rename" ? "重命名" : "移动"}并校验；原件已进入系统回收站，可恢复，不会覆盖目标` : "整份文件夹已移入系统回收站，可从系统回收站恢复；未永久删除");
    } catch (error) {
      if (!record) throw error;
      return this.update(record, dispatchedTrash ? "unknown" : published ? "partial" : signal.aborted ? "cancelled" : "failed",
        `${message(error)}${dispatchedTrash ? "；回收结果未确认，请核对系统回收站，不自动重试" : published ? "；保留源文件夹与可能不完整的目标，请人工核对，不自动清理或重试" : "；未创建目标或回收源文件夹"}`);
    } finally { this.pendingRequests.delete(input.requestId); this.pathLocks.delete(input.requestId); this.folderRunning--; this.busy.delete(conversationId); this.invalidate(conversationId); }
  }
  private assertUnlocked(requestId: string, paths: string[]): void {
    const inside = (root: string, file: string) => { const relative = path.relative(root, file); return !relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)); };
    for (const [otherId, activePaths] of this.pathLocks) {
      if (otherId !== requestId && paths.some(file => activePaths.some(active => inside(active, file) || inside(file, active)))) throw new Error("此路径或其上／下级已有本机整理任务，请等待原操作完成后核对；未启动另一项操作");
    }
  }
  private source(input: Exclude<AiFileOperationInput, { action: "mkdir" }>, access: Access): SourceInfo {
    const info = this.info(input.path, access);
    if (info.directory) throw new Error("普通文件入口不能批准整目录操作；请先folder_info获取整树版本，并传directory:true");
    if (info.version !== input.expectedVersion) throw new Error("源文件已变化，请重新 file_info 获取版本后确认，未修改文件");
    if (input.action !== "copy") access(input.path, "file-source-write", true, () => undefined);
    const stat = fs.lstatSync(info.path);
    if (version(info.path, stat) !== info.version) throw new Error("读取文件信息期间源文件变化，请重新获取版本");
    return { ...info, stat };
  }
  private destination(candidate: string, access: Access): string {
    return access(candidate, "file-destination", true, (file, requested) => {
      const name = path.basename(requested);
      if (!name || /[<>:"|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)) throw new Error("目标文件名无效，请使用普通文件名");
      if (exists(requested) || exists(file)) throw new Error("目标已存在，拒绝覆盖；请选择其他名称");
      if (!fs.statSync(path.dirname(file)).isDirectory()) throw new Error("请先创建目标父文件夹");
      return file;
    });
  }
  private finishMove(input: Extract<AiFileOperationInput, { destination: string }>, source: SourceInfo, target: string, record: AiFileOperation, access: Access, linked: boolean, publishedVersion?: string): AiFileOperation {
    // Creating a hard link legitimately changes ctime/nlink, so compare identity,
    // size and mtime against the published entry, and the original size/mtime.
    const destinationVersion = access(input.destination, "file-destination-commit", true, file => {
      if (file !== target) throw new Error("目标实际路径已变化，请核对两端");
      const actual = version(file, fs.lstatSync(file));
      if (publishedVersion && publishedVersion !== actual) throw new Error("已发布目标的版本变化，保留源文件供核对");
      return actual;
    });
    return access(input.path, "file-source-remove", true, file => {
      const current = fs.lstatSync(file), destination = fs.lstatSync(target);
      const sameIdentity = current.dev === destination.dev && current.ino === destination.ino;
      if (file !== source.path || !current.isFile() || !destination.isFile() || current.size !== source.size || current.mtimeMs !== source.stat.mtimeMs
        || current.dev !== source.stat.dev || current.ino !== source.stat.ino || current.mode !== source.stat.mode || current.size !== destination.size
        || (linked ? !sameIdentity : version(file, current) !== source.version) || version(target, destination) !== destinationVersion) {
        return this.update(record, "partial", "目标已创建，但源文件发生变化，保留两端；请人工核对，不自动重试");
      }
      // Both entries remain local. Removing the approved entry does not alter
      // the contents of outside hard links.
      fs.unlinkSync(file);
      return this.update(record, "completed", input.action === "rename" ? "已重命名，未覆盖其他文件" : "已移动，未覆盖其他文件");
    });
  }
  private update(record: AiFileOperation, status: AiFileOperation["status"], text: string): AiFileOperation {
    record.status = status; record.message = text; record.updatedAt = new Date().toISOString();
    this.database.db.prepare("UPDATE ai_file_operations SET record = ? WHERE request_id = ?").run(JSON.stringify(record), record.requestId);
    return { ...record };
  }
}
