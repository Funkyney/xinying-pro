/** Cancellation is an execution boundary, not just a hidden-result flag. */
export function throwIfAiAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("AI 操作已停止或文件权限已变更");
}

export function watchAiAbort(signal: AbortSignal | undefined, stop: (error: Error) => void): () => void {
  const abort = () => stop(new Error("AI 操作已停止或文件权限已变更"));
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  return () => signal?.removeEventListener("abort", abort);
}
