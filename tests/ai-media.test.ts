import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { Worker } from "node:worker_threads";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiMediaProcessor, AI_IMAGE_MAX_BYTES, resolveAiMediaBinary } from "../src/main/ai/media";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import type { AiMediaReader } from "../src/main/ai/media";
import mediaFixtures from "./fixtures/ai-media.json";

const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/image-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const processor = () => new AiMediaProcessor({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) });
const image = () => sharp({ create: { width: 1800, height: 900, channels: 4, background: { r: 30, g: 90, b: 160, alpha: 0.5 } } }).png().toBuffer();
let root: string | undefined; let database: XinyingDatabase | undefined;
afterEach(async () => {
  database?.close(); database = undefined;
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-media-test-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  root = undefined;
});

describe("bounded local image decoding", () => {
  it("decodes valid image originals above the former 32 MB limit up to 64 MB", async () => {
    const original = await image();
    for (const size of [33 * 1024 * 1024, AI_IMAGE_MAX_BYTES]) {
      const bytes = Buffer.alloc(size); original.copy(bytes);
      const result = await processor().image(bytes);
      expect(result).toMatchObject({ originalWidth: 1800, originalHeight: 900, width: 1536, height: 768 });
      expect(bytes.subarray(0, original.length)).toEqual(original);
    }
  });
  it("decodes real pixels, retains aspect ratio, strips metadata and never enlarges the original", async () => {
    const result = await processor().image(await image());
    expect(result).toMatchObject({ mimeType: "image/jpeg", originalWidth: 1800, originalHeight: 900, width: 1536, height: 768 });
    const decoded = await sharp(Buffer.from(result.data, "base64")).metadata();
    expect(decoded.format).toBe("jpeg"); expect(decoded.exif).toBeUndefined(); expect(result.warnings.join()).toContain("透明背景铺白");
    const small = await sharp({ create: { width: 20, height: 30, channels: 3, background: "red" } }).png().toBuffer();
    expect(await processor().image(small)).toMatchObject({ width: 20, height: 30 });
  });
  it("rejects SVG/web content, corrupt images, excessive source size and pixel bombs", async () => {
    await expect(processor().image(Buffer.from('<svg><image href="file:///sensitive"/></svg>'))).rejects.toThrow("不执行SVG");
    await expect(processor().image(Buffer.alloc(AI_IMAGE_MAX_BYTES + 1))).rejects.toThrow("64MB");
    await expect(processor().image(Buffer.from([255, 216, 255, 0, 0]))).rejects.toThrow("损坏");
    const bomb = await image(); bomb.writeUInt32BE(50_000, 16); bomb.writeUInt32BE(50_000, 20); bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)), 29);
    await expect(processor().image(bomb)).rejects.toThrow("4000万像素");
  });
  it("times out a stuck worker and accepts a later image", async () => {
    let stuck = true;
    const subject = new AiMediaProcessor({ timeoutMs: 1000, createWorker: options => new Worker(stuck ? "setInterval(() => {},1000)" : workerCode, { ...options, eval: true }) });
    const bytes = await image(); await expect(subject.image(bytes)).rejects.toThrow("超时");
    stuck = false; expect((await subject.image(bytes)).width).toBe(1536);
  });
  it("cancels the actual image worker instead of leaving it running until timeout", async () => {
    let worker!: Worker;
    const subject = new AiMediaProcessor({ timeoutMs: 30_000, createWorker: options => worker = new Worker("setInterval(() => {},1000)", { ...options, eval: true }) });
    const abort = new AbortController(); const bytes = await image();
    const pending = subject.image(bytes, abort.signal);
    const rejected = expect(pending).rejects.toThrow("已停止"); abort.abort(); await rejected;
    expect(worker.threadId).toBe(-1);
    await expect(subject.image(bytes, abort.signal)).rejects.toThrow("已停止");
  });
  it("kills cancelled subprocesses, keeps slots occupied until close and permits later analysis", async () => {
    const children: Array<EventEmitter & { stdout: PassThrough; kill: ReturnType<typeof vi.fn> }> = [];
    const subject = new AiMediaProcessor({ resolveBinary: () => process.execPath, spawnProcess: vi.fn(() => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() }); children.push(child); return child;
    }) as any });
    const one = new AbortController(); const two = new AbortController();
    const a = subject.probe("fixture.mp4", one.signal); const b = subject.probe("fixture.mp4", two.signal);
    const rejectedA = expect(a).rejects.toThrow("已停止"); const rejectedB = expect(b).rejects.toThrow("已停止");
    one.abort(); two.abort(); expect(children.every(child => child.kill.mock.calls.length === 1)).toBe(true);
    await expect(subject.probe("fixture.mp4")).rejects.toThrow("已有音视频");
    children[0].emit("close", 1); children[1].emit("close", 1); await Promise.all([rejectedA, rejectedB]);
    const later = subject.probe("fixture.mp4");
    children[2].stdout.emit("data", Buffer.from(JSON.stringify({ streams: [{ codec_type: "audio", channels: 1 }], format: { format_name: "wav", duration: "1" } })));
    children[2].emit("close", 0); expect(await later).toMatchObject({ kind: "audio", durationSeconds: 1 });
  });
});

describe("media permission boundary", () => {
  const setup = (media: AiMediaReader) => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-media-test-"));
    const project = path.join(root, "project"); fs.mkdirSync(project);
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    const id = store.create().conversation.id;
    const workspace = new AiWorkspaceService(store, database, undefined, media);
    return { id, project, workspace };
  };
  it("requires cloud permission before image decoding; caches by exact contents but never bypasses revocation", async () => {
    const actual = processor(); const decode = vi.fn(actual.image.bind(actual));
    const { id, project, workspace } = setup({ image: decode, probe: vi.fn(), frame: vi.fn() });
    const file = path.join(project, "reference.png"); fs.writeFileSync(file, await image());
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.viewImage(id, file, true)).rejects.toThrow("云端"); expect(decode).not.toHaveBeenCalled();
    await workspace.viewImage(id, file); await workspace.viewImage(id, file); expect(decode).toHaveBeenCalledTimes(1);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await workspace.viewImage(id, file, true); expect(decode).toHaveBeenCalledTimes(2);
    fs.writeFileSync(file, await sharp({ create: { width: 80, height: 120, channels: 3, background: "blue" } }).png().toBuffer());
    expect((await workspace.viewImage(id, file, true)).originalHeight).toBe(120); expect(decode).toHaveBeenCalledTimes(3);
    workspace.revoke(id); await expect(workspace.viewImage(id, file, true)).rejects.toThrow("先选择");
  });
  it("does not return pixels if permissions are revoked while decoding", async () => {
    let finish!: (value: any) => void;
    const { id, project, workspace } = setup({ image: () => new Promise(resolve => { finish = resolve; }), probe: vi.fn(), frame: vi.fn() });
    const file = path.join(project, "reference.png"); fs.writeFileSync(file, "fixture");
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    const pending = workspace.viewImage(id, file, true); workspace.revoke(id); finish({ data: "must-not-leak" });
    await expect(pending).rejects.toThrow("先选择");
  });
  it("gives the decoder only a temporary snapshot, cleans it up, and rechecks cloud access", async () => {
    let observed = ""; let release!: () => void;
    const probe = vi.fn(async (file: string) => { observed = file; expect(fs.readFileSync(file, "utf8")).toBe("fixture-video"); await new Promise<void>(resolve => { release = resolve; }); return { kind: "video" as const, format: "mov", warnings: [] }; });
    const { id, project, workspace } = setup({ image: vi.fn(), probe, frame: vi.fn() });
    const file = path.join(project, "reference.mp4"); fs.writeFileSync(file, "fixture-video");
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.inspectMedia(id, file, true)).rejects.toThrow("云端"); expect(probe).not.toHaveBeenCalled();
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    const pending = workspace.inspectMedia(id, file, true);
    await vi.waitFor(() => expect(observed).toBeTruthy());
    expect(observed).not.toBe(file); expect(path.basename(path.dirname(observed))).toMatch(/^xinying-ai-media-/);
    workspace.revoke(id); release(); await expect(pending).rejects.toThrow("先选择");
    expect(fs.existsSync(observed)).toBe(false); expect(fs.readFileSync(file, "utf8")).toBe("fixture-video");
    await expect(workspace.videoFrame(id, file, NaN)).rejects.toThrow("抽帧时间");
  });
  it("rejects paths outside the workspace and does not treat media extensions as text", async () => {
    const { id, project, workspace } = setup({ image: vi.fn(), probe: vi.fn(), frame: vi.fn() });
    fs.writeFileSync(path.join(root!, "outside.png"), "fixture");
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(workspace.viewImage(id, path.join(root!, "outside.png"), true)).rejects.toThrow("超出");
    await expect(workspace.inspectMedia(id, path.join(project, "playlist.m3u8"), true)).rejects.toThrow("格式");
    await expect(workspace.readContent(id, path.join(project, "reference.png"), true)).rejects.toThrow("图片请用view_image");
  });
  it("permission changes abort ongoing work, including revoke followed by immediate regrant", async () => {
    let signal!: AbortSignal; let release!: (value: any) => void;
    const { id, project, workspace } = setup({ image: (_bytes, value) => { signal = value!; return new Promise(resolve => { release = resolve; }); }, probe: vi.fn(), frame: vi.fn() });
    const file = path.join(project, "reference.png"); fs.writeFileSync(file, "fixture");
    const grant = { root: project, mode: "read-only" as const, cloudAnalysis: true, platformUpload: false }; workspace.grant(id, grant);
    const pending = workspace.viewImage(id, file, true); const rejected = expect(pending).rejects.toThrow("已停止");
    workspace.revoke(id); expect(signal.aborted).toBe(true); workspace.grant(id, grant);
    release({ data: "must-not-leak" }); await rejected;
  });
});

let toolsAvailable = true;
try { resolveAiMediaBinary("ffprobe"); resolveAiMediaBinary("ffmpeg"); } catch { toolsAvailable = false; }
describe.runIf(toolsAvailable)("actual local FFmpeg tools, generated disposable media only", () => {
  it("reads real audio/video metadata and extracts a portrait frame without cropping", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-media-test-"));
    const file = path.join(root, "portrait.mp4");
    fs.writeFileSync(file, Buffer.from(mediaFixtures.portraitAudio1, "base64"));
    const subject = processor();
    const info = await subject.probe(file); expect(info).toMatchObject({ kind: "video", width: 180, height: 320, hasAudio: true, durationSeconds: 1, frameRate: 10 });
    const frame = await subject.frame(file, 0.2);
    expect(frame.width / frame.height).toBeCloseTo(180 / 320, 2); expect(frame.warnings.join()).toContain("不能据此断言全片无人");
    const color = (await sharp(Buffer.from(frame.data, "base64")).stats()).channels;
    expect(color.every(channel => channel.stdev < 3)).toBe(true); expect(color[2].mean).toBeGreaterThan(180); expect(color[0].mean).toBeLessThan(20);
    await expect(subject.frame(file, 5)).rejects.toThrow("超出视频时长");
    const audio = path.join(root, "audio.wav");
    expect(spawnSync(resolveAiMediaBinary("ffmpeg"), ["-v", "error", "-i", file, "-vn", audio], { windowsHide: true }).status).toBe(0);
    expect(await subject.probe(audio)).toMatchObject({ kind: "audio", hasAudio: true, audioChannels: 1 });
    await expect(subject.frame(audio, 0)).rejects.toThrow("视频轨道");
  }, 30_000);
  it("rejects a playlist masquerading as video instead of following network or local references", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-media-test-"));
    const file = path.join(root, "not-video.mp4"); fs.writeFileSync(file, "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttps://fixture.invalid/do-not-fetch\n");
    await expect(processor().probe(file)).rejects.toThrow("格式不支持");
  });
});
