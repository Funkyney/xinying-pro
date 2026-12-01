import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { CodexRpc, type RpcProcess } from "../src/main/ai/rpc";

function fixture(timeout = 1000) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(() => true) });
  let written = "";
  child.stdin.on("data", value => { written += value.toString(); });
  return { child, rpc: new CodexRpc(child as RpcProcess, timeout), writes: () => written.trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) };
}
describe("independent Codex App Server JSONL", () => {
  it("correlates split responses and emits streaming notifications", async () => {
    const { rpc, child, writes } = fixture();
    const onNotification = vi.fn(); rpc.on("notification", onNotification);
    const request = rpc.request("initialize", { clientInfo: { name: "test" } });
    expect(writes()[0]).toMatchObject({ id: 1, method: "initialize" });
    child.stdout.write('{"id":1,"res'); child.stdout.write('ult":{"ready":true}}\n{"method":"turn/started","params":{"threadId":"t"}}\n');
    expect(await request).toEqual({ ready: true }); expect(onNotification).toHaveBeenCalledOnce(); rpc.close();
  });
  it("rejects all pending work on process loss, without replay", async () => {
    const { rpc, child, writes } = fixture();
    const result = rpc.request("turn/start", {}).catch(error => error.message);
    child.emit("exit", 1);
    expect(await result).toContain("未自动重试"); expect(writes()).toHaveLength(1);
    await expect(rpc.request("thread/start", {})).rejects.toThrow("未连接");
  });
  it("bounds request waiting and never retries a turn", async () => {
    const { rpc, writes } = fixture(10);
    await expect(rpc.request("turn/start", {})).rejects.toThrow("超时"); expect(writes()).toHaveLength(1); rpc.close();
  });
  it("handles server approvals separately and fails on invalid protocol", async () => {
    const { rpc, child, writes } = fixture(); const approval = vi.fn(); rpc.on("serverRequest", approval);
    child.stdout.write('{"id":"approval-1","method":"item/fileChange/requestApproval","params":{}}\n');
    expect(approval).toHaveBeenCalledOnce(); rpc.respond("approval-1", { decision: "decline" });
    expect(writes()[0]).toEqual({ id: "approval-1", result: { decision: "decline" } });
    const closed = vi.fn(); rpc.on("closed", closed); child.stdout.write("not-json\n");
    expect(closed).toHaveBeenCalledOnce(); expect(child.kill).toHaveBeenCalledOnce();
  });
  it("cancels immediately but awaits actual process and stdio release, not the exit signal", async () => {
    const { rpc, child } = fixture();
    const pending = rpc.request("turn/start", {}).catch(error => error.message);
    let released = false;
    const stopping = rpc.waitForExit().then(() => { released = true; });
    rpc.close(); rpc.close();
    expect(await pending).toContain("已关闭"); expect(child.kill).toHaveBeenCalledOnce();
    child.emit("exit", 0); await Promise.resolve(); expect(released).toBe(false);
    child.emit("close", 0); await stopping; expect(released).toBe(true);
    await rpc.waitForExit();
  });
  it("reports an unconfirmed exit without pretending state is released and permits a later confirmation", async () => {
    const { rpc, child } = fixture(); rpc.close();
    await expect(rpc.waitForExit(5)).rejects.toThrow("尚未退出");
    child.emit("close", 0); await expect(rpc.waitForExit()).resolves.toBeUndefined();
  });
});
