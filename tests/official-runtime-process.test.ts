import { EventEmitter } from "node:events";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));
import { runOfficialRuntimeProcess } from "../src/main/official-mcp/runtime-process";
import { OfficialRuntime } from "../src/main/official-mcp/runtime";

const proof = (stopped = false) => ({ type: "runtime-closed", started: 1, closed: 1, stopped });
function childFixture() {
  return Object.assign(new EventEmitter(), {
    pid: 123 as number | undefined, connected: true,
    stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    stderr: Object.assign(new EventEmitter(), { resume: vi.fn() }),
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    send: vi.fn(() => true), kill: vi.fn(() => true),
  });
}
function fixture(child = childFixture()) {
  spawn.mockReturnValue(child);
  let settled = false;
  const outcome = runOfficialRuntimeProcess("fixture.cjs", ["--runtime-only"], "synthetic-lease\n", 100, "fixture-cwd")
    .then(value => { settled = true; return { value, error: null }; }, error => { settled = true; return { value: null, error }; });
  return { child, outcome, settled: () => settled };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); spawn.mockReset(); });

describe("official runtime child ownership and no replay", () => {
  it("requires host proof AND close after complete output/exit, preserves UTF-8, and keeps the lease on stdin", async () => {
    vi.useFakeTimers(); const h = fixture();
    const [executable, args, options] = spawn.mock.calls[0];
    expect(executable).toBe(process.execPath);
    expect(path.basename(args[0])).toBe("runtime-host.js"); expect(args.slice(1)).toEqual(["fixture.cjs", "--runtime-only"]);
    expect(options).toMatchObject({ cwd: "fixture-cwd", shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe", "ipc"],
      env: { ELECTRON_RUN_AS_NODE: "1", IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION: "1" } });
    expect(JSON.stringify([args, options])).not.toContain("synthetic-lease"); expect(h.child.stdin.end).toHaveBeenCalledWith("synthetic-lease\n");
    expect(h.child.stdout.setEncoding).toHaveBeenCalledWith("utf8"); expect(h.child.stderr.resume).toHaveBeenCalledOnce();
    h.child.stdout.emit("data", '{"name":"合成🙂","material_id":42}'); h.child.emit("exit", 0, null);
    await Promise.resolve(); expect(h.settled()).toBe(false);
    h.child.emit("message", proof()); await Promise.resolve(); expect(h.settled()).toBe(false);
    h.child.emit("close", 0, null); expect(await h.outcome).toEqual({ value: '{"name":"合成🙂","material_id":42}', error: null });
    await vi.advanceTimersByTimeAsync(1000); expect(h.child.send).not.toHaveBeenCalled(); expect(h.child.kill).not.toHaveBeenCalled(); expect(spawn).toHaveBeenCalledOnce();
  });

  it.each(["true", "false", "throws", "disconnected"])("timeout sends at most one stop and waits for proof+close when IPC is %s", async behavior => {
    vi.useFakeTimers(); const h = fixture();
    if (behavior === "false") h.child.send.mockReturnValue(false);
    if (behavior === "throws") h.child.send.mockImplementation(() => { throw Error("sensitive raw OS details"); });
    if (behavior === "disconnected") h.child.connected = false;
    await vi.advanceTimersByTimeAsync(100); expect(h.child.send).toHaveBeenCalledTimes(behavior === "disconnected" ? 0 : 1); expect(h.settled()).toBe(false);
    if (behavior !== "disconnected") expect(h.child.send.mock.calls[0][0]).toEqual({ type: "stop" });
    h.child.stdout.emit("data", '{"material_id":42}'); h.child.emit("exit", 0, null);
    await vi.advanceTimersByTimeAsync(10_000); expect(h.settled()).toBe(false); expect(h.child.kill).not.toHaveBeenCalled();
    h.child.emit("message", proof(true)); await Promise.resolve(); expect(h.settled()).toBe(false);
    h.child.emit("close", 0, null); const result = await h.outcome;
    expect(result.error).toMatchObject({ code: "OFFICIAL_RUNTIME_TIMEOUT" }); expect(result.value).toBeNull();
    expect(String(result.error)).not.toContain("sensitive"); expect(spawn).toHaveBeenCalledOnce();
  });

  it("bounds actual UTF-8 bytes and never turns overflow into late success", async () => {
    vi.useFakeTimers(); const h = fixture(); h.child.stdout.emit("data", "中".repeat(700_000));
    expect(h.child.send).toHaveBeenCalledOnce(); await Promise.resolve(); expect(h.settled()).toBe(false);
    h.child.stdout.emit("data", '{"material_id":42}'); h.child.emit("message", proof(true)); h.child.emit("close", 0, null);
    expect((await h.outcome).error).toMatchObject({ code: "OFFICIAL_RUNTIME_OUTPUT_INVALID" }); expect(h.child.kill).not.toHaveBeenCalled(); expect(spawn).toHaveBeenCalledOnce();
  });

  it.each(["error", "stdin", "stdout", "stderr", "stdin-throws"])("does not settle or leak raw details on %s before proof+close", async target => {
    vi.useFakeTimers(); const child = childFixture();
    if (target === "stdin-throws") child.stdin.end.mockImplementation(() => { throw Error("private lease-bearing payload"); });
    const h = fixture(child);
    if (target !== "stdin-throws") (target === "error" ? child : child[target as "stdin" | "stdout" | "stderr"]).emit("error", Error("private lease-bearing payload"));
    await Promise.resolve(); expect(h.settled()).toBe(false); expect(child.send).toHaveBeenCalledOnce(); expect(child.kill).not.toHaveBeenCalled();
    child.emit("message", proof(true)); child.emit("close", 1, null); const result = await h.outcome;
    expect(result.error).toMatchObject({ code: "OFFICIAL_RUNTIME_FAILED" }); expect(String(result.error)).not.toMatch(/private|lease-bearing/); expect(spawn).toHaveBeenCalledOnce();
  });

  it("sanitizes synchronous spawn failure without waiting for a nonexistent host", async () => {
    spawn.mockImplementationOnce(() => { throw Error("private spawn options"); });
    await expect(runOfficialRuntimeProcess("fixture.cjs", [], "", 100, "fixture-cwd")).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_FAILED", message: "无法启动官方上传组件" });
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("accepts absent proof only when a host never acquired a PID and emitted spawn error", async () => {
    vi.useFakeTimers(); const child = childFixture(); child.pid = undefined; const h = fixture(child);
    child.emit("error", Error("private environment")); expect(h.settled()).toBe(false); child.emit("close", -4058, null);
    expect((await h.outcome).error).toMatchObject({ code: "OFFICIAL_RUNTIME_FAILED" }); expect(child.kill).not.toHaveBeenCalled();
  });

  it.each([[1, null], [null, "SIGTERM"], [0, "SIGTERM"]])("rejects non-success host close (%s, %s) even with proof", async (code, signal) => {
    vi.useFakeTimers(); const h = fixture(); h.child.emit("message", proof()); h.child.emit("close", code, signal);
    expect((await h.outcome).error).toMatchObject({ code: "OFFICIAL_RUNTIME_FAILED" }); expect(spawn).toHaveBeenCalledOnce();
  });

  it("does not accept a spontaneously stopped host as successful", async () => {
    vi.useFakeTimers(); const h = fixture(); h.child.emit("message", proof(true)); h.child.emit("close", 0, null);
    expect((await h.outcome).error).toMatchObject({ code: "OFFICIAL_RUNTIME_FAILED" });
  });

  it.each([
    undefined, { type: "other" }, { ...proof(), closed: 0 }, { ...proof(), started: -1, closed: -1 },
    { ...proof(), started: 0.5, closed: 0.5 }, { ...proof(), started: 100_001, closed: 100_001 },
    { ...proof(), started: "1" }, { ...proof(), stopped: 0 }, { ...proof(), extra: "private data" },
  ])("treats missing or malformed close proof as ownership unknown: %j", async message => {
    vi.useFakeTimers(); const h = fixture(); if (message) h.child.emit("message", message);
    h.child.emit("close", 0, null); const result = await h.outcome;
    expect(result.error).toMatchObject({ code: "OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN" }); expect(String(result.error)).not.toContain("private data");
    expect(h.child.kill).not.toHaveBeenCalled(); expect(spawn).toHaveBeenCalledOnce();
  });

  it("zero-child completion can prove a launcher failed before native startup", async () => {
    vi.useFakeTimers(); const h = fixture(); h.child.emit("message", { ...proof(), started: 0, closed: 0 }); h.child.emit("close", 1, null);
    expect((await h.outcome).error).toMatchObject({ code: "OFFICIAL_RUNTIME_FAILED" });
  });

  it("keeps unknown ownership sticky in the actual Runtime drain barrier", async () => {
    vi.useFakeTimers(); const runtime = new OfficialRuntime(path.resolve("fixture-profile")), child = childFixture(); spawn.mockReturnValue(child);
    const run = (runtime as any).run("fixture.cjs", [], "", 100).catch((error: unknown) => error);
    let drained = false; const drain = runtime.drain().then(() => { drained = true; return null; }, error => error);
    await Promise.resolve(); expect(drained).toBe(false); child.emit("close", 0, null);
    expect(await run).toMatchObject({ code: "OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN" });
    expect(await drain).toMatchObject({ code: "OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN" });
    await expect(runtime.drain()).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN" });
    await expect((runtime as any).run("fixture.cjs", [], "", 100)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN" });
    expect(spawn).toHaveBeenCalledOnce();
  });
});

describe("runtime availability work is coalesced, not replayed", () => {
  it("shares one pending check and caches success", async () => {
    const runtime = new OfficialRuntime(path.resolve("fixture-profile")); let finish!: (value: boolean) => void;
    const check = vi.spyOn(runtime as any, "checkAvailability").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const first = runtime.available(), second = runtime.available(); expect(first).toBe(second); expect(check).toHaveBeenCalledOnce();
    finish(true); expect(await first).toBe(true); expect(await second).toBe(true); expect(await runtime.available()).toBe(true); expect(check).toHaveBeenCalledOnce(); expect(spawn).not.toHaveBeenCalled();
  });
  it("permits another explicit check only after the failed pending check finishes", async () => {
    const runtime = new OfficialRuntime(path.resolve("fixture-profile")); let finish!: (value: boolean) => void;
    const check = vi.spyOn(runtime as any, "checkAvailability").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(true);
    const first = runtime.available(), second = runtime.available(); expect(check).toHaveBeenCalledOnce(); finish(false);
    expect(await first).toBe(false); expect(await second).toBe(false); expect(await runtime.available()).toBe(true); expect(check).toHaveBeenCalledTimes(2); expect(spawn).not.toHaveBeenCalled();
  });
});
