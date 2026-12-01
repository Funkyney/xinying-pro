import type { CodexRpc } from "./rpc";

/** Config writes do not replace a loaded thread's Skill snapshot. Wait for the
 * real unload before resuming the SAME persistent thread with its new scope.
 * Merely acknowledging unsubscribe is not evidence that the thread unloaded. */
export function unloadAiThread(rpc: Pick<CodexRpc, "request" | "on" | "removeListener">, threadId: string, signal?: AbortSignal, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false, acknowledged = false, unloaded = false;
    let timer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      rpc.removeListener("notification", notification); rpc.removeListener("closed", closed);
      signal?.removeEventListener("abort", aborted);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; cleanup(); error ? reject(error) : resolve();
    };
    const ready = () => { if (acknowledged && unloaded) finish(); };
    const notification = (event: { method: string; params?: { threadId?: string } }) => {
      if (event.method !== "thread/closed" || event.params?.threadId !== threadId) return;
      unloaded = true; ready();
    };
    const closed = () => finish(new Error("切换技能时 AI 引擎已关闭，未发送模型请求"));
    const aborted = () => finish(new Error("技能切换已停止，未发送模型请求"));
    rpc.on("notification", notification); rpc.on("closed", closed); signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) { aborted(); return; }
    timer = setTimeout(() => finish(new Error("切换技能时旧对话未确认卸载，未发送模型请求；可以稍后重试")), timeoutMs);
    // Attach both handlers immediately: cancellation may close the RPC while
    // its unsubscribe request is still outstanding.
    const received = (result: { status?: string } | null | undefined) => {
      if (settled) return;
      const status = result?.status;
      if (status !== "unsubscribed" && status !== "notSubscribed" && status !== "notLoaded") {
        finish(new Error("AI 引擎未确认对话卸载状态，未发送模型请求")); return;
      }
      acknowledged = true;
      if (status === "notLoaded") unloaded = true;
      ready();
    };
    const failed = (error: unknown) => finish(error instanceof Error ? error : new Error("AI 对话卸载失败，未发送模型请求"));
    try { void rpc.request("thread/unsubscribe", { threadId }, timeoutMs).then(received, failed); }
    catch (error) { failed(error); }
  });
}
