import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { aiAudioRangeSchema, type PreparedAiAudio } from "./audio-preparation";
import { throwIfAiAborted } from "./cancellation";
import type { AiWorkspaceService } from "./workspace";
import type { AiAttachmentArchive } from "./attachment-archive";

export const aiAudioAnalysisInputSchema = z.object({
  path: z.string().min(1).max(2048).optional(),
  attachment: z.object({ messageId: z.string().uuid(), attachmentId: z.string().uuid() }).strict().optional(),
  startSeconds: z.number().finite().min(0).max(86_400).optional(),
  endSeconds: z.number().finite().positive().max(86_400).optional(),
}).strict().superRefine((value, context) => {
  if (Boolean(value.path) === Boolean(value.attachment)) context.addIssue({ code: "custom", message: "必须且只能选择path当前文件或attachment历史附件" });
  const range = aiAudioRangeSchema.safeParse({ startSeconds: value.startSeconds, endSeconds: value.endSeconds });
  if (!range.success) for (const issue of range.error.issues) context.addIssue({ code: "custom", message: issue.message, path: issue.path });
});
type AudioAnalysisInput = z.infer<typeof aiAudioAnalysisInputSchema>;
type Frame = { start: number; samples: number; squares: number; peak: number };
const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 1600;
const round = (value: number) => Math.round(value * 1000) / 1000;
const db = (amplitude: number) => round(20 * Math.log10(Math.max(0.000001, amplitude)));

/** Numeric measurements only. Never a lyric recognizer, a BPM detector, an
 * upload, or an unrestricted interpreter. All samples in the selected range
 * are measured; only the displayed envelope is coarsened to a bounded size. */
export async function measurePreparedAiAudio(audio: PreparedAiAudio, signal?: AbortSignal, assertAccess = () => {}) {
  const check = () => { throwIfAiAborted(signal); assertAccess(); };
  check();
  if (audio.sampleRate !== SAMPLE_RATE || audio.channels !== 1 || audio.encoding !== "pcm-s16le-wav"
    || !Number.isFinite(audio.durationSeconds) || audio.durationSeconds <= 0 || audio.durationSeconds > 3600 || !audio.chunks.length || audio.chunks.length > 12) throw Error("本地音轨分析收到无效或超限的PCM数据");
  const frames: Frame[] = []; const hash = createHash("sha256");
  let samples = 0, squares = 0, peak = 0, clipped = 0;
  let frame: Frame = { start: 0, samples: 0, squares: 0, peak: 0 };
  for (let index = 0; index < audio.chunks.length; index++) {
    check(); const chunk = audio.chunks[index], bytes = await audio.readChunk(index); check();
    if (chunk.index !== index || bytes.length !== chunk.bytes || bytes.length < 46 || (bytes.length - 44) % 2
      || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.readUInt32LE(4) + 8 !== bytes.length
      || bytes.toString("ascii", 8, 16) !== "WAVEfmt " || bytes.readUInt32LE(16) !== 16
      || bytes.readUInt16LE(20) !== 1 || bytes.readUInt16LE(22) !== 1 || bytes.readUInt32LE(24) !== SAMPLE_RATE
      || bytes.readUInt32LE(28) !== SAMPLE_RATE * 2 || bytes.readUInt16LE(32) !== 2 || bytes.readUInt16LE(34) !== 16
      || bytes.toString("ascii", 36, 40) !== "data" || bytes.readUInt32LE(40) !== bytes.length - 44
      || createHash("sha256").update(bytes).digest("hex") !== chunk.sha256) throw Error("音轨分析分段不完整或身份已变化");
    const pcm = bytes.subarray(44); hash.update(pcm);
    for (let offset = 0; offset < pcm.length; offset += 2) {
      const raw = pcm.readInt16LE(offset), value = Math.abs(raw) / 32768, squared = value * value;
      samples++; squares += squared; peak = Math.max(peak, value); if (Math.abs(raw) >= 32767) clipped++;
      frame.samples++; frame.squares += squared; frame.peak = Math.max(frame.peak, value);
      if (frame.samples === FRAME_SAMPLES) { frames.push(frame); frame = { start: samples, samples: 0, squares: 0, peak: 0 }; }
      // Yield during a long chunk so revoke/stop can interrupt CPU work, too.
      if (samples % 262144 === 0) { await setImmediate(); check(); }
      if (samples > SAMPLE_RATE * 3600) throw Error("音轨分析超过60分钟上限，未返回部分结果");
    }
  }
  check();
  if (!samples || Math.abs(samples / SAMPLE_RATE - audio.durationSeconds) > 1 / SAMPLE_RATE
    || hash.digest("hex") !== audio.audioSha256) throw Error("音轨分析覆盖范围或完整性不一致，未返回部分结果");
  if (frame.samples) frames.push(frame);
  const rmsDb = db(Math.sqrt(squares / samples)), quietThresholdDb = Math.max(-60, rmsDb - 24);
  const quiet: Array<{ startSeconds: number; endSeconds: number }> = [];
  let quietStart: number | undefined;
  for (let i = 0; i <= frames.length; i++) {
    const item = frames[i], isQuiet = item && db(Math.sqrt(item.squares / item.samples)) < quietThresholdDb;
    if (isQuiet && quietStart === undefined) quietStart = item.start / SAMPLE_RATE;
    if (!isQuiet && quietStart !== undefined) {
      const end = item ? item.start / SAMPLE_RATE : samples / SAMPLE_RATE;
      if (end - quietStart >= 0.25) quiet.push({ startSeconds: round(audio.startSeconds + quietStart), endSeconds: round(audio.startSeconds + end) });
      quietStart = undefined;
    }
  }
  const envelope = [], stride = Math.ceil(frames.length / 160);
  for (let i = 0; i < frames.length; i += stride) {
    const items = frames.slice(i, i + stride), count = items.reduce((n, item) => n + item.samples, 0);
    envelope.push({ startSeconds: round(audio.startSeconds + items[0].start / SAMPLE_RATE), endSeconds: round(audio.startSeconds + (items.at(-1)!.start + items.at(-1)!.samples) / SAMPLE_RATE),
      rmsDb: db(Math.sqrt(items.reduce((sum, item) => sum + item.squares, 0) / count)), peakDb: db(Math.max(...items.map(item => item.peak))) });
  }
  const rises = frames.slice(1).flatMap((item, index) => {
    const current = db(Math.sqrt(item.squares / item.samples)), previous = db(Math.sqrt(frames[index].squares / frames[index].samples));
    return current - previous >= 6 && current > quietThresholdDb + 6 ? [{ seconds: round(audio.startSeconds + item.start / SAMPLE_RATE), riseDb: round(current - previous) }] : [];
  }).sort((a, b) => b.riseDb - a.riseDb);
  const energyRises: typeof rises = [];
  for (const rise of rises) if (energyRises.length < 24 && energyRises.every(other => Math.abs(other.seconds - rise.seconds) >= 0.5)) energyRises.push(rise);
  check();
  return { method: "local-pcm-energy-v1" as const, sourceDurationSeconds: audio.sourceDurationSeconds, startSeconds: audio.startSeconds, endSeconds: audio.endSeconds,
    durationSeconds: audio.durationSeconds, completeSource: audio.completeSource, audioSha256: audio.audioSha256, analyzedSamples: samples,
    sampleRate: SAMPLE_RATE, channels: 1, frameSeconds: 0.1, rmsDb, peakDb: db(peak), clippedSampleRatio: round(clipped / samples),
    envelope, envelopeCoarsened: stride > 1, quietThresholdDb, quietRanges: quiet.slice(0, 32), quietRangesTruncated: quiet.length > 32,
    energyRises: energyRises.sort((a, b) => a.seconds - b.seconds),
    analysis: { lyrics: "not-performed", melody: "not-performed", timbre: "not-performed", exactBeats: "not-performed" },
    warnings: ["仅在本机测量第一音轨的音量包络、静音和能量上升，不发送原音频、不调用转写API、不收费生成。返回的数值摘要会提供给当前创作模型。",
      "能量上升不等于真实鼓点或歌唱起音，静音不等于人声停顿（伴奏也可能一直有声音）；不能据此编造歌词、旋律、音色或词级对口型时码。",
      "基于16kHz单声道分析副本，不是高保真声音鉴定；用户的生成方案仍应保留原素材。"] };
}

export class AiAudioAnalysisService {
  constructor(private readonly workspace: AiWorkspaceService, private readonly archive?: AiAttachmentArchive) {}
  async analyze(conversationId: string, value: AudioAnalysisInput, signal?: AbortSignal, assertOwner = () => {}) {
    const input = aiAudioAnalysisInputSchema.parse(value), range = { startSeconds: input.startSeconds, endSeconds: input.endSeconds };
    const action = async (audio: PreparedAiAudio, source: { sha256: string; signal: AbortSignal; assertAccess(): void }) => {
      const check = () => { assertOwner(); source.assertAccess(); };
      check(); const measurements = await measurePreparedAiAudio(audio, source.signal, check); check();
      return { path: input.path ?? archived!.path, sourceSha256: source.sha256, ...(archived ? { archive: archived.archive } : {}), ...measurements };
    };
    throwIfAiAborted(signal); assertOwner();
    if (input.attachment && !this.archive) throw Error("当前服务没有历史附件音轨分析能力；不会改读同名文件");
    const archived = input.attachment ? this.archive!.transcriptionSource(conversationId, input.attachment.messageId, input.attachment.attachmentId) : undefined;
    return input.attachment ? this.archive!.withAudioForTranscription(conversationId, input.attachment.messageId, input.attachment.attachmentId, archived!.archive.sourceVersion, range, action, signal)
      : this.workspace.withAudioForAnalysis(conversationId, input.path!, range, action, signal);
  }
}
