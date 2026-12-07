import { setTimeout } from "node:timers/promises";

/** A rejected inference has not released any output/tool call to the engine.
 * Never use this for uploads, transcription, generation, lost responses, or
 * already-started SSE. It may consume extra inference quota, not repeat tools. */
export function aiRejectedInferenceRetryDelay(response: Response, retries: number): number | null {
  if (![502, 503, 504].includes(response.status) || !Number.isInteger(retries) || retries < 0 || retries >= 2) return null;
  const value = response.headers.get("retry-after");
  if (value !== null) {
    const seconds = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
    if (Number.isFinite(seconds)) return seconds > 5 ? null : Math.max(0, Math.round(seconds * 1000));
  }
  return [400, 1200][retries];
}

export async function waitAiInferenceRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await setTimeout(milliseconds, undefined, { signal });
  signal.throwIfAborted();
}
