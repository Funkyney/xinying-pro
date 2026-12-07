import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import type { AiAttachment, AiAttachmentArchivePreview, AiArchivedVideoReadOptions, AiDocumentReadOptions, AiDocumentWindow, AiImagePreview, AiVideoEndpoint, AiVideoStoryboard } from "../../shared/ai-contracts";
import { AiStore } from "./store";
import { AiWorkspaceService } from "./workspace";
import { AiDocumentParser, AI_DOCUMENT_MAX_BYTES, type AiDocumentReader } from "./documents";
import { AiMediaProcessor, AI_IMAGE_MAX_BYTES, AI_MEDIA_MAX_BYTES, type AiMediaReader } from "./media";
import { throwIfAiAborted } from "./cancellation";
import { aiDocumentReadOptionsSchema, resolveAiDocumentWindow } from "./document-window";
import { aiArchivedVideoReadOptionsSchema } from "./media-schema";
import type { AiTranscriptionArchiveSource } from "../../shared/audio-transcription";
import { aiAudioRangeSchema, type AiAudioRange, type PreparedAiAudio } from "./audio-preparation";

export const AI_ATTACHMENT_ARCHIVE_TOTAL = 1024 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp = (stat: fs.Stats) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
const sameEntry = (a: fs.Stats, b: fs.Stats) => a.dev === b.dev && a.ino === b.ino && a.isFile() === b.isFile();
const maximum = (item: AiAttachment) => item.kind === "text" ? 1024 * 1024 : item.kind === "image" ? AI_IMAGE_MAX_BYTES : item.kind === "document" ? AI_DOCUMENT_MAX_BYTES : AI_MEDIA_MAX_BYTES;
interface Record { conversationId: string; attachment: AiAttachment & { archive: NonNullable<AiAttachment["archive"]> } }
export interface AiArchivedAttachmentPage {
  attachments: Array<{ messageId: string; attachmentId: string; name: string; kind: AiAttachment["kind"]; size: number; sourcePath: string; sha256: string; createdAt: string }>;
  nextBefore: number | null;
  unavailable: number;
}
export interface AiAttachmentArchiveStage {
  attachments: AiAttachment[];
  /** Registry and messages commit together; failed transactions keep the draft. */
  commit(persist: () => void): void;
  discard(): void;
}
export interface AiArchivedDocumentWindow extends AiDocumentWindow {
  source: "archive"; messageId: string; attachmentId: string; path: string;
  sha256: string; createdAt: string; sourceVersion: string;
}
export interface AiArchivedVideoAnalysis {
  source: "archive"; messageId: string; attachmentId: string; sha256: string; createdAt: string;
  video: { kind: "frame"; seconds: number; image: AiImagePreview }
    | { kind: "endpoint"; image: AiVideoEndpoint }
    | { kind: "storyboard"; storyboard: AiVideoStoryboard };
}

/** Private immutable-by-convention local copies. Model tools use message IDs,
 * never arbitrary archive paths. No upload or recursive directory copy. */
export class AiAttachmentArchive {
  private running = 0;
  private staging = 0;
  private maintenance: AbortController | null = null;
  private maintaining: Promise<unknown> | null = null;
  private readonly documentWindows = new Map<string, AiDocumentWindow>();
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService,
    private readonly documents: AiDocumentReader = new AiDocumentParser(), private readonly media: AiMediaReader = new AiMediaProcessor()) {
    store.database.migrateSchema("ai-attachment-archive", () => {
      store.database.db.exec("CREATE TABLE IF NOT EXISTS ai_attachment_archives (message_id TEXT NOT NULL, attachment_id TEXT NOT NULL, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL, PRIMARY KEY(message_id, attachment_id))");
      store.database.db.exec("CREATE INDEX IF NOT EXISTS ai_attachment_archives_by_conversation ON ai_attachment_archives(conversation_id)");
      store.database.db.exec("CREATE TABLE IF NOT EXISTS ai_attachment_recycling (message_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, state TEXT NOT NULL, snapshot_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    });
  }
  assertAvailable(): void { if (this.maintenance) throw Error("正在维护对话附件副本，请等待完成"); }
  withStorageMaintenance<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.assertAvailable();
    if (this.running || this.staging) throw Error("附件正在保存、预览或另存，请等待完成再维护");
    const controller = new AbortController(); this.maintenance = controller;
    const operation = Promise.resolve().then(() => { throwIfAiAborted(controller.signal); return action(controller.signal); });
    const settled = operation.finally(() => { if (this.maintenance === controller) { this.maintenance = null; this.maintaining = null; } });
    this.maintaining = settled; return settled;
  }
  cancelStorageMaintenance(): void { this.maintenance?.abort(); }
  async drainStorageMaintenance(): Promise<void> { if (this.maintaining) await Promise.allSettled([this.maintaining]); }
  private async limited<T>(action: () => Promise<T>): Promise<T> {
    this.assertAvailable();
    if (this.running >= 2) throw new Error("已有两个附件正在预览或另存，请稍后再试");
    this.running++;
    try { return await action(); } finally { this.running--; }
  }
  private root(create = false): string {
    const databaseFile = this.store.database.db.name;
    if (!databaseFile || databaseFile === ":memory:") throw new Error("附件原件归档需要持久本地数据库");
    const parent = path.dirname(path.resolve(databaseFile));
    if (fs.realpathSync(parent) !== parent) throw new Error("附件归档父目录身份异常");
    const root = path.join(parent, "ai-chat-attachments");
    if (create && !fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 });
    if (fs.realpathSync(root) !== root || fs.lstatSync(root).isSymbolicLink() || !fs.statSync(root).isDirectory()) throw new Error("附件归档目录身份异常");
    return root;
  }
  private file(record: Record): string {
    const { attachment: item } = record;
    if (!uuid.test(item.id) || !uuid.test(item.archive.messageId)) throw new Error("附件归档编号无效");
    if (this.store.database.db.prepare("SELECT 1 FROM ai_attachment_recycling WHERE message_id = ?").get(item.archive.messageId)) throw Error("此消息的本地附件副本已回收或回收结果未知；请在设置中核对恢复，不会改读原位置同名文件");
    const directory = path.join(this.root(), item.archive.messageId);
    if (fs.realpathSync(directory) !== directory || fs.lstatSync(directory).isSymbolicLink()) throw new Error("附件归档位置已变化");
    const extension = path.extname(item.name).toLowerCase();
    if (extension && !/^\.[a-z0-9]{1,10}$/.test(extension)) throw new Error("附件归档扩展名无效");
    return path.join(directory, `${item.id}${extension}`);
  }
  async stage(conversationId: string, messageId: string, items: AiAttachment[], signal: AbortSignal, assertCurrent: () => void): Promise<AiAttachmentArchiveStage> {
    this.assertAvailable();
    if (!uuid.test(conversationId) || !uuid.test(messageId)) throw new Error("附件归档对话或消息编号无效");
    assertCurrent(); throwIfAiAborted(signal);
    const files = items.filter(item => item.kind !== "directory");
    const total = files.reduce((sum, item) => {
      if (!uuid.test(item.id) || item.archive || !Number.isSafeInteger(item.size) || item.size < 0 || item.size > maximum(item)) throw new Error("附件大小、编号或归档状态无效，请重新添加");
      return sum + item.size;
    }, 0);
    if (total > AI_ATTACHMENT_ARCHIVE_TOTAL) throw new Error("单条消息原件归档超过1GB，请分批发送；未丢弃附件");
    let directory: string | undefined; let directoryStat: fs.Stats | undefined; let committed = false;
    this.staging++; let released = false;
    const release = () => { if (!released) { released = true; this.staging--; } };
    const owned: Array<{ file: string; stat: fs.Stats }> = []; const records: Record[] = [];
    const discard = () => {
      release();
      if (committed) return;
      for (const entry of owned) {
        try { if (sameEntry(fs.lstatSync(entry.file), entry.stat)) fs.unlinkSync(entry.file); } catch { /* Never delete a replaced entry. */ }
      }
      if (directory && directoryStat) {
        try { if (sameEntry(fs.lstatSync(directory), directoryStat)) fs.rmdirSync(directory); } catch { /* Only our now-empty exact directory. */ }
      }
    };
    try {
      if (files.length) {
        const root = this.root(true); const disk = fs.statfsSync(root);
        if (disk.bavail * disk.bsize < total + 64 * 1024 * 1024) throw new Error("本机空间不足以归档附件，请释放空间或分批发送");
        directory = path.join(root, messageId); fs.mkdirSync(directory, { mode: 0o700 }); directoryStat = fs.lstatSync(directory);
      }
      for (const item of files) {
        await this.workspace.attachmentArchiveOperation(conversationId, item.path, async (active, assertAccess) => {
          const check = () => { throwIfAiAborted(active); assertAccess(); };
          check(); assertCurrent();
          const before = this.workspace.fileInfo(conversationId, item.path);
          if (before.version !== item.sourceVersion || before.size !== item.size || before.directory) throw new Error(`附件已变化，未归档：${item.name}`);
          const archived: Record = { conversationId, attachment: { ...item, archive: { messageId, sha256: "", createdAt: new Date().toISOString() } } };
          const target = this.file(archived); let source: FileHandle | undefined; let destination: FileHandle | undefined;
          try {
            source = await fs.promises.open(item.path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
            const sourceStat = await source.stat(); check();
            if (!sourceStat.isFile() || sourceStat.size !== item.size) throw new Error("附件源不是原普通文件");
            destination = await fs.promises.open(target, "wx", 0o600); owned.push({ file: target, stat: await destination.stat() });
            const hash = createHash("sha256"); const buffer = Buffer.alloc(256 * 1024); let offset = 0;
            while (offset < item.size) {
              check(); const result = await source.read(buffer, 0, Math.min(buffer.length, item.size - offset), offset); check();
              if (!result.bytesRead) throw new Error("附件归档时源文件被截断");
              const chunk = buffer.subarray(0, result.bytesRead); hash.update(chunk); await writeAll(destination, chunk); offset += result.bytesRead;
            }
            await destination.sync(); check(); assertCurrent();
            if (stamp(await source.stat()) !== stamp(sourceStat) || this.workspace.fileInfo(conversationId, item.path).version !== item.sourceVersion) throw new Error("附件归档期间源文件已变化");
            archived.attachment.archive.sha256 = hash.digest("hex"); records.push(archived);
          } finally { await source?.close(); await destination?.close(); }
        }, signal);
      }
      assertCurrent(); throwIfAiAborted(signal);
      const attachments = items.map(item => records.find(record => record.attachment.id === item.id)?.attachment ?? item);
      return { attachments, discard, commit: persist => {
        if (committed) throw new Error("附件消息已保存，不能重复提交归档");
        if (released) throw new Error("附件暂存已取消，不能重新提交");
        assertCurrent(); throwIfAiAborted(signal);
        this.store.database.transaction(() => {
          for (const record of records) this.store.database.db.prepare("INSERT INTO ai_attachment_archives(message_id, attachment_id, conversation_id, data_json) VALUES (?,?,?,?)")
            .run(messageId, record.attachment.id, conversationId, JSON.stringify(record));
          persist();
        });
        committed = true; release();
      } };
    } catch (error) { discard(); throw error; }
  }
  private record(conversationId: string, messageId: string, attachmentId: string): Record {
    if (![conversationId, messageId, attachmentId].every(value => uuid.test(value))) throw new Error("附件归档编号无效");
    const message = this.store.message(conversationId, messageId);
    const row = this.store.database.db.prepare("SELECT data_json FROM ai_attachment_archives WHERE conversation_id = ? AND message_id = ? AND attachment_id = ?").get(conversationId, messageId, attachmentId) as { data_json: string } | undefined;
    if (!row) throw new Error("原消息没有可用归档；旧消息不能事后恢复已丢失的原件");
    let record: Record;
    try { record = JSON.parse(row.data_json) as Record; } catch { throw new Error("附件归档记录损坏，未读取"); }
    const item = record?.attachment;
    if (!item || record.conversationId !== conversationId || item.id !== attachmentId || item.archive?.messageId !== messageId
      || typeof item.name !== "string" || typeof item.path !== "string" || !["text", "image", "document", "audio", "video"].includes(item.kind)
      || !/^[a-f0-9]{64}$/.test(item.archive.sha256) || item.kind === "directory" || !Number.isSafeInteger(item.size) || item.size < 0 || item.size > maximum(item)
      || JSON.stringify(message.attachments?.find(value => value.id === attachmentId)) !== JSON.stringify(item)) throw new Error("归档与原消息身份不一致，未读取");
    return record;
  }
  attachment(conversationId: string, messageId: string, attachmentId: string): AiAttachment { return structuredClone(this.record(conversationId, messageId, attachmentId).attachment); }
  /** Bind a new paid request to this exact saved record, not the current file. */
  transcriptionSource(conversationId: string, messageId: string, attachmentId: string): { path: string; archive: AiTranscriptionArchiveSource } {
    const record = this.record(conversationId, messageId, attachmentId), item = record.attachment;
    if ((item.kind !== "audio" && item.kind !== "video") || !item.size) throw Error("只有非空音视频附件支持历史音轨转写");
    this.workspace.authorizeAudioTranscript(conversationId, item.path, true);
    return { path: item.path, archive: { messageId, attachmentId, createdAt: item.archive.createdAt,
      sourceVersion: createHash("sha256").update("archived-audio\0").update(JSON.stringify(record)).digest("hex") } };
  }
  /** Metadata only, bounded keyset pagination within this exact conversation.
   * Inaccessible or inconsistent entries never disclose their names or paths. */
  async list(conversationId: string, input: { before?: number; limit?: number } = {}, signal?: AbortSignal): Promise<AiArchivedAttachmentPage> {
    const before = input.before ?? Number.MAX_SAFE_INTEGER, limit = input.limit ?? 20;
    if (!Number.isSafeInteger(before) || before < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("归档列表分页参数无效");
    const root = this.store.getConversation(conversationId).workspace?.root ?? "";
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, root, async (active, assertAccess) => {
      const rows = this.store.database.db.prepare("SELECT rowid AS sequence, message_id, attachment_id FROM ai_attachment_archives WHERE conversation_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT ?")
        .all(conversationId, before, limit + 1) as Array<{ sequence: number; message_id: string; attachment_id: string }>;
      const page: AiArchivedAttachmentPage = { attachments: [], nextBefore: rows.length > limit ? rows[limit - 1].sequence : null, unavailable: 0 };
      for (const row of rows.slice(0, limit)) {
        throwIfAiAborted(active); assertAccess();
        try {
          if (this.store.database.db.prepare("SELECT 1 FROM ai_attachment_recycling WHERE message_id = ?").get(row.message_id)) throw Error("附件副本已回收或待核对");
          const item = this.record(conversationId, row.message_id, row.attachment_id).attachment;
          await this.workspace.attachmentArchiveOperation(conversationId, item.path, async (_signal, check) => {
            check(); page.attachments.push({ messageId: row.message_id, attachmentId: item.id, name: item.name, kind: item.kind, size: item.size,
              sourcePath: item.path, sha256: item.archive.sha256, createdAt: item.archive.createdAt });
          }, active, true);
        } catch { throwIfAiAborted(active); assertAccess(); page.unavailable++; }
      }
      return page;
    }, signal, true));
  }
  private async verified<T>(record: Record, signal: AbortSignal, assertAccess: () => void,
    consume: (file: string, bytes: Buffer | undefined, assertUnchanged: () => void) => Promise<T>, onChunk?: (bytes: Buffer) => Promise<void>): Promise<T> {
    const item = record.attachment; const file = this.file(record); const entry = fs.lstatSync(file);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("归档原件不是普通文件");
    const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const before = await handle.stat();
      if (!sameEntry(before, entry) || before.size !== item.size) throw new Error("归档原件已变化或不完整");
      const check = () => { throwIfAiAborted(signal); assertAccess(); if (this.file(record) !== file || stamp(fs.lstatSync(file)) !== stamp(before)) throw new Error("归档原件在读取期间发生变化"); };
      check(); const hash = createHash("sha256"), chunks: Buffer[] = []; const buffer = Buffer.alloc(256 * 1024); let offset = 0;
      while (offset < item.size) {
        check(); const result = await handle.read(buffer, 0, Math.min(buffer.length, item.size - offset), offset); check();
        if (!result.bytesRead) throw new Error("归档原件被截断");
        const chunk = buffer.subarray(0, result.bytesRead); hash.update(chunk);
        if (onChunk) await onChunk(chunk);
        else if (item.kind !== "audio" && item.kind !== "video") chunks.push(Buffer.from(chunk));
        offset += result.bytesRead;
      }
      if (hash.digest("hex") !== item.archive.sha256 || stamp(await handle.stat()) !== stamp(before)) throw new Error("归档原件校验失败；不会改读当前同名文件");
      check(); const value = await consume(file, onChunk || item.kind === "audio" || item.kind === "video" ? undefined : Buffer.concat(chunks), check); check(); return value;
    } finally { await handle.close(); }
  }
  async openPlayback(conversationId: string, messageId: string, attachmentId: string) {
    const { openAiPlaybackFile } = await import("./media-preview");
    const record = this.record(conversationId, messageId, attachmentId), signature = JSON.stringify(record), item = record.attachment;
    if (item.kind !== "video" && item.kind !== "audio") throw Error("只有音视频附件支持播放");
    const check = () => {
      this.assertAvailable();
      if (JSON.stringify(this.record(conversationId, messageId, attachmentId)) !== signature) throw Error("附件身份已变化");
      this.file(record); // Includes recycling and symlink checks.
    };
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, item.path, (signal, access) =>
      this.verified(record, signal, access, async (file, _bytes, unchanged) => {
        const source = await openAiPlaybackFile(file, () => this.workspace.attachmentArchiveOperation(conversationId, item.path, async () => { check(); }));
        try { unchanged(); return source; } catch (error) { await source.close(); throw error; }
      })));
  }
  async preview(conversationId: string, messageId: string, attachmentId: string, options: { signal?: AbortSignal; cloud?: boolean } = {}): Promise<AiAttachmentArchivePreview> {
    const record = this.record(conversationId, messageId, attachmentId); const item = record.attachment;
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, item.path, (signal, assertAccess) => this.verified(record, signal, assertAccess, async (file, bytes) => {
      const base = { source: "archive" as const, sha256: item.archive.sha256, createdAt: item.archive.createdAt };
      if (item.kind === "image") return { ...base, image: { path: item.path, ...await this.media.image(bytes!, signal) } };
      if (item.kind === "document") return { ...base, file: { path: item.path, ...await this.documents.parse(bytes!, path.extname(item.name).toLowerCase(), signal) } };
      if (item.kind === "video" || item.kind === "audio") return { ...base, media: { path: item.path, size: item.size, ...await this.media.probe(file, signal) } };
      if (bytes!.includes(0)) throw new Error("归档附件不是可预览的UTF-8文本");
      return { ...base, file: { path: item.path, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes!) } };
    }), options.signal, options.cloud));
  }
  /** Historical document reads use IDs and verified archived bytes, never a
   * caller-supplied path or the current same-name source. This version cannot
   * become current-file edit/script approval. Ordinary preview stays bounded. */
  async readDocument(conversationId: string, messageId: string, attachmentId: string, input: AiDocumentReadOptions = {}, options: { signal?: AbortSignal; cloud?: boolean } = {}): Promise<AiArchivedDocumentWindow> {
    const parsed = aiDocumentReadOptionsSchema.parse(input);
    const record = this.record(conversationId, messageId, attachmentId), item = record.attachment;
    if (item.kind !== "document") throw Error("只有PDF、DOCX、XLSX文档附件支持document分段读取；文本或媒体请使用普通附件读取");
    const extension = path.extname(item.name).toLowerCase(), window = resolveAiDocumentWindow(extension, parsed);
    if (!this.documents.read) throw Error("当前附件文档组件不支持分段读取；未用前缀冒充完整内容");
    const signature = JSON.stringify(record);
    const sourceVersion = createHash("sha256").update("archived-document\0").update(signature).digest("hex");
    const cacheKey = `${sourceVersion}:${JSON.stringify(window)}`;
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, item.path, (signal, assertAccess) => this.verified(record, signal, assertAccess, async (_file, bytes) => {
      const check = () => {
        throwIfAiAborted(signal); assertAccess();
        if (JSON.stringify(this.record(conversationId, messageId, attachmentId)) !== signature) throw Error("消息或附件身份在解析期间发生变化，未返回旧文档内容");
      };
      check();
      if (parsed.sourceVersion && parsed.sourceVersion !== sourceVersion) throw Error("附件文档版本不一致，请按原消息及附件编号重新读取；未混用不同来源");
      let result = this.documentWindows.get(cacheKey);
      result ??= await this.documents.read!(bytes!, extension, window, signal);
      check();
      this.documentWindows.delete(cacheKey); this.documentWindows.set(cacheKey, result);
      while (this.documentWindows.size > 24) this.documentWindows.delete(this.documentWindows.keys().next().value!);
      return { ...structuredClone(result), source: "archive" as const, messageId, attachmentId, path: item.path,
        sha256: item.archive.sha256, createdAt: item.archive.createdAt, sourceVersion };
    }), options.signal, options.cloud));
  }
  /** Decode only this message's verified archived original. No export, current
   * source fallback, model-selected private path, or generated-media authority. */
  async readVideo(conversationId: string, messageId: string, attachmentId: string, input: AiArchivedVideoReadOptions, options: { signal?: AbortSignal; cloud?: boolean } = {}): Promise<AiArchivedVideoAnalysis> {
    const parsed = aiArchivedVideoReadOptionsSchema.parse(input);
    const record = this.record(conversationId, messageId, attachmentId), item = record.attachment;
    if (item.kind !== "video" || !item.size) throw Error("只有非空视频附件支持video画面读取；音频或其他附件不能冒充视频");
    const signature = JSON.stringify(record);
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, item.path, (signal, assertAccess) => this.verified(record, signal, assertAccess, async file => {
      const check = () => {
        throwIfAiAborted(signal); assertAccess();
        if (JSON.stringify(this.record(conversationId, messageId, attachmentId)) !== signature) throw Error("消息或附件身份在解码期间发生变化，未返回旧视频画面");
      };
      check(); let video: AiArchivedVideoAnalysis["video"];
      if (parsed.kind === "storyboard") {
        if (!this.media.storyboard) throw Error("当前媒体组件不支持历史视频多帧预览；未返回规格或单帧冒充");
        const { kind: _kind, ...sampling } = parsed;
        video = { kind: "storyboard", storyboard: { path: item.path, size: item.size, ...await this.media.storyboard(file, sampling, signal) } };
      } else if (parsed.kind === "endpoint") {
        if (!this.media.endpoint) throw Error("当前媒体组件不支持历史视频精确首尾帧；未用附近抽样替代");
        video = { kind: "endpoint", image: { path: item.path, ...await this.media.endpoint(file, parsed.endpoint, signal) } };
      } else video = { kind: "frame", seconds: parsed.seconds, image: { path: item.path, ...await this.media.frame(file, parsed.seconds, signal) } };
      check();
      return { source: "archive" as const, messageId, attachmentId, sha256: item.archive.sha256, createdAt: item.archive.createdAt, video };
    }), options.signal, options.cloud));
  }
  /** Keep verified archive identity/permission alive through decode, native
   * consent and each upload. This does not itself grant or perform networking. */
  withAudioForTranscription<T extends { path: string }>(conversationId: string, messageId: string, attachmentId: string, sourceVersion: string,
    input: AiAudioRange, action: (audio: PreparedAiAudio, source: { sha256: string; signal: AbortSignal; assertAccess(): void }) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const range = aiAudioRangeSchema.parse(input), source = this.transcriptionSource(conversationId, messageId, attachmentId);
    if (source.archive.sourceVersion !== sourceVersion) throw Error("历史音频附件身份已变化，未继续转写");
    const record = this.record(conversationId, messageId, attachmentId), signature = JSON.stringify(record), item = record.attachment;
    if (!this.media.withAudio) throw Error("当前媒体组件不支持历史音轨准备；不会直接上传原视频");
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, item.path, (active, assertAccess) => {
      const check = () => {
        throwIfAiAborted(active); assertAccess();
        if (JSON.stringify(this.record(conversationId, messageId, attachmentId)) !== signature) throw Error("消息或附件身份在转写期间发生变化，未继续使用旧音轨");
      };
      return this.verified(record, active, check, (file, _bytes, assertUnchanged) => this.media.withAudio!(file, range, async audio => {
        const snapshot = { sha256: item.archive.sha256, signal: active, assertAccess: assertUnchanged };
        assertUnchanged(); const value = await action(audio, snapshot); assertUnchanged(); return value;
      }, active));
    }, signal, true));
  }
  async export(conversationId: string, messageId: string, attachmentId: string, destination: string): Promise<{ path: string }> {
    const record = this.record(conversationId, messageId, attachmentId);
    return this.limited(() => this.workspace.attachmentArchiveOperation(conversationId, record.attachment.path, (sourceSignal, assertSource) =>
      this.workspace.attachmentExportOperation(conversationId, destination, async (file, signal, assertDestination) => {
        let handle: FileHandle | undefined; let owned: fs.Stats | undefined; let completed = false; let published = false;
        const temporary = path.join(path.dirname(file), `.xinying-file-archive-${randomUUID()}`);
        const check = () => { assertSource(); assertDestination(); };
        try {
          check(); handle = await fs.promises.open(temporary, "wx", 0o600); owned = await handle.stat();
          await this.verified(record, signal, check, async () => { await handle!.sync(); return undefined; }, bytes => writeAll(handle!, bytes));
          check();
          if (!sameEntry(fs.lstatSync(temporary), owned) || (await handle.stat()).size !== record.attachment.size) throw new Error("另存临时副本身份或大小已变化");
          await handle.close(); handle = undefined; check();
          // Exclusive publication: an existing or concurrently created target
          // is never overwritten. No rename/copy fallback on unsupported FS.
          await fs.promises.link(temporary, file); published = true; check();
          if (!sameEntry(fs.lstatSync(file), owned)) throw new Error("另存目标在发布期间已被替换");
          completed = true; return { path: file };
        } finally {
          await handle?.close();
          if (owned) {
            if (published && !completed) { try { if (sameEntry(fs.lstatSync(file), owned)) fs.unlinkSync(file); } catch { /* No replacement cleanup. */ } }
            try { if (sameEntry(fs.lstatSync(temporary), owned)) fs.unlinkSync(temporary); } catch { /* Only this app-created entry. */ }
          }
        }
      }, sourceSignal)));
  }
}

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.length) { const result = await handle.write(bytes, offset, bytes.length - offset, null); if (!result.bytesWritten) throw new Error("附件写入未完成"); offset += result.bytesWritten; }
}
