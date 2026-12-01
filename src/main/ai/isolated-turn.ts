import { AI_MODEL } from "../../shared/ai-contracts";
import type { CodexRpc } from "./rpc";

/** Correlate early/late events with the actual receipt; no retries or tool permissions. */
export async function isolatedAiTurn(rpc: CodexRpc, threadId: string, input: unknown[], signal: AbortSignal,
  options: { timeoutMs?: number; maxCharacters?: number; outputSchema?: unknown } = {}): Promise<{ text: string; deltas: number }> {
  signal.throwIfAborted(); const timeoutMs = options.timeoutMs ?? 60_000;
  return new Promise((resolve, reject) => {
    let turnId = "", text = "", deltas = 0, done = false, bufferedCharacters = 0; const buffered: any[] = [];
    const cleanup = () => { clearTimeout(timer); rpc.removeListener("notification", notification); rpc.removeListener("closed", closed); signal.removeEventListener("abort", cancelled); };
    const fail = (error: Error) => { if (done) return; done = true; cleanup(); reject(error); };
    const cancelled = () => fail(Error("隔离模型操作已停止；未自动重试"));
    const closed = () => fail(Error("隔离模型引擎连接中断；未自动重试"));
    const notification = (event: any) => {
      if (event.params?.threadId !== threadId || done) return;
      if (event.method === "model/rerouted") { fail(Error("已阻止指定模型切换")); return; }
      if (!turnId) {
        bufferedCharacters += JSON.stringify(event).length;
        if (buffered.length >= 256 || bufferedCharacters > 512 * 1024) fail(Error("隔离模型事件超过限制")); else buffered.push(event);
        return;
      }
      const params = event.params; if ((params.turnId ?? params.turn?.id) !== turnId) return;
      if (event.method === "item/agentMessage/delta" && typeof params.delta === "string") { text += params.delta; deltas++; }
      if (event.method === "item/completed" && params.item?.type === "agentMessage" && !deltas) text = String(params.item.text ?? "");
      if (text.length > (options.maxCharacters ?? 16_384)) { fail(Error("隔离模型回复超过限制")); return; }
      if (event.method === "turn/completed") {
        if (params.turn.status !== "completed") fail(Error("隔离模型回复未完成；未自动重试"));
        else { done = true; cleanup(); resolve({ text, deltas }); }
      }
    };
    const timer = setTimeout(() => { fail(Error("隔离模型操作超时；未自动重试")); rpc.close(); }, timeoutMs);
    rpc.on("notification", notification); rpc.once("closed", closed); signal.addEventListener("abort", cancelled, { once: true });
    void rpc.request("turn/start", { threadId, model: AI_MODEL, effort: "low", input,
      ...(options.outputSchema ? { outputSchema: options.outputSchema } : {}) }, timeoutMs).then(value => {
      if (done) return;
      if (typeof value?.turn?.id !== "string" || !value.turn.id) { fail(Error("引擎没有返回隔离模型轮次编号")); return; }
      turnId = value.turn.id; for (const event of buffered) notification(event); buffered.length = 0;
    }, fail);
  });
}
