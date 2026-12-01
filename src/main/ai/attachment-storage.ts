import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { AiAttachmentStorageEntry, AiAttachmentStorageInspection, AiAttachmentStoragePage } from "../../shared/ai-contracts";
import { AiStore } from "./store";
import { AiAttachmentArchive, AI_ATTACHMENT_ARCHIVE_TOTAL } from "./attachment-archive";
import { throwIfAiAborted } from "./cancellation";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp = (s: fs.Stats) => [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeMs, s.ctimeMs];
const identity = (s: fs.Stats) => [s.dev, s.ino, s.mode];
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
interface Snapshot extends AiAttachmentStorageInspection { recordsHash: string; parent: number[]; root: number[]; directory: number[]; entries: Array<{ name: string; stamp: number[] }> }

/** Native-settings-only maintenance of registered message copies. No model tool,
 * renderer path, whole-store deletion, source-file fallback or automatic replay. */
export class AiAttachmentStorage {
  constructor(private readonly store: AiStore, private readonly archive: AiAttachmentArchive) {}
  private rows(conversationId: string, messageId: string) {
    if (![conversationId, messageId].every(value => uuid.test(value))) throw Error("对话附件编号无效");
    const message = this.store.message(conversationId, messageId);
    const rows = this.store.database.db.prepare("SELECT attachment_id FROM ai_attachment_archives WHERE conversation_id = ? AND message_id = ? ORDER BY attachment_id").all(conversationId, messageId) as Array<{ attachment_id: string }>;
    if (!rows.length || rows.length > 50) throw Error("此消息没有可维护的附件副本，或登记数量异常");
    const attachments = rows.map(row => this.archive.attachment(conversationId, messageId, row.attachment_id));
    const expected = message.attachments?.filter(item => item.archive).map(item => item.id).sort();
    if (!equal(expected, rows.map(row => row.attachment_id))) throw Error("消息附件登记不完整，未清理");
    const bytes = attachments.reduce((sum, item) => sum + item.size, 0);
    if (!Number.isSafeInteger(bytes) || bytes > AI_ATTACHMENT_ARCHIVE_TOTAL) throw Error("附件登记大小异常，未清理");
    const journal = this.store.database.db.prepare("SELECT state, snapshot_json FROM ai_attachment_recycling WHERE message_id = ? AND conversation_id = ?").get(messageId, conversationId) as { state: string; snapshot_json: string } | undefined;
    const entry: AiAttachmentStorageEntry = { conversationId, messageId, title: this.store.getConversation(conversationId).title,
      createdAt: message.createdAt, files: attachments.length, bytes, names: attachments.map(item => item.name), state: !journal ? "available" : journal.state === "recycled" ? "recycled" : "unknown" };
    return { attachments, entry, journal, recordsHash: createHash("sha256").update(JSON.stringify(attachments)).digest("hex") };
  }
  /** Registered metadata only. Expanding settings does not read payloads or scan a disk. */
  list(before = Number.MAX_SAFE_INTEGER): AiAttachmentStoragePage {
    if (!Number.isSafeInteger(before) || before < 1) throw Error("附件副本分页参数无效");
    const rows = this.store.database.db.prepare("SELECT conversation_id, message_id, MAX(rowid) AS sequence FROM ai_attachment_archives GROUP BY conversation_id, message_id HAVING MAX(rowid) < ? ORDER BY sequence DESC LIMIT 21").all(before) as Array<{ conversation_id: string; message_id: string; sequence: number }>;
    const page: AiAttachmentStoragePage = { entries: [], nextBefore: rows.length > 20 ? rows[19].sequence : null, unavailable: 0 };
    for (const row of rows.slice(0, 20)) {
      try { page.entries.push(this.rows(row.conversation_id, row.message_id).entry); } catch { page.unavailable++; }
    }
    return page;
  }
  private locations(messageId: string) {
    if (!uuid.test(messageId)) throw Error("消息编号无效");
    const database = this.store.database.db.name;
    if (!database || database === ":memory:") throw Error("附件副本维护需要持久本地数据库");
    const parent = path.dirname(path.resolve(database)), root = path.join(parent, "ai-chat-attachments"), directory = path.join(root, messageId);
    const stats = [parent, root, directory].map(file => {
      let stat: fs.Stats;
      try { stat = fs.lstatSync(file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") throw Error("附件副本目录不存在；如已回收，请先在系统回收站恢复原消息的完整目录，再核对恢复"); throw error; }
      if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) throw Error("附件副本目录包含链接或身份异常，未清理");
      return stat;
    });
    if (stats.some(stat => stat.dev !== stats[0].dev)) throw Error("附件副本包含挂载位置，未清理");
    return { parent, root, directory, stats };
  }
  private async snapshot(conversationId: string, messageId: string, signal: AbortSignal): Promise<Snapshot> {
    throwIfAiAborted(signal);
    const { attachments, entry, recordsHash } = this.rows(conversationId, messageId);
    const location = this.locations(messageId), [parent, root, directory] = location.stats;
    const expected = attachments.map(item => {
      const extension = path.extname(item.name).toLowerCase();
      if (extension && !/^\.[a-z0-9]{1,10}$/.test(extension)) throw Error("附件副本扩展名异常，未清理");
      return `${item.id}${extension}`;
    });
    if (!equal((await fs.promises.readdir(location.directory)).sort(), [...expected].sort())) throw Error("此消息目录含未登记、缺失或额外文件，未清理");
    const hash = createHash("sha256").update(JSON.stringify([conversationId, messageId, recordsHash, identity(parent), stamp(root), stamp(directory)]));
    const entries: Snapshot["entries"] = [];
    for (let i = 0; i < attachments.length; i++) {
      throwIfAiAborted(signal);
      const item = attachments[i], file = path.join(location.directory, expected[i]), before = await fs.promises.lstat(file);
      if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size !== item.size || before.dev !== parent.dev || fs.realpathSync(file) !== file) throw Error("附件副本包含硬链接、特殊文件或大小异常，未清理");
      const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        if (!equal(stamp(await handle.stat()), stamp(before))) throw Error("附件副本在检查期间变化，未清理");
        const content = createHash("sha256"), buffer = Buffer.alloc(256 * 1024); let offset = 0;
        while (offset < item.size) {
          throwIfAiAborted(signal);
          const read = await handle.read(buffer, 0, Math.min(buffer.length, item.size - offset), offset);
          if (!read.bytesRead) throw Error("附件副本不完整，未清理");
          content.update(buffer.subarray(0, read.bytesRead)); offset += read.bytesRead;
        }
        if (content.digest("hex") !== item.archive!.sha256 || !equal(stamp(await handle.stat()), stamp(before)) || !equal(stamp(await fs.promises.lstat(file)), stamp(before))) throw Error("附件副本内容或身份校验失败，未清理");
        hash.update(JSON.stringify([expected[i], stamp(before), item.archive!.sha256]));
        entries.push({ name: expected[i], stamp: stamp(before) });
      } finally { await handle.close(); }
    }
    throwIfAiAborted(signal);
    const after = this.locations(messageId);
    if (!equal(identity(parent), identity(after.stats[0])) || !equal(stamp(root), stamp(after.stats[1])) || !equal(stamp(directory), stamp(after.stats[2])) || this.rows(conversationId, messageId).recordsHash !== recordsHash) throw Error("检查期间附件登记或目录已变化，请刷新");
    for (const entry of entries) if (!equal(stamp(fs.lstatSync(path.join(location.directory, entry.name))), entry.stamp)) throw Error("检查期间附件副本已变化，请刷新");
    return { ...entry, path: location.directory, token: hash.digest("hex"), recordsHash, parent: identity(parent), root: stamp(root), directory: stamp(directory), entries };
  }
  private public(snapshot: Snapshot): AiAttachmentStorageInspection {
    const { recordsHash: _records, parent: _parent, root: _root, directory: _directory, entries: _entries, ...view } = snapshot; return view;
  }
  inspect(conversationId: string, messageId: string): Promise<AiAttachmentStorageInspection> {
    return this.archive.withStorageMaintenance(async signal => this.public(await this.snapshot(conversationId, messageId, signal)));
  }
  recycle(conversationId: string, messageId: string, token: string,
    confirm: (snapshot: AiAttachmentStorageInspection, signal: AbortSignal) => Promise<boolean>, trash: (directory: string) => Promise<void>): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(token)) return Promise.reject(Error("请先检查此消息的附件副本"));
    return this.archive.withStorageMaintenance(async signal => {
      if (this.rows(conversationId, messageId).journal) throw Error("此消息已有回收记录；请先核对恢复，不会自动重试");
      const before = await this.snapshot(conversationId, messageId, signal);
      if (before.token !== token) throw Error("附件副本已变化，请重新检查");
      const approved = await confirm(this.public(before), signal); throwIfAiAborted(signal);
      if (!approved) throw Error("已取消，附件副本保持不变");
      const after = await this.snapshot(conversationId, messageId, signal);
      if (after.token !== token) throw Error("确认期间附件副本已变化，未清理");
      // Journal BEFORE the sole native call. A crash or rejected native Promise
      // is unknown, never proof of failure or permission for automatic replay.
      this.store.database.db.prepare("INSERT INTO ai_attachment_recycling(message_id, conversation_id, state, snapshot_json, updated_at) VALUES (?,?,?,?,?)")
        .run(messageId, conversationId, "unknown", JSON.stringify(after), new Date().toISOString());
      const current = this.locations(messageId); throwIfAiAborted(signal);
      if (!equal(after.parent, identity(current.stats[0])) || !equal(after.root, stamp(current.stats[1])) || !equal(after.directory, stamp(current.stats[2]))) throw Error("回收前目录身份已变化，请核对恢复");
      for (const entry of after.entries) if (!equal(stamp(fs.lstatSync(path.join(after.path, entry.name))), entry.stamp)) throw Error("回收前附件身份已变化，请核对恢复");
      try { await trash(after.path); }
      catch { throw Error("系统回收结果未知，没有永久删除或自动重试；请在系统回收站及此处核对恢复"); }
      // Do not abort after dispatch: shutdown must drain and record its outcome.
      try { fs.lstatSync(after.path); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          this.store.database.db.prepare("UPDATE ai_attachment_recycling SET state = 'recycled', updated_at = ? WHERE message_id = ?").run(new Date().toISOString(), messageId); return;
        }
      }
      throw Error("系统未确认附件目录已移走，结果保持未知；未自动重试");
    });
  }
  /** User first restores the original message directory through the OS. Only a
   * complete content-verified copy can reactivate historical attachment reads. */
  recover(conversationId: string, messageId: string): Promise<AiAttachmentStorageInspection> {
    return this.archive.withStorageMaintenance(async signal => {
      const journal = this.rows(conversationId, messageId).journal;
      if (!journal) throw Error("此消息没有待核对的回收记录");
      let original: Snapshot;
      try { original = JSON.parse(journal.snapshot_json); } catch { throw Error("回收记录损坏，未恢复"); }
      const restored = await this.snapshot(conversationId, messageId, signal);
      if (original.recordsHash !== restored.recordsHash || original.path !== restored.path || original.conversationId !== conversationId || original.messageId !== messageId) throw Error("恢复内容与原回收消息不一致，未恢复");
      throwIfAiAborted(signal);
      this.store.database.db.prepare("DELETE FROM ai_attachment_recycling WHERE message_id = ? AND conversation_id = ?").run(messageId, conversationId);
      return this.public({ ...restored, state: "available" });
    });
  }
}
