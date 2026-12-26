import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import sharp from "sharp";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { OFFICIAL_IMAGE_UPSCALE_VARIANT } from "../src/main/official-mcp/image-upscale";
import { modelProfile, replaceDynamicModelProfiles, type XinyingModelProfile } from "../src/shared/model-profiles";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue } from "../src/shared/promptless-image-processing";
import { parseDirectorManifest, directorManifestSchema } from "../src/core/director-manifest";
import { aiGenerationPlanInputSchema, AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { aiQuickGenerationSchema, AiQuickGeneration } from "../src/main/ai/quick-generation";
import { aiChatImageQuickEditSchema, aiChatResultReuseSchema } from "../src/main/ai/chat-generation-results";
import { defaultQuickOptions, quickPlanInput } from "../src/shared/ai-quick-generation";
import type { AiAttachment } from "../src/shared/ai-contracts";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiToolServer } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import type { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
const source = fixture.models.find((item: any) => item.model_variant === OFFICIAL_IMAGE_UPSCALE_VARIANT);
const catalog = fixture.catalog.find((item: any) => item.id === OFFICIAL_IMAGE_UPSCALE_VARIANT);
const model = { ...source, __catalog: { id: catalog.id, use: catalog.use, access: catalog.access, category: catalog.category } };
const profile = inspectGenerationModelCatalog([model], fixture.createDocument)[0].profile!;
const target = { projectId: "catalog-project", sessionId: "catalog-session" };
const targetUrl = "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session";
const settings = { modelName: model.model_name as string, mode: "image-generation" as const, aspectRatio: "1:1", resolution: "2K",
  autoPortraitAudit: false, smartBalance: false, draftMode: false, promptOptimizer: false, audioEnabled: false, networkEnabled: false, inspiration: {}, imageBackground: "default" as const };
const attachment = (kind = "image", index = 0) => ({ id: randomUUID(), kind, path: `/not-read/image-${index}.png` } as AiAttachment);
const proposal = (count = 1) => ({ prompt: "", count: 1, settings,
  materials: Array.from({ length: count }, (_, i) => ({ kind: "file" as const, path: `/not-read/image-${i}.png` })) });
const activate = (value: XinyingModelProfile = profile) => replaceDynamicModelProfiles("a".repeat(64), [value], target);
const quick = (count = 1) => ({ conversationId: randomUUID(), requestId: randomUUID(), text: "", expectedRevision: 0,
  attachmentIds: Array.from({ length: count }, () => randomUUID()), options: { ...defaultQuickOptions("reference-image"), modelName: settings.modelName,
    aspectRatio: settings.aspectRatio, resolution: settings.resolution, mode: "reference-image" as const, count: 1 } });

beforeEach(() => activate());
afterEach(() => { replaceDynamicModelProfiles(null, []); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("exact dynamic image-upscale empty-prompt admission, never a general promptRequired:false escape", () => {
  it.each([1, 14])("admits %s actual images through quick, manifest, Agent plan and editor schemas without a fake prompt", count => {
    const refs = Array.from({ length: count }, (_, i) => attachment("image", i));
    expect(allowsPromptlessImageProcessing(settings, refs.map(item => item.kind), targetUrl)).toBe(true);
    expect(quickPlanInput("", quick(count).options, refs, [], targetUrl).prompt).toBe("");
    expect(aiQuickGenerationSchema.parse(quick(count)).text).toBe("");
    expect(aiGenerationPlanInputSchema.parse(proposal(count)).prompt).toBe("");
    expect(parseDirectorManifest({ version: 1, projectId: "local", ...proposal(count) }).prompt).toBe("");
    expect(aiChatImageQuickEditSchema.parse({ requestId: randomUUID(), prompt: "", modelName: settings.modelName, aspectRatio: "1:1", resolution: "2K" }).prompt).toBe("");
    expect(aiChatResultReuseSchema.parse({ requestId: randomUUID(), prompt: "", ...settings, duration: 5, videoFormat: "mp4", count: 1,
      referenceIds: refs.map(item => item.id) }).prompt).toBe("");
  });
  it.each([0, 15])("rejects %s references in every raw empty-prompt path", count => {
    expect(allowsPromptlessImageProcessing(settings, Array.from({ length: count }, () => "image"))).toBe(false);
    expect(aiQuickGenerationSchema.safeParse(quick(count)).success).toBe(false);
    expect(aiGenerationPlanInputSchema.safeParse(proposal(count)).success).toBe(false);
    expect(directorManifestSchema.safeParse({ version: 1, projectId: "local", ...proposal(count) }).success).toBe(false);
  });
  it("does not mistake videos, untyped portrait IDs, another target, or an inactive catalog for confirmed images", () => {
    expect(allowsPromptlessImageProcessing(settings, ["video"], targetUrl)).toBe(false);
    expect(allowsPromptlessImageProcessing(settings, ["image"], targetUrl.replace("catalog-project", "other-project"))).toBe(false);
    expect(() => quickPlanInput("", quick().options, [attachment("video")])).toThrow();
    expect(aiGenerationPlanInputSchema.safeParse({ ...proposal(), materials: [{ kind: "platform-portrait", portraitId: "unknown-kind" }] }).success).toBe(false);
    replaceDynamicModelProfiles(null, []);
    expect(allowsPromptlessImageProcessing(settings, ["image"], targetUrl)).toBe(false);
    expect(aiQuickGenerationSchema.safeParse(quick()).success).toBe(false);
  });
  it.each(["wrong-type", "required", "wrong-model", "wrong-route"])("does not trust a partially matching processing projection: %s", mutation => {
    const value = structuredClone(profile);
    if (mutation === "wrong-type") value.officialTaskType = "txt2img";
    if (mutation === "required") value.promptRequired = true;
    if (mutation === "wrong-model") value.officialModelVariant = "unreviewed:txt2img";
    if (mutation === "wrong-route") delete value.officialApiCode;
    activate(value);
    expect(allowsPromptlessImageProcessing(settings, ["image"], targetUrl)).toBe(false);
    expect(aiGenerationPlanInputSchema.safeParse(proposal()).success).toBe(false);
  });
  it("keeps empty prompts invalid for ordinary image/video models even when a projection claims promptRequired:false", () => {
    const ordinary = { ...structuredClone(modelProfile("Seedream 5.5")!), name: "Unrelated no-prompt image fixture", promptRequired: false };
    activate(ordinary);
    const value = { ...proposal(), settings: { ...settings, modelName: ordinary.name } };
    expect(aiGenerationPlanInputSchema.safeParse(value).success).toBe(false);
    expect(directorManifestSchema.safeParse({ version: 1, projectId: "local", ...value }).success).toBe(false);
    expect(aiQuickGenerationSchema.safeParse({ ...quick(), options: { ...quick().options, modelName: ordinary.name } }).success).toBe(false);
    expect(() => quickPlanInput("", { ...defaultQuickOptions("video") }, [])).toThrow("提示词");
  });
  it("rejects rather than silently dropping a clothing or scene edit request on the upscale-only model", () => {
    const prompt = "衣服改为西装";
    expect(imageProcessingPromptIssue(settings, prompt)).toContain("不接受换衣");
    expect(aiGenerationPlanInputSchema.safeParse({ ...proposal(), prompt }).success).toBe(false);
    expect(aiQuickGenerationSchema.safeParse({ ...quick(), text: prompt }).success).toBe(false);
    expect(aiChatImageQuickEditSchema.safeParse({ requestId: randomUUID(), prompt, modelName: settings.modelName, aspectRatio: "1:1", resolution: "2K" }).success).toBe(false);
  });
  it("keeps refinement when Zod4 safeExtend adds the MCP expectedRevision input", () => {
    const extended = aiGenerationPlanInputSchema.safeExtend({ expectedRevision: z.number().int().min(0) }).strict();
    expect(extended.parse({ ...proposal(), expectedRevision: 0 }).prompt).toBe("");
    expect(extended.safeParse({ ...proposal(0), expectedRevision: 0 }).success).toBe(false);
    expect(extended.safeParse({ ...proposal(), prompt: "改衣服", expectedRevision: 0 }).success).toBe(false);
  });
});

describe("real local save/quick and MCP startup, with zero uploads or paid tasks", () => {
  let folder: string, database: XinyingDatabase, core: XinyingService, store: AiStore, workspace: AiWorkspaceService;
  let plans: AiGenerationPlanService, attachments: AiAttachmentService, conversationId: string, imagePath: string;
  beforeEach(async () => {
    folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-hd-entrypoints-"));
    const paths = createAppPaths(path.join(folder, "data")); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    const project = core.createProject({ name: "Synthetic HD entrypoint", platformUrl: targetUrl, platformWorkspaceId: "space", platformProjectId: "catalog" });
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); conversationId = store.create(project.id).conversation.id;
    workspace = new AiWorkspaceService(store, database); workspace.grant(conversationId, { root: folder, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core); attachments = new AiAttachmentService(store, workspace);
    imagePath = path.join(folder, "actual-original.png"); await sharp({ create: { width: 64, height: 64, channels: 3, background: "#777777" } }).png().toFile(imagePath);
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No live network in this fixture"); }));
  });
  afterEach(async () => {
    plans.workbench.close(); await workspace.drainPending(); database.close();
    const resolved = fs.realpathSync(folder);
    expect(path.dirname(resolved)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(resolved)).toMatch(/^xinying-hd-entrypoints-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const input = () => ({ ...proposal(), materials: [{ kind: "file", path: imagePath }] });
  it("saves actual permitted originals as an empty-prompt processing plan without mutating the workbench", async () => {
    const before = core.getProject(store.getConversation(conversationId).projectId!);
    const saved = await plans.saveAsync(conversationId, input(), 0);
    expect(saved.manifest.prompt).toBe(""); expect(saved.materialLabels).toEqual(["@图1"]);
    expect(core.getProject(before.id)).toEqual(before); expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
  it("checks the actual quick attachment and target before archiving or requesting submission", async () => {
    const actual = attachments.add(conversationId, [imagePath]).draftAttachments![0];
    const request = vi.fn(async () => { throw Error("Synthetic stop before paid submission"); });
    const executor = new AiQuickGeneration(store, workspace, attachments, plans, { request } as unknown as AiGenerationSubmissionService, () => {});
    const raw = { ...quick(), conversationId, attachmentIds: [actual.id] };
    const saved = await executor.run(raw, new AbortController().signal, () => {});
    expect(saved.plan?.manifest.prompt).toBe(""); expect(saved.status).toBe("attention"); expect(request).toHaveBeenCalledOnce();
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
    expect(store.getConversation(conversationId).title).not.toBe("");
  });
  it("rejects a stale-scope empty-prompt save and quick request before touching its files or journal", async () => {
    const actual = attachments.add(conversationId, [imagePath]).draftAttachments![0];
    replaceDynamicModelProfiles("b".repeat(64), [profile], { projectId: "different", sessionId: "catalog-session" });
    expect(() => plans.save(conversationId, input(), 0)).toThrow("所选模型目录属于其他项目或会话，请先检查当前项目的模型目录");
    const request = vi.fn(), executor = new AiQuickGeneration(store, workspace, attachments, plans, { request } as unknown as AiGenerationSubmissionService, () => {});
    await expect(executor.run({ ...quick(), conversationId, attachmentIds: [actual.id] }, new AbortController().signal, () => {})).rejects.toThrow("提示词");
    expect(store.get(conversationId).messages).toEqual([]); expect(store.generationPlan(conversationId)).toBeNull(); expect(request).not.toHaveBeenCalled();
  });
  it("starts the real MCP server and lists the refined save-plan tool without Zod4 extend throwing", async () => {
    const server = new AiToolServer(workspace, new AiSkillManager(path.join(folder, "private-ai")), () => ({ conversationId, turnToken: "hd-schema-startup" }), plans);
    try {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }));
      expect(response.status).toBe(200);
      expect((await response.json() as any).result.tools.map((tool: any) => tool.name)).toContain("save_generation_plan");
      expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
    } finally { server.close(); }
  });
});
