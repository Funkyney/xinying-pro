import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiResultOriginalUrl, downloadAiResultOriginal } from "../src/main/ai/result-original";

const url = "https://blueai-video-global.bluemediacdn.com/original.png";
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
describe("bounded raw result-original downloader", () => {
  let temporary: string, target: string;
  beforeEach(() => { temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-original-stream-")); target = path.join(temporary, "exclusive"); });
  afterEach(() => { vi.restoreAllMocks(); if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-original-stream-")) fs.rmSync(temporary, { recursive: true, force: true }); });
  const run = async (fetcher: typeof fetch, options: { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal; check?: () => void; kind?: "image" | "video" | "audio"; value?: string; verifiedOfficialOriginal?: boolean } = {}) => {
    const file = await fs.promises.open(target, "wx");
    try { return await downloadAiResultOriginal(options.value ?? url, options.kind ?? "image", file, options.signal ?? new AbortController().signal, options.check ?? (() => {}), { fetch: fetcher, maxBytes: options.maxBytes, timeoutMs: options.timeoutMs, verifiedOfficialOriginal: options.verifiedOfficialOriginal }); }
    finally { await file.close(); }
  };
  it("streams unchanged bytes without arrayBuffer, credentials, exports or inferred filenames", async () => {
    const response = new Response(new ReadableStream({ start(controller) { controller.enqueue(png.subarray(0, 3)); controller.enqueue(png.subarray(3)); controller.close(); } }), { headers: { "content-type": "image/png", "content-length": String(png.length), "content-disposition": "attachment; filename=../../secret.exe" } });
    const buffer = vi.spyOn(response, "arrayBuffer"), fetcher = vi.fn(async () => response);
    expect(await run(fetcher)).toEqual({ bytes: png.length, extension: ".png" }); expect(fs.readFileSync(target)).toEqual(png); expect(buffer).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledWith(new URL(url), expect.objectContaining({ redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer", headers: expect.not.objectContaining({ Authorization: expect.anything(), Cookie: expect.anything() }) }));
  });
  it.each(["http://blueaivideo.com/a", "https://blueaivideo.com:999/a", "https://user:password@blueaivideo.com/a", "https://bluemediacdn.com.evil.invalid/a", "https://127.0.0.1/a", "https://169.254.169.254/a", "file:///secret", "https://fixture.invalid/a", "https://blueai-video-global.bluemediacdn.com/a?x-tos-process=image/resize,w_100"])("rejects non-platform/preview target %s", value => {
    expect(() => aiResultOriginalUrl(value)).toThrow();
  });
  it("validates each manual redirect and refuses private/foreign targets before following", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://127.0.0.1/private" } }));
    await expect(run(fetcher)).rejects.toThrow("心影 HTTPS"); expect(fetcher).toHaveBeenCalledOnce(); expect(fs.statSync(target).size).toBe(0);
  });
  it("preserves explicit official signed originals, even when legacy preview heuristics would rewrite them", async () => {
    const original = `${url}?x-tos-process=image/resize,w_100&signature=unchanged`;
    const fetcher = vi.fn(async () => new Response(png));
    expect(() => aiResultOriginalUrl(original)).toThrow();
    await run(fetcher, { value: original, verifiedOfficialOriginal: true });
    expect(fetcher.mock.calls[0][0].href).toBe(original);
    expect(fs.readFileSync(target)).toEqual(png);
  });
  it.each(["http://blueaivideo.com/a", "https://blueaivideo.com:999/a", "https://user:secret@blueaivideo.com/a",
    "https://127.0.0.1/a", "https://169.254.169.254/a", "https://bluemediacdn.com.evil.invalid/a", "file:///secret"])("official provenance never permits unsafe original or redirect %s", async unsafe => {
    expect(() => aiResultOriginalUrl(unsafe, true)).toThrow();
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: unsafe } }));
    await expect(run(fetcher, { verifiedOfficialOriginal: true })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce(); expect(fs.statSync(target).size).toBe(0);
  });
  it("revalidates even a transport-supplied response URL for official originals", async () => {
    const response = new Response(png); Object.defineProperty(response, "url", { value: "https://127.0.0.1/internal" });
    await expect(run(vi.fn(async () => response), { verifiedOfficialOriginal: true })).rejects.toThrow("心影 HTTPS");
    expect(fs.statSync(target).size).toBe(0);
  });
  it("permits bounded same-platform redirects without forwarding any session secrets", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "/raw.png" } })).mockResolvedValueOnce(new Response(png));
    expect((await run(fetcher)).extension).toBe(".png"); expect(fetcher.mock.calls[1][0].href).toBe("https://blueai-video-global.bluemediacdn.com/raw.png"); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("stops redirect loops and never substitutes a known reduced-quality video", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "/again" } }));
    await expect(run(fetcher)).rejects.toThrow("次数过多"); expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it.each([
    new Response(png, { status: 206 }), new Response("denied", { status: 403 }),
    new Response("<html>login</html>", { headers: { "content-type": "text/html" } }),
    new Response(png, { headers: { "content-encoding": "gzip" } }),
    new Response(png, { headers: { "content-length": "99999999999" } }),
    new Response(png, { headers: { "content-length": "-1" } }),
  ])("refuses incomplete, compressed, oversized or non-media responses", async response => { await expect(run(vi.fn(async () => response))).rejects.toThrow(); expect(fs.statSync(target).size).toBe(0); });
  it("bounds unknown-length streams before writing an excessive chunk", async () => {
    await expect(run(vi.fn(async () => new Response(png)), { maxBytes: 8 })).rejects.toThrow("超过允许大小"); expect(fs.statSync(target).size).toBe(0);
  });
  it("rejects a truncated response rather than attaching partial bytes", async () => {
    await expect(run(vi.fn(async () => new Response(png, { headers: { "content-length": String(png.length + 1) } })))).rejects.toThrow("长度不完整");
  });
  it("checks file signatures, not only MIME or extensions", async () => {
    await expect(run(vi.fn(async () => new Response("not a png", { headers: { "content-type": "image/png" } })))).rejects.toThrow("不是所选类型");
  });
  it.each([
    { bytes: Buffer.from("\x00\x00\x00\x18ftypqt  payload"), kind: "video" as const, ext: ".mov" },
    { bytes: Buffer.from("\x00\x00\x00\x18ftypisompayload"), kind: "video" as const, ext: ".mp4" },
    { bytes: Buffer.from("RIFF....WAVEpayload"), kind: "audio" as const, ext: ".wav" },
    { bytes: Buffer.from("\x00\x00\x00\x18ftypM4A payload"), kind: "audio" as const, ext: ".m4a" },
    { bytes: Buffer.from([255, 241, 80, 128, 0, 31, 252]), kind: "audio" as const, ext: ".aac" },
    { bytes: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("matroska")]), kind: "video" as const, ext: ".mkv" },
    { bytes: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("webm")]), kind: "video" as const, ext: ".webm" },
  ])("keeps detected $ext container rather than forcing MP4/JPG", async sample => {
    expect(await run(vi.fn(async () => new Response(sample.bytes)), { kind: sample.kind })).toEqual({ bytes: sample.bytes.length, extension: sample.ext });
    expect(fs.readFileSync(target)).toEqual(sample.bytes);
  });
  it("cancels a stalled reader and rechecks access before it can publish", async () => {
    const abort = new AbortController(); let entered!: () => void; const reading = new Promise<void>(resolve => { entered = resolve; }); const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ pull() { entered(); }, cancel }, { highWaterMark: 0 });
    const pending = run(vi.fn(async () => new Response(stream)), { signal: abort.signal }); await reading; abort.abort();
    await expect(pending).rejects.toThrow("已停止"); expect(cancel).toHaveBeenCalledOnce();
  });
  it("times out stalled streams without retrying", async () => {
    const fetcher = vi.fn(async () => new Response(new ReadableStream<Uint8Array>()));
    await expect(run(fetcher, { timeoutMs: 10 })).rejects.toThrow("超时"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("does not leak signed URLs or transport error text", async () => {
    await expect(run(vi.fn(async () => { throw Error("https://cdn/private?secret=must-not-leak"); }))).rejects.toThrow("原件下载连接失败");
  });
  it("sanitizes body-read errors that contain signed media addresses", async () => {
    const response = new Response(new ReadableStream({ start(controller) { controller.error(Error("https://cdn/private?secret=must-not-leak")); } }));
    await expect(run(vi.fn(async () => response))).rejects.toThrow(/^原件下载流中断，未保存不完整文件；不会自动重试$/);
  });
  it("does not let an uncooperative stream cancel hide its timeout", async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const response = new Response(new ReadableStream({ cancel }));
    await expect(run(vi.fn(async () => response), { timeoutMs: 10 })).rejects.toThrow("超时");
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("does not turn tiny chunks into unbounded synchronous permission/audit work", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1000); const check = vi.fn();
    const bytes = Buffer.concat([png, Buffer.alloc(1000)]), response = new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }));
    await run(vi.fn(async () => response), { check }); expect(fs.readFileSync(target)).toEqual(bytes); expect(check.mock.calls.length).toBeLessThanOrEqual(5);
  });
});
