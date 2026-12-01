import { describe, expect, it, vi } from "vitest";
import { AppDrainError, drainAppResources } from "../src/main/app-drain";

describe("named, ordered app resource drain", () => {
  it("waits for every owner in a group before proceeding even if another rejects", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), log: string[] = [];
    const pending = drainAppResources([
      [{ owner: "ai-engine", run: () => { log.push("ai"); throw Error("private synthetic detail"); } },
        { owner: "task-queue", run: () => held.then(() => { log.push("queue-end"); }) }],
      [{ owner: "official-upload", run: async () => { log.push("runtime"); } }],
    ]);
    const rejected = expect(pending).rejects.toMatchObject({ owners: ["ai-engine"] });
    await Promise.resolve(); await Promise.resolve(); expect(log).toEqual(["ai"]);
    release(); await rejected; expect(log).toEqual(["ai", "queue-end", "runtime"]);
  });

  it("reports fixed owner labels in declared order without persisting raw errors", async () => {
    let caught: unknown;
    try {
      await drainAppResources([
        [{ owner: "browser", run: async () => { throw Error("https://secret.invalid/?token=synthetic"); } },
          { owner: "local-ipc", run: () => { throw "synthetic-api-key"; } }],
        [{ owner: "official-upload", run: () => Promise.reject({ credentials: "synthetic" }) }],
      ]);
    } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AppDrainError);
    expect((caught as AppDrainError).owners).toEqual(["browser", "local-ipc", "official-upload"]);
    expect((caught as Error).message).toBe("尚未确认释放：网页连接、本机请求、官方上传进程");
    expect(JSON.stringify(caught)).not.toMatch(/secret|token|api-key|credentials/);
    expect((caught as Error).cause).toBeUndefined();
  });

  it("allows finalization only after all successful owner groups settle", async () => {
    const finalized = vi.fn(), log: number[] = [];
    await drainAppResources([[{ owner: "task-queue", run: async () => { log.push(1); } }],
      [{ owner: "official-upload", run: () => { log.push(2); } }],
      [{ owner: "idle-check", run: () => { log.push(3); } }]]).then(finalized);
    expect(log).toEqual([1, 2, 3]); expect(finalized).toHaveBeenCalledOnce();
  });

  it("does not retry any owner or execute the successful handoff after a failure", async () => {
    const first = vi.fn(() => { throw Error("blocked"); }), later = vi.fn(), handoff = vi.fn();
    await expect(drainAppResources([[{ owner: "ai-engine", run: first }], [{ owner: "idle-check", run: later }]]).then(handoff)).rejects.toBeInstanceOf(AppDrainError);
    expect(first).toHaveBeenCalledOnce(); expect(later).toHaveBeenCalledOnce(); expect(handoff).not.toHaveBeenCalled();
  });
});
