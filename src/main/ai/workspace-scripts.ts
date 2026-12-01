import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { XinyingDatabase } from "../../core/database";
import type { AiScriptConfirmation, AiScriptInput, AiScriptRun } from "../../shared/ai-contracts";
import { aiScriptSchema } from "./script-schema";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { redactAiError } from "./security";
import { resolveAiPythonBinary } from "./python-runtime";
import { diagnoseAiScriptFailure } from "./script-runtime-diagnostics";

export interface AiScriptSnapshot { path: string; text: string; version: string }
export interface AiScriptAccess {
  source(candidate: string): AiScriptSnapshot;
  directory(candidate?: string): string;
}
type Confirm = (input: AiScriptConfirmation, signal: AbortSignal) => Promise<boolean>;
interface Runtime { kind: "node" | "python"; executable: string; version: string; flags: string[] }
interface ActiveRun { conversationId: string; controller: AbortController; done: Promise<AiScriptRun> }
const OUTPUT_LIMIT = 48 * 1024;
const stamp = (stat: fs.Stats) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
const sameEntry = (a: fs.Stats, b: fs.Stats) => a.isFile() && b.isFile() && a.dev === b.dev && a.ino === b.ino;
const terminal = (status: AiScriptRun["status"]) => !["preparing-runtime", "running", "awaiting-confirmation"].includes(status);
const scriptKind = (file: string): Runtime["kind"] => {
  const extension = path.extname(file).toLowerCase();
  if ([".js", ".mjs", ".cjs"].includes(extension)) return "node";
  if (extension === ".py") return "python";
  throw new Error("仅支持普通 Node.js（js/mjs/cjs）或 Python（py）脚本，不执行Shell命令");
};

/** Explicit FULL-ACCESS process control, NOT a filesystem/network sandbox.
 * Never expose a shell, inherited Pro credentials, automatic dependency installs
 * or a claim that the ordinary file-tool exclusions can constrain this code. */
export class AiWorkspaceScripts {
  private confirm?: Confirm;
  private maintaining = false;
  private readonly active = new Map<string, ActiveRun>();
  constructor(private readonly database: XinyingDatabase, private readonly secrets: () => string[] = () => [],
    private readonly nodeExecutable = process.execPath, private readonly findPython = resolveAiPythonBinary,
    private readonly preparePython?: (signal: AbortSignal) => Promise<void>) {
    database.migrateSchema("ai-script-runs", () => {
      database.db.exec("CREATE TABLE IF NOT EXISTS ai_script_runs (request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, signature TEXT NOT NULL, record TEXT NOT NULL)");
      database.db.exec("CREATE INDEX IF NOT EXISTS ai_script_runs_by_conversation ON ai_script_runs(conversation_id)");
    });
    for (const row of database.db.prepare("SELECT record FROM ai_script_runs WHERE json_extract(record, '$.status') IN ('preparing-runtime','running','awaiting-confirmation')").all() as { record: string }[]) {
      const record = JSON.parse(row.record) as AiScriptRun;
      this.update(record, record.status === "running" ? "unknown" : "cancelled", record.status === "running"
        ? "上次进程状态未确认；可能已有文件或网络副作用，请人工核对。不会自动再次执行。"
        : "上次运行环境准备或原生确认未完成，脚本尚未启动，没有自动继续运行。");
    }
  }
  setConfirmation(confirm: Confirm): () => void {
    this.confirm = confirm;
    return () => { if (this.confirm === confirm) { this.confirm = undefined; for (const run of this.active.values()) run.controller.abort(); } };
  }
  hasConfirmation(): boolean { return Boolean(this.confirm); }
  async withMaintenance<T>(operation: () => Promise<T>): Promise<T> {
    if (this.maintaining || this.active.size) throw Error("本地脚本正在准备、确认或运行，暂不能维护运行环境；请先等待或停止");
    this.maintaining = true;
    try { return await operation(); } finally { this.maintaining = false; }
  }
  list(conversationId: string, requestId?: string): AiScriptRun[] {
    const rows = requestId ? this.database.db.prepare("SELECT record FROM ai_script_runs WHERE conversation_id = ? AND request_id = ?").all(conversationId, requestId)
      : this.database.db.prepare("SELECT record FROM ai_script_runs WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 12").all(conversationId);
    return (rows as { record: string }[]).map(row => this.clean(JSON.parse(row.record)));
  }
  async stop(conversationId: string, requestId: string): Promise<AiScriptRun> {
    const record = this.list(conversationId, requestId)[0];
    if (!record) throw new Error("此脚本记录不属于当前对话");
    const active = this.active.get(requestId);
    if (active?.conversationId === conversationId) { active.controller.abort(); return active.done; }
    return record;
  }
  run(conversationId: string, raw: AiScriptInput, access: AiScriptAccess, signal: AbortSignal, assertCurrent?: () => void): Promise<AiScriptRun> {
    const input = aiScriptSchema.parse(raw);
    const signature = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const existing = this.database.db.prepare("SELECT conversation_id AS conversationId, signature, record FROM ai_script_runs WHERE request_id = ?").get(input.requestId) as { conversationId: string; signature: string; record: string } | undefined;
    if (existing) {
      if (existing.conversationId !== conversationId || existing.signature !== signature) throw new Error("此脚本请求编号已用于不同操作，未执行新脚本");
      return Promise.resolve(this.clean(JSON.parse(existing.record)));
    }
    const current = () => { throwIfAiAborted(signal); assertCurrent?.(); };
    current();
    if (this.maintaining) throw Error("正在维护本地运行环境，暂不能启动脚本；未创建执行任务");
    if ([...this.active.values()].some(run => run.conversationId === conversationId)) throw new Error("此对话已有脚本待确认或运行，请先停止或核对原请求");
    if (this.active.size >= 2) throw new Error("本机已有两个脚本在处理，请先等待或停止");
    const confirm = this.confirm;
    if (!confirm) throw new Error("脚本执行需要 Pro 主窗口的独立原生确认，当前不可用");
    const source = access.source(input.path);
    if (source.version !== input.expectedVersion) throw new Error("脚本已变化，请重新完整读取并确认，未执行");
    if (this.secrets().some(secret => secret && (source.text.includes(secret) || input.args.some(arg => arg.includes(secret))))) throw new Error("脚本或参数包含 Pro 的私有凭据，拒绝传给子进程；请移除凭据后重新确认");
    const kind = scriptKind(source.path);
    // Node/Windows synchronous behavior remains unchanged. Managed Mac Python
    // must own a durable receipt BEFORE awaiting any worker preparation.
    const runtime = kind === "python" && this.preparePython ? undefined : this.runtime(source.path);
    const cwd = access.directory(input.cwd);
    const cwdStamp = directoryIdentity(cwd);
    const now = new Date().toISOString();
    const record: AiScriptRun = { requestId: input.requestId, path: source.path, sha256: createHash("sha256").update(source.text).digest("hex"),
      runtime: kind, interpreter: runtime?.executable ?? "准备后显示", args: input.args, cwd, timeoutMs: input.timeoutMs, sourcePreview: source.text.slice(0, 1600),
      status: runtime ? "awaiting-confirmation" : "preparing-runtime", stdout: "", stderr: "", outputTruncated: false, exitCode: null,
      message: runtime ? "等待本机确认；尚未运行。这是完整访问进程，不是目录或网络沙箱。" : "正在后台准备并校验 Pro 自管 Python；尚未请求执行确认或启动脚本，可以停止。", createdAt: now, updatedAt: now, startedAt: null, finishedAt: null };
    this.database.db.prepare("INSERT INTO ai_script_runs(request_id, conversation_id, signature, record) VALUES (?,?,?,?)").run(input.requestId, conversationId, signature, JSON.stringify(this.clean(record)));
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    // Register ownership before invoking the native handler, including reentrant
    // cancellation/revocation during confirmation. Completion means real close.
    let resolve!: (record: AiScriptRun) => void; let reject!: (error: unknown) => void;
    const done = new Promise<AiScriptRun>((yes, no) => { resolve = yes; reject = no; });
    this.active.set(input.requestId, { conversationId, controller, done });
    void this.execute(input, source, runtime, cwdStamp, record, confirm, access, combined, current).then(resolve, reject)
      .finally(() => this.active.delete(input.requestId));
    return done;
  }
  private async execute(input: AiScriptInput, source: AiScriptSnapshot, runtime: Runtime | undefined, cwdStamp: string, record: AiScriptRun,
    confirm: Confirm, access: AiScriptAccess, signal: AbortSignal, current: () => void): Promise<AiScriptRun> {
    let snapshot: string | undefined; let snapshotStat: fs.Stats | undefined;
    let launched = false;
    try {
      const recheckSource = () => {
        throwIfAiAborted(signal); current();
        if (this.confirm !== confirm) throw new Error("原生确认处理器已变化，未执行脚本");
        const next = access.source(input.path);
        if (next.path !== source.path || next.version !== source.version || next.text !== source.text) throw new Error("确认或准备期间脚本发生变化，未执行");
        if (access.directory(input.cwd) !== record.cwd || directoryIdentity(record.cwd) !== cwdStamp) throw new Error("确认或准备期间工作目录发生变化，未执行");
      };
      if (!runtime) {
        await this.preparePython!(signal);
        recheckSource();
        runtime = this.runtime(source.path); record.interpreter = runtime.executable;
        this.update(record, "awaiting-confirmation", "运行环境准备完成，等待本机确认；尚未运行。这是完整访问进程，不是目录或网络沙箱。");
      }
      const approvedRuntime = runtime;
      let unwatch = () => {};
      let approved: boolean;
      try {
        const cancelled = new Promise<never>((_resolve, reject) => { unwatch = watchAiAbort(signal, reject); });
        approved = await Promise.race([confirm(this.clean(record), signal), cancelled]);
      } finally { unwatch(); }
      throwIfAiAborted(signal); current();
      if (!approved) return this.update(record, "cancelled", "已取消；没有运行脚本，也没有创建执行副本。");
      recheckSource();
      if (approvedRuntime.kind === "python" && this.preparePython) {
        this.update(record, "preparing-runtime", "原生确认已通过，正在后台重新校验整个 Python 运行环境；尚未启动脚本，可以停止。");
        await this.preparePython(signal);
      }
      const recheck = () => {
        recheckSource();
        const nextRuntime = this.runtime(source.path);
        if (nextRuntime.executable !== approvedRuntime.executable || nextRuntime.version !== approvedRuntime.version) throw new Error("确认期间解释器发生变化，未执行");
      };
      recheck();
      // Preserve the exact approved source privately; no code/media blobs in
      // SQLite. Execute a same-directory copy for relative module/resource
      // compatibility. __file__/__filename WILL differ; dependencies are not frozen.
      if (this.database.db.name === ":memory:") throw new Error("脚本执行需要可持久保存回执的本地数据库");
      const historyRoot = path.join(path.dirname(path.resolve(this.database.db.name)), "ai-script-runs");
      fs.mkdirSync(historyRoot, { recursive: true, mode: 0o700 });
      if (fs.realpathSync(historyRoot) !== historyRoot || !fs.lstatSync(historyRoot).isDirectory()) throw new Error("脚本历史目录身份异常，未执行");
      const history = path.join(historyRoot, input.requestId);
      fs.mkdirSync(history, { mode: 0o700 });
      const archive = path.join(history, `source${path.extname(source.path).toLowerCase()}`);
      fs.writeFileSync(archive, source.text, { flag: "wx", mode: 0o600 });
      snapshot = path.join(path.dirname(source.path), `.xinying-script-${randomUUID()}${path.extname(source.path)}`);
      fs.writeFileSync(snapshot, source.text, { flag: "wx", mode: 0o600 }); snapshotStat = fs.lstatSync(snapshot);
      const profile = path.join(history, "profile"); fs.mkdirSync(profile, { mode: 0o700 });
      recheck();
      record.startedAt = new Date().toISOString();
      this.update(record, "running", "原生确认已通过，正在本机完整访问执行；停止不会撤回已产生的文件或网络副作用。");
      return await this.process(approvedRuntime, snapshot, profile, record, signal, () => { launched = true; });
    } catch (error) {
      return this.update(record, launched ? "unknown" : signal.aborted ? "cancelled" : "failed",
        `${redactAiError(error, this.secrets())}${launched ? "；执行结果不明，请核对文件及外部系统，不自动重试。" : "；未启动脚本。"}`);
    } finally {
      // Delete only the exact app-created entry, never a path replaced by code.
      if (snapshot && snapshotStat) {
        try { if (sameEntry(fs.lstatSync(snapshot), snapshotStat)) fs.unlinkSync(snapshot); } catch { /* Excluded private orphan; no recursive fallback. */ }
      }
    }
  }
  private process(runtime: Runtime, snapshot: string, profile: string, record: AiScriptRun, signal: AbortSignal, onLaunch: () => void): Promise<AiScriptRun> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = {};
      for (const name of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL"]) if (process.env[name]) env[name] = process.env[name];
      // libuv on Windows may restore PATH from the parent when the key is
      // absent. An explicit empty value is required, not mere omission.
      env.PATH = "";
      // Do NOT inherit PATH, proxy/API/session keys, NODE_OPTIONS, PYTHONPATH,
      // external profiles or temp directories. This reduces accidental leakage;
      // approved arbitrary code can still read OS-account-accessible files.
      env.HOME = profile; env.USERPROFILE = profile; env.APPDATA = profile; env.LOCALAPPDATA = profile;
      env.TEMP = profile; env.TMP = profile; env.TMPDIR = profile;
      if (runtime.kind === "node") env.ELECTRON_RUN_AS_NODE = "1";
      let child: ChildProcess;
      try {
        throwIfAiAborted(signal);
        child = spawn(runtime.executable, [...runtime.flags, snapshot, ...record.args], { cwd: record.cwd, env, windowsHide: true, shell: false,
          detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) { resolve(this.update(record, "failed", `${redactAiError(error, this.secrets())}；未启动脚本。`)); return; }
      let spawned = false, outputBytes = 0, stopReason: "stopped" | "timed-out" | undefined, spawnError = false;
      let storageError: unknown;
      const helpers = new Set<Promise<void>>();
      let persistTimer: NodeJS.Timeout | undefined; let hardKill: NodeJS.Timeout | undefined;
      const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
      const append = (channel: "stdout" | "stderr", text: string) => {
        if (!text) return;
        const available = Math.max(0, OUTPUT_LIMIT - outputBytes), bytes = Buffer.from(text);
        if (bytes.length > available) record.outputTruncated = true;
        if (!available) return;
        const accepted = new StringDecoder("utf8").write(bytes.subarray(0, available)); outputBytes += Buffer.byteLength(accepted);
        record[channel] += accepted;
        // Redact across chunk boundaries by sanitizing the whole bounded buffer
        // at persistence/return, not each arbitrary stdout chunk independently.
        if (!persistTimer) persistTimer = setTimeout(() => {
          persistTimer = undefined;
          try { this.persist(record); } catch (error) { storageError = error; stop("stopped"); }
        }, 180);
      };
      child.stdout!.on("data", (chunk: Buffer) => append("stdout", decoders.stdout.write(chunk)));
      child.stderr!.on("data", (chunk: Buffer) => append("stderr", decoders.stderr.write(chunk)));
      child.once("spawn", () => { spawned = true; onLaunch(); });
      child.once("error", () => { spawnError = true; });
      const kill = (hard = false) => {
        if (process.platform === "win32" && child.pid) {
          const systemRoot = process.env.SystemRoot;
          // One fixed, absolute OS utility, literal argv, hidden window; never a
          // shell-built taskkill command. Best effort for ordinary descendants.
          if (systemRoot && path.isAbsolute(systemRoot)) {
            const helper = spawn(path.join(systemRoot, "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, shell: false, stdio: "ignore", env });
            helper.once("error", () => { child.kill(); });
            const closed = new Promise<void>(done => helper.once("close", () => done()));
            helpers.add(closed); void closed.then(() => helpers.delete(closed));
          } else child.kill();
        } else if (child.pid) { try { process.kill(-child.pid, hard ? "SIGKILL" : "SIGTERM"); } catch { child.kill(hard ? "SIGKILL" : "SIGTERM"); } }
        else child.kill();
      };
      const stop = (reason: "stopped" | "timed-out") => {
        if (stopReason) return; stopReason = reason; kill();
        hardKill = setTimeout(() => kill(true), 1000);
      };
      const timeout = setTimeout(() => stop("timed-out"), record.timeoutMs);
      const unwatch = watchAiAbort(signal, () => stop("stopped"));
      child.once("close", async code => {
        unwatch(); clearTimeout(timeout); clearTimeout(hardKill); clearTimeout(persistTimer);
        append("stdout", decoders.stdout.end()); append("stderr", decoders.stderr.end()); clearTimeout(persistTimer);
        record.exitCode = code;
        const status = stopReason ?? (spawnError || code !== 0 ? "failed" : "completed");
        let note = stopReason ? "已等待主进程及其标准输出句柄关闭；已产生的副作用不撤回，不保证终止刻意脱离的后台进程。请核对后再决定是否新建运行。"
          : spawnError && !spawned ? "解释器启动失败，请检查本机依赖；未自动安装或更换解释器。"
          : code === 0 ? "脚本进程已正常退出（退出码0）；这不证明生成、上传或外部业务成功。"
          : `脚本退出码 ${code ?? "未知"}；可能已有副作用，请检查输出，不自动重试。`;
        if (spawned && !stopReason && !spawnError && code !== null && code !== 0) {
          const hint = diagnoseAiScriptFailure(runtime.kind, record.stderr);
          if (hint) { record.failureHint = hint; note += ` ${hint.summary}${hint.nextAction}`; }
        }
        try {
          await Promise.all([...helpers]);
          if (storageError) throw storageError;
          resolve(this.update(record, status, note));
        } catch (error) { reject(error); }
      });
    });
  }
  private runtime(file: string): Runtime {
    const kind = scriptKind(file);
    const executable = fs.realpathSync(kind === "node" ? this.nodeExecutable : this.findPython());
    const stat = fs.statSync(executable);
    if (!path.isAbsolute(executable) || !stat.isFile()) throw new Error("没有可用的本机脚本解释器");
    // The embeddable runtime keeps its stdlib ZIP at index 0. Replacing that
    // entry breaks later imports. Insert the approved script directory instead.
    // -I/-S exclude user-site, sitecustomize, cwd and Python environment config;
    // adjacent explicitly supplied Skill dependencies remain importable.
    const pythonBootstrap = "import sys,os,runpy; sys.version_info >= (3,10) or sys.exit('心影Pro需要Python 3.10+，不会自动安装'); p=sys.argv[1]; sys.argv=sys.argv[1:]; sys.path.insert(0,os.path.dirname(p)); runpy.run_path(p,run_name='__main__')";
    return { kind, executable, version: stamp(stat), flags: kind === "python" ? ["-I", "-S", "-B", "-u", "-X", "utf8", "-c", pythonBootstrap] : [] };
  }
  private clean(record: AiScriptRun): AiScriptRun {
    const secrets = this.secrets();
    const redact = (value: string) => {
      let result = value;
      for (const secret of secrets) if (secret) result = result.split(secret).join("[已隐藏]");
      return result.replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [已隐藏]").replace(/\bsk-[A-Za-z0-9_\-]{8,}/g, "[已隐藏]")
        .replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, "$1[已隐藏]");
    };
    return { ...record, args: record.args.map(redact), sourcePreview: redact(record.sourcePreview), stdout: redact(record.stdout), stderr: redact(record.stderr), message: redact(record.message) };
  }
  private persist(record: AiScriptRun): void {
    record.updatedAt = new Date().toISOString();
    this.database.db.prepare("UPDATE ai_script_runs SET record = ? WHERE request_id = ?").run(JSON.stringify(this.clean(record)), record.requestId);
  }
  private update(record: AiScriptRun, status: AiScriptRun["status"], message: string): AiScriptRun {
    record.status = status; record.message = message;
    if (terminal(status)) record.finishedAt = new Date().toISOString();
    this.persist(record); return this.clean(record);
  }
}

function directoryIdentity(directory: string): string {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("工作目录必须是实际普通文件夹");
  return `${stat.dev}:${stat.ino}`; // Creating the private source copy legitimately changes directory mtime.
}
