import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { Worker, type WorkerOptions } from "node:worker_threads";
import type { AiImagePreview, AiMediaInfo, AiVideoEndpoint, AiVideoStoryboard, AiVideoStoryboardOptions } from "../../shared/ai-contracts";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { aiVideoStoryboardOptionsSchema } from "./media-schema";
import { resolveAiMediaBinary } from "./media-binaries";
import { withPreparedAiAudio, type AiAudioRange, type PreparedAiAudio } from "./audio-preparation";
export { resolveAiMediaBinary } from "./media-binaries";

export const AI_IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"]);
export const AI_AV_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"]);
export const AI_IMAGE_MAX_BYTES = 32 * 1024 * 1024;
export const AI_MEDIA_MAX_BYTES = 512 * 1024 * 1024;
export type DecodedAiImage = Omit<AiImagePreview, "path">;
export interface AiMediaReader {
  image(bytes: Uint8Array, signal?: AbortSignal): Promise<DecodedAiImage>;
  probe(file: string, signal?: AbortSignal): Promise<Omit<AiMediaInfo, "path" | "size">>;
  frame(file: string, seconds: number, signal?: AbortSignal): Promise<DecodedAiImage>;
  endpoint?(file: string, endpoint: AiVideoEndpoint["endpoint"], signal?: AbortSignal): Promise<Omit<AiVideoEndpoint, "path">>;
  storyboard?(file: string, options: AiVideoStoryboardOptions, signal?: AbortSignal): Promise<Omit<AiVideoStoryboard, "path" | "size">>;
  withAudio?<T>(file: string, options: AiAudioRange, action: (audio: PreparedAiAudio) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

function rasterSignature(bytes: Uint8Array): boolean {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 64));
  return b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || b.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    || /^GIF8[79]a/.test(b.toString("ascii", 0, 6)) || b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP"
    || b.toString("ascii", 4, 8) === "ftyp" && /avif|avis/.test(b.toString("ascii", 8));
}

export class AiMediaProcessor implements AiMediaReader {
  private imagesRunning = 0;
  private processesRunning = 0;
  constructor(private readonly options: { timeoutMs?: number; createWorker?: (options: WorkerOptions) => Worker; resolveBinary?: typeof resolveAiMediaBinary; spawnProcess?: typeof spawn } = {}) {}
  withAudio<T>(file: string, options: AiAudioRange, action: (audio: PreparedAiAudio) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return withPreparedAiAudio(file, options, { probe: (source, active) => this.probe(source, active),
      decode: (args, active) => this.execute("ffmpeg", args, 1024, active, 120_000) }, action, signal);
  }
  async image(bytes: Uint8Array, signal?: AbortSignal): Promise<DecodedAiImage> {
    throwIfAiAborted(signal);
    if (!bytes.byteLength || bytes.byteLength > AI_IMAGE_MAX_BYTES || !rasterSignature(bytes)) throw new Error("请使用不超过32MB的真实PNG/JPEG/WebP/GIF/AVIF图片；不执行SVG或网页内容");
    if (this.imagesRunning >= 2) throw new Error("已有图片正在分析，请稍后再试");
    this.imagesRunning++;
    let worker: Worker | undefined; let timer: NodeJS.Timeout | undefined;
    let unwatch = () => {};
    try {
      const data = Uint8Array.from(bytes);
      const options: WorkerOptions = { workerData: { bytes: data }, transferList: [data.buffer], env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 } };
      worker = this.options.createWorker?.(options) ?? new Worker(path.join(__dirname, "image-worker.js"), options);
      return await new Promise<DecodedAiImage>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error, result?: DecodedAiImage) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(result!); };
        unwatch = watchAiAbort(signal, error => finish(error));
        timer = setTimeout(() => finish(new Error("图片解码超时，已停止；原文件未修改")), this.options.timeoutMs ?? 15_000);
        worker!.once("message", (message: { result?: DecodedAiImage; error?: string }) => {
          const result = message.result;
          if (message.error) finish(new Error(message.error));
          else if (!result || result.mimeType !== "image/jpeg" || typeof result.data !== "string" || result.data.length > 2_800_000 || !result.width || !result.height || !Array.isArray(result.warnings)) finish(new Error("图片分析返回无效数据"));
          else finish(undefined, result);
        });
        worker!.once("error", () => finish(new Error("图片解码失败或超出资源上限")));
        worker!.once("exit", () => finish(new Error("图片解码未完成")));
      });
    } finally { unwatch(); clearTimeout(timer); await worker?.terminate(); this.imagesRunning--; }
  }
  async probe(file: string, signal?: AbortSignal): Promise<Omit<AiMediaInfo, "path" | "size">> {
    const output = await this.execute("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm,wav,mp3,flac,ogg,aac", "-show_entries", "format=format_name,duration:stream=codec_type,width,height,avg_frame_rate,duration,sample_rate,channels:stream_side_data=rotation", "-of", "json", file], 1024 * 1024, signal);
    let data: any; try { data = JSON.parse(output.toString("utf8")); } catch { throw new Error("媒体组件返回无效规格"); }
    const streams = Array.isArray(data.streams) ? data.streams : [];
    const video = streams.find((stream: any) => stream.codec_type === "video"); const audio = streams.find((stream: any) => stream.codec_type === "audio");
    if (!video && !audio) throw new Error("未找到可读取的音视频轨道");
    const finite = (value: unknown) => { const number = Number(value); return Number.isFinite(number) && number >= 0 ? number : undefined; };
    const ratio = String(video?.avg_frame_rate ?? "").split("/").map(Number);
    const rotated = Math.abs(Number(video?.side_data_list?.find((item: any) => item.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
    return { kind: video ? "video" : "audio", format: String(data.format?.format_name ?? "unknown").slice(0, 100),
      durationSeconds: finite(data.format?.duration ?? video?.duration ?? audio?.duration), width: video ? finite(rotated ? video.height : video.width) : undefined,
      height: video ? finite(rotated ? video.width : video.height) : undefined, frameRate: ratio[1] ? finite(ratio[0] / ratio[1]) : undefined,
      hasAudio: Boolean(audio), audioChannels: audio ? finite(audio.channels) : undefined, sampleRate: audio ? finite(audio.sample_rate) : undefined,
      warnings: ["仅本地读取媒体规格，尚未分析画面、转写或理解声音；未上传心影。"] };
  }
  async frame(file: string, seconds: number, signal?: AbortSignal): Promise<DecodedAiImage> {
    throwIfAiAborted(signal);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86_400) throw new Error("抽帧时间必须在0至86400秒之间");
    const info = await this.probe(file, signal);
    if (info.kind !== "video") throw new Error("该素材没有可提取的视频轨道");
    if (info.durationSeconds !== undefined && seconds >= info.durationSeconds) throw new Error("抽帧时间超出视频时长");
    return this.extractFrame(file, seconds, info, 1280, signal);
  }
  async endpoint(file: string, endpoint: AiVideoEndpoint["endpoint"], signal?: AbortSignal): Promise<Omit<AiVideoEndpoint, "path">> {
    throwIfAiAborted(signal);
    if (endpoint !== "first" && endpoint !== "last") throw new Error("请选择first首帧或last最终帧，不能用约略时间冒充端点");
    const info = await this.probe(file, signal);
    if (info.kind !== "video") throw new Error("该素材没有可提取的视频轨道");
    if (!info.width || !info.height || info.width * info.height > 40_000_000) throw new Error("视频分辨率未知或超过4000万像素解码上限");
    const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), "xinying-ai-endpoint-"));
    try {
      await fs.promises.chmod(temporary, 0o700);
      const output = path.join(temporary, "endpoint.jpg");
      // Decode every video frame to EOF for a true last image; never seek near
      // duration, assume CFR/frame counts, or cap the last path at one frame.
      // image2 truncates/replaces this one private output instead of retaining
      // all frames in RAM/disk. Corrupt decoding (-xerror), timeout, cancellation
      // or absent output fails closed, without returning an earlier picture.
      await this.execute("ffmpeg", ["-v", "error", "-nostdin", "-n", "-xerror", "-threads", "1",
        "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", file,
        "-map", "0:v:0", "-an", "-sn", "-dn", ...(endpoint === "first" ? ["-frames:v", "1"] : []),
        "-vf", "scale=1280:1280:force_original_aspect_ratio=decrease:flags=accurate_rnd+bitexact",
        "-pix_fmt", "yuvj420p", "-threads", "1", "-fps_mode", "passthrough", "-f", "image2", "-update", "1", "-c:v", "mjpeg", output], 1024, signal);
      throwIfAiAborted(signal);
      const stat = await fs.promises.lstat(output).catch(() => { throw new Error("首尾帧输出缺失；未返回附近画面"); });
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || !stat.size || stat.size > 4 * 1024 * 1024) throw new Error("首尾帧输出缺失或超过安全上限；未返回附近画面");
      const image = await this.image(await fs.promises.readFile(output), signal);
      return { ...image, originalWidth: info.width, originalHeight: info.height, endpoint,
        extraction: endpoint === "last" ? "decode-to-eof" : "first-decoded-frame",
        warnings: [endpoint === "last" ? "已完整解码到视频轨道结束，返回最后解码画面；不是结尾附近抽样，也不是无损原图或逐帧时码证明。"
          : "返回视频轨道第一张解码画面；不是无损原图。", "单帧不能判断运动、镜头运动阶段或声音，不代表人物审核或上传授权。", ...image.warnings] };
    } finally {
      // Only this operation's private generated frame, never the input or an
      // arbitrary caller/model-supplied output directory.
      if (path.dirname(temporary) !== os.tmpdir() || !path.basename(temporary).startsWith("xinying-ai-endpoint-")) throw new Error("Unexpected endpoint cleanup path");
      await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
    }
  }
  async storyboard(file: string, input: AiVideoStoryboardOptions, signal?: AbortSignal): Promise<Omit<AiVideoStoryboard, "path" | "size">> {
    throwIfAiAborted(signal);
    const options = aiVideoStoryboardOptionsSchema.parse(input);
    const deadline = AbortSignal.timeout(60_000);
    const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      // One source snapshot and one probe for the whole range, not one full
      // media copy/probe for every sampled frame. No full-video decode/cache.
      const info = await this.probe(file, active);
      if (info.kind !== "video") throw new Error("该素材没有可提取的视频轨道");
      const durationSeconds = info.durationSeconds;
      if (durationSeconds === undefined || !Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("视频时长未知，不能自动分配抽样时间；可尝试指定单帧");
      const startSeconds = options.startSeconds ?? 0;
      const endSeconds = options.endSeconds ?? Math.min(durationSeconds, 86_400);
      if (endSeconds > durationSeconds || endSeconds - startSeconds < 0.01) throw new Error("抽样区间需在视频时长内，结束须晚于开始至少0.01秒");
      const count = options.count ?? 4;
      const frames: AiVideoStoryboard["frames"] = []; let encodedBytes = 0;
      for (let index = 0; index < count; index++) {
        throwIfAiAborted(active);
        const seconds = startSeconds + (endSeconds - startSeconds) * (index + 0.5) / count;
        const frame = await this.extractFrame(file, seconds, info, 768, active);
        encodedBytes += frame.data.length;
        if (encodedBytes > 8 * 1024 * 1024) throw new Error("多帧预览超过8MB传输上限，请减少抽样张数；未上传原视频");
        frames.push({ ...frame, seconds });
      }
      throwIfAiAborted(active);
      return { durationSeconds, startSeconds, endSeconds, sampling: "uniform-midpoints", frames,
        warnings: ["按区间等分中点抽样，不是完整视频分析、逐帧精确时码或人物审核；未转写声音，未上传心影。", "抽样可能漏掉短暂画面、人物或字幕；需要时缩小区间或查看指定单帧。",
          ...(endSeconds < durationSeconds || startSeconds > 0 ? ["当前只抽样所选时间段，不覆盖其余视频。"] : [])] };
    } catch (error) {
      if (deadline.aborted && !signal?.aborted) throw new Error("视频多帧预览超过60秒，已停止并等待本地组件退出；原文件未修改");
      throw error;
    }
  }
  private async extractFrame(file: string, seconds: number, info: Omit<AiMediaInfo, "path" | "size">, edge: number, signal?: AbortSignal): Promise<DecodedAiImage> {
    if (!info.width || !info.height || info.width * info.height > 40_000_000) throw new Error("视频分辨率未知或超过4000万像素解码上限");
    const bytes = await this.execute("ffmpeg", ["-v", "error", "-nostdin", "-threads", "1", "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-ss", String(seconds), "-i", file,
      // Pin accurate bit-exact scaling/chroma rather than FFmpeg's automatic
      // fast path: the portable 8.1.3 build otherwise produces colored stripes
      // at some enlarged widths. Do not globally disable decoder CPU features.
      "-map", "0:v:0", "-an", "-sn", "-dn", "-frames:v", "1", "-vf", `scale=${edge}:${edge}:force_original_aspect_ratio=decrease:flags=accurate_rnd+bitexact`,
      "-pix_fmt", "yuvj420p", "-threads", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"], 4 * 1024 * 1024, signal);
    const image = await this.image(bytes, signal);
    return { ...image, originalWidth: info.width, originalHeight: info.height, warnings: [`仅提取第${seconds}秒的一帧，不能据此断言全片无人或替代视频授权。`, ...image.warnings] };
  }
  private async execute(name: "ffprobe" | "ffmpeg", args: string[], maxBytes: number, signal?: AbortSignal, timeoutMs = 20_000): Promise<Buffer> {
    throwIfAiAborted(signal);
    if (this.processesRunning >= 2) throw new Error("已有音视频正在分析，请稍后再试");
    const executable = (this.options.resolveBinary ?? resolveAiMediaBinary)(name);
    this.processesRunning++;
    try {
      return await new Promise<Buffer>((resolve, reject) => {
        const env: NodeJS.ProcessEnv = {};
        for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL"]) if (process.env[key]) env[key] = process.env[key];
        const child = (this.options.spawnProcess ?? spawn)(executable, args, { shell: false, windowsHide: true, env, cwd: path.dirname(executable), stdio: ["ignore", "pipe", "ignore"] });
        const chunks: Buffer[] = []; let size = 0; let settled = false; let failure: Error | undefined;
        // Keep the concurrency slot and snapshot until the child has really
        // exited; kill() alone is not proof of process termination on Windows.
        let unwatch = () => {};
        const fail = (error: Error) => { if (settled || failure) return; failure = error; child.kill(); };
        const timer = setTimeout(() => fail(new Error("媒体分析超时，已停止；原文件未修改")), this.options.timeoutMs ?? timeoutMs);
        child.stdout.on("data", (chunk: Buffer) => { if (failure) return; size += chunk.length; if (size > maxBytes) fail(new Error("媒体分析输出超过安全上限")); else chunks.push(chunk); });
        child.once("error", () => { failure ??= new Error(`无法启动${name}媒体组件`); });
        child.once("close", code => {
          if (settled) return; settled = true; clearTimeout(timer); unwatch();
          const error = failure ?? (code === 0 ? undefined : new Error("媒体损坏、格式不支持或组件处理失败；未自动重试"));
          error ? reject(error) : resolve(Buffer.concat(chunks));
        });
        unwatch = watchAiAbort(signal, fail);
      });
    } finally { this.processesRunning--; }
  }
}
