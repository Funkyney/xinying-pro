import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiToolServer } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";
import { pngImageFixture } from "./fixtures/png-image";

describe("generation plan MCP reference readiness is not human approval", () => {
  let root: string, content: string, conversationId: string, database: XinyingDatabase, core: XinyingService;
  let store: AiStore, workspace: AiWorkspaceService, plans: AiGenerationPlanService, submissions: AiGenerationSubmissionService, server: AiToolServer;
  let ensureReady: ReturnType<typeof vi.fn>, approval: ReturnType<typeof vi.fn>, network: ReturnType<typeof vi.spyOn>;
  const skill = () => new AiSkillManager(path.join(root, "private-ai"));
  const active = () => ({ conversationId, turnToken: "reference-readiness-fixture" });
  const file = (name: string) => { const source = path.join(content, name); fs.writeFileSync(source, pngImageFixture(name)); return source; };
  const call = async (name: string, args: unknown = {}) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    expect(response.status).toBe(200); return (await response.json() as any).result;
  };
  const read = async () => {
    const result = await call("get_generation_context", { includeWorkbenchDraft: false });
    expect(result.isError).not.toBe(true); return JSON.parse(result.content[0].text);
  };
  const save = async (input: AiGenerationPlanInput, expectedRevision: number) => {
    const result = await call("save_generation_plan", { ...input, expectedRevision });
    expect(result.isError).not.toBe(true); return JSON.parse(result.content[0].text);
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-plan-tool-readiness-")); content = path.join(root, "creative-files"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(root, "pro-data")); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    const project = core.createProject({ name: "Local readiness fixture", prompt: "Workbench stays unchanged", modelName: "Seedance 2.5 全能参考",
      mode: "reference-to-video", platformWorkspaceId: "team", platformProjectId: "catalog-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=fixture-session" });
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); conversationId = store.create(project.id).conversation.id;
    workspace = new AiWorkspaceService(store, database); workspace.grant(conversationId, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
    ensureReady = vi.fn(async () => ({ ready: true })); approval = vi.fn(async () => true);
    submissions = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: ensureReady, timeoutMs: 2_000 });
    submissions.setConfirmation(approval);
    server = new AiToolServer(workspace, skill(), active, plans, undefined, undefined, undefined, submissions);
    network = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw Error("Local MCP readiness test forbids network"); });
  });
  afterEach(async () => {
    server.close(); await submissions.shutdown(); await workspace.drainPending(); plans.workbench.close();
    database.close(); network.mockRestore();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-plan-tool-readiness-")) fs.rmSync(root, { recursive: true, force: true });
  });

  it("reports an unsaved blocker and a bounded local ready result without claiming preflight, approval or generation", async () => {
    const initial = await read();
    expect(initial).toMatchObject({ planRevision: 0, referenceReview: { required: false, status: "no-plan", revision: 0, agentMayConfirm: false },
      referenceReadiness: { ready: false, blockers: [{ code: "PLAN_NOT_SAVED" }], completeSubmissionPreflight: false, submissionApproved: false, officialAcceptanceVerified: false },
      nextStep: { action: "save-generation-plan", tool: "save_generation_plan", revision: 0 } });
    const input: AiGenerationPlanInput = { prompt: "@图1 固定镜头", count: 1, materials: [{ kind: "file", path: file("first.png") }] };
    const saved = await save(input, 0);
    expect(saved).toMatchObject({ revision: 1, submitted: false, referenceReview: { required: false, status: "not-required", revision: 1, agentMayConfirm: false },
      referenceReadiness: { scope: "local-plan-reference-review-only", ready: true, blockers: [], completeSubmissionPreflight: false, submissionApproved: false, officialAcceptanceVerified: false },
      nextStep: { action: "request-generation-only-if-user-explicitly-requested", tool: "request_generation", revision: 1 } });
    expect(saved.nextAction).toContain("仅当用户已明确要求生成"); expect(saved.nextAction).toContain("不是完整提交校验或生成批准");
    const current = await read(); expect(current.referenceReadiness).toEqual(saved.referenceReadiness); expect(current.planRevision).toBe(1);
    expect(current.plan.manifest.prompt).toBe(input.prompt); expect(current.plan.manifest.materials[0].path).toBe(input.materials[0].kind === "file" ? input.materials[0].path : "");
    expect(core.listJobs()).toEqual([]); expect(ensureReady).not.toHaveBeenCalled(); expect(approval).not.toHaveBeenCalled(); expect(network).not.toHaveBeenCalled();
  });

  it("returns pending human review on an ambiguous replacement, preserves it across saves, and never accepts Agent confirmation", async () => {
    await read();
    const first = file("original.png"), replacement = file("replacement.png");
    const input: AiGenerationPlanInput = { prompt: "@图1 保持角色与镜头", count: 1, materials: [{ kind: "file", path: first }] };
    await save(input, 0);
    const changed = { ...input, materials: [{ kind: "file" as const, path: replacement }] };
    const blocked = await save(changed, 1);
    expect(blocked).toMatchObject({ revision: 2, submitted: false,
      referenceReview: { required: true, status: "pending-human-review", revision: 2, agentMayConfirm: false, confirmationChannel: "human-generation-plan-panel" },
      referenceReadiness: { ready: false, blockers: [{ code: "REFERENCE_REVIEW_REQUIRED" }], completeSubmissionPreflight: false, submissionApproved: false },
      nextStep: { action: "await-human-reference-review", actor: "user", tool: null, revision: 2, resumeTool: "get_generation_context", rereadRevisionRequired: true } });
    expect(blocked.referenceReview).not.toHaveProperty("prompt"); expect(blocked.referenceReview).not.toHaveProperty("materials");
    expect(blocked.nextAction).toContain("当前不要调用request_generation");
    const current = await read(); expect(current.referenceReadiness).toEqual(blocked.referenceReadiness); expect(current.plan.referenceReview).toBeDefined();
    const again = await save(changed, 2);
    expect(again.referenceReview).toMatchObject({ required: true, revision: 3 }); expect(again.referenceReadiness.ready).toBe(false);
    for (const extra of [{ confirm: true }, { approved: true }, { referenceReview: null }]) {
      expect((await call("save_generation_plan", { ...changed, expectedRevision: 3, ...extra })).isError).toBe(true);
      expect(store.generationPlan(conversationId)?.revision).toBe(3);
    }
    expect((await call("request_generation", { revision: 3, confirm: true })).isError).toBe(true);
    const denied = await call("request_generation", { revision: 3 }); expect(denied.isError).toBe(true); expect(denied.content[0].text).toContain("引用");
    expect(store.generationPlan(conversationId)?.referenceReview).toBeDefined();
    expect(core.listJobs()).toEqual([]); expect(ensureReady).not.toHaveBeenCalled(); expect(approval).not.toHaveBeenCalled(); expect(network).not.toHaveBeenCalled();
    // Only the trusted human UI path may do this. It is deliberately not an
    // MCP tool or model-supplied field, and increments the saved revision.
    const humanReviewed = plans.confirmReferences(conversationId, 3);
    expect(humanReviewed.revision).toBe(4);
    const stale = await call("request_generation", { revision: 3 }); expect(stale.isError).toBe(true);
    const reviewed = await read();
    expect(reviewed).toMatchObject({ planRevision: 4, referenceReview: { required: false, revision: 4 }, referenceReadiness: { ready: true, submissionApproved: false }, nextStep: { revision: 4 } });
    expect(core.listJobs()).toEqual([]); expect(approval).not.toHaveBeenCalled();
    const catalogResponse = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) }));
    const catalog = (await catalogResponse.json() as any).result;
    expect(catalog.tools.map((tool: any) => tool.name).filter((name: string) => /confirm.*reference|reference.*confirm|approve/i.test(name))).toEqual([]);
  });

  it("never recommends a missing submission tool when only editable plans are configured", async () => {
    server.close(); server = new AiToolServer(workspace, skill(), active, plans);
    await read();
    const saved = await save({ prompt: "@图1 本地方案", count: 1, materials: [{ kind: "file", path: file("local.png") }] }, 0);
    expect(saved).toMatchObject({ revision: 1, submitted: false, submissionToolAvailable: false, referenceReadiness: { ready: true, completeSubmissionPreflight: false },
      nextStep: { action: "keep-local-plan-or-open-workbench", tool: null, actor: "user" } });
    expect(saved.nextAction).toContain("未开放request_generation工具"); expect(saved.nextAction).not.toContain("用当前revision调用request_generation");
    expect((await read()).nextStep).toEqual(saved.nextStep);
    expect(core.listJobs()).toEqual([]); expect(network).not.toHaveBeenCalled();
  });
});
