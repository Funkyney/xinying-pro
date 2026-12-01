import type { CodexRpc } from "./rpc";
import { watchAiAbort } from "./cancellation";

/** Acknowledgement is not completion. Require this thread's native compaction
 * item to finish AND its same turn to complete. Never start a normal turn or
 * retry the operation when attribution/receipt is unknown. */
export async function compactAiThread(rpc: Pick<CodexRpc, "on" | "removeListener" | "request">, threadId: string, signal: AbortSignal,
  progress: (stage: "started" | "compacted") => void = () => {}): Promise<void> {
  if (signal.aborted) throw Error("上下文整理已停止，未自动重试");
  let accepted = false, terminal = false, turn: string | undefined, item: string | undefined, itemCompleted = false, turnCompleted = false;
  let resolve!: () => void, reject!: (error: Error) => void;
  const done = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  // Keep rejection handled while the RPC acknowledgement is still pending.
  void done.catch(() => undefined);
  const fail = (message: string) => { if (!terminal) { terminal = true; reject(Error(message)); } };
  const settle = () => { if (!terminal && accepted && itemCompleted && turnCompleted) { terminal = true; resolve(); } };
  const identity = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256;
  const ownTurn = (value: unknown): boolean => {
    if (!identity(value)) { fail("上下文整理缺少原生轮次编号，未确认完成"); return false; }
    if (turn && turn !== value) { fail("上下文整理出现不同轮次，未采用不明回执"); return false; }
    turn = value; return true;
  };
  const notification = (event: { method: string; params?: any }) => {
    if (terminal || event.params?.threadId !== threadId) return;
    const { method, params } = event;
    if (method === "thread/closed") { fail("整理期间原对话已关闭，未确认完成"); return; }
    if (method === "model/rerouted") { fail("整理期间服务尝试更换模型，未接受自动降级"); return; }
    const id = params.turnId ?? params.turn?.id;
    if (method === "turn/started") { ownTurn(id); return; }
    if ((method === "item/started" || method === "item/completed") && params.item?.type === "contextCompaction") {
      if (!ownTurn(id) || !identity(params.item.id)) { fail("上下文整理缺少原生项目编号，未确认完成"); return; }
      if (item && item !== params.item.id) { fail("上下文整理出现重复项目，未确认完成"); return; }
      item = params.item.id;
      if (method === "item/completed") { itemCompleted = true; progress("compacted"); }
      else progress("started");
      settle(); return;
    }
    if (method === "turn/completed") {
      if (!ownTurn(id)) return;
      if (params.turn?.status !== "completed") { fail("上下文整理未完成，原记录保留，未自动重试"); return; }
      turnCompleted = true; settle();
    }
  };
  const closed = () => fail("AI 引擎连接中断，上下文整理未确认完成");
  rpc.on("notification", notification); rpc.on("closed", closed);
  const unwatch = watchAiAbort(signal, () => fail("上下文整理已停止；已发送的模型请求不能撤回，未自动重试"));
  try {
    // An abort/closed notification may precede a lost acknowledgement. The
    // service closes its owned engine, but this observer must also release
    // promptly and handle a later rejection without replaying anything.
    const acknowledgement = await Promise.race([rpc.request("thread/compact/start", { threadId }), done]);
    if (signal.aborted) throw Error("上下文整理已停止，未自动重试");
    if (!acknowledgement || typeof acknowledgement !== "object" || Array.isArray(acknowledgement)) throw Error("上下文整理缺少有效接受回执，未确认完成");
    accepted = true; settle(); await done;
    if (signal.aborted) throw Error("上下文整理已停止，未自动重试");
  } finally {
    terminal = true; unwatch(); rpc.removeListener("notification", notification); rpc.removeListener("closed", closed);
  }
}
