import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { aiQuickGenerationSchema } from "../src/main/ai/quick-generation";
import { officialCreatePlanningContract } from "../src/main/official-mcp/documented-history";
import { mapOfficialDuration, parseOfficialDurationOptions } from "../src/main/official-mcp/duration-options";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { planOfficialJob, type OfficialContext } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { defaultQuickOptions, quickOptionsIssue, quickPlanInput, type AiQuickGenerationOptions } from "../src/shared/ai-quick-generation";
import type { AiAttachment } from "../src/shared/ai-contracts";
import type { Job, ProjectMode, ReferenceAsset } from "../src/shared/contracts";
import { DEFAULT_XINYING_MODEL, modelDurationSupported, modelDurationValues, replaceDynamicModelProfiles } from "../src/shared/model-profiles";

// Unmodified official declarations, synthetic identities, no files uploaded and
// no execution worker. Compatibility does not assert a paid generation worked.
const fixture = (name: string): JsonObject => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const models = (fixture("official-generation-models-20261215.json").models as JsonObject[]).filter(model => String(model.model_name).startsWith("HappyWan"));
const create = fixture("official-generation-create-20261215.json");
const properties = officialCreatePlanningContract(create)!.properties;
const values = [-1, ...Array.from({ length: 44 }, (_, index) => index + 2)];
const target = { projectId: "happywan-fixture-project", sessionId: "happywan-fixture-session" };
const targetUrl = `https://blueaivideo.com/agentlab?projectId=${target.projectId}&sessionId=${target.sessionId}`;
const context: OfficialContext = { context_ref: "offline-happywan", project_id: target.projectId, avp_session_id: target.sessionId, mode: "capability" };
const entries = () => inspectGenerationModelCatalog(models, create);
const options = (modelName: string, duration: number): AiQuickGenerationOptions => ({ ...defaultQuickOptions("video"), mode: "video", modelName,
  aspectRatio: "16:9", resolution: "720p", duration, audioEnabled: true, draftMode: false, networkEnabled: false, videoFormat: "mp4" });
const reference = (index: number): ReferenceAsset => ({ id: `ref-${index}`, projectId: "offline", sourceSharedMediaId: null, name: `ref-${index}.png`,
  filePath: `/never-read/ref-${index}.png`, mimeType: "image/png", fileSize: 1024, position: index, role: index ? "last-frame" : "first-frame", sha256: `hash-${index}`, createdAt: "" });
const attachments = (mode: ProjectMode): AiAttachment[] => Array.from({ length: mode === "first-last-frame" ? 2 : mode === "text-to-video" ? 0 : 1 }, (_, index) =>
  ({ id: `attachment-${index}`, kind: "image", path: `/never-read/image-${index}.png` }) as AiAttachment);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("HappyWan duration tests must not access any remote service"); }));
  replaceDynamicModelProfiles("a".repeat(64), entries().map(entry => entry.profile!), target);
});
afterEach(() => { replaceDynamicModelProfiles(null, []); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("HappyWan exact duration survives every local projection", () => {
  it.each(models)("maps every numeric $model_name declaration verbatim, never treating -1 as adaptive zero", selected => {
    const declaration = selected.agent_schema.params.duration;
    expect(declaration.options).toEqual(values);
    expect(declaration.default).toBe(-1);
    const parsed = parseOfficialDurationOptions(declaration);
    expect(parsed).toEqual({ fixed: values.slice(1).map(seconds => ({ seconds, canonical: seconds })), special: [{ value: -1, canonical: -1 }], unmapped: [] });
    for (const duration of values) expect(mapOfficialDuration(declaration, duration)).toEqual({ supported: true, canonical: duration });
    for (const duration of [-2, 0, 1, 46, 2.5, "45", "-1"]) expect(mapOfficialDuration(declaration, duration).supported).toBe(false);
    expect(mapOfficialDuration({ options: [-1, 2, 45] }, 31).supported).toBe(false);
    expect(mapOfficialDuration({ options: ["adaptive", 4] }, 0)).toEqual({ supported: true, canonical: "adaptive" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(models)("preserves all $model_name durations through planner and full CREATE preflight in each exposed mode", selected => {
    const entry = entries().find(entry => entry.name === selected.model_name)!;
    expect(entry.status, entry.reason).toBe("compatible");
    expect(modelDurationValues(entry.profile!)).toEqual(values);
    for (const mode of entry.modes) for (const duration of values) {
      const refs = mode === "first-last-frame" ? [reference(0), reference(1)] : mode === "image-to-video" || mode === "reference-to-video" ? [reference(0)] : [];
      const job = { id: "offline-duration", kind: "generation", promptSnapshot: "A static landscape. Read-only test.", references: refs,
        parameters: { mode, modelName: entry.name, platformUrl: targetUrl, aspectRatio: "16:9", resolution: "720p", duration,
          videoFormat: "mp4", audioEnabled: true, networkEnabled: false, smartBalance: false, promptOptimizer: false, autoPortraitAudit: false,
          draftMode: false, inspiration: {}, materialOrder: refs.map(ref => `reference:${ref.id}`) } } as unknown as Job;
      const before = structuredClone(job);
      const plan = planOfficialJob(job, context, [selected], properties, new Set(refs.map(ref => ref.sha256)));
      expect(plan, `${entry.name}/${mode}/${duration}`).toMatchObject({ supported: true, body: { duration } });
      if (!plan.supported) throw Error(plan.reason);
      expect(typeof plan.body.duration).toBe("number");
      expect(preflightOfficialRequest(create.request_schema, plan.body, plan.materials)).toBeNull();
      expect(job).toEqual(before);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts the extended IPC shape only before exact per-model checks, without widening Seedance or sparse profiles", () => {
    const request = (duration: unknown) => ({ conversationId: randomUUID(), requestId: randomUUID(), text: "Offline contract", attachmentIds: [], expectedRevision: 0,
      options: { ...options("HappyWan 首尾帧", 2), duration } });
    for (const duration of [-1, 0, 2, 31, 45, 46, 60]) expect(aiQuickGenerationSchema.safeParse(request(duration)).success).toBe(true);
    for (const duration of [-2, 1, 61, 2.5, "45"]) expect(aiQuickGenerationSchema.safeParse(request(duration)).success).toBe(false);
    for (const entry of entries()) for (const mode of entry.modes) for (const duration of values) {
      const files = attachments(mode);
      expect(quickOptionsIssue(options(entry.name, duration), files)).toBeNull();
      expect(quickPlanInput("Exact original prompt", options(entry.name, duration), files).settings).toMatchObject({ mode, duration, modelName: entry.name });
    }
    for (const duration of [0, 1, 46, 2.5]) expect(quickOptionsIssue(options("HappyWan 首尾帧", duration))).toContain("明确支持");
    expect(quickOptionsIssue(options(DEFAULT_XINYING_MODEL, 45))).toContain("明确支持");
    const profile = structuredClone(entries()[0].profile!);
    replaceDynamicModelProfiles("a".repeat(64), [{ ...profile, durations: [2, 45] }], target);
    expect(modelDurationSupported({ ...profile, durations: [2, 45] }, 31)).toBe(false);
    expect(quickOptionsIssue(options(profile.name, 31))).toContain("明确支持");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("HappyWan duration local persistence and immutable queued snapshot", () => {
  it("stores 45 seconds through project reload/local queue, without widening the unknown-model fallback", () => {
    const tempParent = fs.realpathSync(os.tmpdir());
    const directory = fs.mkdtempSync(path.join(tempParent, "xinying-happywan-duration-"));
    const paths = createAppPaths(path.join(directory, "data"));
    let database: XinyingDatabase | undefined;
    try {
      database = new XinyingDatabase(paths.databasePath);
      let core = new XinyingService(database, paths);
      const project = core.createProject({ name: "Offline HappyWan fixture", prompt: "An unoccupied landscape.", platformUrl: targetUrl,
        platformProjectId: target.projectId, platformWorkspaceId: "synthetic-workspace", modelName: "HappyWan 首尾帧", mode: "text-to-video",
        aspectRatio: "16:9", resolution: "720p", duration: 45, audioEnabled: true, autoPortraitAudit: false, draftMode: false, smartBalance: false, networkEnabled: false });
      expect(core.previewSubmission(project.id)).toMatchObject({ ready: true, warnings: [] });
      // submitGeneration only inserts the durable local queue; this test never
      // creates a worker, official service, upload client or execution loop.
      const queued = core.submitGeneration(project.id);
      expect(queued.parameters.duration).toBe(45);
      core.updateProject(project.id, { duration: 2 });
      expect(core.getJob(queued.id).parameters.duration).toBe(45);
      database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
      expect(core.getProject(project.id).duration).toBe(2);
      expect(core.getJob(queued.id).parameters.duration).toBe(45);
      expect(() => core.updateProject(project.id, { duration: 46 })).toThrow();
      expect(() => core.createProject({ name: "Unknown fallback", modelName: "Unknown synthetic model", duration: 45 })).toThrow();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      database?.close();
      const info = fs.lstatSync(directory), resolved = fs.realpathSync(directory);
      if (info.isSymbolicLink() || path.dirname(resolved) !== tempParent || !path.basename(resolved).startsWith("xinying-happywan-duration-")) throw Error("Unexpected HappyWan fixture cleanup target");
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  });
});
