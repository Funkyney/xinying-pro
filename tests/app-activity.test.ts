import { describe, expect, it, vi } from "vitest";
import { AppActivityGate } from "../src/main/app-activity";

describe("application IPC activity and irreversible shutdown freeze", () => {
  it("waits for all admitted work, refuses new work and proves idle only after settlement", async () => {
    const gate = new AppActivityGate(); let done!: () => void;
    const admitted = gate.run(() => new Promise<void>(resolve => { done = resolve; }));
    expect(gate.active).toBe(1); expect(() => gate.assertIdle()).toThrow(); gate.freeze();
    let drained = false; const drain = gate.drain().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); await expect(gate.run(() => "forbidden")).rejects.toThrow(/暂停新操作/);
    done(); await admitted; await drain; expect(gate.active).toBe(0); expect(gate.frozen).toBe(true); expect(() => gate.assertIdle()).not.toThrow();
  });
  it("accounts for synchronous exceptions and rejected operations without replay", async () => {
    const gate = new AppActivityGate(); let attempts = 0;
    await expect(gate.run(() => { attempts++; throw Error("failed operation"); })).rejects.toThrow(/failed operation/);
    await expect(gate.run(() => Promise.reject(Error("async failure")))).rejects.toThrow(/async failure/);
    expect(gate.active).toBe(0); expect(attempts).toBe(1); gate.freeze(); await gate.drain();
  });
  it("cannot declare idle while admission is open, even with no current requests", async () => {
    const gate = new AppActivityGate(); expect(() => gate.assertIdle()).toThrow(); await expect(gate.drain()).rejects.toThrow(/尚未阻止/);
    expect(await gate.run(() => 42)).toBe(42); gate.freeze(); gate.freeze(); await gate.drain();
  });
  it("notifies cancellation owners exactly once after closing admission, including late subscriptions", async () => {
    const gate = new AppActivityGate(), skipped = vi.fn(), calls: string[] = [];
    const off = gate.onFreeze(skipped); off();
    gate.onFreeze(() => { expect(gate.frozen).toBe(true); calls.push("first"); throw Error("owner failure"); });
    gate.onFreeze(() => { calls.push("second"); });
    gate.freeze(); gate.freeze(); expect(calls).toEqual(["first", "second"]); expect(skipped).not.toHaveBeenCalled();
    gate.onFreeze(() => { calls.push("late"); })(); expect(calls).toEqual(["first", "second", "late"]); await gate.drain();
  });
});
