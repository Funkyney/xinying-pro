import fs from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { waitForSnapshot } from "../scripts/lib/wait-for-snapshot.mjs";

afterEach(() => vi.useRealTimers());

describe("native verifier snapshot polling", () => {
  it("awaits each read and does not accept a Promise resolving to a false condition", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    let reads = 0, active = 0, maxActive = 0, settled = false;
    const waiting = waitForSnapshot(async () => {
      reads++; active++; maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 10)); active--;
      return { phase: reads === 3 ? "completed" : "running" };
    }, state => state.phase === "completed", { label: "actual terminal snapshot", intervalMs: 5, timeoutMs: 100 });
    void waiting.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(29); expect(settled).toBe(false); expect(reads).toBe(2);
    await vi.advanceTimersByTimeAsync(11); await expect(waiting).resolves.toEqual({ phase: "completed" });
    expect(reads).toBe(3); expect(maxActive).toBe(1);
  });

  it("returns the exact accepted snapshot without a second read", async () => {
    const state = { requests: 1 }, read = vi.fn(async () => state);
    expect(await waitForSnapshot(read, value => value.requests === 1, { label: "request dispatch" })).toBe(state);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("times out without disclosing snapshot data or retrying after the deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const read = vi.fn(async () => ({ privatePrompt: "DO NOT DISCLOSE" }));
    const waiting = waitForSnapshot(read, () => false, { label: "fixture state", intervalMs: 5, timeoutMs: 12 });
    const rejected = expect(waiting).rejects.toThrow(/^Timed out waiting for fixture state$/);
    await vi.advanceTimersByTimeAsync(12); await rejected; expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(100); expect(read).toHaveBeenCalledTimes(3);
  });

  it("cannot turn an observation timeout into proof that the underlying work stopped", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    let finish, active = true;
    const waiting = waitForSnapshot(() => new Promise(resolve => { finish = () => { active = false; resolve(true); }; }), value => value,
      { label: "late read", timeoutMs: 10 });
    const rejected = expect(waiting).rejects.toThrow("Timed out waiting for late read");
    await vi.advanceTimersByTimeAsync(20); expect(active).toBe(true);
    finish(); await rejected; expect(active).toBe(false);
  });

  it("propagates read errors without retry or assuming readiness", async () => {
    const error = new Error("IPC disconnected"), read = vi.fn(async () => { throw error; });
    await expect(waitForSnapshot(read, () => true, { label: "IPC" })).rejects.toBe(error);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each([async () => false, () => Promise.reject(new Error("bad predicate")), () => 1, () => ({}), () => undefined])(
    "rejects non-boolean and async readiness instead of accepting truthy values", async ready => {
      await expect(waitForSnapshot(async () => 1, ready, { label: "strict readiness" })).rejects.toThrow("synchronous boolean");
    },
  );

  it.each([{ label: "" }, { label: "state", timeoutMs: 0 }, { label: "state", intervalMs: 0 }, { label: "state", timeoutMs: Infinity }])(
    "rejects invalid options before reading", async options => {
      const read = vi.fn(); await expect(waitForSnapshot(read, () => true, options)).rejects.toThrow(TypeError); expect(read).not.toHaveBeenCalled();
    },
  );

  it("does not permit async waitForFunction callbacks in any checked-in verifier", () => {
    const failures: string[] = [];
    const visit = (node: unknown, file: string) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { for (const child of node) visit(child, file); return; }
      const value = node as Record<string, any>;
      if (value.type === "CallExpression" && value.callee?.type === "MemberExpression"
        && (value.callee.property?.name === "waitForFunction" || value.callee.property?.value === "waitForFunction")
        && value.arguments?.[0]?.async) failures.push(`${file}:${value.loc.start.line}`);
      for (const child of Object.values(value)) if (child && typeof child === "object") visit(child, file);
    };
    for (const file of fs.readdirSync("scripts").filter(name => /^verify-.*\.mjs$/.test(name))) {
      visit(parse(fs.readFileSync(path.join("scripts", file), "utf8"), { sourceType: "module" }), file);
    }
    expect(failures).toEqual([]);
  });
});
