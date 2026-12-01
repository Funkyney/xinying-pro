import { EventEmitter } from "node:events";
import type { Readable, Writable } from "node:stream";

export interface RpcProcess extends EventEmitter {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  kill(signal?: NodeJS.Signals): boolean;
}
interface Pending { resolve(value: any): void; reject(error: Error): void; timer: NodeJS.Timeout }

/** App Server JSONL. No shell, secrets, or unbounded diagnostic buffers. */
export class CodexRpc extends EventEmitter {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private buffer = "";
  private closed = false;
  private stopping = false;
  private resolveExit!: () => void;
  private readonly processExit = new Promise<void>(resolve => { this.resolveExit = resolve; });
  constructor(private readonly child: RpcProcess, private readonly timeoutMs = 30_000) {
    super();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.ingest(chunk));
    child.stderr.on("data", () => { /* Never forward raw engine diagnostics: they may contain request data. */ });
    child.on("error", () => this.finish(new Error("AI 引擎无法启动，请检查安装及系统权限")));
    child.on("exit", () => this.finish(new Error("AI 引擎已退出；当前操作未自动重试")));
    // Protocol cancellation is immediate, but only close means the child has
    // exited AND released its stdio handles. Windows state may still be locked
    // between finish()/kill() and this event.
    child.once("close", () => {
      this.finish(new Error("AI 引擎已退出；当前操作未自动重试"));
      this.resolveExit(); this.emit("processClosed");
    });
    child.stdin.on("error", () => this.finish(new Error("AI 引擎连接已关闭")));
  }
  request(method: string, params: unknown, timeoutMs = this.timeoutMs): Promise<any> {
    if (this.closed) return Promise.reject(new Error("AI 引擎未连接"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`AI 引擎请求超时（${method}），未自动重试`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ id, method, params }); }
      catch { clearTimeout(timer); this.pending.delete(id); reject(new Error("AI 引擎发送失败")); }
    });
  }
  notify(method: string, params?: unknown): void { this.write({ method, ...(params === undefined ? {} : { params }) }); }
  respond(id: string | number, result: unknown): void { if (!this.closed) this.write({ id, result }); }
  rejectRequest(id: string | number, message: string): void {
    if (!this.closed) this.write({ id, error: { code: -32601, message } });
  }
  close(): void {
    if (this.stopping) return;
    this.stopping = true;
    this.finish(new Error("AI 引擎已关闭"));
    this.child.stdin.end();
    this.child.kill();
  }
  async waitForExit(timeoutMs = 5000): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([this.processExit, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("AI 引擎尚未退出，未释放本地数据目录；请稍后重试")), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  private write(value: unknown): void { this.child.stdin.write(`${JSON.stringify(value)}\n`); }
  private ingest(chunk: string): void {
    if (this.closed) return;
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer, "utf8") > 16 * 1024 * 1024) {
      this.finish(new Error("AI 引擎响应超过安全限制")); this.child.kill(); return;
    }
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline).trim(); this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let value: any;
      try { value = JSON.parse(line); } catch { this.finish(new Error("AI 引擎返回了无效协议数据")); this.child.kill(); return; }
      if (!value || typeof value !== "object") continue;
      if (typeof value.method === "string") {
        this.emit(value.id === undefined ? "notification" : "serverRequest", value);
      } else if (typeof value.id === "number") {
        const request = this.pending.get(value.id);
        if (!request) continue;
        clearTimeout(request.timer); this.pending.delete(value.id);
        if (value.error) request.reject(new Error(String(value.error.message ?? "AI 引擎请求失败")));
        else request.resolve(value.result);
      }
    }
  }
  private finish(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear(); this.buffer = "";
    this.emit("closed", error);
  }
}
