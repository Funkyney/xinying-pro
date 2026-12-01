import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiAudioRangeSchema, withPreparedAiAudio, type AiAudioPreparationBackend, type PreparedAiAudio } from "../src/main/ai/audio-preparation";
import { AiMediaProcessor } from "../src/main/ai/media";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiStore } from "../src/main/ai/store";
import { XinyingDatabase } from "../src/core/database";

const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
function wav(pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0])): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40); return Buffer.concat([header, pcm]);
}
const backend = (bytes = wav()) => {
  let output = "";
  const probe = vi.fn(async () => ({ kind: "audio" as const, format: "wav", durationSeconds: 1, hasAudio: true, warnings: [] }));
  const decode = vi.fn(async (args: string[]) => { output = args.at(-1)!; await fs.promises.writeFile(output, bytes, { flag: "wx" }); });
  return { probe, decode, output: () => output };
};
let root: string | undefined, database: XinyingDatabase | undefined, workspace: AiWorkspaceService | undefined;
afterEach(async () => {
  await workspace?.drainPending(); database?.close(); database = undefined; workspace = undefined; vi.restoreAllMocks();
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-audio-test-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  root = undefined;
});

describe("bounded full-track local audio preparation", () => {
  it("decodes to EOF, strips metadata, pins the first audio track and returns only standalone hashed WAV bytes", async () => {
    const actual = backend(); let saved: PreparedAiAudio | undefined;
    const result = await withPreparedAiAudio("snapshot.mov", {}, actual, async audio => {
      saved = audio;
      expect(audio).toMatchObject({ completeSource: true, sampleRate: 16000, channels: 1, encoding: "pcm-s16le-wav", durationSeconds: 4 / 16000 });
      expect(audio.chunks).toEqual([{ index: 0, startSeconds: 0, endSeconds: 4 / 16000, bytes: 52, sha256: digest(wav()) }]);
      expect(audio.audioSha256).toBe(digest(wav().subarray(44)));
      expect(await audio.readChunk(0)).toEqual(wav());
      expect(Object.isFrozen(audio.chunks)).toBe(true); expect(Object.isFrozen(audio.chunks[0])).toBe(true);
      return "local-only";
    });
    expect(result).toBe("local-only");
    const args = actual.decode.mock.calls[0][0];
    expect(args).not.toContain("-t"); expect(args).not.toContain("-ss");
    expect(args).toContain("-xerror"); expect(args).toContain("-nostdin"); expect(args).toContain("-n");
    expect(args.slice(args.indexOf("-map"), args.indexOf("-map") + 2)).toEqual(["-map", "0:a:0"]);
    expect(args.slice(args.indexOf("-map_metadata"), args.indexOf("-map_metadata") + 2)).toEqual(["-map_metadata", "-1"]);
    expect(fs.existsSync(path.dirname(actual.output()))).toBe(false);
    await expect(saved!.readChunk(0)).rejects.toThrow("结束");
    expect(saved!.warnings.join()).toContain("没有联网");
  });
  it("splits every sample once in order, below the official 25 MB upload limit, without re-decoding each chunk", async () => {
    const pcm = Buffer.alloc(300 * 32000 + 6);
    for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE((offset / 2) % 32760, offset);
    const actual = backend(wav(pcm)); actual.probe.mockResolvedValue({ kind: "audio", format: "wav", durationSeconds: 300.0001875, hasAudio: true, warnings: [] });
    await withPreparedAiAudio("snapshot.wav", {}, actual, async audio => {
      expect(audio.chunks).toHaveLength(2); const decoded: Buffer[] = [];
      for (const part of audio.chunks) {
        const bytes = await audio.readChunk(part.index);
        expect(bytes.length).toBeLessThan(25_000_000); expect(bytes.readUInt32LE(4) + 8).toBe(bytes.length);
        expect(bytes.readUInt32LE(40) + 44).toBe(bytes.length); expect(digest(bytes)).toBe(part.sha256);
        decoded.push(bytes.subarray(44));
      }
      expect(audio.chunks[0].endSeconds).toBe(audio.chunks[1].startSeconds);
      expect(Buffer.concat(decoded).equals(pcm)).toBe(true); expect(audio.audioSha256).toBe(digest(pcm));
    });
    expect(actual.decode).toHaveBeenCalledTimes(1); expect(actual.probe).toHaveBeenCalledTimes(1);
  });
  it("processes only an explicit range using output-side accurate trimming", async () => {
    const actual = backend(); actual.probe.mockResolvedValue({ kind: "audio", format: "wav", durationSeconds: 8000, hasAudio: true, warnings: [] });
    await withPreparedAiAudio("snapshot.wav", { startSeconds: 7000, endSeconds: 7001 }, actual, async audio => {
      expect(audio.completeSource).toBe(false); expect(audio.startSeconds).toBe(7000); expect(audio.endSeconds).toBe(7000 + 4 / 16000);
      expect(audio.warnings.join()).toContain("不覆盖其余内容");
    });
    const args = actual.decode.mock.calls[0][0]; expect(args.indexOf("-ss")).toBeGreaterThan(args.indexOf("-i"));
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4)).toEqual(["-ss", "7000", "-t", "1"]);
  });
  it.each([undefined, 0, NaN, Infinity, -1, 3601])("refuses unknown/unsafe/full-track duration %s without silently choosing the first hour", async durationSeconds => {
    const actual = backend(); actual.probe.mockResolvedValue({ kind: "audio", format: "wav", durationSeconds, hasAudio: true, warnings: [] } as any);
    await expect(withPreparedAiAudio("snapshot.wav", {}, actual, vi.fn())).rejects.toThrow(); expect(actual.decode).not.toHaveBeenCalled();
  });
  it("refuses absent audio, invalid ranges and excess data for a selected range before handing off any bytes", async () => {
    const actual = backend(); actual.probe.mockResolvedValueOnce({ kind: "audio", format: "wav", durationSeconds: 1, hasAudio: false, warnings: [] });
    await expect(withPreparedAiAudio("snapshot.wav", {}, actual, vi.fn())).rejects.toThrow("没有");
    for (const value of [{ startSeconds: -1 }, { startSeconds: 2, endSeconds: 1 }, { endSeconds: 3601 }, { startSeconds: Infinity }, { file: "elsewhere" }]) expect(aiAudioRangeSchema.safeParse(value).success).toBe(false);
    await expect(withPreparedAiAudio("snapshot.wav", { startSeconds: 1 }, actual, vi.fn())).rejects.toThrow("超出");
    await expect(withPreparedAiAudio("snapshot.wav", { endSeconds: 2 }, actual, vi.fn())).rejects.toThrow("超出");
    const over = backend(wav(Buffer.alloc(3200))); const action = vi.fn();
    await expect(withPreparedAiAudio("snapshot.wav", { endSeconds: 0.01 }, over, action)).rejects.toThrow("超出明确"); expect(action).not.toHaveBeenCalled();
  });
  it.each(["header", "length", "format", "empty", "odd-data", "extra-data"])('rejects %s corruption rather than handing off partial audio', async corruption => {
    let bytes = wav();
    if (corruption === "header") bytes.write("RF64");
    if (corruption === "length") bytes.writeUInt32LE(bytes.length + 1000, 4);
    if (corruption === "format") bytes.writeUInt32LE(44100, 24);
    if (corruption === "empty") bytes = wav(Buffer.alloc(0));
    if (corruption === "odd-data") bytes = wav(Buffer.from([1]));
    if (corruption === "extra-data") { bytes = Buffer.concat([bytes, bytes.subarray(36)]); bytes.writeUInt32LE(bytes.length - 8, 4); }
    const actual = backend(bytes), action = vi.fn();
    await expect(withPreparedAiAudio("snapshot.wav", {}, actual, action)).rejects.toThrow();
    expect(action).not.toHaveBeenCalled(); expect(fs.existsSync(path.dirname(actual.output()))).toBe(false);
  });
  it("accepts bounded padded RIFF metadata but strips it from outgoing chunks", async () => {
    const original = wav(); const extra = Buffer.from([74, 85, 78, 75, 1, 0, 0, 0, 42, 0]);
    const bytes = Buffer.concat([original.subarray(0, 36), extra, original.subarray(36)]); bytes.writeUInt32LE(bytes.length - 8, 4);
    await withPreparedAiAudio("snapshot.wav", {}, backend(bytes), async audio => { expect(await audio.readChunk(0)).toEqual(original); });
  });
  it("never uses a generated file after decoder failure and cleans up callback failures", async () => {
    const first = backend(), decode = first.decode;
    first.decode = vi.fn(async args => { await decode(args); throw Error("fixture decode failed near EOF"); });
    const action = vi.fn(); await expect(withPreparedAiAudio("snapshot.wav", {}, first, action)).rejects.toThrow("near EOF");
    expect(action).not.toHaveBeenCalled(); expect(fs.existsSync(path.dirname(first.output()))).toBe(false);
    const second = backend(); await expect(withPreparedAiAudio("snapshot.wav", {}, second, async () => { throw Error("fixture callback failed"); })).rejects.toThrow("callback failed");
    expect(fs.existsSync(path.dirname(second.output()))).toBe(false);
  });
  it("rejects invalid chunk numbers, modified output, and late reads after cancellation", async () => {
    const actual = backend(), abort = new AbortController();
    await expect(withPreparedAiAudio("snapshot.wav", {}, actual, async audio => {
      for (const index of [-1, 1, 0.5, NaN]) await expect(audio.readChunk(index)).rejects.toThrow("编号");
      fs.appendFileSync(actual.output(), "changed"); await expect(audio.readChunk(0)).rejects.toThrow("变化");
      abort.abort(); await expect(audio.readChunk(0)).rejects.toThrow("已停止");
    }, abort.signal)).rejects.toThrow("已停止");
    expect(fs.existsSync(path.dirname(actual.output()))).toBe(false);
  });
  it("waits for a cancelled decoder to really close before releasing its generated audio", async () => {
    const actual = backend(), abort = new AbortController(); let release!: () => void;
    actual.decode = vi.fn(async args => { await fs.promises.writeFile(args.at(-1)!, wav()); await new Promise<void>(resolve => { release = resolve; }); });
    const action = vi.fn(), pending = withPreparedAiAudio("snapshot.wav", {}, actual, action, abort.signal), rejected = expect(pending).rejects.toThrow("已停止");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const generated = actual.decode.mock.calls[0][0].at(-1)!; abort.abort();
    expect(fs.existsSync(generated)).toBe(true); expect(action).not.toHaveBeenCalled();
    release(); await rejected; expect(fs.existsSync(generated)).toBe(false);
  });
});

function setup() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-audio-test-")); const content = path.join(root, "content"); fs.mkdirSync(content);
  const file = path.join(content, "speech.wav"); fs.writeFileSync(file, wav()); database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); const id = store.create().conversation.id;
  const processor = new AiMediaProcessor(), actual = backend();
  vi.spyOn(processor, "probe").mockImplementation(actual.probe);
  vi.spyOn(processor as any, "execute").mockImplementation(async (_name: unknown, args: unknown) => actual.decode(args as string[]));
  workspace = new AiWorkspaceService(store, database, undefined, processor);
  const grant = { root: content, mode: "read-only" as const, cloudAnalysis: false, platformUpload: false }; workspace.grant(id, grant);
  return { workspace, actual, processor, id, file, content, grant };
}
describe("transcription audio source and cloud-analysis boundary", () => {
  it("requires independent cloud permission before snapshot/decode, without requiring platform upload or writes", async () => {
    const { workspace, id, file, actual, grant } = setup();
    const action = vi.fn(async (_audio: PreparedAiAudio, source: { sha256: string; assertAccess(): void }) => { source.assertAccess(); return { path: file, sha256: source.sha256 }; });
    await expect(workspace.withAudioForTranscription(id, file, {}, action)).rejects.toThrow("云端");
    expect(actual.probe).not.toHaveBeenCalled(); expect(actual.decode).not.toHaveBeenCalled();
    workspace.grant(id, { ...grant, cloudAnalysis: true });
    expect(await workspace.withAudioForTranscription(id, file, {}, action)).toEqual({ path: file, sha256: digest(wav()) });
    expect(actual.probe.mock.calls[0][0]).not.toBe(file);
    expect(fs.readFileSync(file)).toEqual(wav()); expect(workspace.audit(id).some(row => row.operation === "audio-transcription" && row.allowed)).toBe(true);
  });
  it.each(["source-change", "revoke", "regrant", "stop"])("invalidates prepared audio before a network action on %s", async change => {
    const { workspace, id, file, grant } = setup(); workspace.grant(id, { ...grant, cloudAnalysis: true });
    let release!: () => void, reached = false; const requests = vi.fn();
    const pending = workspace.withAudioForTranscription(id, file, {}, async (audio, source) => {
      reached = true; await new Promise<void>(resolve => { release = resolve; });
      source.assertAccess(); await audio.readChunk(0); source.assertAccess(); requests(); return { path: file };
    }); const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(reached).toBe(true));
    if (change === "source-change") fs.writeFileSync(file, "different-source");
    if (change === "revoke" || change === "regrant") workspace.revoke(id);
    if (change === "regrant") workspace.grant(id, { ...grant, cloudAnalysis: true });
    if (change === "stop") workspace.cancelPending(id);
    let drained = false; const drain = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(); await rejected; await drain; expect(requests).not.toHaveBeenCalled();
  });
  it("does not directly upload original media when the audio decoder is unavailable", async () => {
    const { workspace, id, file, grant, processor } = setup(); workspace.grant(id, { ...grant, cloudAnalysis: true });
    processor.withAudio = undefined as any;
    await expect(workspace.withAudioForTranscription(id, file, {}, vi.fn())).rejects.toThrow("不会直接上传原视频");
  });
});
