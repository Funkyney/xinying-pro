import { setTimeout as delay } from "node:timers/promises";
import { AppError } from "../../core/errors";

/** Only call for an independently known read operation. Never wraps CREATE,
 * uploads, OAuth, context mutation or a write whose response was lost. */
export async function retryOfficialRead<T>(read: () => Promise<T>, assertCurrent: () => void = () => undefined,
  wait: (milliseconds: number) => Promise<unknown> = milliseconds => delay(milliseconds)): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    assertCurrent();
    try { return await read(); }
    catch (error) {
      const details = error instanceof AppError ? error.details as { httpStatus?: number; retryAfterMs?: number } | undefined : undefined;
      const transient = error instanceof AppError && (error.code === "OFFICIAL_MCP_TRANSPORT_INTERRUPTED"
        || error.code === "OFFICIAL_MCP_HTTP_ERROR" && (details?.httpStatus === 429 || (details?.httpStatus ?? 0) >= 500 && (details?.httpStatus ?? 0) <= 599));
      const cooldown = details?.retryAfterMs;
      // One bounded retry. A longer server cooldown is surfaced, not ignored.
      if (attempt >= 1 || !transient || cooldown !== undefined && (!Number.isFinite(cooldown) || cooldown > 5_000 || cooldown < 0)) throw error;
      assertCurrent();
      await wait(Math.max(250, cooldown ?? 0));
    }
  }
}
