import fs from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { XinyingService } from "../../core/service";
import type { PlatformResult } from "../../shared/contracts";
import type { AiProjectMediaEntry, AiProjectMediaKind, AiProjectMediaPage } from "../../shared/ai-contracts";
import { canonicalPlatformOutputUrl, isPlatformPreviewOutputUrl, usesOfficialOriginal } from "../../shared/platform-results";
import { AiStore } from "./store";
import { AiWorkspaceService, isSensitiveAiPath } from "./workspace";
import { AI_AV_EXTENSIONS, AI_IMAGE_EXTENSIONS, AI_IMAGE_MAX_BYTES, AI_MEDIA_MAX_BYTES } from "./media";
import { AI_ATTACHMENT_LIMIT } from "./attachments";
import { throwIfAiAborted } from "./cancellation";
import { aiResultOriginalUrl, downloadAiResultOriginal } from "./result-original";
import { aiProjectMediaSelectionSchema, aiProjectResultDownloadSchema } from "./project-media-schema";

export { aiProjectMediaSelectionSchema, aiProjectResultDownloadSchema } from "./project-media-schema";
type Selection = z.infer<typeof aiProjectMediaSelectionSchema>[number];
export interface AiProjectMediaSummary {
  projectId: string; projectName: string; action: "copy" | "download";
  items: Array<{ name: string; mediaKind: "image" | "video" | "audio"; size: number | null }>;
}
interface OperationOptions { forModel?: boolean; onPublished?(file: string): void }
type Choose = (root: string, summary: AiProjectMediaSummary) => Promise<string | null>;
type Source = AiProjectMediaEntry & { path: string; stamp: string };
const inside = (root: string, file: string) => { const relative = path.relative(root, file); return !relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
const stamp = (stat: fs.Stats) => `${stat.dev}:${stat.ino}:${stat.mode}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
const sameEntry = (a: fs.Stats, b: fs.Stats) => a.dev === b.dev && a.ino === b.ino;
const VIDEO = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv"]);

/** Explicitly selected existing media → ordinary authorized workspace copies.
 * Listing/copying never downloads; the separate explicit download action never
 * calls a model, grants access to private directories, or
 * turns a result/attachment ID into a platform material identity. */
export class AiProjectMediaService {
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService, private readonly core: XinyingService,
    private readonly generatedScope?: { conversationId: string; projectId: string }) {}
  /** Trusted chat import only: caller must revalidate ownership of this exact
   * generated result. Does not change the conversation's active project. */
  forGeneratedResult(conversationId: string, resultId: string, assertOwned: () => void): AiProjectMediaService {
    assertOwned();
    return new AiProjectMediaService(this.store, this.workspace, this.core, { conversationId, projectId: this.core.getResult(resultId).projectId });
  }
  private project(conversationId: string) {
    const conversation = this.store.getConversation(conversationId);
    if (this.generatedScope && this.generatedScope.conversationId !== conversationId) throw Error("生成素材不属于此对话");
    const id = this.generatedScope?.projectId ?? conversation.projectId;
    if (!id) throw Error("请先为此 AI 对话选择本地项目，再引用工作台素材或已有结果");
    return this.core.getProject(id);
  }
  private entries(conversationId: string, kind: AiProjectMediaKind): Array<AiProjectMediaEntry & { sourcePath: string | null }> {
    const project = this.project(conversationId);
    if (kind === "workbench") return this.core.listReferences(project.id).map(item => ({ kind, id: item.id, name: item.name,
      mediaKind: item.mimeType.startsWith("video/") ? "video" : item.mimeType.startsWith("audio/") ? "audio" : "image",
      size: null, token: null, issue: null, createdAt: item.createdAt, sourcePath: item.filePath }));
    return this.core.listResults(project.id).map(item => this.resultEntry(item));
  }
  private resultEntry(item: PlatformResult): AiProjectMediaEntry & { sourcePath: string | null } {
    return { kind: "result", id: item.id, name: item.name, mediaKind: item.mediaKind, size: null, token: null, createdAt: item.createdAt, sourcePath: item.outputPath,
      issue: !usesOfficialOriginal(item) && isPlatformPreviewOutputUrl(item.outputUrl) ? "当前是预览版本，请先在结果库下载原件" : !item.outputPath ? "尚无本机原件，请先在结果库下载" : null };
  }
  private remote(conversationId: string, id: string) {
    const project = this.project(conversationId), result = this.core.getResult(id);
    if (!result.available || result.projectId !== project.id) throw Error("所选结果已不在此项目中，请刷新本机列表");
    const canonical = usesOfficialOriginal(result) ? result.outputUrl : canonicalPlatformOutputUrl(result.outputUrl);
    if (!canonical) throw Error("此结果没有原件地址，请先在结果库同步");
    const url = aiResultOriginalUrl(canonical, usesOfficialOriginal(result)).href;
    const token = createHash("sha256").update(JSON.stringify([project.id, result.id, result.platformProjectId, result.platformTaskId,
      result.jobId, result.source, result.name, result.mediaKind, result.outputUrl, result.outputPath, result.officialMaterial])).digest("hex");
    return { result, url, token };
  }
  /** Host chat result import only, after exact submission ownership checks. */
  resultReference(conversationId: string, id: string) {
    const remote = this.remote(conversationId, id);
    let local: Selection | null = null;
    try {
      const source = this.source(conversationId, this.resultEntry(remote.result));
      local = { kind: "result", id, token: source.token! };
    } catch { /* Missing/unavailable local original: use verified remote original. */ }
    return { local, remote: { id, token: remote.token } };
  }
  private source(conversationId: string, entry: ReturnType<AiProjectMediaService["entries"]>[number]): Source {
    if (entry.issue || !entry.sourcePath) throw Error(entry.issue ?? "没有可引用的本机文件");
    const file = path.resolve(entry.sourcePath), managed = entry.kind === "workbench" ? this.core.paths.assetsDir : this.core.paths.outputsDir;
    if (!path.isAbsolute(entry.sourcePath) || isSensitiveAiPath(file)) throw Error("素材位置无效或属于敏感目录");
    if (fs.realpathSync(file) !== file || fs.lstatSync(file).isSymbolicLink()) throw Error("素材位置已变化或包含链接，请重新导入原件");
    if (inside(this.core.paths.dataDir, file) && !inside(managed, file)) throw Error("不能通过项目素材入口访问其他 Pro 私有资料");
    // Exported results outside Pro's narrowly scoped media directories must
    // obey the ordinary workspace grant, even for a local copy.
    if (!inside(managed, file)) this.workspace.fileInfo(conversationId, file);
    const stat = fs.statSync(file), extension = path.extname(file).toLowerCase();
    const valid = entry.mediaKind === "image" ? AI_IMAGE_EXTENSIONS.has(extension) : entry.mediaKind === "video" ? VIDEO.has(extension) : AI_AV_EXTENSIONS.has(extension) && !VIDEO.has(extension);
    if (!stat.isFile() || !valid) throw Error("原件不是受支持的普通图片、视频或音频文件");
    if (stat.size <= 0 || stat.size > (entry.mediaKind === "image" ? AI_IMAGE_MAX_BYTES : AI_MEDIA_MAX_BYTES)) throw Error(entry.mediaKind === "image" ? "图片原件需大于0且不超过64MB" : "音视频原件需大于0且不超过512MB");
    const version = stamp(stat), project = this.project(conversationId);
    const token = createHash("sha256").update(JSON.stringify([project.id, entry.kind, entry.id, file, version])).digest("hex");
    return { kind: entry.kind, id: entry.id, name: entry.name, mediaKind: entry.mediaKind, createdAt: entry.createdAt,
      path: file, stamp: version, size: stat.size, token, issue: null };
  }
  list(conversationId: string, kind: AiProjectMediaKind, query = "", page = 1): AiProjectMediaPage {
    z.enum(["workbench", "result"]).parse(kind); z.string().max(120).parse(query); z.number().int().min(1).max(100_000).parse(page);
    const project = this.project(conversationId), needle = query.trim().toLocaleLowerCase();
    const matches = this.entries(conversationId, kind).filter(item => !needle || item.name.toLocaleLowerCase().includes(needle));
    const offset = (page - 1) * 24;
    const items = matches.slice(offset, offset + 24).map(entry => {
      try { const { path: _path, stamp: _stamp, ...item } = this.source(conversationId, entry); return item; }
      catch {
        const { sourcePath: _sourcePath, ...item } = entry; let downloadToken: string | null = null;
        if (entry.kind === "result") { try { downloadToken = this.remote(conversationId, entry.id).token; } catch { /* No supported original URL; no network discovery. */ } }
        return { ...item, downloadToken, issue: downloadToken ? `${entry.issue?.includes("预览版本") ? "当前是预览版本；" : ""}可直接下载原件并引用，不使用本机预览` : entry.issue ?? "本机原件不可用或不在允许的素材位置，请检查文件和工作区权限" };
      }
    });
    return { projectId: project.id, projectName: project.name, items, total: matches.length, nextPage: offset + 24 < matches.length ? page + 1 : null };
  }
  async download(conversationId: string, raw: unknown, choose: Choose, signal: AbortSignal, assertWindow: () => void, options: OperationOptions = {}): Promise<string[] | null> {
    const selection = aiProjectResultDownloadSchema.parse(raw), project = this.project(conversationId);
    const conversation = this.store.getConversation(conversationId), grant = conversation.workspace;
    if (!grant || grant.mode === "read-only") throw Error("请先在“文件”中选择工作区并开启项目读写权限；不会自动扩大权限");
    if (options.forModel) this.workspace.fileInfo(conversationId, grant.root, true);
    if (!options.forModel && (conversation.draftAttachments?.length ?? 0) >= AI_ATTACHMENT_LIMIT) throw Error("每条消息最多50个附件，请先移除部分附件");
    const snapshot = JSON.stringify(grant);
    const check = () => {
      throwIfAiAborted(signal); assertWindow();
      const current = this.store.getConversation(conversationId);
      if (current.projectId !== conversation.projectId || JSON.stringify(current.workspace) !== snapshot) throw Error("下载期间项目或工作区权限已变化，未继续引用");
      const remote = this.remote(conversationId, selection.id);
      if (remote.token !== selection.token) throw Error("所选结果或原件地址已变化，请刷新本机列表后重新选择");
      return remote;
    };
    const source = check(), destination = await choose(grant.root, { projectId: project.id, projectName: project.name, action: "download",
      items: [{ name: source.result.name, mediaKind: source.result.mediaKind, size: null }] }); check(); if (!destination) return null;
    if (!path.isAbsolute(destination) || !fs.statSync(destination).isDirectory()) throw Error("请选择现有的授权工作区文件夹");
    if (inside(this.core.paths.dataDir, fs.realpathSync(destination))) throw Error("请选择普通创作目录，不能将原件下载到 Pro 私有资料目录");
    // Authorize an ordinary destination anchor, not the protected internal
    // temporary name (those must remain unreadable through general AI tools).
    const anchor = path.join(destination, `结果原件-${randomUUID()}`);
    let complete = false;
    try {
      return await this.workspace.attachmentExportOperation(conversationId, anchor, async (approved, active, assertDestination) => {
        const file = path.join(path.dirname(approved), `.xinying-file-result-${randomUUID()}`);
        let output: FileHandle | undefined, owned: fs.Stats | undefined, published: string | undefined;
        const assertAccess = () => { check(); throwIfAiAborted(active); assertDestination(); };
        try {
          assertAccess(); output = await fs.promises.open(file, "wx", 0o600); owned = await output.stat();
          const downloaded = await downloadAiResultOriginal(source.url, source.result.mediaKind, output, active, assertAccess,
            { verifiedOfficialOriginal: usesOfficialOriginal(source.result) });
          assertAccess();
          if (!sameEntry(fs.lstatSync(file), owned) || (await output.stat()).size !== downloaded.bytes) throw Error("下载临时副本身份或大小已变化");
          await output.close(); output = undefined;
          const stem = path.basename(source.result.name, path.extname(source.result.name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").slice(0, 72) || "结果原件";
          const target = path.join(path.dirname(file), `${stem}-${randomUUID().slice(0, 8)}${downloaded.extension}`);
          // Validate the actual publication path before linking. This is an
          // ordinary workspace file, never a write into private result caches.
          return await this.workspace.attachmentExportOperation(conversationId, target, async (destinationFile, nested, assertTarget) => {
            assertAccess(); throwIfAiAborted(nested); assertTarget();
            await fs.promises.link(file, destinationFile); published = destinationFile;
            assertAccess(); throwIfAiAborted(nested); assertTarget();
            if (!sameEntry(fs.lstatSync(destinationFile), owned!)) throw Error("下载副本位置已变化");
            complete = true; options.onPublished?.(destinationFile); return [destinationFile];
          }, active);
        } finally {
          await output?.close();
          if (owned) {
            if (published && !complete) { try { if (sameEntry(fs.lstatSync(published), owned)) fs.unlinkSync(published); } catch { /* Only remove our uncompleted exclusive entry. */ } }
            try { if (sameEntry(fs.lstatSync(file), owned)) fs.unlinkSync(file); } catch { /* Never remove replaced entries. */ }
          }
        }
      }, signal);
    } catch (error) {
      throw Error(`${error instanceof Error ? error.message : "原件下载失败"}。未添加对话附件；${complete ? "已完成的原件副本保留在所选目录，请核对" : "没有完成的原件副本"}。不会自动重试或生成。`);
    }
  }
  async copy(conversationId: string, raw: unknown, choose: Choose, signal: AbortSignal, assertWindow: () => void, options: OperationOptions = {}): Promise<string[] | null> {
    const selected = aiProjectMediaSelectionSchema.parse(raw), project = this.project(conversationId);
    const conversation = this.store.getConversation(conversationId), grant = conversation.workspace;
    if (!grant || grant.mode === "read-only") throw Error("请先在“文件”中选择工作区并开启项目读写权限；不会自动扩大权限");
    if (options.forModel) this.workspace.fileInfo(conversationId, grant.root, true);
    if (!options.forModel && (conversation.draftAttachments?.length ?? 0) + selected.length > AI_ATTACHMENT_LIMIT) throw Error("引用后将超过每条消息50个附件，请先移除部分附件");
    if (new Set(selected.map(item => `${item.kind}:${item.id}`)).size !== selected.length) throw Error("所选素材重复，请重新选择");
    const snapshot = JSON.stringify(grant);
    const check = () => {
      throwIfAiAborted(signal); assertWindow();
      const current = this.store.getConversation(conversationId);
      if (current.projectId !== conversation.projectId || JSON.stringify(current.workspace) !== snapshot) throw Error("引用期间项目或工作区权限已变化，未继续引用");
    };
    const resolve = (item: Selection) => {
      check();
      // Recheck a selected result directly; do not repeatedly hydrate the
      // entire result library for every copy or source-version assertion.
      const result = item.kind === "result" ? this.core.getResult(item.id) : null;
      const entry = result ? result.available && result.projectId === project.id ? this.resultEntry(result) : undefined
        : this.entries(conversationId, item.kind).find(candidate => candidate.id === item.id);
      if (!entry) throw Error("所选素材已不在此项目中，请刷新本机列表");
      const source = this.source(conversationId, entry);
      if (source.token !== item.token) throw Error("所选原件已变化，请刷新本机列表并重新选择");
      return source;
    };
    const sources = selected.map(resolve);
    if (sources.reduce((sum, item) => sum + item.size!, 0) > 1024 * 1024 * 1024) throw Error("本次引用原件总量超过1GB，请分批引用");
    const destination = await choose(grant.root, { projectId: project.id, projectName: project.name, action: "copy",
      items: sources.map(({ name, mediaKind, size }) => ({ name, mediaKind, size })) }); check(); if (!destination) return null;
    if (!path.isAbsolute(destination) || !fs.statSync(destination).isDirectory()) throw Error("请选择现有的授权工作区文件夹");
    if (inside(this.core.paths.dataDir, fs.realpathSync(destination))) throw Error("请选择普通创作目录，不能将素材复制到 Pro 私有资料目录");
    const copies: string[] = [];
    try {
      for (let index = 0; index < selected.length; index++) {
        const source = resolve(selected[index]);
        const extension = path.extname(source.path).toLowerCase();
        const stem = path.basename(source.name, path.extname(source.name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").slice(0, 72) || "素材";
        const target = path.join(destination, `${stem}-${randomUUID().slice(0, 8)}${extension}`);
        const copied = await this.workspace.attachmentExportOperation(conversationId, target, async (file, active, assertDestination) => {
          let input: FileHandle | undefined, output: FileHandle | undefined, owned: fs.Stats | undefined;
          let published = false, complete = false;
          const temporary = path.join(path.dirname(file), `.xinying-file-project-${randomUUID()}`);
          const assertAccess = () => { check(); throwIfAiAborted(active); assertDestination(); };
          try {
            assertAccess(); input = await fs.promises.open(source.path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
            if (stamp(await input.stat()) !== source.stamp) throw Error("复制前原件已变化");
            output = await fs.promises.open(temporary, "wx", 0o600); owned = await output.stat();
            const buffer = Buffer.alloc(256 * 1024); let bytes = 0;
            while (true) {
              check(); throwIfAiAborted(active); const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, source.size! - bytes + 1), null);
              if (!bytesRead) break;
              bytes += bytesRead; if (bytes > source.size!) throw Error("复制期间原件大小已变化");
              let offset = 0;
              while (offset < bytesRead) { const written = await output.write(buffer, offset, bytesRead - offset, null); if (!written.bytesWritten) throw Error("素材副本未完整写入"); offset += written.bytesWritten; }
            }
            if (bytes !== source.size || stamp(await input.stat()) !== source.stamp || resolve(selected[index]).token !== source.token) throw Error("复制期间原件已变化");
            await output.sync();
            if (!sameEntry(fs.lstatSync(temporary), owned) || (await output.stat()).size !== bytes) throw Error("素材临时副本身份或大小已变化");
            await output.close(); output = undefined; assertAccess(); resolve(selected[index]);
            await fs.promises.link(temporary, file); published = true; assertAccess(); resolve(selected[index]);
            if (!sameEntry(fs.lstatSync(file), owned)) throw Error("素材副本位置已变化");
            complete = true; return file;
          } finally {
            await input?.close(); await output?.close();
            if (owned) {
              if (published && !complete) { try { if (sameEntry(fs.lstatSync(file), owned)) fs.unlinkSync(file); } catch { /* Never remove another entry. */ } }
              try { if (sameEntry(fs.lstatSync(temporary), owned)) fs.unlinkSync(temporary); } catch { /* Only our exclusive temporary. */ }
            }
          }
        }, signal);
        copies.push(copied); options.onPublished?.(copied);
      }
      check(); selected.forEach(resolve); return copies;
    } catch (error) {
      throw Error(`${error instanceof Error ? error.message : "引用失败"}。未添加对话附件；${copies.length ? `已完成的${copies.length}个本机副本保留在所选目录，请核对后再操作` : "没有完成的素材副本"}。不会自动重试、下载或生成。`);
    }
  }
}
