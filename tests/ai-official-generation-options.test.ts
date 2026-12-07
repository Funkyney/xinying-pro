import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import type { GenerationCapabilities, ProjectMode } from "../src/shared/contracts";

describe("built-in AI official generation options (actual MCP, no network)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, store: AiStore, workspace: AiWorkspaceService;
  let plans: AiGenerationPlanService, tools: AiToolServer, active: AiToolContext | null, projectId: string, conversationId: string;
  let reader: ReturnType<typeof vi.fn<(mode: ProjectMode) => Promise<GenerationCapabilities>>>;
  const capabilities = (mode: ProjectMode): GenerationCapabilities => ({ source: "official-mcp", mode, models: [{ name: "Seedance 2.5 全能参考",
    autoPortraitAudit: true, promptOptimizer: true, draftMode: true, smartBalance: true, inspiration: false,
    optionTransmission: { networkEnabled: { on: "unconfirmed", off: "declared-default" }, smartBalance: { on: "declared-default", off: "unconfirmed" } } }], inspirations: {} });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-official-options-"));
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "选项验收", prompt: "原始提示词", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video",
      networkEnabled: true, smartBalance: false, platformProjectId: "catalog", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=session" }).id;
    store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text }); conversationId = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db); workspace.grant(conversationId, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core); active = { conversationId, turnToken: "options-turn" };
    reader = vi.fn(async mode => capabilities(mode));
    tools = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active, plans,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, reader);
  });
  afterEach(async () => { tools.close(); await workspace.drainPending(); db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  async function request(method: string, params: unknown) {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
    const body = await response.json() as any;
    return body.result ?? { isError: true, error: body.error };
  }
  const call = (args: unknown = {}) => request("tools/call", { name: "get_generation_options", arguments: args });
  it("advertises only an available read-only reader and returns the same official mapping without editing", async () => {
    const before = core.getProject(projectId), names = tools.modelPolicy().names;
    const list = (await request("tools/list", {})).tools;
    expect([...names].sort()).toEqual(list.map((tool: any) => tool.name).sort());
    expect(list.find((tool: any) => tool.name === "get_generation_options").annotations.readOnlyHint).toBe(true);
    const result = await call(); expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ ...capabilities("reference-to-video"), submissionApproved: false });
    expect(reader).toHaveBeenCalledExactlyOnceWith("reference-to-video");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]); expect(store.generationPlan(conversationId)).toBeNull();
  });
  it("defaults to a saved plan mode and accepts explicit image or endpoint mode without retargeting", async () => {
    plans.save(conversationId, { prompt: "新方案", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    const before = store.generationPlan(conversationId);
    await call(); await call({ mode: "image-generation" }); await call({ mode: "first-last-frame" });
    expect(reader.mock.calls.map(([mode]) => mode)).toEqual(["text-to-video", "image-generation", "first-last-frame"]);
    expect(store.generationPlan(conversationId)).toEqual(before); expect(core.getProject(projectId).mode).toBe("reference-to-video");
  });
  it.each([{ mode: "invalid" }, { mode: 5 }, { projectId: "other" }, { confirm: true }])("rejects invalid or expanded inputs before reading: %j", async input => {
    expect((await call(input)).isError).toBe(true); expect(reader).not.toHaveBeenCalled();
  });
  it("does not authorize a save in place of get_generation_context", async () => {
    await call();
    const saved = await request("tools/call", { name: "save_generation_plan", arguments: { expectedRevision: 0, prompt: "不能越过版本读取", materials: [], count: 1 } });
    expect(saved.isError).toBe(true); expect(store.generationPlan(conversationId)).toBeNull();
  });
  it("does not return declarations after a workbench change during the request", async () => {
    reader.mockImplementation(async mode => { core.updateProject(projectId, { prompt: "用户新编辑" }); return capabilities(mode); });
    expect((await call()).isError).toBe(true); expect(core.getProject(projectId).prompt).toBe("用户新编辑"); expect(core.listJobs()).toEqual([]);
  });
  it("does not return declarations after a plan revision changes during the request", async () => {
    reader.mockImplementation(async mode => { plans.save(conversationId, { prompt: "用户新方案", materials: [], count: 1, settings: { mode: "text-to-video" } }, 0); return capabilities(mode); });
    expect((await call()).isError).toBe(true); expect(store.generationPlan(conversationId)?.revision).toBe(1);
  });
  it("includes the human-selected model lock without changing it during model discovery", async () => {
    store.ensureGenerationModels(conversationId);
    const result = await call({ mode: "image-generation" });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ generationModelLock: {
      imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedance 2.5 全能参考", revision: 1, automaticModelSwitching: false,
    } });
    expect(store.getConversation(conversationId).generationModelsRevision).toBe(1); expect(core.listJobs()).toEqual([]);
  });
  it("rejects a capability response if the model preference revision changed while reading", async () => {
    store.ensureGenerationModels(conversationId);
    reader.mockImplementation(async mode => {
      store.setGenerationModels(conversationId, { imageModel: "MiniMax H3 Image", videoModel: "Seedance 2.5 全能参考" }, 1);
      return capabilities(mode);
    });
    const result = await call(); expect(result.isError).toBe(true); expect(JSON.stringify(result)).toContain("模型选择已变化");
    expect(core.listJobs()).toEqual([]);
  });
  it("does not lend an old response to a new turn or a reply-only retry", async () => {
    reader.mockImplementation(async mode => { active = { conversationId, turnToken: "new-turn" }; return capabilities(mode); });
    expect((await call()).isError).toBe(true);
    reader.mockClear(); active = { conversationId, turnToken: "retry-turn", replyRetry: true };
    expect(tools.modelPolicy().names).toEqual([]); expect((await call()).isError).toBe(true); expect(reader).not.toHaveBeenCalled();
  });
  it("does not read when the conversation target was changed outside the AI", async () => {
    plans.context(conversationId);
    core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=other" });
    expect((await call()).isError).toBe(true); expect(reader).not.toHaveBeenCalled();
  });
  it("returns an authorization rejection without a local fallback, job or parameter change", async () => {
    const before = core.getProject(projectId); reader.mockRejectedValue(new Error("官方授权已失效"));
    expect((await call()).isError).toBe(true); expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it("does not return a response after the active turn is cancelled", async () => {
    const abort = new AbortController(); active = { conversationId, turnToken: "cancelled-turn", signal: abort.signal };
    reader.mockImplementation(async mode => { abort.abort(); return capabilities(mode); });
    expect((await call()).isError).toBe(true); expect(core.listJobs()).toEqual([]);
  });
  it("omits the tool if the official reader was not wired", async () => {
    tools.close(); tools = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active, plans);
    expect(tools.modelPolicy().names).not.toContain("get_generation_options");
    expect((await request("tools/list", {})).tools.some((tool: any) => tool.name === "get_generation_options")).toBe(false);
    expect((await call()).isError).toBe(true); expect(reader).not.toHaveBeenCalled();
  });
});
