// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushQuitDrafts, installQuitDrafts, registerQuitDraft } from "../src/renderer/quit-drafts";
import type { AppQuitRequest } from "../src/shared/app-lifecycle";

describe("non-generating renderer draft flush", () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const stop of cleanup.splice(0)) stop(); localStorage.clear(); vi.restoreAllMocks(); });

  it("waits for every pending save, even when another save rejects", async () => {
    let finish!: () => void, settled = false;
    cleanup.push(registerQuitDraft(() => Promise.reject(Error("disk full"))), registerQuitDraft(() => new Promise<void>(resolve => { finish = resolve; })));
    const result = flushQuitDrafts().catch(error => { settled = true; throw error; });
    await Promise.resolve(); await Promise.resolve(); expect(settled).toBe(false); finish(); await expect(result).rejects.toThrow(/disk full/);
  });

  it("freezes input until the host cancels, and ignores late completion from a cancelled request", async () => {
    let listener!: (request: AppQuitRequest) => void, finish!: () => void;
    const reply = vi.fn(), root = document.createElement("div"); root.inert = false;
    cleanup.push(registerQuitDraft(() => new Promise<void>(resolve => { finish = resolve; })));
    cleanup.push(installQuitDrafts({ onQuitRequest: callback => { listener = callback; return () => undefined; }, replyToQuit: reply }, root));
    listener({ id: "first", action: "flush" }); expect(root.inert).toBe(true); await Promise.resolve();
    listener({ id: "wrong", action: "cancel" }); expect(root.inert).toBe(true);
    listener({ id: "first", action: "cancel" }); expect(root.inert).toBe(false); finish(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); expect(reply).not.toHaveBeenCalled();
  });

  it("reports save failures without treating them as success or silently restoring interaction", async () => {
    let listener!: (request: AppQuitRequest) => void; const reply = vi.fn(), root = document.createElement("div"); root.inert = false;
    cleanup.push(registerQuitDraft(() => { throw Error("not durable"); }));
    cleanup.push(installQuitDrafts({ onQuitRequest: callback => { listener = callback; return () => undefined; }, replyToQuit: reply }, root));
    listener({ id: "failed", action: "flush" }); await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ id: "failed", ok: false })); expect(root.inert).toBe(true);
    listener({ id: "failed", action: "cancel" }); expect(root.inert).toBe(false);
  });
  it("captures all registered draft writes only after they finish, without exporting remembered consent", async () => {
    let listener!: (request: AppQuitRequest) => void; const reply = vi.fn(), root = document.createElement("div");
    localStorage.setItem("xinying:portrait-compliance-v1", "confirmed");
    cleanup.push(registerQuitDraft(async () => { await Promise.resolve(); localStorage.setItem("xinying:ai-plan-draft:v1:conversation", "last keystroke\r\n原文"); }));
    cleanup.push(installQuitDrafts({ onQuitRequest: callback => { listener = callback; return () => undefined; }, replyToQuit: reply }, root));
    listener({ id: "archive", action: "flush", captureRecovery: true });
    await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
    expect(reply.mock.calls[0][0]).toMatchObject({ id: "archive", ok: true, recovery: { excludedEntries: 1, entries: [{ key: "xinying:ai-plan-draft:v1:conversation", value: "last keystroke\r\n原文" }] } });
  });
  it("reports capture errors as a failed flush and leaves the UI available to host cancellation", async () => {
    let listener!: (request: AppQuitRequest) => void; const reply = vi.fn(), root = document.createElement("div"); root.inert = false;
    vi.spyOn(Storage.prototype, "key").mockImplementation(() => { throw Error("storage unavailable"); });
    localStorage.setItem("xinying:theme", "dark");
    cleanup.push(installQuitDrafts({ onQuitRequest: callback => { listener = callback; return () => undefined; }, replyToQuit: reply }, root));
    listener({ id: "failed-capture", action: "flush", captureRecovery: true });
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ id: "failed-capture", ok: false })); expect(root.inert).toBe(true);
    listener({ id: "failed-capture", action: "cancel" }); expect(root.inert).toBe(false);
  });
});
