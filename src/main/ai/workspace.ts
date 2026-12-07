import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createHash, randomUUID } from "node:crypto";
import type { XinyingDatabase } from "../../core/database";
import type { AiContentSearch, AiDirectoryPage, AiDocumentRead, AiDocumentReadOptions, AiDocumentText, AiFileAccess, AiFileEntry, AiFileInfo, AiFileOperation, AiFileOperationConfirmation, AiFileOperationInput, AiFolderInfo, AiFileText, AiImagePreview, AiMediaInfo, AiScriptConfirmation, AiScriptInput, AiScriptRun, AiTextBackup, AiTextChangeConfirmation, AiTextChangeResult, AiWorkspaceGrant } from "../../shared/ai-contracts";
import { AiStore } from "./store";
import { AI_DOCUMENT_EXTENSIONS, AiDocumentParser, type AiDocumentReader } from "./documents";
import { aiReadDocumentInputSchema, resolveAiDocumentWindow } from "./document-window";
import { readAiDocumentSnapshot } from "./document-snapshot";
import { AI_AV_EXTENSIONS, AI_IMAGE_EXTENSIONS, AI_IMAGE_MAX_BYTES, AI_MEDIA_MAX_BYTES, AiMediaProcessor, type AiMediaReader, type DecodedAiImage } from "./media";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { AiWorkspaceFiles } from "./workspace-files";
import { AiWorkspaceScripts } from "./workspace-scripts";
import type { AiVideoEndpoint, AiVideoStoryboard, AiVideoStoryboardOptions } from "../../shared/ai-contracts";
import { aiVideoStoryboardOptionsSchema } from "./media-schema";
import { aiAudioRangeSchema, type AiAudioRange, type PreparedAiAudio } from "./audio-preparation";
import { AiFileSearch } from "./file-search";
import { AiDirectoryReadSession } from "./directory-read-session";
import { AiContentSearch as ContentSearch } from "./content-search";
import type { AiContentSearchInput, AiContentSearchPage } from "../../shared/ai-contracts";
import type { AiFileSearchInput, AiFileSearchPage } from "../../shared/ai-contracts";
import { hasAiFullAccess } from "../../shared/ai-access";

const SENSITIVE_AI_SEGMENTS = new Set([".ssh", ".aws", ".azure", ".kube", ".gnupg", ".codex", ".git", "browser-profile", "keychains", "ai-file-history", "ai-script-runs", "ai-chat-attachments", "python-runtime-cache"]);
// Match known browser data layouts, including the directory itself. A creative
// folder named Safari, Chrome or Firefox is not sufficient to deny access.
const BROWSER_AI_PATHS = [
  /(?:^|\/)(?:google\/chrome(?: beta| dev| canary)?|microsoft\/edge|mozilla\/firefox)(?:\/|$)/,
  /(?:^|\/)(?:appdata\/(?:local|roaming)|library\/application support|\.config)\/(?:chromium|google-chrome(?:-beta|-unstable)?|microsoft(?: edge(?: beta| dev| canary)?|-edge(?:-beta|-dev)?)|bravesoftware\/brave-browser(?:-beta|-nightly)?|opera software(?:\/[^/]+)?|opera(?:-beta|-developer)?|arc)(?:\/|$)/,
  /(?:^|\/)\.mozilla\/(?:firefox|seamonkey)(?:\/|$)/,
  /(?:^|\/)library\/(?:safari|cookies|webkit|containers\/com\.apple\.safari(?:\.[^/]+)?|group containers\/(?:[^/]+\.)?com\.apple\.safari(?:\.[^/]+)?|group containers\/group\.com\.apple\.safari(?:\.[^/]+)?)(?:\/|$)/,
];
export function isSensitiveAiPath(file: string): boolean {
  const normalized = file.replace(/\\/g, "/").toLowerCase();
  const parts = normalized.split("/").filter(Boolean);
  if (parts.some(part => SENSITIVE_AI_SEGMENTS.has(part) || /^\.env(?:\..*)?$/.test(part))) return true;
  if (BROWSER_AI_PATHS.some(pattern => pattern.test(normalized))) return true;
  const name = parts.at(-1) ?? "";
  return /^(?:auth\.json|credentials(?:\.json)?|cookies(?:\.sqlite|\.binarycookies)?(?:-wal|-shm|-journal)?|login data(?:-wal|-shm|-journal)?|logins\.json|key[34]\.db(?:-wal|-shm|-journal)?|id_rsa|id_ed25519|\.xinying-(?:edit|file|script)-.*)$/i.test(name) || /\.(pem|p12|pfx|key|keychain-db)$/i.test(name);
}
function inside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return !relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}
const TEXT_MAX_BYTES = 1024 * 1024;
const SEARCH_TEXT_EXTENSIONS = new Set([".txt", ".md", ".mdx", ".json", ".csv", ".yaml", ".yml", ".toml", ".xml", ".html", ".css", ".srt", ".vtt", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".sh", ".ps1", ".sql"]);
function readTextSnapshot(file: string): { text: string; bytes: Buffer; version: string; mode: number; stamp: string } {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > TEXT_MAX_BYTES) throw new Error("文本读取限普通文件且不超过 1 MB；文档和媒体需使用专用分析工具");
    const bytes = Buffer.alloc(stat.size); let offset = 0;
    while (offset < bytes.length) { const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset); if (!count) throw new Error("读取时文件发生变化，请重新读取"); offset += count; }
    const after = fs.fstatSync(fd);
    if (after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) throw new Error("读取时文件发生变化，请重新读取");
    if (bytes.includes(0)) throw new Error("该文件不是可直接读取的 UTF-8 文本");
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new Error("该文件不是 UTF-8 文本，请先转换编码；不会用乱码覆盖原文件"); }
    const version = createHash("sha256").update(`${file}\0${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}\0`).update(bytes).digest("hex");
    return { text, bytes, version, mode: stat.mode & 0o777, stamp: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` };
  } finally { fs.closeSync(fd); }
}
// Internal helper for a server-validated, explicitly selected Pro-owned Skill.
// Ordinary paths must still go through workspace authorization before reading.
export { readTextSnapshot as readSelectedAiTextSnapshot };

export class AiWorkspaceService {
  private readonly fileSearch = new AiFileSearch();
  private readonly contentSearch = new ContentSearch();
  private readonly documentCache = new Map<string, AiDocumentText>();
  private readonly imageCache = new Map<string, DecodedAiImage>();
  private mediaRunning = 0;
  private readonly pending = new Map<string, Set<AbortController>>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly textChanges = new Set<string>();
  private textConfirmation?: (input: AiTextChangeConfirmation, signal: AbortSignal) => Promise<boolean>;
  private readonly files: AiWorkspaceFiles;
  private readonly scripts: AiWorkspaceScripts;
  constructor(private readonly store: AiStore, private readonly database: XinyingDatabase, private readonly documents: AiDocumentReader = new AiDocumentParser(), private readonly media: AiMediaReader = new AiMediaProcessor(), scripts?: AiWorkspaceScripts) {
    database.migrateSchema("ai-workspace", () => {
      database.db.exec("CREATE TABLE IF NOT EXISTS ai_file_access (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, path TEXT NOT NULL, operation TEXT NOT NULL, timestamp TEXT NOT NULL, allowed INTEGER NOT NULL)");
      database.db.exec("CREATE TABLE IF NOT EXISTS ai_text_backups (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, path TEXT NOT NULL, content_sha256 TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL)");
      database.db.exec("CREATE INDEX IF NOT EXISTS ai_text_backups_by_file ON ai_text_backups (conversation_id, path, created_at DESC)");
    });
    this.files = new AiWorkspaceFiles(database, id => this.clearDocumentCache(id));
    this.scripts = scripts ?? new AiWorkspaceScripts(database, () => [store.settings().apiKey]);
  }
  /** Only the app's main process supplies the native human confirmation. */
  setTextConfirmation(confirm: (input: AiTextChangeConfirmation, signal: AbortSignal) => Promise<boolean>): () => void {
    this.textConfirmation = confirm;
    return () => { if (this.textConfirmation === confirm) { this.textConfirmation = undefined; this.cancelPending(); } };
  }
  hasTextConfirmation(): boolean { return Boolean(this.textConfirmation); }
  isBusy(): boolean { return this.inFlight.size > 0 || this.textChanges.size > 0; }
  /** Permission facts only. Does not list files or expand a grant. */
  agentAccess(conversationId: string) {
    const grant = this.store.getConversation(conversationId).workspace;
    return { mode: grant?.mode ?? "not-granted", root: grant?.root ?? null, cloudAnalysis: grant?.cloudAnalysis === true,
      fullAccess: hasAiFullAccess(grant), platformUpload: grant?.platformUpload === true,
      absolutePathsOnOtherDrives: grant?.mode === "full-access", nativeShell: false,
      scriptsRequireSeparateApproval: true, paidGenerationRequiresSeparateApproval: true };
  }
  setFileOperations(native: { confirm(input: AiFileOperationConfirmation, signal: AbortSignal): Promise<boolean>; trash(path: string): Promise<void> }): () => void {
    const release = this.files.setNative(native);
    return () => { release(); this.cancelPending(); };
  }
  hasFileOperations(): boolean { return this.files.hasNative(); }
  setScriptConfirmation(confirm: (input: AiScriptConfirmation, signal: AbortSignal) => Promise<boolean>): () => void { return this.scripts.setConfirmation(confirm); }
  hasScriptConfirmation(): boolean { return this.scripts.hasConfirmation(); }
  withScriptsIdle<T>(operation: () => Promise<T>): Promise<T> { return this.scripts.withMaintenance(operation); }
  private scriptPermission(conversationId: string, cloud: boolean): void {
    this.access(conversationId, undefined, "script-permission", cloud, true, () => {
      if (this.store.getConversation(conversationId).workspace?.mode !== "full-access") throw new Error("脚本不是项目目录沙箱，需要先明确开启完全访问，再逐次原生确认；项目读写不够");
    });
  }
  async runScript(conversationId: string, input: AiScriptInput, cloud = false, signal?: AbortSignal, assertCurrent?: () => void): Promise<AiScriptRun> {
    this.scriptPermission(conversationId, cloud);
    return this.operation(conversationId, signal, active => this.scripts.run(conversationId, input, {
      source: candidate => { this.scriptPermission(conversationId, cloud); return this.access(conversationId, candidate, "script-source", cloud, false, (file, requested) => {
        if (fs.lstatSync(requested).isSymbolicLink()) throw new Error("不执行符号链接脚本，请选择实际文件");
        return { path: file, ...readTextSnapshot(file) };
      }); },
      directory: candidate => { this.scriptPermission(conversationId, cloud); return this.access(conversationId, candidate, "script-directory", cloud, true, file => {
        if (!fs.statSync(file).isDirectory()) throw new Error("请选择普通工作目录"); return file;
      }); },
    }, active, assertCurrent), false);
  }
  scriptRuns(conversationId: string, requestId?: string, cloud = false): AiScriptRun[] {
    this.scriptPermission(conversationId, cloud); return this.scripts.list(conversationId, requestId);
  }
  async stopScript(conversationId: string, requestId: string, cloud = false): Promise<AiScriptRun> {
    this.store.getConversation(conversationId);
    const result = await this.scripts.stop(conversationId, requestId);
    if (cloud) this.scriptPermission(conversationId, true);
    return result;
  }
  /** Internal archive reader only. The source label comes from a saved message,
   * not an arbitrary private path. Missing originals do not widen its grant. */
  attachmentArchiveOperation<T>(conversationId: string, originalPath: string,
    action: (signal: AbortSignal, assertAccess: () => void) => Promise<T>, signal?: AbortSignal, cloud = false): Promise<T> {
    return this.operation(conversationId, signal, async active => {
      const assertAccess = () => {
        throwIfAiAborted(active);
        const grant = this.store.getConversation(conversationId).workspace;
        if (!grant) throw new Error("请先选择并授权原附件所在工作区，再查看或导出归档");
        if (cloud && !grant.cloudAnalysis) throw new Error("工作区尚未允许发送归档内容给云端模型分析");
        if (!path.isAbsolute(originalPath) || isSensitiveAiPath(originalPath)) throw new Error("归档原附件位置无效或属于敏感目录");
        if (fs.realpathSync(grant.root) !== grant.root) throw new Error("工作区位置已变化，请重新授权");
        if (grant.mode !== "full-access" && !inside(grant.root, originalPath)) throw new Error("归档原附件超出当前授权工作区");
      };
      const operation = cloud ? "attachment-archive-model" : "attachment-archive";
      try { assertAccess(); const value = await action(active, assertAccess); assertAccess(); this.log(conversationId, originalPath, operation, true); return value; }
      catch (error) { this.log(conversationId, originalPath, operation, false); throw error; }
    });
  }
  /** Explicit native Save dialog still obeys ordinary write/sensitive rules. */
  attachmentExportOperation<T>(conversationId: string, destination: string,
    action: (file: string, signal: AbortSignal, assertAccess: () => void) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.operation(conversationId, signal, async active => {
      const resolve = () => { throwIfAiAborted(active); return this.access(conversationId, destination, "attachment-export", false, true, file => file, true); };
      const file = resolve();
      const assertAccess = () => { if (resolve() !== file) throw new Error("导出位置已变化，未继续写入"); };
      const value = await action(file, active, assertAccess); assertAccess(); return value;
    });
  }
  async openMediaPlayback(conversationId: string, candidate: string, expectedVersion: string) {
    const { openAiPlaybackFile } = await import("./media-preview");
    const check = () => { const info = this.fileInfo(conversationId, candidate); if (info.directory || info.version !== expectedVersion) throw Error("媒体文件已变化，请重新打开"); };
    check(); const info = this.fileInfo(conversationId, candidate);
    return openAiPlaybackFile(info.path, check);
  }
  fileInfo(conversationId: string, candidate: string, cloud = false): AiFileInfo {
    return this.files.info(candidate, (file, op, write, action, allowMissing) => this.access(conversationId, file, op, cloud, write, action, allowMissing));
  }
  folderInfo(conversationId: string, candidate: string, cloud = false, signal?: AbortSignal, assertCurrent?: () => void): Promise<AiFolderInfo> {
    return this.operation(conversationId, signal, active => this.files.folderInfo(candidate,
      (file, op, write, action, allowMissing) => this.access(conversationId, file, op, cloud, write, action, allowMissing),
      () => { throwIfAiAborted(active); assertCurrent?.(); }));
  }
  fileOperations(conversationId: string, requestId?: string, cloud = false): AiFileOperation[] {
    return this.files.list(conversationId, (file, op, write, action, allowMissing) => this.access(conversationId, file, op, cloud, write, action, allowMissing), requestId);
  }
  organizeFile(conversationId: string, input: AiFileOperationInput, cloud = false, signal?: AbortSignal, assertCurrent?: () => void): Promise<AiFileOperation> {
    return this.operation(conversationId, signal, active => this.files.organize(conversationId, input,
      (file, op, write, action, allowMissing) => this.access(conversationId, file, op, cloud, write, action, allowMissing), active, assertCurrent), false);
  }
  grant(conversationId: string, input: AiWorkspaceGrant): AiWorkspaceGrant {
    const root = fs.realpathSync(input.root);
    if (!fs.statSync(root).isDirectory() || isSensitiveAiPath(root)) throw new Error("请选择可访问的普通项目目录，不能选择凭据或浏览器目录");
    const grant = { ...input, root }; this.store.update(conversationId, { workspace: grant }); this.cancelPending(conversationId); this.clearDocumentCache(conversationId); return grant;
  }
  revoke(conversationId: string): void { this.store.update(conversationId, { workspace: null }); this.cancelPending(conversationId); this.clearDocumentCache(conversationId); }
  cancelPending(conversationId?: string): void {
    this.fileSearch.invalidate(conversationId);
    this.contentSearch.invalidate(conversationId);
    for (const [id, controllers] of this.pending) {
      if (conversationId !== undefined && id !== conversationId) continue;
      for (const controller of controllers) controller.abort();
      this.pending.delete(id);
    }
  }
  /** Wait for parser/worker/subprocess cleanup and its final audit writes before
   * the app closes SQLite. Abort alone does not prove those handles are gone. */
  async drainPending(): Promise<void> {
    this.cancelPending();
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
  }
  private async operation<T>(conversationId: string, signal: AbortSignal | undefined, action: (signal: AbortSignal) => Promise<T>, checkAfter = true): Promise<T> {
    throwIfAiAborted(signal);
    let release!: () => void;
    const completion = new Promise<void>(resolve => { release = resolve; });
    this.inFlight.add(completion);
    const controller = new AbortController();
    const controllers = this.pending.get(conversationId) ?? new Set<AbortController>();
    this.pending.set(conversationId, controllers); controllers.add(controller);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try { const result = await action(combined); if (checkAfter) throwIfAiAborted(combined); return result; }
    finally { controllers.delete(controller); if (!controllers.size && this.pending.get(conversationId) === controllers) this.pending.delete(conversationId); this.inFlight.delete(completion); release(); }
  }
  list(conversationId: string, candidate?: string, cloud = false): AiFileEntry[] {
    return this.page(conversationId, candidate, cloud).entries;
  }
  page(conversationId: string, candidate?: string, cloud = false, cursor?: string, reader?: AiDirectoryReadSession): AiDirectoryPage {
    const session = reader ?? new AiDirectoryReadSession();
    try { return this.access(conversationId, candidate, "list", cloud, false, file => {
      const stat = fs.statSync(file); const stamp = `${stat.dev}:${stat.ino}:${stat.mtimeMs}`;
      let offset = 0;
      if (cursor) {
        let value: any;
        try { value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { throw new Error("目录游标无效，请刷新"); }
        if (value.path !== file || value.stamp !== stamp) throw new Error("目录已变化，请返回目录并刷新");
        if (!Number.isSafeInteger(value.offset) || value.offset < 0 || value.offset > 10_000_000) throw new Error("目录游标无效，请刷新");
        offset = value.offset;
      }
      return session.read(file, stamp, offset, directory => {
        const entries: AiFileEntry[] = [];
        let entry: fs.Dirent | null; let scanned = 0;
        while (entries.length < 250 && scanned < 1000 && (entry = directory.next())) {
          scanned++;
          const full = path.join(file, entry.name);
          if (entry.isSymbolicLink() || isSensitiveAiPath(full)) continue;
          try { entries.push({ name: entry.name, path: full, directory: entry.isDirectory(), size: entry.isFile() ? fs.statSync(full).size : 0 }); } catch { /* Unreadable entries are not materialized. */ }
        }
        const hasMore = directory.hasMore();
        return { path: file, entries: entries.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)), nextCursor: hasMore ? Buffer.from(JSON.stringify({ path: file, stamp, offset: directory.offset })).toString("base64url") : null };
      });
    }); } finally { if (!reader) session.close(); }
  }
  read(conversationId: string, candidate: string, cloud = false): AiFileText {
    return this.access(conversationId, candidate, "read", cloud, false, file => {
      const { text, version } = readTextSnapshot(file); return { path: file, text, version };
    });
  }
  readContent(conversationId: string, candidate: string, cloud = false, signal?: AbortSignal): Promise<AiFileText> {
    return this.operation(conversationId, signal, active => this.readContentOperation(conversationId, candidate, cloud, active));
  }
  private async readContentOperation(conversationId: string, candidate: string, cloud: boolean, signal: AbortSignal): Promise<AiFileText> {
    const extension = path.extname(candidate).toLowerCase();
    if (!AI_DOCUMENT_EXTENSIONS.has(extension)) {
      if (AI_IMAGE_EXTENSIONS.has(extension) || AI_AV_EXTENSIONS.has(extension)) throw new Error("媒体不能作为文本读取；图片请用view_image，音视频请用inspect_media及view_video_frame");
      if ([".doc", ".xls", ".docm", ".xlsm", ".ppt", ".pptx"].includes(extension)) throw new Error("该文档格式暂不支持，请另存为 PDF、DOCX 或 XLSX；不会执行 Office 宏");
      return this.read(conversationId, candidate, cloud);
    }
    const result = await this.parseDocument(conversationId, candidate, cloud, signal, "legacy", bytes => this.documents.parse(bytes, extension, signal));
    return { path: result.path, ...result.parsed };
  }
  readDocument(conversationId: string, candidate: string, options: AiDocumentReadOptions = {}, cloud = false, signal?: AbortSignal): Promise<AiDocumentRead> {
    return this.operation(conversationId, signal, async active => {
      const input = aiReadDocumentInputSchema.parse({ ...options, path: candidate });
      const extension = path.extname(candidate).toLowerCase();
      const window = resolveAiDocumentWindow(extension, input);
      if (!this.documents.read) throw Error("当前文档组件不支持分段读取；未用前缀解析冒充完整文档");
      const result = await this.parseDocument(conversationId, candidate, cloud, active, JSON.stringify(window),
        bytes => this.documents.read!(bytes, extension, window, active), input.sourceVersion);
      return { path: result.path, sourceVersion: result.sourceVersion, ...result.parsed };
    });
  }
  private async parseDocument<T extends AiDocumentText>(conversationId: string, candidate: string, cloud: boolean, signal: AbortSignal,
    selectionKey: string, parse: (bytes: Uint8Array) => Promise<T>, expectedVersion?: string): Promise<{ path: string; sourceVersion: string; parsed: T }> {
    const snapshot = this.access(conversationId, candidate, "document-read", cloud, false, readAiDocumentSnapshot);
    if (expectedVersion && snapshot.sourceVersion !== expectedVersion) {
      this.log(conversationId, snapshot.path, "document-version", false);
      throw Error("文档版本已变化，请从新版本重新读取；未拼接不同版本的文字");
    }
    const cacheKey = `${conversationId}:${snapshot.sourceVersion}:${selectionKey}`;
    let parsed = this.documentCache.get(cacheKey) as T | undefined;
    try { parsed ??= await parse(snapshot.bytes); }
    catch (error) { this.log(conversationId, snapshot.path, "document-parse", false); throw error; }
    // Parsing is asynchronous. Revocation or a different workspace must take
    // effect before any extracted text can be returned to the model/renderer.
    return this.access(conversationId, candidate, "document-parse", cloud, false, file => {
      throwIfAiAborted(signal);
      snapshot.assertCurrent(file);
      this.documentCache.delete(cacheKey); this.documentCache.set(cacheKey, parsed!);
      while (this.documentCache.size > 24) this.documentCache.delete(this.documentCache.keys().next().value!);
      return { path: file, sourceVersion: snapshot.sourceVersion, parsed: parsed! };
    });
  }
  private clearDocumentCache(conversationId: string): void {
    this.contentSearch.invalidate(conversationId);
    for (const key of this.documentCache.keys()) if (key.startsWith(`${conversationId}:`)) this.documentCache.delete(key);
    for (const key of this.imageCache.keys()) if (key.startsWith(`${conversationId}:`)) this.imageCache.delete(key);
  }
  viewImage(conversationId: string, candidate: string, cloud = false, signal?: AbortSignal): Promise<AiImagePreview> {
    return this.operation(conversationId, signal, active => this.viewImageOperation(conversationId, candidate, cloud, active));
  }
  private async viewImageOperation(conversationId: string, candidate: string, cloud: boolean, signal: AbortSignal): Promise<AiImagePreview> {
    if (!AI_IMAGE_EXTENSIONS.has(path.extname(candidate).toLowerCase())) throw new Error("请选择PNG/JPEG/WebP/GIF/AVIF图片，视频请使用指定时间抽帧");
    const snapshot = this.access(conversationId, candidate, "image-read", cloud, false, file => {
      const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || !stat.size || stat.size > AI_IMAGE_MAX_BYTES) throw new Error("图片必须是非空普通文件，且不超过64MB");
        const bytes = Buffer.alloc(stat.size); let offset = 0;
        while (offset < bytes.length) { const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset); if (!count) throw new Error("读取时图片发生变化，请重试"); offset += count; }
        const after = fs.fstatSync(fd);
        if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs) throw new Error("读取时图片发生变化，请重试");
        return { path: file, bytes };
      } finally { fs.closeSync(fd); }
    });
    const key = `${conversationId}:${createHash("sha256").update(snapshot.bytes).digest("hex")}`;
    let decoded = this.imageCache.get(key);
    try { decoded ??= await this.media.image(snapshot.bytes, signal); }
    catch (error) { this.log(conversationId, snapshot.path, "image-decode", false); throw error; }
    return this.access(conversationId, candidate, "image-decode", cloud, false, file => {
      throwIfAiAborted(signal);
      if (file !== snapshot.path) throw new Error("图片路径在解析期间发生变化，请重新选择");
      this.imageCache.delete(key); this.imageCache.set(key, decoded!);
      while (this.imageCache.size > 4) this.imageCache.delete(this.imageCache.keys().next().value!);
      return { path: file, ...decoded! };
    });
  }
  inspectMedia(conversationId: string, candidate: string, cloud = false, signal?: AbortSignal): Promise<AiMediaInfo> {
    return this.operation(conversationId, signal, active => this.inspectMediaOperation(conversationId, candidate, cloud, active));
  }
  private async inspectMediaOperation(conversationId: string, candidate: string, cloud: boolean, signal: AbortSignal): Promise<AiMediaInfo> {
    if (AI_IMAGE_EXTENSIONS.has(path.extname(candidate).toLowerCase())) {
      const image = await this.viewImage(conversationId, candidate, cloud, signal);
      return this.access(conversationId, candidate, "media-info", cloud, false, file => ({ path: file, kind: "image", format: path.extname(file).slice(1), size: fs.statSync(file).size,
        width: image.originalWidth, height: image.originalHeight, warnings: image.warnings }));
    }
    return this.withMediaSnapshot(conversationId, candidate, cloud, "media-info", signal, async (file, size) => ({ path: candidate, size, ...await this.media.probe(file, signal) }));
  }
  videoFrame(conversationId: string, candidate: string, seconds: number, cloud = false, signal?: AbortSignal): Promise<AiImagePreview> {
    return this.operation(conversationId, signal, async active => {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86_400) throw new Error("抽帧时间必须在0至86400秒之间");
      return this.withMediaSnapshot(conversationId, candidate, cloud, "video-frame", active, async file => ({ path: candidate, ...await this.media.frame(file, seconds, active) }));
    });
  }
  videoStoryboard(conversationId: string, candidate: string, options: AiVideoStoryboardOptions, cloud = false, signal?: AbortSignal): Promise<AiVideoStoryboard> {
    return this.operation(conversationId, signal, active => {
      const parsed = aiVideoStoryboardOptionsSchema.parse(options);
      return this.withMediaSnapshot(conversationId, candidate, cloud, "video-storyboard", active, async (file, size) => {
        if (!this.media.storyboard) throw new Error("当前媒体组件尚不支持多帧预览，请使用指定单帧");
        return { path: candidate, size, ...await this.media.storyboard(file, parsed, active) };
      });
    });
  }
  videoEndpoint(conversationId: string, candidate: string, endpoint: AiVideoEndpoint["endpoint"], cloud = false, signal?: AbortSignal): Promise<AiVideoEndpoint> {
    return this.operation(conversationId, signal, active => {
      if (endpoint !== "first" && endpoint !== "last") throw new Error("请选择first首帧或last最终帧");
      return this.withMediaSnapshot(conversationId, candidate, cloud, "video-endpoint", active, async file => {
        if (!this.media.endpoint) throw new Error("当前媒体组件尚不支持精确首尾帧；未用附近抽样替代");
        return { path: candidate, ...await this.media.endpoint(file, endpoint, active) };
      });
    });
  }
  /** Internal cloud-analysis capability, not a renderer-supplied destination.
   * Hold the authorized source snapshot through confirmation/upload and expose
   * a fresh source/permission check before each irreversible network request. */
  withAudioForTranscription<T extends { path: string }>(conversationId: string, candidate: string, options: AiAudioRange,
    action: (audio: PreparedAiAudio, source: { sha256: string; signal: AbortSignal; assertAccess(): void }) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.withPreparedAudioSnapshot(conversationId, candidate, options, action, "audio-transcription", signal);
  }
  withAudioForAnalysis<T extends { path: string }>(conversationId: string, candidate: string, options: AiAudioRange,
    action: (audio: PreparedAiAudio, source: { sha256: string; signal: AbortSignal; assertAccess(): void }) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.withPreparedAudioSnapshot(conversationId, candidate, options, action, "audio-signal-analysis", signal);
  }
  private withPreparedAudioSnapshot<T extends { path: string }>(conversationId: string, candidate: string, options: AiAudioRange,
    action: (audio: PreparedAiAudio, source: { sha256: string; signal: AbortSignal; assertAccess(): void }) => Promise<T>, operation: string, signal?: AbortSignal): Promise<T> {
    return this.operation(conversationId, signal, active => {
      const range = aiAudioRangeSchema.parse(options);
      if (!this.media.withAudio) throw Error("当前媒体组件不支持安全音轨准备；不会直接上传原视频");
      return this.withMediaSnapshot(conversationId, candidate, true, operation, active, (file, _size, snapshot) =>
        this.media.withAudio!(file, range, audio => action(audio, { ...snapshot, signal: active }), active));
    });
  }
  authorizeAudioTranscript(conversationId: string, candidate: string, cloud = false): string {
    return this.access(conversationId, candidate, "audio-transcript-read", cloud, false, file => file, true);
  }
  private async withMediaSnapshot<T extends { path: string }>(conversationId: string, candidate: string, cloud: boolean, operation: string, signal: AbortSignal, action: (file: string, size: number, snapshot: { sha256: string; assertAccess(): void }) => Promise<T>): Promise<T> {
    throwIfAiAborted(signal);
    if (!AI_AV_EXTENSIONS.has(path.extname(candidate).toLowerCase())) throw new Error("暂不支持该音视频格式，请使用MP4/MOV/WebM/MKV或常见音频文件");
    if (this.mediaRunning >= 2) throw new Error("已有媒体正在分析，请稍后再试");
    const source = this.access(conversationId, candidate, `${operation}-read`, cloud, false, file => {
      const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || !stat.size || stat.size > AI_MEDIA_MAX_BYTES) throw new Error("媒体必须是非空普通文件，且不超过512MB");
        return { path: file, fd, stat };
      } catch (error) { fs.closeSync(fd); throw error; }
    });
    this.mediaRunning++;
    let temporary: string | undefined;
    try {
      temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), "xinying-ai-media-"));
      await fs.promises.chmod(temporary, 0o700);
      const snapshot = path.join(temporary, `input${path.extname(candidate).toLowerCase()}`);
      let copied = 0; const hash = createHash("sha256");
      await pipeline(fs.createReadStream("", { fd: source.fd, autoClose: false, start: 0, end: source.stat.size - 1 }),
        new Transform({ transform(chunk: Buffer, _encoding, callback) { copied += chunk.length; hash.update(chunk); callback(copied > AI_MEDIA_MAX_BYTES ? new Error("媒体超过安全上限") : null, chunk); } }),
        fs.createWriteStream(snapshot, { flags: "wx", mode: 0o600 }), { signal });
      const after = fs.fstatSync(source.fd);
      const sameSource = (stat: fs.Stats) => stat.dev === source.stat.dev && stat.ino === source.stat.ino && stat.size === source.stat.size && stat.mtimeMs === source.stat.mtimeMs && stat.ctimeMs === source.stat.ctimeMs;
      if (copied !== source.stat.size || !sameSource(after)) throw new Error("媒体在读取期间发生变化，请重试");
      const assertSource = (file: string) => {
        throwIfAiAborted(signal);
        if (file !== source.path || !sameSource(fs.statSync(file)) || !sameSource(fs.fstatSync(source.fd))) throw new Error("媒体路径或内容在分析期间发生变化，请重新读取；未返回旧画面");
      };
      this.access(conversationId, candidate, operation, cloud, false, assertSource);
      const result = await action(snapshot, copied, { sha256: hash.digest("hex"),
        assertAccess: () => this.access(conversationId, candidate, operation, cloud, false, assertSource) });
      return this.access(conversationId, candidate, operation, cloud, false, file => {
        assertSource(file);
        return { ...result, path: file };
      });
    } catch (error) { this.log(conversationId, source.path, operation, false); throw error; }
    finally {
      fs.closeSync(source.fd); this.mediaRunning--;
      if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-ai-media-")) await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
    }
  }
  createText(conversationId: string, candidate: string, text: string, cloud = false): { path: string } {
    if (Buffer.byteLength(text, "utf8") > 1024 * 1024) throw new Error("单次保存文本不能超过 1 MB");
    return this.access(conversationId, candidate, "create", cloud, true, file => {
      fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 }); return { path: file };
    });
  }
  editText(conversationId: string, input: { path: string; text: string; expectedVersion: string }, cloud = false, signal?: AbortSignal, assertCurrent?: () => void): Promise<AiTextChangeResult> {
    return this.replaceText(conversationId, input.path, input.text, input.expectedVersion, "edit", cloud, signal, assertCurrent);
  }
  textBackups(conversationId: string, candidate: string, cloud = false): AiTextBackup[] {
    return this.access(conversationId, candidate, "text-backups", cloud, false, file => this.database.db.prepare(
      "SELECT id, path, size, created_at AS createdAt FROM ai_text_backups WHERE conversation_id = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT 30",
    ).all(conversationId, file) as AiTextBackup[], true);
  }
  restoreTextBackup(conversationId: string, backupId: string, expectedVersion: string, cloud = false, signal?: AbortSignal, assertCurrent?: () => void): Promise<AiTextChangeResult> {
    if (!/^[a-f0-9-]{36}$/i.test(backupId)) return Promise.reject(new Error("文件副本编号无效"));
    const row = this.database.db.prepare("SELECT path, content_sha256 AS hash FROM ai_text_backups WHERE id = ? AND conversation_id = ?").get(backupId, conversationId) as { path: string; hash: string } | undefined;
    if (!row) return Promise.reject(new Error("未找到此对话的文件副本"));
    // Authorize the original target before reading any private backup bytes.
    let text: string;
    try {
      text = this.access(conversationId, row.path, "text-backup-read", cloud, true, () => {
        throwIfAiAborted(signal); assertCurrent?.();
        const snapshot = readTextSnapshot(path.join(this.textBackupRoot(), `${backupId}.txt`));
        if (createHash("sha256").update(snapshot.bytes).digest("hex") !== row.hash) throw new Error("历史副本内容已变化，不能用于恢复");
        return snapshot.text;
      });
    } catch (error) { return Promise.reject(error); }
    return this.replaceText(conversationId, row.path, text, expectedVersion, "restore", cloud, signal, assertCurrent);
  }
  private replaceText(conversationId: string, candidate: string, text: string, expectedVersion: string, kind: "edit" | "restore", cloud: boolean, signal?: AbortSignal, assertCurrent?: () => void): Promise<AiTextChangeResult> {
    return this.operation(conversationId, signal, async active => {
      if (this.textChanges.has(conversationId)) throw new Error("此对话已有文件修改待确认，请先完成或取消");
      if (Buffer.byteLength(text, "utf8") > TEXT_MAX_BYTES || text.includes("\0") || Buffer.from(text, "utf8").toString("utf8") !== text) throw new Error("修改内容必须是不超过 1 MB 的有效 UTF-8 文本");
      if (!/^[a-f0-9]{64}$/.test(expectedVersion) && !(kind === "restore" && expectedVersion === "missing")) throw new Error("请先重新读取文件，使用返回的 version 修改，不能猜测文件版本");
      this.textChanges.add(conversationId);
      let target = candidate;
      const label = kind === "edit" ? "text-edit" : "text-restore";
      try {
        const snapshot = this.access(conversationId, candidate, `${label}-prepare`, cloud, true, file => {
          throwIfAiAborted(active); assertCurrent?.(); target = file;
          const before = fs.existsSync(file) ? readTextSnapshot(file) : null;
          if ((before?.version ?? "missing") !== expectedVersion) throw new Error("文件已变化，请重新读取并合并修改；未覆盖原文件");
          return before;
        });
        if (snapshot?.text === text) return { path: target, version: snapshot.version, backupId: null, changed: false };
        const confirm = this.textConfirmation;
        if (!confirm) throw new Error("文件修改需要心影Pro主窗口的原生确认，当前不可用");
        let unwatch = () => {};
        let approved: boolean;
        try {
          const cancelled = new Promise<boolean>((_resolve, reject) => { unwatch = watchAiAbort(active, reject); });
          approved = await Promise.race([confirm({ kind, path: target, beforeCharacters: snapshot?.text.length ?? 0, afterCharacters: text.length,
            beforePreview: (snapshot?.text ?? "（文件不存在，将恢复新文件）").slice(0, 400), afterPreview: text.slice(0, 400) }, active), cancelled]);
        } finally { unwatch(); }
        throwIfAiAborted(active); assertCurrent?.();
        if (!approved) throw new Error("已取消文件修改，原文件未改变");
        if (this.textConfirmation !== confirm) throw new Error("原生确认窗口已变化，请重新操作");
        return this.access(conversationId, candidate, label, cloud, true, file => {
          throwIfAiAborted(active); assertCurrent?.();
          if (file !== target) throw new Error("目标实际路径已变化，请重新读取");
          const current = fs.existsSync(file) ? readTextSnapshot(file) : null;
          if ((current?.version ?? "missing") !== expectedVersion) throw new Error("确认期间文件已变化，请重新读取并合并修改；未覆盖原文件");
          // All remaining work is synchronous: no dialog/network wait can lend
          // the approved write to a later turn, revoked grant or different file.
          const backupId = current ? this.saveTextBackup(conversationId, file, current.bytes) : null;
          const temporary = path.join(path.dirname(file), `.xinying-edit-${randomUUID()}.tmp`);
          let created = false;
          try {
            const fd = fs.openSync(temporary, "wx", current?.mode ?? 0o600); created = true;
            try { fs.fchmodSync(fd, current?.mode ?? 0o600); fs.writeFileSync(fd, text, "utf8"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
            const last = fs.existsSync(file) ? readTextSnapshot(file) : null;
            if ((last?.version ?? "missing") !== expectedVersion) throw new Error("保存前文件再次发生变化，未覆盖原文件；历史副本已保留");
            fs.renameSync(temporary, file); created = false;
            this.clearDocumentCache(conversationId);
            return { path: file, version: readTextSnapshot(file).version, backupId, changed: true };
          } finally { if (created) fs.unlinkSync(temporary); }
        });
      } catch (error) { this.log(conversationId, target, label, false); throw error; }
      finally { this.textChanges.delete(conversationId); }
    });
  }
  private textBackupRoot(): string {
    if (!this.database.db.name || this.database.db.name === ":memory:") throw new Error("当前数据库不支持持久文件副本，拒绝覆盖原文件");
    const root = path.join(fs.realpathSync(path.dirname(this.database.db.name)), "ai-file-history");
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    if (fs.lstatSync(root).isSymbolicLink() || fs.realpathSync(root) !== root) throw new Error("文件历史目录不是独立的安全目录，拒绝修改");
    return root;
  }
  private saveTextBackup(conversationId: string, file: string, bytes: Buffer): string {
    const id = randomUUID(); const destination = path.join(this.textBackupRoot(), `${id}.txt`);
    const descriptor = fs.openSync(destination, "wx", 0o600);
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    // Bytes stay in private files, not a potentially huge SQLite blob.
    this.database.db.prepare("INSERT INTO ai_text_backups (id, conversation_id, path, content_sha256, size, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, conversationId, file, createHash("sha256").update(bytes).digest("hex"), bytes.length, new Date().toISOString());
    return id;
  }
  searchContentPage(conversationId: string, input: AiContentSearchInput, cloud = false, signal?: AbortSignal): Promise<AiContentSearchPage> {
    return this.operation(conversationId, signal, async active => {
      const reader = new AiDirectoryReadSession();
      try { return await this.contentSearch.page(conversationId, input, cloud, active, {
      grantKey: () => this.access(conversationId, undefined, "content-search-permission", cloud, false, () => JSON.stringify(this.store.getConversation(conversationId).workspace)),
      directory: candidate => this.access(conversationId, candidate, "content-search-directory", cloud, false, file => {
        const stat = fs.statSync(file); if (!stat.isDirectory()) throw Error("请选择文件夹作为搜索范围");
        return { path: file, stamp: `${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}` };
      }),
      page: (candidate, cursor) => this.page(conversationId, candidate, cloud, cursor, reader),
      file: entry => {
        try { return this.access(conversationId, entry.path, "content-search-file", cloud, false, (file, requested) => {
          const stat = fs.lstatSync(requested);
          if (stat.isSymbolicLink() || !stat.isFile() || file !== entry.path) return null;
          return { name: entry.name, path: file, directory: false, size: stat.size, stamp: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` };
        }); } catch (error) {
          if (["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
          throw error;
        }
      },
      read: entry => this.access(conversationId, entry.path, "content-search-read", cloud, false, file => {
        const snapshot = readTextSnapshot(file); return { path: file, text: snapshot.text, version: snapshot.version, stamp: snapshot.stamp, size: snapshot.bytes.length };
      }),
      }); } finally { reader.close(); }
    });
  }
  /** Legacy bounded first-request contract, retained for existing local callers. */
  searchContent(conversationId: string, query: string, cloud = false, signal?: AbortSignal): Promise<AiContentSearch> {
    return this.operation(conversationId, signal, async active => {
      if (!query.trim() || query.length > 120) throw new Error("请输入 1 至 120 字的文本搜索词（按原文匹配，不执行正则或命令）");
      const root = this.access(conversationId, undefined, "content-search-start", cloud, false, file => file);
      const queue: Array<{ path: string; cursor?: string }> = [{ path: root }];
      const result: AiContentSearch = { matches: [], scannedFiles: 0, skippedFiles: 0, truncated: false };
      let visited = 0; let bytes = 0; const needle = query.toLocaleLowerCase();
      search: while (queue.length) {
        throwIfAiAborted(active);
        const directory = queue.shift()!; const page = this.page(conversationId, directory.path, cloud, directory.cursor);
        if (page.nextCursor) queue.unshift({ path: directory.path, cursor: page.nextCursor });
        for (const entry of page.entries) {
          throwIfAiAborted(active);
          if (++visited > 5000 || result.matches.length >= 100) { result.truncated = true; break search; }
          if (visited % 20 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); throwIfAiAborted(active); }
          if (entry.directory) { queue.push({ path: entry.path }); continue; }
          if (!SEARCH_TEXT_EXTENSIONS.has(path.extname(entry.path).toLowerCase()) || entry.size > TEXT_MAX_BYTES) { result.skippedFiles++; continue; }
          if (bytes + entry.size > 16 * TEXT_MAX_BYTES) { result.truncated = true; break search; }
          let content: AiFileText;
          try { content = this.read(conversationId, entry.path, cloud); }
          catch { throwIfAiAborted(active); result.skippedFiles++; continue; }
          result.scannedFiles++; bytes += Buffer.byteLength(content.text, "utf8");
          if (bytes > 16 * TEXT_MAX_BYTES) { result.truncated = true; break search; }
          const lines = content.text.split(/\r\n|\n|\r/);
          for (let index = 0; index < lines.length; index++) {
            const match = lines[index].toLocaleLowerCase().indexOf(needle);
            if (match < 0) continue;
            const start = Math.max(0, match - 80); const end = Math.min(lines[index].length, match + needle.length + 120);
            result.matches.push({ path: content.path, line: index + 1, preview: `${start ? "…" : ""}${lines[index].slice(start, end)}${end < lines[index].length ? "…" : ""}` });
            if (result.matches.length >= 100) { result.truncated = true; break search; }
          }
        }
      }
      return this.access(conversationId, root, "content-search", cloud, false, () => { throwIfAiAborted(active); return result; });
    });
  }
  /** Authorize before the core validator reads/hashes/imports a plan's media. */
  generationSource(conversationId: string, candidate: string, cloud = false): { path: string; stamp: string } {
    return this.access(conversationId, candidate, "generation-plan-source", cloud, false, file => {
      const stat = fs.statSync(file);
      if (!stat.isFile() || !stat.size || stat.size > AI_MEDIA_MAX_BYTES) throw new Error("方案素材必须是非空普通文件，且不超过512MB");
      return { path: file, stamp: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` };
    });
  }
  /** Track the whole human preview, including post-decode version checks, so
   * shutdown/revocation waits for its final reads before SQLite can close. */
  previewGenerationSource<T>(conversationId: string, source: { path: string; stamp: string }, action: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.operation(conversationId, signal, async active => {
      const check = () => {
        throwIfAiAborted(active);
        const actual = this.generationSource(conversationId, source.path);
        if (actual.path !== source.path || actual.stamp !== source.stamp) throw Error("源素材已变化，请重新保存方案后再预览，未显示同名新文件");
      };
      check(); const value = await action(active); check(); return value;
    });
  }
  search(conversationId: string, query: string, cloud = false): { files: AiFileEntry[]; truncated: boolean } {
    if (!query.trim() || query.length > 120) throw new Error("请输入 1 至 120 字的文件名搜索词");
    const root = this.store.getConversation(conversationId).workspace?.root;
    if (!root) throw new Error("尚未选择工作区");
    const queue: Array<{ path: string; cursor?: string }> = [{ path: root }]; const files: AiFileEntry[] = []; let visited = 0; let truncated = false;
    while (queue.length && visited < 5000 && files.length < 100) {
      const directory = queue.shift()!;
      const page = this.page(conversationId, directory.path, cloud, directory.cursor);
      if (page.nextCursor) queue.unshift({ path: directory.path, cursor: page.nextCursor });
      for (let index = 0; index < page.entries.length; index++) {
        const entry = page.entries[index];
        visited++;
        if (entry.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) files.push(entry);
        if (entry.directory) { if (queue.length < 500) queue.push({ path: entry.path }); else truncated = true; }
        if (visited >= 5000 || files.length >= 100) { truncated ||= index < page.entries.length - 1; break; }
      }
    }
    return { files, truncated: truncated || queue.length > 0 };
  }
  searchPage(conversationId: string, input: AiFileSearchInput, cloud = false, signal?: AbortSignal): Promise<AiFileSearchPage> {
    return this.operation(conversationId, signal, async active => {
      const reader = new AiDirectoryReadSession();
      try { return await this.fileSearch.page(conversationId, input, cloud, active, {
      // Keep every live grant/path/stat check and its individual audit row, but
      // commit one synchronous checkpoint together rather than per path.
      // Catch inside so refusal evidence commits too; rethrow outside. Never
      // hold the SQLite transaction across directory batches or async yields.
      checkpoint: check => {
        const outcome = this.database.db.transaction(() => {
          try { check(); return { ok: true as const }; }
          catch (error) { return { ok: false as const, error }; }
        })();
        if (!outcome.ok) throw outcome.error;
      },
      grantKey: () => this.access(conversationId, undefined, "file-search-permission", cloud, false, () => JSON.stringify(this.store.getConversation(conversationId).workspace)),
      directory: candidate => this.access(conversationId, candidate, "file-search-directory", cloud, false, file => {
        const stat = fs.statSync(file); if (!stat.isDirectory()) throw Error("请选择文件夹作为搜索范围");
        return { path: file, stamp: `${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}` };
      }),
      page: (candidate, cursor) => this.page(conversationId, candidate, cloud, cursor, reader),
      entry: entry => {
        try {
          return this.access(conversationId, entry.path, "file-search-entry", cloud, false, (file, requested) => {
            const stat = fs.lstatSync(requested);
            if (stat.isSymbolicLink() || file !== entry.path || (!stat.isFile() && !stat.isDirectory())) return null;
            return { name: entry.name, path: file, directory: stat.isDirectory(), size: stat.isFile() ? stat.size : 0 };
          });
        } catch (error) {
          if (["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
          throw error;
        }
      },
      }); } finally { reader.close(); }
    });
  }
  audit(conversationId: string): AiFileAccess[] {
    return this.database.db.prepare("SELECT path, operation, timestamp, allowed FROM ai_file_access WHERE conversation_id = ? ORDER BY timestamp DESC, rowid DESC LIMIT 100").all(conversationId)
      .map(row => ({ ...(row as Omit<AiFileAccess, "allowed">), allowed: Boolean((row as { allowed: number }).allowed) }));
  }
  private access<T>(conversationId: string, candidate: string | undefined, operation: string, cloud: boolean, write: boolean, action: (file: string, requested: string) => T, allowMissing = false): T {
    const grant = this.store.getConversation(conversationId).workspace;
    let file = candidate ?? grant?.root ?? "";
    try {
      if (!grant) throw new Error("请先选择并授权本地工作区");
      if (cloud && !grant.cloudAnalysis) throw new Error("工作区尚未允许发送内容给云端模型分析");
      if (write && grant.mode === "read-only") throw new Error("当前工作区为只读，不能保存或修改文件");
      const resolved = path.resolve(grant.root, file);
      if (isSensitiveAiPath(resolved)) throw new Error("默认禁止访问密钥、凭据及浏览器数据");
      // Windows' JS realpath walks every ancestor on each checkpoint. Ask the
      // OS for the canonical path directly, still on EVERY access (no cache).
      // Keep native failures; never fall back after a denial. Other platforms
      // retain their existing resolution behavior. All checks below are shared.
      const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
      file = (write || allowMissing) && !fs.existsSync(resolved) ? path.join(realpath(path.dirname(resolved)), path.basename(resolved)) : realpath(resolved);
      if (isSensitiveAiPath(file)) throw new Error("目标实际位置属于敏感目录");
      if (this.database.db.name && this.database.db.name !== ":memory:") {
        const databaseFile = path.resolve(this.database.db.name);
        if ([databaseFile, `${databaseFile}-wal`, `${databaseFile}-shm`, `${databaseFile}-journal`].some(privateFile => path.relative(privateFile, file) === "")) throw new Error("不能通过文件工具读取、移动或删除 Pro 正在使用的私有数据库");
      }
      if (grant.mode !== "full-access" && !inside(grant.root, file)) throw new Error("文件超出授权工作区（含符号链接跳转）");
      if (operation === "folder-root") {
        const protectedRoots = [path.parse(file).root, grant.root, os.homedir(), os.tmpdir(), path.dirname(process.execPath),
          process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.APPDATA, process.env.LOCALAPPDATA,
          ...(process.platform === "win32" ? [] : ["/System", "/Library", "/Applications", "/usr", "/etc", "/var", "/bin", "/sbin"])];
        if (protectedRoots.some(protectedRoot => protectedRoot && inside(file, path.resolve(protectedRoot)))) throw new Error("不能整体整理工作区根目录、磁盘根目录、用户目录或系统／应用数据目录及其上级；请选择具体素材子文件夹");
        if (this.database.db.name && this.database.db.name !== ":memory:" && inside(file, path.resolve(this.database.db.name))) throw new Error("不能整理包含 Pro 私有数据库的目录");
      }
      const result = action(file, resolved); this.log(conversationId, file, operation, true); return result;
    } catch (error) { this.log(conversationId, file, operation, false); throw error; }
  }
  private log(conversationId: string, file: string, operation: string, allowed: boolean): void {
    this.database.db.prepare("INSERT INTO ai_file_access (id, conversation_id, path, operation, timestamp, allowed) VALUES (?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), conversationId, file.slice(0, 2048), operation, new Date().toISOString(), Number(allowed));
  }
}
