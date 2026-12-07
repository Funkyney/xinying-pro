import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/core/errors";
import { retryOfficialRead } from "../src/main/official-mcp/read-retry";

describe("bounded official read retries (never writes)", () => {
  it("retries one interrupted read and retains the returned object", async () => {
    const result = { data: { material_id: 42 } };
    const read = vi.fn().mockRejectedValueOnce(new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "lost read")).mockResolvedValue(result);
    const guard = vi.fn(), wait = vi.fn(async () => undefined);
    expect(await retryOfficialRead(read, guard, wait)).toBe(result);
    expect(read).toHaveBeenCalledTimes(2); expect(wait).toHaveBeenCalledExactlyOnceWith(250);
    expect(guard).toHaveBeenCalledTimes(3);
  });
  it("does not turn repeated outages into unbounded polling", async () => {
    const error = new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "offline"), read = vi.fn().mockRejectedValue(error), wait = vi.fn(async () => undefined);
    await expect(retryOfficialRead(read, undefined, wait)).rejects.toBe(error);
    expect(read).toHaveBeenCalledTimes(2); expect(wait).toHaveBeenCalledOnce();
  });
  it.each([401, 403, 404, 400])("never retries HTTP %s", async httpStatus => {
    const error = new AppError("OFFICIAL_MCP_HTTP_ERROR", "rejected", { httpStatus }), read = vi.fn().mockRejectedValue(error), wait = vi.fn(async () => undefined);
    await expect(retryOfficialRead(read, undefined, wait)).rejects.toBe(error);
    expect(read).toHaveBeenCalledOnce(); expect(wait).not.toHaveBeenCalled();
  });
  it.each(["OFFICIAL_AUTH_REQUIRED", "OFFICIAL_MCP_REJECTED", "OFFICIAL_MCP_CONNECTION_CHANGED", "OFFICIAL_MCP_INVALID_RESPONSE", "OFFICIAL_SUBMISSION_UNKNOWN"])("never replays %s", async code => {
    const error = new AppError(code, "stop"), read = vi.fn().mockRejectedValue(error), wait = vi.fn(async () => undefined);
    await expect(retryOfficialRead(read, undefined, wait)).rejects.toBe(error);
    expect(read).toHaveBeenCalledOnce(); expect(wait).not.toHaveBeenCalled();
  });
  it.each([429, 500, 502, 503])("honors a bounded server cooldown for HTTP %s", async httpStatus => {
    const read = vi.fn().mockRejectedValueOnce(new AppError("OFFICIAL_MCP_HTTP_ERROR", "temporary", { httpStatus, retryAfterMs: 1500 })).mockResolvedValue("ready");
    const wait = vi.fn(async () => undefined);
    expect(await retryOfficialRead(read, undefined, wait)).toBe("ready"); expect(wait).toHaveBeenCalledExactlyOnceWith(1500);
  });
  it.each([6000, Infinity, -1, NaN])("does not ignore an excessive or invalid server cooldown %s", async retryAfterMs => {
    const error = new AppError("OFFICIAL_MCP_HTTP_ERROR", "wait", { httpStatus: 429, retryAfterMs });
    const read = vi.fn().mockRejectedValue(error), wait = vi.fn(async () => undefined);
    await expect(retryOfficialRead(read, undefined, wait)).rejects.toBe(error); expect(read).toHaveBeenCalledOnce(); expect(wait).not.toHaveBeenCalled();
  });
  it("checks cancellation/identity again after waiting, before sending a retry", async () => {
    let cancelled = false;
    const read = vi.fn().mockRejectedValue(new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "offline")), wait = vi.fn(async () => { cancelled = true; });
    await expect(retryOfficialRead(read, () => { if (cancelled) throw new AppError("OFFICIAL_JOB_CANCELLED", "cancelled"); }, wait)).rejects.toMatchObject({ code: "OFFICIAL_JOB_CANCELLED" });
    expect(read).toHaveBeenCalledOnce();
  });
});
