import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { DARWIN_PYTHON_RECIPE, darwinPythonSource, type DarwinPythonTarget } from "./darwin-python-archive";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import type { AiPythonRuntime } from "./python-runtime";
import type { DarwinPythonWorkerInput } from "./darwin-python-worker";

export interface DarwinPythonRuntimeOptions {
  arch?: string; resourcesPath?: string; packaged?: boolean; developmentRoot?: string;
  /** Explicit developer/test sources only, never renderer/model input. */
  archiveRoot?: string; workerPath?: string;
}

/** Pro-private, fixed-source runtime. No constructor IO, automatic network,
 * Python execution or PATH lookup. Every prepare (including post-approval)
 * re-verifies original archive bytes and the ENTIRE private installation. */
export class AiDarwinPythonRuntime {
  private readonly target: DarwinPythonTarget;
  private readonly archive: string;
  private readonly executable: string;
  private readonly workerPath: string;
  private verified = false;
  private closed = false;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<Promise<void>, AbortController>();
  private maintenance: { controller: AbortController; done: Promise<unknown> } | null = null;
  constructor(private readonly stateRoot: string, options: DarwinPythonRuntimeOptions = {}) {
    const target = `darwin-${options.arch ?? process.arch}`;
    const source = darwinPythonSource(target); this.target = target as DarwinPythonTarget;
    if (!path.isAbsolute(stateRoot)) throw Error("Mac Python 需要 Pro 私有绝对目录");
    const resources = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const packaged = options.packaged ?? Boolean(process.versions.electron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp);
    const useResources = Boolean(options.resourcesPath) || packaged;
    if (!options.archiveRoot && useResources && !resources) throw Error("Mac Python 安装资源路径缺失；未回退到开发目录或系统 PATH");
    const archives = options.archiveRoot ?? (useResources
      ? path.join(resources!, "python-runtime-darwin", "archives")
      : path.join(options.developmentRoot ?? path.resolve(__dirname, "../../..", "vendor/python-runtime-darwin"), "darwin-universal", "archives"));
    this.archive = path.join(archives, `${target}-${DARWIN_PYTHON_RECIPE.releaseTag}.tar.gz`);
    this.executable = path.join(stateRoot, "python-runtime-cache", DARWIN_PYTHON_RECIPE.releaseTag, target, ...source.executable.split("/"));
    this.workerPath = options.workerPath ?? path.join(__dirname, "darwin-python-worker.js");
  }
  resolve(): AiPythonRuntime {
    if (this.maintenance) throw Error("正在维护 Mac Python 缓存，暂不能运行脚本");
    if (this.closed || !this.verified) throw Error("Mac 自管 Python 尚未准备或核验；运行脚本时将后台检查，不使用系统 PATH。此状态不代表已通过 Mac 实机验收。");
    const stat = fs.lstatSync(this.executable);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.realpathSync(this.executable) !== this.executable) throw Error("Mac Python 解释器身份已变化，需要重新核验");
    return { executable: this.executable, source: "managed-cache", version: DARWIN_PYTHON_RECIPE.version };
  }
  prepare(signal: AbortSignal): Promise<void> {
    if (this.closed) return Promise.reject(Error("Mac Python 运行管理已关闭"));
    if (this.maintenance) return Promise.reject(Error("正在维护 Mac Python 缓存，未启动准备"));
    const controller = new AbortController(), combined = AbortSignal.any([signal, controller.signal]);
    // Serialize even across conversations; a queued cancelled request never
    // starts a worker or races a preceding stage/verification for this cache.
    const operation = this.tail.catch(() => {}).then(async () => {
      throwIfAiAborted(combined);
      try { await this.worker(combined); throwIfAiAborted(combined); this.verified = true; }
      catch (error) { this.verified = false; throw error; }
    });
    this.tail = operation; this.pending.set(operation, controller);
    void operation.then(() => this.pending.delete(operation), () => this.pending.delete(operation));
    return operation;
  }
  maintain<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.closed || this.maintenance || this.pending.size) return Promise.reject(Error("Mac Python 正在准备、维护或关闭，请等待后台工作实际退出"));
    const controller = new AbortController();
    this.verified = false;
    const done = Promise.resolve().then(() => { throwIfAiAborted(controller.signal); return operation(controller.signal); });
    const owner = { controller, done }; this.maintenance = owner;
    void done.then(() => { if (this.maintenance === owner) this.maintenance = null; }, () => { if (this.maintenance === owner) this.maintenance = null; });
    return done;
  }
  cancelPending(): void { for (const controller of this.pending.values()) controller.abort(); this.maintenance?.controller.abort(); }
  async shutdown(): Promise<void> { this.closed = true; this.cancelPending(); await Promise.allSettled([...this.pending.keys(), ...(this.maintenance ? [this.maintenance.done] : [])]); this.verified = false; }
  private worker(signal: AbortSignal): Promise<void> {
    throwIfAiAborted(signal);
    const cancellation = new SharedArrayBuffer(4);
    const input: DarwinPythonWorkerInput = { stateRoot: this.stateRoot, archive: this.archive, target: this.target, cancellation };
    return new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(this.workerPath, { workerData: input, env: {}, execArgv: [], stdin: false, stdout: true, stderr: true,
          resourceLimits: { maxOldGenerationSizeMb: 512 } });
      } catch (error) { reject(error); return; }
      // Drain bounded-by-code diagnostics; nothing from this environment or the
      // worker's stdout is forwarded to a model or persisted as an approval.
      worker.stdout?.resume(); worker.stderr?.resume();
      let result: unknown; let failure: Error | undefined; let messages = 0;
      const unwatch = watchAiAbort(signal, () => { Atomics.store(new Int32Array(cancellation), 0, 1); });
      worker.on("message", value => { messages++; result = value; });
      worker.once("error", error => { failure = error; });
      // A message, error, timeout or cancellation is NOT actual completion.
      // Do not terminate filesystem work and pretend it has drained.
      worker.once("exit", code => {
        unwatch();
        if (signal.aborted) { reject(Error("Mac Python 准备已停止，后台工作已退出；未启动脚本，暂存文件可能保留")); return; }
        if (failure) { reject(failure); return; }
        const response = result as { ok?: unknown; error?: unknown } | null;
        if (messages !== 1 || !response || typeof response !== "object" || response.ok !== true || code !== 0) {
          reject(Error(typeof response?.error === "string" ? response.error.slice(0, 1600) : "Mac Python 后台工作未返回可靠完成回执")); return;
        }
        resolve();
      });
    });
  }
}
