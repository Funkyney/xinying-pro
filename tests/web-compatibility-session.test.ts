import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { parseDirectorManifest } from "../src/core/director-manifest";
import { prepareWebCompatibilitySession } from "../src/main/web-compatibility-session";
import { requestedWebGenerationScope, assertWebGenerationScope, webGenerationReceiptMismatch } from "../src/main/web-generation-scope";
import { recoverableWebSubmission } from "../src/main/web-submission-recovery";
import { inspectGenerationReceiptTarget } from "../src/shared/generation-receipt-target";
import { hasConfirmedGenerationReceipt } from "../src/cli/director-run";
import { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import { webSessionAccessSnapshot } from "../src/main/web-session-access";
import { classifyAutomationFailure } from "../src/main/recovery-engine";

const execution = { conversationScope: "pro-local", webCompatibility: "new-owned-session" } as const;
const platformUrl = "https://blueaivideo.com/agentlab?tab=generation&projectId=remote&sessionId=mcp-context";
const webUrl = "https://blueaivideo.com/agentlab?tab=generation&projectId=remote&sessionId=web-owned";
const fixtures: Array<{ database: XinyingDatabase; directory: string }> = [];
function fixture(approved = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-compatibility-session-"));
  const paths = createAppPaths(directory), database = new XinyingDatabase(paths.databasePath);
  fixtures.push({ database, directory });
  const service = new XinyingService(database, paths);
  const project = service.createProject({ name: "synthetic", prompt: "same frozen prompt", mode: "text-to-video", platformUrl,
    platformProjectId: "catalog", platformWorkspaceId: "team", autoPortraitAudit: true, networkEnabled: true, smartBalance: false });
  const batch = service.submitGenerationBatch(project.id, 3, "same-request", approved ? execution : undefined);
  for (const job of batch.jobs) service.recordJobExecutionState(job.id, { executionEngine: "web", executionRouteReason: "missing explicit options" });
  return { service, project, batch, job: () => service.getJob(batch.jobs[0].id) };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const { database, directory } of fixtures.splice(0)) { database.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

describe("explicit Pro-owned website compatibility execution", () => {
  it("requires an explicit strict execution policy and never migrates an old manifest", () => {
    const base = { version: 1, projectId: "local", prompt: "same prompt", materials: [] };
    expect(parseDirectorManifest(base)).not.toHaveProperty("execution");
    expect(parseDirectorManifest({ ...base, execution }).execution).toEqual(execution);
    for (const bad of [{ ...execution, sessionId: "chosen-by-model" }, { conversationScope: "website" }, { ...execution, webCompatibility: "adopt-current" }]) {
      expect(() => parseDirectorManifest({ ...base, execution: bad })).toThrow();
    }
  });
  it("does not create, adopt or write any execution target for legacy exact-session jobs", async () => {
    const { service, job } = fixture(false), before = JSON.stringify(job()), create = vi.fn();
    await expect(prepareWebCompatibilitySession(job(), service, create)).resolves.toEqual(job());
    expect(create).not.toHaveBeenCalled(); expect(JSON.stringify(job())).toBe(before);
    expect(requestedWebGenerationScope(job())).toEqual({ projectId: "remote", sessionId: "mcp-context" });
    expect(() => assertWebGenerationScope(job(), webUrl)).toThrow();
  });
  it("records the intent before creation, durably shares one confirmed session across the batch, and preserves all creative state", async () => {
    const { service, project, batch, job } = fixture(), beforeProject = JSON.stringify(service.getProject(project.id));
    const before = batch.jobs.map(item => service.getJob(item.id));
    const create = vi.fn(async (remote: string) => {
      expect(remote).toBe("remote");
      for (const item of batch.jobs) expect(service.getJob(item.id).parameters.webCompatibilitySession).toMatchObject({ state: "creating", ownerJobId: job().id });
      return webUrl;
    });
    const ready = await prepareWebCompatibilitySession(job(), service, create);
    expect(create).toHaveBeenCalledOnce();
    expect(ready.parameters.platformUrl).toBe(platformUrl);
    expect(requestedWebGenerationScope(ready)).toEqual({ projectId: "remote", sessionId: "web-owned" });
    expect(() => assertWebGenerationScope(ready, platformUrl)).toThrow();
    expect(() => assertWebGenerationScope(ready, webUrl)).not.toThrow();
    for (const [index, item] of batch.jobs.entries()) {
      const saved = service.getJob(item.id);
      expect(saved.promptSnapshot).toBe(before[index].promptSnapshot);
      expect(saved.references).toEqual(before[index].references);
      expect(saved.parameters).toEqual({ ...before[index].parameters, webCompatibilitySession: ready.parameters.webCompatibilitySession });
      await prepareWebCompatibilitySession(saved, service, create);
    }
    expect(create).toHaveBeenCalledOnce();
    expect(JSON.stringify(service.getProject(project.id))).toBe(beforeProject);
  });
  it("never creates a second session after a lost creation response, even on a new helper invocation", async () => {
    const { service, job } = fixture(), create = vi.fn(async () => { throw new Error("connection lost"); });
    await expect(prepareWebCompatibilitySession(job(), service, create)).rejects.toMatchObject({ code: "WEB_COMPATIBILITY_SESSION_UNKNOWN" });
    await expect(prepareWebCompatibilitySession(job(), service, create)).rejects.toMatchObject({ code: "WEB_COMPATIBILITY_SESSION_UNKNOWN" });
    expect(create).toHaveBeenCalledOnce();
    expect(job().parameters.webCompatibilitySession).toMatchObject({ state: "creating" });
  });
  it.each([webUrl.replace("projectId=remote", "projectId=foreign"), platformUrl, "https://example.com/?projectId=remote&sessionId=web-owned"])("never adopts a conflicting creation reply %s", async url => {
    const { service, job } = fixture(), create = vi.fn(async () => url);
    await expect(prepareWebCompatibilitySession(job(), service, create)).rejects.toMatchObject({ code: "WEB_COMPATIBILITY_SESSION_UNKNOWN" });
    await expect(prepareWebCompatibilitySession(job(), service, create)).rejects.toMatchObject({ code: "WEB_COMPATIBILITY_SESSION_UNKNOWN" });
    expect(create).toHaveBeenCalledOnce();
  });
  it("accepts only the exact owned website receipt while retaining the original MCP context identity", async () => {
    const { service, job } = fixture();
    const ready = await prepareWebCompatibilitySession(job(), service, async () => webUrl);
    const paid = { ...ready, status: "running" as const, platformTaskId: "chat:remote:web-owned:0", platformExecutionId: "123" };
    expect(webGenerationReceiptMismatch(paid, paid.platformTaskId)).toBe(false);
    expect(hasConfirmedGenerationReceipt(paid)).toBe(true);
    expect(recoverableWebSubmission(paid)?.platformTaskId).toBe(paid.platformTaskId);
    expect(inspectGenerationReceiptTarget({ platformTaskId: paid.platformTaskId, parameters: paid.parameters }, platformUrl))
      .toMatchObject({ status: "matched", association: "pro-local", actual: { projectId: "remote", sessionId: "mcp-context" }, webExecution: { projectId: "remote", sessionId: "web-owned" } });
    for (const receipt of ["chat:remote:unrelated:0", "chat:foreign:web-owned:0", "chat:remote:mcp-context:0"]) {
      expect(webGenerationReceiptMismatch(paid, receipt)).toBe(true);
      expect(hasConfirmedGenerationReceipt({ ...paid, platformTaskId: receipt })).toBe(false);
    }
  });
  it("rejects paid, unapproved and history-reuse tasks before creating a session", async () => {
    for (const patch of [{ platformTaskId: "pending-chat:remote:mcp-context:0" }, { parameters: { officialAttempt: {} } }, { parameters: { conversationHistorySource: {} } }]) {
      const { service, job } = fixture(), original = job();
      if (patch.parameters) service.database.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...original.parameters, ...patch.parameters }), original.id);
      else service.updateJob(original.id, patch);
      const create = vi.fn();
      await expect(prepareWebCompatibilitySession(job(), service, create)).rejects.toThrow();
      expect(create).not.toHaveBeenCalled();
    }
  });
  it("does not permit arbitrary execution checkpoint writes or changed-policy idempotency", async () => {
    const { service, project, job } = fixture();
    expect(() => service.recordJobExecutionState(job().id, { webCompatibilitySession: { state: "ready" } })).toThrow();
    expect(() => service.submitGenerationBatch(project.id, 3, "same-request")).toThrow(/请求标识/);
  });
  it("navigates the real adapter to its owned native session, never to the MCP context, and preserves the original job URL", async () => {
    const { service, job } = fixture();
    let current = "https://blueaivideo.com/agentlab?tab=generation&projectId=remote&sessionId=unrelated";
    const page = { url: () => current, locator: vi.fn(), goto: vi.fn(async (url: string) => { current = url; }),
      evaluate: vi.fn(async (callback: Function) => callback === webSessionAccessSnapshot ? { url: current, denied: false } : { status: "unchanged" }) };
    const authenticatedRequest = vi.fn(async () => ({ code: 0, data: { avp_session_id: "web-owned" } }));
    const body = vi.fn(async (actual: ReturnType<typeof job>) => {
      expect(actual.parameters.platformUrl).toBe(platformUrl);
      expect(requestedWebGenerationScope(actual).sessionId).toBe("web-owned");
      return { status: "running", platformTaskId: "chat:remote:web-owned:0", platformExecutionId: "123", message: "synthetic acceptance" };
    });
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page: async () => page,
      selectors: { baseUrl: "https://blueaivideo.com", generation: { composer: [".synthetic"] } },
      checkpoint: async () => null, requireAuthenticatedPage: vi.fn(), authenticatedRequest, webCompatibilitySessionStore: service,
      waitForVisible: async () => ({}), submitGenerationInSelectedComposer: body,
    }) as PlaywrightXinyingAdapter;
    await expect(adapter.submitGeneration(job())).resolves.toMatchObject({ status: "running", platformExecutionId: "123" });
    expect(authenticatedRequest).toHaveBeenCalledExactlyOnceWith(page, "/api/avp_agent/session/create", { session_type: "creation", project_id: "remote" });
    expect(page.goto).toHaveBeenCalledExactlyOnceWith(webUrl, expect.any(Object));
    expect(body).toHaveBeenCalledOnce(); expect(job().parameters.platformUrl).toBe(platformUrl);
  });
  it("checks login before the creation intent and never auto-recovers an uncertain creation", async () => {
    const { service, job } = fixture(), page = {};
    const request = vi.fn();
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page: async () => page,
      checkpoint: async () => ({ reason: "login", message: "synthetic login required" }), authenticatedRequest: request,
      webCompatibilitySessionStore: service,
    }) as PlaywrightXinyingAdapter;
    await expect(adapter.submitGeneration(job())).resolves.toMatchObject({ status: "needs-login" });
    expect(job().parameters.webCompatibilitySession).toBeUndefined(); expect(request).not.toHaveBeenCalled();
    expect(classifyAutomationFailure(job(), { code: "WEB_COMPATIBILITY_SESSION_UNKNOWN", message: "network/page changed" }))
      .toMatchObject({ action: "manual", maxAttempts: 0 });
  });
  it("rejects corrupt or foreign owned-session state rather than falling back to the current/old session", async () => {
    const { service, job } = fixture();
    const ready = await prepareWebCompatibilitySession(job(), service, async () => webUrl);
    const state = ready.parameters.webCompatibilitySession as Record<string, unknown>;
    for (const patch of [{ projectId: "foreign" }, { sourcePlatformUrl: webUrl }, { contextSessionId: "other" }, { batchId: "other" }, { state: "creating" }, { sessionId: "mcp-context" }]) {
      const invalid = { ...ready, parameters: { ...ready.parameters, webCompatibilitySession: { ...state, ...patch } } };
      expect(() => requestedWebGenerationScope(invalid)).toThrow();
      expect(hasConfirmedGenerationReceipt({ ...invalid, status: "running", platformTaskId: "chat:remote:mcp-context:0" })).toBe(false);
    }
  });
});
