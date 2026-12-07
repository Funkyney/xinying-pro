import path from "node:path";
import { Worker, type WorkerOptions } from "node:worker_threads";
import type { AiDocumentReadOptions, AiDocumentText, AiDocumentWindow, AiDocumentWindowOptions } from "../../shared/ai-contracts";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { resolveAiDocumentWindow, validateAiDocumentWindowResult } from "./document-window";

export const AI_DOCUMENT_EXTENSIONS = new Set([".pdf", ".docx", ".xlsx", ".pptx", ".zip"]);
export const AI_DOCUMENT_MAX_BYTES = 32 * 1024 * 1024;
export interface AiDocumentReader {
  parse(bytes: Uint8Array, extension: string, signal?: AbortSignal): Promise<AiDocumentText>;
  read?(bytes: Uint8Array, extension: string, options: AiDocumentWindowOptions, signal?: AbortSignal): Promise<AiDocumentWindow>;
}

/** Parse untrusted documents off the UI/main thread. The worker receives bytes,
 * not a file path or credentials; no macros, formulas, URLs or embedded scripts run. */
export class AiDocumentParser implements AiDocumentReader {
  private running = 0;
  constructor(private readonly options: {
    timeoutMs?: number;
    createWorker?: (options: WorkerOptions) => Worker;
  } = {}) {}

  parse(bytes: Uint8Array, extension: string, signal?: AbortSignal): Promise<AiDocumentText> {
    return this.run(bytes, extension, undefined, signal);
  }
  async read(bytes: Uint8Array, extension: string, options: AiDocumentReadOptions = {}, signal?: AbortSignal): Promise<AiDocumentWindow> {
    return this.run(bytes, extension, resolveAiDocumentWindow(extension, options), signal) as Promise<AiDocumentWindow>;
  }
  private async run(bytes: Uint8Array, extension: string, window: AiDocumentWindowOptions | undefined, signal?: AbortSignal): Promise<AiDocumentText> {
    throwIfAiAborted(signal);
    if (!AI_DOCUMENT_EXTENSIONS.has(extension)) throw new Error("暂不支持该文档格式；请使用 PDF、DOCX、XLSX、PPTX 或 ZIP");
    if (!bytes.length || bytes.byteLength > AI_DOCUMENT_MAX_BYTES) throw new Error("文档为空或超过单次 32 MB 解析上限");
    if (this.running >= 2) throw new Error("已有文档正在解析，请稍后再试");
    this.running++;
    let worker: Worker | undefined;
    let timer: NodeJS.Timeout | undefined;
    let unwatch = () => {};
    try {
      // Copy only this file's bytes: a Buffer's pooled backing store may contain
      // unrelated data and must never be transferred to a worker.
      const data = Uint8Array.from(bytes);
      const workerOptions: WorkerOptions = {
        workerData: { bytes: data, extension, ...(window ? { window } : {}) }, transferList: [data.buffer],
        env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 24, stackSizeMb: 4 },
      };
      worker = this.options.createWorker?.(workerOptions) ?? new Worker(path.join(__dirname, "document-worker.js"), workerOptions);
      return await new Promise<AiDocumentText>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error, value?: AiDocumentText) => {
          if (settled) return; settled = true; clearTimeout(timer);
          error ? reject(error) : resolve(value!);
        };
        unwatch = watchAiAbort(signal, error => finish(error));
        timer = setTimeout(() => finish(new Error("文档解析超时，已停止；可拆分文档后重试")), this.options.timeoutMs ?? 20_000);
        worker!.once("message", (message: { result?: AiDocumentText; error?: string }) => {
          if (message.error) finish(new Error(message.error));
          else if (!message.result || typeof message.result.text !== "string" || message.result.text.length > (window?.maxCharacters ?? 120_000)) finish(new Error("文档解析返回无效内容"));
          else {
            try { finish(undefined, window ? validateAiDocumentWindowResult(message.result, window) : message.result); }
            catch { finish(new Error("文档分段解析返回无效内容")); }
          }
        });
        worker!.once("error", () => finish(new Error("文档解析失败或超过资源上限；原文件未修改")));
        worker!.once("exit", () => finish(new Error("文档解析未完成；原文件未修改")));
      });
    } finally { unwatch(); clearTimeout(timer); await worker?.terminate(); this.running--; }
  }
}
