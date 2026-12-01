import type { FileHandle } from "node:fs/promises";
import { isPlatformPreviewOutputUrl } from "../../shared/platform-results";
import { AI_IMAGE_MAX_BYTES, AI_MEDIA_MAX_BYTES } from "./media";
import { throwIfAiAborted } from "./cancellation";

type Kind = "image" | "video" | "audio";

/** Only platform-owned HTTPS media addresses, never arbitrary renderer URLs.
 * New CDN domains must be explicitly reviewed instead of silently falling back. */
export function aiResultOriginalUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443"
    || !["blueaivideo.com", "bluemediacdn.com"].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
    || isPlatformPreviewOutputUrl(url.href)) throw Error("原件地址不是受支持的心影 HTTPS 原件地址，请在结果库核对；不会下载预览替代");
  url.hash = "";
  return url;
}

function extension(bytes: Buffer, kind: Kind, type: string): string {
  let detected: Kind | null = null, ext = "";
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
  if (detected !== kind || !ext || /^(?:image|video|audio)\//.test(type) && !type.startsWith(`${kind}/`)) throw Error("下载内容不是所选类型的受支持媒体原件，未引用；不会将网页、错误提示或预览图作为结果");
  return ext;
}

/** Streams raw response bytes into an already exclusively owned temporary.
 * No export/clip-marker pipeline, model, credentials, upload, or implicit retry. */
export async function downloadAiResultOriginal(value: string, kind: Kind, file: FileHandle, signal: AbortSignal,
  assertAccess: () => void, options: { fetch?: typeof fetch; maxBytes?: number; timeoutMs?: number } = {}): Promise<{ bytes: number; extension: string }> {
  let url = aiResultOriginalUrl(value);
  const abort = new AbortController(), active = AbortSignal.any([signal, abort.signal]);
  const timer = setTimeout(() => abort.abort(), options.timeoutMs ?? 120_000); timer.unref?.();
  let checkedAt = -Infinity;
  const check = (force = false) => {
    if (abort.signal.aborted && !signal.aborted) throw Error("原件下载超时，已停止；不会自动重试"); throwIfAiAborted(active);
    // Revocation aborts immediately. Rechecking catalog/destination metadata on
    // every tiny network chunk would otherwise create thousands of SQLite
    // audit writes. Force checks at request and final publication boundaries.
    const now = Date.now(); if (force || now - checkedAt >= 200) { assertAccess(); checkedAt = now; }
  };
  const maximum = options.maxBytes ?? (kind === "image" ? AI_IMAGE_MAX_BYTES : AI_MEDIA_MAX_BYTES);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let response: Response | undefined;
  const cancelReader = () => { void reader?.cancel().catch(() => {}); };
  active.addEventListener("abort", cancelReader, { once: true });
  try {
    for (let redirects = 0; ; redirects++) {
      check(true);
      try { response = await (options.fetch ?? fetch)(url, { redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { Accept: `${kind}/*, application/octet-stream`, "Accept-Encoding": "identity" }, signal: active }); }
      catch { check(); throw Error("原件下载连接失败，请检查网络或地址有效期；不会自动重试"); }
      check(true);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location || redirects >= 3) throw Error("原件下载重定向无效或次数过多，未继续");
        url = aiResultOriginalUrl(new URL(location, url).href); continue;
      }
      break;
    }
    if (response.status !== 200 || response.redirected) { await response.body?.cancel(); throw Error(`原件下载未返回完整文件（HTTP ${response.status}），请核对后再操作`); }
    if (response.url) aiResultOriginalUrl(response.url);
    const encoding = response.headers.get("content-encoding");
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    const rawLength = response.headers.get("content-length"), length = rawLength === null ? null : Number(rawLength);
    if (encoding && encoding !== "identity" || type && !/^(?:image\/|video\/|audio\/|application\/octet-stream$)/.test(type)
      || length !== null && (!/^\d+$/.test(rawLength!) || !Number.isSafeInteger(length) || length <= 0 || length > maximum)) {
      await response.body?.cancel(); throw Error("原件响应类型或大小不符合要求；图片最多32MB，音视频最多512MB");
    }
    if (!response.body) throw Error("原件下载响应没有文件内容");
    reader = response.body.getReader(); let bytes = 0, prefix = Buffer.alloc(0);
    while (true) {
      check(); const chunk = await reader.read(); check(); if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximum || length !== null && bytes > length) throw Error("原件下载超过允许大小或声明长度，已停止");
      if (prefix.length < 256) prefix = Buffer.concat([prefix, Buffer.from(chunk.value.subarray(0, 256 - prefix.length))]);
      let offset = 0;
      while (offset < chunk.value.byteLength) { check(); const written = await file.write(chunk.value, offset, chunk.value.byteLength - offset, null); if (!written.bytesWritten) throw Error("原件副本未完整写入"); offset += written.bytesWritten; }
    }
    if (!bytes || length !== null && bytes !== length) throw Error("原件下载为空或长度不完整，未引用");
    const ext = extension(prefix, kind, type); check(true); await file.sync(); check(true); return { bytes, extension: ext };
  } finally {
    clearTimeout(timer); active.removeEventListener("abort", cancelReader);
    try { if (reader) await reader.cancel(); else await response?.body?.cancel(); } catch { /* Request/reader may already be aborted. */ }
    reader?.releaseLock();
  }
}
