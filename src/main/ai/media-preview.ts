import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import type { AiWorkspaceService } from "./workspace";
import type { AiAttachmentArchive } from "./attachment-archive";
import type { AiMediaPlaybackInput, AiMediaPlayback } from "../../shared/ai-contracts";

const stamp = (s: fs.Stats) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
const types: Record<string, string> = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg" };
export interface AiPlaybackSource { size: number; type: string; read(start: number, end: number): Promise<Uint8Array>; close(): Promise<void> }

/** A pinned file identity, not an arbitrary path-based URL. Never follows replacements. */
export async function openAiPlaybackFile(file: string, assertAccess: () => void | Promise<void>): Promise<AiPlaybackSource> {
  const type = types[path.extname(file).toLowerCase()]; if (!type) throw Error("此文件格式暂不支持本机播放");
  await assertAccess(); const entry = fs.lstatSync(file);
  if (!entry.isFile() || entry.isSymbolicLink()) throw Error("播放对象必须是普通媒体文件");
  const handle: FileHandle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await handle.close(); } };
  const check = async () => {
    if (closed) throw Error("播放已关闭"); await assertAccess();
    if (stamp(await handle.stat()) !== stamp(entry) || stamp(fs.lstatSync(file)) !== stamp(entry) || fs.realpathSync.native(file) !== file) throw Error("媒体文件已变化，请重新打开；未播放同名新文件");
  };
  try { await check(); } catch (error) { await close(); throw error; }
  return { size: entry.size, type, close, read: async (start, end) => {
    await check();
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= entry.size || end - start >= 2 * 1024 * 1024) throw Error("播放读取范围无效");
    const bytes = Buffer.alloc(end - start + 1); let offset = 0;
    while (offset < bytes.length) { await check(); const result = await handle.read(bytes, offset, bytes.length - offset, start + offset); if (!result.bytesRead) throw Error("媒体文件被截断"); offset += result.bytesRead; }
    await check(); return bytes;
  } };
}

/** Local-only, revocable, opaque playback leases. No model or platform upload. */
export class AiMediaPreviewService {
  private entries = new Map<string, { conversationId: string; source: AiPlaybackSource; expires: number; timer: ReturnType<typeof setTimeout> }>();
  private opening = 0;
  private epoch = 0;
  constructor(private workspace: AiWorkspaceService, private archive: AiAttachmentArchive) {}
  async open(conversationId: string, input: AiMediaPlaybackInput): Promise<AiMediaPlayback> {
    if (this.entries.size + this.opening >= 12) throw Error("已打开过多媒体预览，请先关闭不用的预览");
    const epoch = this.epoch; this.opening++;
    try {
      const source = input.source === "archive" ? await this.archive.openPlayback(conversationId, input.messageId, input.attachmentId)
        : await this.workspace.openMediaPlayback(conversationId, input.path, input.sourceVersion);
      if (epoch !== this.epoch) { await source.close(); throw Error("原页面已离开，未继续播放"); }
      const token = randomUUID(), lifetime = 2 * 60 * 60 * 1000;
      const timer = setTimeout(() => { void this.close(conversationId, token); }, lifetime); timer.unref();
      this.entries.set(token, { conversationId, source, expires: Date.now() + lifetime, timer });
      return { token, url: `xinying-media://ai-preview/${token}`, type: source.type };
    } finally { this.opening--; }
  }
  async close(conversationId: string, token: string): Promise<void> {
    const entry = this.entries.get(token); if (!entry || entry.conversationId !== conversationId) return;
    this.entries.delete(token); clearTimeout(entry.timer); await entry.source.close();
  }
  async closeAll(): Promise<void> { this.epoch++; const entries = [...this.entries.values()]; this.entries.clear(); await Promise.allSettled(entries.map(entry => { clearTimeout(entry.timer); return entry.source.close(); })); }
  async response(request: Request): Promise<Response> {
    const url = new URL(request.url), token = url.pathname.slice(1), entry = this.entries.get(token);
    if (url.hostname !== "ai-preview" || url.search || !entry || entry.expires < Date.now()) {
      if (entry) await this.close(entry.conversationId, token);
      return new Response(null, { status: 404 });
    }
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const size = entry.source.size, range = request.headers.get("range"); let start = 0, end = size - 1;
    const headers = new Headers({ "Content-Type": entry.source.type, "Accept-Ranges": "bytes", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
      if (!match || !match[1] && !match[2]) start = size;
      else if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
      else { const suffix = Number(match[2]); start = suffix > 0 && Number.isSafeInteger(suffix) ? Math.max(0, size - suffix) : size; }
    }
    if (!size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end) {
      headers.set("Content-Range", `bytes */${size}`); return new Response(null, { status: 416, headers });
    }
    end = Math.min(end, start + 2 * 1024 * 1024 - 1);
    // Chromium requests byte ranges for media. Bound even a range-less GET.
    const partial = Boolean(range) || end < size - 1;
    if (partial) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    try { const body = await entry.source.read(start, end); return new Response(request.method === "HEAD" ? null : body as BodyInit, { status: partial ? 206 : 200, headers }); }
    catch { await this.close(entry.conversationId, token); return new Response(null, { status: 403 }); }
  }
}
