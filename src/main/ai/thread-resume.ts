import type { CodexRpc } from "./rpc";

/** The native server can emit thread/closed before its closing registry has
 * released the ID. Only its explicit rejection permits retrying this local
 * resume handshake; never replay turn/start, tools, or a model request. */
export async function resumeAiThread(rpc: Pick<CodexRpc, "request" | "on" | "removeListener">,
  params: { threadId: string; [key: string]: unknown }, signal?: AbortSignal, closingTimeoutMs = 5000): Promise<any> {
  const closing = `thread ${params.threadId} is closing; retry thread/resume after the thread is closed`;
  let deadline: number | undefined;
  for (;;) {
    if (signal?.aborted) throw Error("AI 对话恢复已停止，未发送模型请求");
    try { return await rpc.request("thread/resume", params); }
    catch (error) {
      if (!(error instanceof Error) || error.message !== closing) throw error;
      deadline ??= Date.now() + closingTimeoutMs;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw Error("AI 原对话仍在关闭，未发送模型请求；请稍后重试");
      await new Promise<void>((resolve, reject) => {
        let timer: NodeJS.Timeout | undefined;
        const cleanup = () => { clearTimeout(timer); rpc.removeListener("closed", closed); signal?.removeEventListener("abort", aborted); };
        const closed = () => { cleanup(); reject(Error("AI 引擎已关闭，未发送模型请求")); };
        const aborted = () => { cleanup(); reject(Error("AI 对话恢复已停止，未发送模型请求")); };
        rpc.on("closed", closed); signal?.addEventListener("abort", aborted, { once: true });
        if (signal?.aborted) { aborted(); return; }
        timer = setTimeout(() => { cleanup(); resolve(); }, Math.min(100, remaining));
      });
    }
  }
}
