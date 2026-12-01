import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mediaFixtures from "./fixtures/ai-media.json";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiMediaProcessor, resolveAiMediaBinary, type AiMediaReader } from "../src/main/ai/media";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiStore } from "../src/main/ai/store";
import { XinyingDatabase } from "../src/core/database";
import type { AiVideoStoryboardOptions } from "../src/shared/ai-contracts";

const pixels = { data: "/9j/2Q==", mimeType: "image/jpeg" as const, width: 90, height: 160, originalWidth: 180, originalHeight: 320, warnings: ["抽样并非人物审核"] };
const mediaInfo = { kind: "video" as const, format: "mp4", durationSeconds: 12, width: 180, height: 320, warnings: [] };
const result = { durationSeconds: 12, startSeconds: 0, endSeconds: 12, sampling: "uniform-midpoints" as const, frames: [1.5, 4.5, 7.5, 10.5].map(seconds => ({ ...pixels, seconds })), warnings: ["不是全片审核，未转写声音"] };
let root: string | undefined; let database: XinyingDatabase | undefined; let workspace: AiWorkspaceService | undefined;
afterEach(async () => {
  vi.useRealTimers(); await workspace?.drainPending(); database?.close(); workspace = undefined; database = undefined; vi.restoreAllMocks();
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-storyboard-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  root = undefined;
});
const mockProcessor = () => {
  const processor = new AiMediaProcessor();
  const probe = vi.spyOn(processor, "probe").mockResolvedValue(mediaInfo);
  const frame = vi.spyOn(processor as any, "extractFrame").mockResolvedValue(pixels);
  return { processor, probe, frame };
};
const setup = (storyboard: NonNullable<AiMediaReader["storyboard"]>) => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-storyboard-"));
  const content = path.join(root, "content"); fs.mkdirSync(content);
  const file = path.join(content, "人物参考.mp4"); fs.writeFileSync(file, "fixture-source");
  database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
  const id = store.create().conversation.id;
  workspace = new AiWorkspaceService(store, database, undefined, { image: vi.fn(), probe: vi.fn(), frame: vi.fn(), storyboard });
  const grant = { root: content, mode: "read-only" as const, cloudAnalysis: false, platformUpload: false };
  workspace.grant(id, grant); return { id, content, file, grant, workspace };
};

describe("bounded video storyboard sampling", () => {
  it("probes once and samples ordered midpoints with explicit coverage limits", async () => {
    const { processor, probe, frame } = mockProcessor();
    const actual = await processor.storyboard("snapshot.mp4", {});
    expect(probe).toHaveBeenCalledOnce(); expect(frame).toHaveBeenCalledTimes(4);
    expect(actual).toMatchObject({ startSeconds: 0, endSeconds: 12, sampling: "uniform-midpoints" });
    expect(actual.frames.map(item => item.seconds)).toEqual([1.5, 4.5, 7.5, 10.5]);
    expect(frame.mock.calls.every(call => call[0] === "snapshot.mp4" && call[3] === 768)).toBe(true);
    expect(actual.warnings.join()).toContain("未转写声音"); expect(actual.warnings.join()).toContain("漏掉");
  });
  it("honors a selected subrange and eight frames without sampling EOF", async () => {
    const { processor, frame } = mockProcessor();
    const actual = await processor.storyboard("snapshot.mp4", { count: 8, startSeconds: 4, endSeconds: 8 });
    expect(actual.frames.map(item => item.seconds)).toEqual([4.25, 4.75, 5.25, 5.75, 6.25, 6.75, 7.25, 7.75]);
    expect(frame).toHaveBeenCalledTimes(8); expect(actual.warnings.join()).toContain("只抽样所选时间段");
  });
  it.each([{ count: 1 }, { count: 9 }, { count: 2.5 }, { startSeconds: -1 }, { endSeconds: Infinity }, { endSeconds: NaN }, { startSeconds: 86_401 }, { approved: true }])("rejects invalid/extra options before reading media: %j", async input => {
    const { processor, probe, frame } = mockProcessor();
    await expect(processor.storyboard("fixture", input as AiVideoStoryboardOptions)).rejects.toThrow();
    expect(probe).not.toHaveBeenCalled(); expect(frame).not.toHaveBeenCalled();
  });
  it.each([{ startSeconds: 7, endSeconds: 6 }, { endSeconds: 13 }, { startSeconds: 12 }, { endSeconds: 0.001 }])("rejects out-of-range or empty sampling intervals: %j", async options => {
    const { processor, frame } = mockProcessor(); await expect(processor.storyboard("fixture", options)).rejects.toThrow("抽样区间"); expect(frame).not.toHaveBeenCalled();
  });
  it.each([undefined, 0, NaN])("does not invent an unknown video duration (%s)", async durationSeconds => {
    const { processor, probe, frame } = mockProcessor(); probe.mockResolvedValue({ ...mediaInfo, durationSeconds });
    await expect(processor.storyboard("fixture", {})).rejects.toThrow("视频时长未知"); expect(frame).not.toHaveBeenCalled();
  });
  it("rejects audio-only sources and oversized aggregate output", async () => {
    const { processor, probe, frame } = mockProcessor(); probe.mockResolvedValueOnce({ kind: "audio", format: "wav", warnings: [] });
    await expect(processor.storyboard("fixture", {})).rejects.toThrow("视频轨道"); expect(frame).not.toHaveBeenCalled();
    frame.mockResolvedValue({ ...pixels, data: "a".repeat(2_700_000) });
    await expect(processor.storyboard("fixture", {})).rejects.toThrow("8MB");
  });
  it("cancels between frames without returning a partial success", async () => {
    const { processor, frame } = mockProcessor(); const abort = new AbortController();
    frame.mockImplementationOnce(async () => { abort.abort(); return pixels; });
    await expect(processor.storyboard("fixture", {}, abort.signal)).rejects.toThrow("已停止"); expect(frame).toHaveBeenCalledOnce();
  });
  it("uses one overall deadline and awaits the active decoder before rejecting", async () => {
    vi.useFakeTimers(); const { processor, frame } = mockProcessor(); let release!: () => void;
    frame.mockImplementation((_file, _seconds, _info, _edge, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => { release = () => reject(new Error("已停止")); }, { once: true });
    }));
    // AbortSignal.timeout uses a native timer, not Vitest's fake timers.
    const timeout = new AbortController(); vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    let settled = false; const pending = processor.storyboard("fixture", {}).finally(() => { settled = true; });
    const rejected = expect(pending).rejects.toThrow("超过60秒"); await Promise.resolve(); await Promise.resolve();
    timeout.abort(); await Promise.resolve(); expect(settled).toBe(false); release(); await rejected;
    expect(frame).toHaveBeenCalledOnce();
  });
});

describe("one-snapshot video storyboard permissions and lifecycle", () => {
  it("previews locally without cloud/upload grants and checks cloud permission before copying", async () => {
    let snapshot = "";
    const decode = vi.fn(async (file: string) => { snapshot = file; expect(fs.readFileSync(file, "utf8")).toBe("fixture-source"); return result; });
    const { id, file, workspace } = setup(decode);
    await expect(workspace.videoStoryboard(id, file, {}, true)).rejects.toThrow("云端"); expect(decode).not.toHaveBeenCalled();
    expect(await workspace.videoStoryboard(id, file, {})).toMatchObject({ path: file, size: 14, frames: result.frames });
    expect(snapshot).not.toBe(file); expect(fs.existsSync(snapshot)).toBe(false); expect(fs.readFileSync(file, "utf8")).toBe("fixture-source");
  });
  it.each(["change", "replace", "revoke", "stop"])("rejects late frames after %s and waits for actual work before drain", async action => {
    let release!: () => void; let observedSignal!: AbortSignal; let snapshot = "";
    const { id, file, grant, workspace } = setup(async (source, _options, signal) => { snapshot = source; observedSignal = signal!; await new Promise<void>(resolve => { release = resolve; }); return result; });
    const pending = workspace.videoStoryboard(id, file, {}); const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    if (action === "change") fs.writeFileSync(file, "new source with different size");
    if (action === "replace") { fs.renameSync(file, `${file}.old`); fs.writeFileSync(file, "fixture-source"); }
    if (action === "revoke") { workspace.revoke(id); workspace.grant(id, grant); expect(observedSignal.aborted).toBe(true); }
    if (action === "stop") workspace.cancelPending(id);
    let drained = false; const draining = workspace.drainPending().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); expect(fs.existsSync(snapshot)).toBe(true);
    release(); await rejected; await draining; expect(fs.existsSync(snapshot)).toBe(false);
  });
  it.each(["change", "same-name replacement"])("detects %s without relying on cancellation or a drain request", async action => {
    const { id, file, workspace } = setup(async () => {
      if (action === "change") fs.writeFileSync(file, "replaced-during-analysis");
      else { fs.renameSync(file, `${file}.old`); fs.writeFileSync(file, "fixture-source"); }
      return result;
    });
    await expect(workspace.videoStoryboard(id, file, {})).rejects.toThrow("发生变化");
  });
});

let mediaToolsAvailable = true;
try { resolveAiMediaBinary("ffprobe"); resolveAiMediaBinary("ffmpeg"); } catch { mediaToolsAvailable = false; }
describe.runIf(mediaToolsAvailable)("actual FFmpeg storyboard, synthetic media only", () => {
  it("decodes distinguishable timed portrait images without cropping or touching the source", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-storyboard-")); const file = path.join(root, "portrait.mp4");
    fs.writeFileSync(file, Buffer.from(mediaFixtures.portrait4, "base64"));
    const before = fs.readFileSync(file);
    const code = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/image-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const processor = new AiMediaProcessor({ createWorker: options => new Worker(code, { ...options, eval: true }) });
    const probe = vi.spyOn(processor, "probe");
    const actual = await processor.storyboard(file, { count: 4 }); expect(probe).toHaveBeenCalledOnce();
    expect(actual.frames.map(item => item.seconds)).toEqual([0.5, 1.5, 2.5, 3.5]);
    expect(new Set(actual.frames.map(item => item.data)).size).toBe(4);
    for (const frame of actual.frames) {
      const info = await sharp(Buffer.from(frame.data, "base64")).metadata(); expect(info.format).toBe("jpeg");
      // The generated input is uniform per frame. Dimensions/distinct hashes
      // alone did not catch a portable swscale colored-stripe regression.
      expect((await sharp(Buffer.from(frame.data, "base64")).stats()).channels.every(channel => channel.stdev < 3)).toBe(true);
      expect(frame.width / frame.height).toBeCloseTo(180 / 320, 2); expect(Math.max(frame.width, frame.height)).toBeLessThanOrEqual(768);
      expect(frame.originalWidth).toBe(180); expect(frame.originalHeight).toBe(320);
    }
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  }, 30_000);
});
