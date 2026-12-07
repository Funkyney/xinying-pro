import { describe, expect, it, vi } from "vitest";
import { aiAudioAnalysisInputSchema, measurePreparedAiAudio } from "../src/main/ai/audio-analysis";
import { preparedAudio } from "./fixtures/ai-prepared-audio";

describe("local audio measurements, not lyric or musical understanding", () => {
  it("covers every sample across chunk boundaries and finds measured quiet ranges", async () => {
    const audio = preparedAudio(), value = await measurePreparedAiAudio(audio);
    expect(value).toMatchObject({ method: "local-pcm-energy-v1", durationSeconds: 2.036375, analyzedSamples: 32582, completeSource: true, audioSha256: audio.audioSha256,
      quietRanges: [{ startSeconds: 0, endSeconds: 0.6 }, { startSeconds: 1.4, endSeconds: 2.036 }], analysis: { lyrics: "not-performed", melody: "not-performed", exactBeats: "not-performed" } });
    expect(value.peakDb).toBeCloseTo(-6.021, 2); expect(value.energyRises[0].seconds).toBe(0.6); expect(value.envelope.at(-1)?.endSeconds).toBe(2.036);
    expect(JSON.stringify(value)).not.toMatch(/base64|speech\.wav/);
  });
  it("offsets measurements for an explicit range and never calls it the whole source", async () => {
    const audio = preparedAudio(); audio.startSeconds = 12; audio.endSeconds += 12; audio.sourceDurationSeconds = 120; audio.completeSource = false;
    const value = await measurePreparedAiAudio(audio); expect(value).toMatchObject({ startSeconds: 12, completeSource: false }); expect(value.quietRanges[0].startSeconds).toBe(12); expect(value.energyRises[0].seconds).toBe(12.6);
  });
  it("keeps silent audio finite without hallucinating beats, speech or a singing start", async () => {
    const value = await measurePreparedAiAudio(preparedAudio(0.5, () => 0));
    expect(value.peakDb).toBe(-120); expect(value.rmsDb).toBe(-120); expect(value.energyRises).toEqual([]); expect(value.quietRanges).toEqual([{ startSeconds: 0, endSeconds: 0.5 }]);
  });
  it("bounds the displayed envelope without dropping analyzed samples", async () => {
    const value = await measurePreparedAiAudio(preparedAudio(20, i => i % 2 ? 8192 : -8192, 16000 * 5));
    expect(value.analyzedSamples).toBe(320000); expect(value.envelope.length).toBeLessThanOrEqual(160); expect(value.envelopeCoarsened).toBe(true); expect(value.quietRanges).toEqual([]);
  });
  it.each(["sample-rate", "empty", "duration", "hash", "partial", "chunk-identity", "header"])("rejects %s instead of returning an apparently complete analysis", async kind => {
    const audio = preparedAudio();
    if (kind === "sample-rate") (audio as any).sampleRate = 8000;
    if (kind === "empty") (audio as any).chunks = [];
    if (kind === "duration") audio.durationSeconds = 3601;
    if (kind === "hash") audio.audioSha256 = "0".repeat(64);
    if (kind === "partial") audio.durationSeconds += 1;
    if (kind === "chunk-identity") (audio.chunks[0] as any).sha256 = "0".repeat(64);
    if (kind === "header") { const read = audio.readChunk; audio.readChunk = async i => { const bytes = await read(i); bytes[20] = 3; return bytes; }; }
    await expect(measurePreparedAiAudio(audio)).rejects.toThrow();
  });
  it("can stop while CPU work is running, not only between files", async () => {
    const audio = preparedAudio(30, () => 8192, 16000 * 30), abort = new AbortController();
    const pending = measurePreparedAiAudio(audio, abort.signal); setImmediate(() => abort.abort()); await expect(pending).rejects.toThrow();
  });
  it("rechecks access after decode/chunk awaits and does not return a late result", async () => {
    const audio = preparedAudio(), check = vi.fn(); let calls = 0;
    check.mockImplementation(() => { if (++calls > 2) throw Error("revoked"); }); await expect(measurePreparedAiAudio(audio, undefined, check)).rejects.toThrow("revoked");
  });
  it("accepts exactly one source and validates explicit intervals", () => {
    expect(aiAudioAnalysisInputSchema.safeParse({ path: "a.wav" }).success).toBe(true);
    for (const value of [{}, { path: "a", attachment: { messageId: "bad", attachmentId: "bad" } }, { path: "a", approved: true }, { path: "a", startSeconds: 4, endSeconds: 3 }, { path: "a", endSeconds: 3601 }]) expect(aiAudioAnalysisInputSchema.safeParse(value).success).toBe(false);
  });
});
