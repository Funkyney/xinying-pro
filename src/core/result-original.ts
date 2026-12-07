import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FileHandle } from "node:fs/promises";
import { isPlatformPreviewOutputUrl } from "../shared/platform-results";
export const RESULT_ORIGINAL_MAX_BYTES = 4 * 1024 * 1024 * 1024;

export type OriginalMediaKind = "image" | "video" | "audio";

/** Only platform-owned HTTPS media addresses, never arbitrary renderer URLs.
 * New CDN domains must be explicitly reviewed instead of silently falling back. */
export function platformOriginalUrl(value: string, verifiedOfficialOriginal = false): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443"
    || !["blueaivideo.com", "bluemediacdn.com"].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
    || !verifiedOfficialOriginal && isPlatformPreviewOutputUrl(url.href)) throw Error("原件地址不是受支持的心影 HTTPS 原件地址，请在结果库核对；不会下载预览替代");
  url.hash = "";
  return url;
}

function extension(bytes: Buffer, kind: OriginalMediaKind, type: string): string {
  let detected: OriginalMediaKind | null = null, ext = "";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) { detected = "image"; ext = ".png"; }
  else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) { detected = "image"; ext = ".jpg"; }
  else if (/^GIF8[79]a/.test(bytes.toString("ascii", 0, 6))) { detected = "image"; ext = ".gif"; }
  else if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") { detected = "image"; ext = ".webp"; }
  else if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") { detected = "audio"; ext = ".wav"; }
  else if (bytes.toString("ascii", 0, 4) === "fLaC") { detected = "audio"; ext = ".flac"; }
  else if (bytes.toString("ascii", 0, 4) === "OggS") { detected = "audio"; ext = ".ogg"; }
  else if (bytes[0] === 255 && (bytes[1] & 0xf6) === 0xf0) { detected = "audio"; ext = ".aac"; }
  else if (bytes.toString("ascii", 0, 3) === "ID3" || bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) { detected = "audio"; ext = ".mp3"; }
  else if (bytes.toString("hex", 0, 4) === "1a45dfa3") {
    if (type === "video/x-matroska" || bytes.includes(Buffer.from("matroska"))) { detected = "video"; ext = ".mkv"; }
    else if (type === "video/webm" || bytes.includes(Buffer.from("webm"))) { detected = "video"; ext = ".webm"; }
  }
  else if (bytes.toString("ascii", 4, 8) === "ftyp") {
    const brand = bytes.toString("ascii", 8, 12);
    if (/^avi[fs]$/.test(brand)) { detected = "image"; ext = ".avif"; }
    else if (brand === "qt  ") { detected = "video"; ext = ".mov"; }
    else if (/^M4[AB] /.test(brand) || type === "audio/mp4") { detected = "audio"; ext = ".m4a"; }
    else { detected = "video"; ext = ".mp4"; }
  }
  if (detected !== kind || !ext || /^(?:image|video|audio)\//.test(type) && !type.startsWith(`${kind}/`)) throw Error("下载内容不是所选类型的受支持媒体原件，未保存；不会将网页、错误提示或预览图作为结果");
  return ext;
}

/** Streams raw response bytes into an already exclusively owned temporary.
 * No export/clip-marker pipeline, model, credentials, upload, or implicit retry. */
export async function downloadPlatformOriginal(value: string, kind: OriginalMediaKind, file: FileHandle, signal: AbortSignal,
  assertAccess: () => void, options: OriginalDownloadOptions = {}): Promise<{ bytes: number; extension: string }> {
  let url = platformOriginalUrl(value, options.verifiedOfficialOriginal);
  const abort = new AbortController(), active = AbortSignal.any([signal, abort.signal]);
  const timer = setTimeout(() => abort.abort(), options.timeoutMs ?? 600_000); timer.unref?.();
  let checkedAt = -Infinity;
  const check = (force = false) => {
    if (abort.signal.aborted && !signal.aborted) throw Error("原件下载超时，已停止；不会自动重试"); if (active.aborted) throw Error(options.abortMessage ?? "原件下载已停止");
    // Revocation aborts immediately. Rechecking catalog/destination metadata on
    // every tiny network chunk would otherwise create thousands of SQLite
    // audit writes. Force checks at request and final publication boundaries.
    const now = Date.now(); if (force || now - checkedAt >= 200) { assertAccess(); checkedAt = now; }
  };
  const maximum = options.maxBytes ?? RESULT_ORIGINAL_MAX_BYTES;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let response: Response | undefined;
  const cancelReader = () => discard(reader);
  active.addEventListener("abort", cancelReader, { once: true });
  try {
    for (let redirects = 0; ; redirects++) {
      check(true);
      try { response = await (options.fetch ?? fetch)(url, { redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { Accept: `${kind}/*, application/octet-stream`, "Accept-Encoding": "identity" }, signal: active }); }
      catch { check(); throw Error("原件下载连接失败，请检查网络或地址有效期；不会自动重试"); }
      check(true);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        discard(response.body);
        const location = response.headers.get("location");
        if (!location || redirects >= 3) throw Error("原件下载重定向无效或次数过多，未继续");
        url = platformOriginalUrl(new URL(location, url).href, options.verifiedOfficialOriginal); continue;
      }
      break;
    }
    if (response.status !== 200 || response.redirected) { discard(response.body); throw Error(`原件下载未返回完整文件（HTTP ${response.status}），请核对后再操作`); }
    if (response.url) platformOriginalUrl(response.url, options.verifiedOfficialOriginal);
    const encoding = response.headers.get("content-encoding");
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    const rawLength = response.headers.get("content-length"), length = rawLength === null ? null : Number(rawLength);
    if (encoding && encoding !== "identity" || type && !/^(?:image\/|video\/|audio\/|application\/octet-stream$)/.test(type)
      || length !== null && (!/^\d+$/.test(rawLength!) || !Number.isSafeInteger(length) || length <= 0 || length > maximum)) {
      discard(response.body); throw Error(options.sizeErrorMessage ?? "原件响应类型或大小不符合要求；单文件最多4GiB");
    }
    if (!response.body) throw Error("原件下载响应没有文件内容");
    reader = response.body.getReader(); let bytes = 0, prefix = Buffer.alloc(0);
    while (true) {
      check(); let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); } catch { check(); throw Error("原件下载流中断，未保存不完整文件；不会自动重试"); }
      check(); if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximum || length !== null && bytes > length) throw Error("原件下载超过允许大小或声明长度，已停止");
      if (prefix.length < 256) prefix = Buffer.concat([prefix, Buffer.from(chunk.value.subarray(0, 256 - prefix.length))]);
      let offset = 0;
      while (offset < chunk.value.byteLength) { check(); const written = await file.write(chunk.value, offset, chunk.value.byteLength - offset, null); if (!written.bytesWritten) throw Error("原件副本未完整写入"); offset += written.bytesWritten; }
    }
    if (!bytes || length !== null && bytes !== length) throw Error("原件下载为空或长度不完整，未保存");
    const ext = extension(prefix, kind, type); check(true); await file.sync(); check(true); return { bytes, extension: ext };
  } finally {
    clearTimeout(timer); active.removeEventListener("abort", cancelReader);
    if (reader) discard(reader); else discard(response?.body);
    reader?.releaseLock();
  }
}
export interface OriginalDownloadOptions {
  fetch?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
  verifiedOfficialOriginal?: boolean;
  abortMessage?: string;
  sizeErrorMessage?: string;
}

function discard(body: { cancel(): Promise<unknown> } | undefined | null): void {
  try { void body?.cancel().catch(() => undefined); } catch { /* Teardown must not hide a known result or timeout. */ }
}

/** Old caches may contain a previously misidentified HTML/preview response. */
export async function validLocalOriginal(filePath: string, kind: OriginalMediaKind): Promise<boolean> {
  let file: FileHandle | undefined;
  try {
    file = await fs.promises.open(filePath, "r"); const stat = await file.stat();
    if (!stat.isFile() || stat.size <= 0) return false;
    const prefix = Buffer.alloc(256), read = await file.read(prefix, 0, prefix.length, 0);
    extension(prefix.subarray(0, read.bytesRead), kind, ""); return true;
  } catch { return false; } finally { await file?.close(); }
}

/** Exclusive staging; only a validated full file gets a managed cache path. */
export async function downloadManagedOriginal(value: string, kind: OriginalMediaKind, directory: string,
  assertCurrent: () => void, verifiedOfficialOriginal: boolean): Promise<string> {
  const base = path.join(directory, `original-${crypto.randomUUID()}`), staging = `${base}.part`;
  let file: FileHandle | undefined, published: string | undefined;
  try {
    file = await fs.promises.open(staging, "wx");
    const result = await downloadPlatformOriginal(value, kind, file, new AbortController().signal, assertCurrent, { verifiedOfficialOriginal });
    await file.close(); file = undefined; assertCurrent();
    published = base + result.extension;
    await fs.promises.rename(staging, published); assertCurrent();
    return published;
  } catch (error) {
    if (published) await fs.promises.rm(published, { force: true });
    throw error;
  } finally { await file?.close(); await fs.promises.rm(staging, { force: true }); }
}

/** Stage on the chosen volume so failed copies/rechecks cannot truncate a
 * previous user export. No transcode or changes to the source. */
export async function exportOriginalCopy(source: string, destination: string, assertCurrent: () => void): Promise<void> {
  const staging = path.join(path.dirname(destination), `.xinying-export-${crypto.randomUUID()}.part`);
  try { assertCurrent(); await fs.promises.copyFile(source, staging, fs.constants.COPYFILE_EXCL); assertCurrent(); fs.renameSync(staging, destination); }
  finally { await fs.promises.rm(staging, { force: true }); }
}
