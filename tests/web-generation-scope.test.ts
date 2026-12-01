import { describe, expect, it, vi } from "vitest";
import type { Job } from "../src/shared/contracts";
import { acceptedWebGenerationScope, assertWebGenerationScope, requestedWebGenerationScope, webGenerationReceiptMismatch } from "../src/main/web-generation-scope";
import { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import { classifyAutomationFailure } from "../src/main/recovery-engine";
import { webSessionAccessSnapshot } from "../src/main/web-session-access";

const task = (patch: Partial<Job> = {}) => ({ kind: "generation", status: "submitting", retryCount: 0,
  parameters: { platformUrl: "https://blueaivideo.com/agentlab?tab=generation&projectId=p&sessionId=approved" },
  platformTaskId: null, ...patch } as Job);

describe("web generation target fidelity", () => {
  it("requires the exact selected session before touching a composer", () => {
    expect(() => assertWebGenerationScope(task(), "https://blueaivideo.com/agentlab?projectId=p&sessionId=approved")).not.toThrow();
    for (const value of ["https://blueaivideo.com/agentlab?projectId=p&sessionId=other", "https://blueaivideo.com/agentlab?projectId=q&sessionId=approved",
      "https://blueaivideo.com/agentlab?projectId=p", "https://example.com/agentlab?projectId=p&sessionId=approved"]) {
      expect(() => assertWebGenerationScope(task(), value)).toThrow(/实际项目或会话/);
    }
  });
  it("allows a genuinely uninitialized new conversation, not a mismatched existing one", () => {
    const fresh = task({ parameters: { platformUrl: "https://blueaivideo.com/avpAgent?projectId=p" } });
    expect(() => assertWebGenerationScope(fresh, "https://blueaivideo.com/agentlab?projectId=p&sessionId=new")).not.toThrow();
    expect(webGenerationReceiptMismatch(fresh, "chat:p:new:0")).toBe(false);
    expect(webGenerationReceiptMismatch(task(), "chat:p:new:0")).toBe(true);
    expect(() => requestedWebGenerationScope(task({ parameters: {} }))).toThrow();
  });
  it("uses an accepted receipt only for recovery and never accepts pending/foreign identities", () => {
    const paid = task({ status: "running", platformTaskId: "chat:p:actual:2" });
    expect(acceptedWebGenerationScope(paid)).toEqual({ projectId: "p", sessionId: "actual" });
    expect(() => assertWebGenerationScope(paid, "https://blueaivideo.com/agentlab?projectId=p&sessionId=actual")).toThrow();
    for (const platformTaskId of ["pending-chat:p:actual:2", "chat:p:uninitialized:0", "chat:p:actual:NaN", "official:123"]) {
      expect(acceptedWebGenerationScope(task({ status: "running", platformTaskId }))).toBeNull();
    }
    expect(() => acceptedWebGenerationScope(task({ status: "running", platformTaskId: "chat:foreign:actual:0" }))).toThrow(/原任务项目/);
  });
  it("stops redirected hydration before finding controls, uploading, filling or clicking", async () => {
    const page = { locator: vi.fn(), url: () => "https://blueaivideo.com/agentlab?projectId=p&sessionId=other",
      evaluate: vi.fn(async () => ({ url: "https://blueaivideo.com/agentlab?projectId=p&sessionId=other", denied: false })) };
    const find = vi.fn();
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), {
      ensureGenerationPage: vi.fn().mockResolvedValue(page), findVisibleWithRecovery: find,
    }) as PlaywrightXinyingAdapter;
    await expect(adapter.submitGeneration(task())).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(find).not.toHaveBeenCalled(); expect(page.locator).not.toHaveBeenCalled();
  });
  it("never retries a target mismatch even when the message mentions page changes", () => {
    expect(classifyAutomationFailure(task(), { code: "GENERATION_TARGET_MISMATCH", message: "页面会话发生变化，未提交", reason: "page-changed" }))
      .toMatchObject({ action: "manual", maxAttempts: 0, category: "human-approval" });
  });
  it("runs the actual submission body only after the selected editor has been established", async () => {
    const outcome = { status: "running", platformTaskId: "chat:p:approved:0", message: "synthetic receipt" };
    const page = { locator: vi.fn(), url: () => "https://blueaivideo.com/agentlab?tab=generation&projectId=p&sessionId=approved",
      evaluate: vi.fn(async (callback: Function) => callback === webSessionAccessSnapshot ? { url: page.url(), denied: false } : { status: "unchanged" }) };
    const body = vi.fn(async (_job, _page, _reuse, checkSelected) => {
      const presentations = () => page.evaluate.mock.calls.filter(([callback]) => callback !== webSessionAccessSnapshot).map(call => (call as unknown as [Function, { action: string }])[1].action);
      expect(presentations()).toEqual(["select", "refresh"]);
      await checkSelected();
      expect(presentations()).toEqual(["select", "refresh", "refresh"]);
      return outcome;
    });
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { ensureGenerationPage: vi.fn().mockResolvedValue(page), submitGenerationInSelectedComposer: body }) as PlaywrightXinyingAdapter;
    const job = task(); await expect(adapter.submitGeneration(job)).resolves.toEqual(outcome);
    expect(body).toHaveBeenCalledWith(job, page, undefined, expect.any(Function)); expect(body).toHaveBeenCalledOnce();
  });
  it("does not reach uploads, native edits or paid clicks if the official editor cannot be selected", async () => {
    const page = { locator: vi.fn(), url: () => "https://blueaivideo.com/agentlab?tab=generation&projectId=p&sessionId=approved",
      evaluate: vi.fn(async (callback: Function) => callback === webSessionAccessSnapshot ? { url: page.url(), denied: false } : { status: "refused", reason: "foreign editor" }) };
    const body = vi.fn();
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { ensureGenerationPage: vi.fn().mockResolvedValue(page), submitGenerationInSelectedComposer: body }) as PlaywrightXinyingAdapter;
    await expect(adapter.submitGeneration(task())).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(body).not.toHaveBeenCalled(); expect(page.locator).not.toHaveBeenCalled();
  });
});
