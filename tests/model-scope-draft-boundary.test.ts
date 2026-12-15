import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { parseDirectorManifest } from "../src/core/director-manifest";
import { DEFAULT_XINYING_MODEL, replaceDynamicModelProfiles, validDynamicModelProfile, type XinyingModelProfile } from "../src/shared/model-profiles";
import { projectGenerationSettings } from "../src/shared/project-draft";
import { resultReuseInput } from "../src/shared/result-reuse";
import { planOfficialJob } from "../src/main/official-mcp/plan";

const parent = fs.realpathSync(os.tmpdir()), name = "Synthetic scoped video";
const url = (project = "B", session = "B-session") => `https://blueaivideo.com/avpAgent?projectId=${project}${session ? `&sessionId=${session}` : ""}`;
const profile = (modelName = name, wide = false): XinyingModelProfile => ({ name: modelName, shortName: "Synthetic", description: "Synthetic scoped declaration",
  outputKind: "video", modes: ["text-to-video"], aspectRatios: [wide ? "2:1" : "16:9"], resolutions: [wide ? "6K" : "720p"], videoFormats: ["mp4"],
  minDuration: wide ? 45 : 4, maxDuration: wide ? 45 : 8, durations: wide ? [45] : [4, 8], audioSupported: false, networkSearchSupported: false,
  materialLimits: { maxTotal: 0, image: 0, video: 0, audio: 0, maxVideoDurationSeconds: 0, maxAudioDurationSeconds: 0 } });
const activate = (project = "B", session = "B-session", selected = profile()) => {
  expect(validDynamicModelProfile(selected)).toBe(true);
  replaceDynamicModelProfiles("a".repeat(64), [selected], { projectId: project, sessionId: session });
};
let temporary: string, db: XinyingDatabase, core: XinyingService;
beforeEach(() => {
  temporary = fs.realpathSync(fs.mkdtempSync(path.join(parent, "xinying-scope-draft-")));
  const paths = createAppPaths(temporary); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
  activate(); vi.stubGlobal("fetch", vi.fn(() => { throw Error("No remote request in scoped draft regression"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); replaceDynamicModelProfiles(null, []); db.close();
  expect(path.dirname(temporary)).toBe(parent); expect(path.basename(temporary)).toMatch(/^xinying-scope-draft-/);
  expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false); expect(fs.realpathSync(temporary)).toBe(temporary);
  fs.rmSync(temporary, { recursive: true, force: true });
});
const create = (extra = {}) => core.createProject({ name: "Preserved local draft", prompt: "Keep exact prompt", modelName: name, mode: "text-to-video",
  platformUrl: url(), platformProjectId: "catalog-B", platformWorkspaceId: "space", aspectRatio: "16:9", resolution: "720p", duration: 4,
  audioEnabled: false, networkEnabled: false, autoPortraitAudit: false, ...extra });

describe("local model drafts are not execution approval", () => {
  it("saves names, prompts and same-value bindings across catalog scopes without changing the model or scalar choices", () => {
    const saved = create(), before = projectGenerationSettings(saved); activate("A", "A-session");
    const renamed = core.updateProject(saved.id, { name: "Renamed only" });
    expect(projectGenerationSettings(renamed)).toEqual(before);
    const bound = core.updateProject(saved.id, { platformUrl: saved.platformUrl, platformWorkspaceId: saved.platformWorkspaceId, platformProjectId: saved.platformProjectId });
    expect(projectGenerationSettings(bound)).toEqual(before); expect(bound.prompt).toBe(saved.prompt);
    expect(core.updateProject(saved.id, { prompt: "Only local prose changed" })).toMatchObject({ modelName: saved.modelName, platformUrl: saved.platformUrl });
    expect(core.listJobs()).toEqual([]);
  });

  it("allows a project-only binding without a session and restores an explicit binding without guessing a model", () => {
    const saved = create(); activate("A", "A-session");
    const projectOnly = core.updateProject(saved.id, { platformUrl: url("B", "") });
    expect(projectOnly).toMatchObject({ modelName: saved.modelName, prompt: saved.prompt, duration: saved.duration });
    expect(new URL(projectOnly.platformUrl).searchParams.get("projectId")).toBe("B");
    expect(new URL(projectOnly.platformUrl).searchParams.get("sessionId")).toBeNull();
    expect(core.previewSubmission(saved.id).ready).toBe(false);
    expect(core.updateProject(saved.id, { platformUrl: saved.platformUrl }).modelName).toBe(saved.modelName);
  });

  it("creates an unverified local binding without treating it as permission to enqueue", () => {
    activate("A", "A-session"); const saved = create();
    expect(saved.modelName).toBe(name); expect(core.previewSubmission(saved.id).ready).toBe(false);
    expect(() => core.submitGeneration(saved.id)).toThrow(expect.objectContaining({ code: "PROJECT_NOT_READY" })); expect(core.listJobs()).toEqual([]);
  });

  it.each([name, DEFAULT_XINYING_MODEL])("never applies a foreign same-name dynamic declaration, including a built-in shadow: %s", selectedName => {
    activate("B", "B-session", profile(selectedName, true));
    const saved = create({ modelName: selectedName, aspectRatio: "2:1", resolution: "6K", duration: 45 });
    activate("A", "A-session", profile(selectedName));
    const next = core.updateProject(saved.id, { name: "Metadata only" });
    expect(next).toMatchObject({ modelName: selectedName, aspectRatio: "2:1", resolution: "6K", duration: 45, prompt: saved.prompt });
    expect(core.previewSubmission(saved.id)).toMatchObject({ ready: false, warnings: expect.arrayContaining([expect.stringContaining("当前项目与对话")]) });
    expect(() => core.submitGeneration(saved.id)).toThrow(expect.objectContaining({ code: "PROJECT_NOT_READY" })); expect(core.listJobs()).toEqual([]);
  });

  it("keeps matching-target model rules and existing unknown-video scalar compatibility", () => {
    const saved = create();
    expect(() => core.updateProject(saved.id, { duration: 6 })).toThrow(expect.objectContaining({ code: "MODEL_DURATION_MISMATCH" }));
    expect(() => create({ modelName: "Unknown legacy video", duration: 45 })).toThrow(expect.objectContaining({ code: "INVALID_DURATION" }));
    expect(create({ modelName: "Unknown legacy video" }).modelName).toBe("Unknown legacy video");
  });

  it("retains an unavailable image draft locally but preview and admission still reject its unknown model", () => {
    replaceDynamicModelProfiles(null, []);
    const saved = create({ modelName: "Temporarily absent image", mode: "image-generation", aspectRatio: "2:1", resolution: "6K" });
    expect(core.updateProject(saved.id, { name: "Retain image settings" })).toMatchObject({ modelName: saved.modelName, mode: "image-generation", aspectRatio: "2:1", resolution: "6K" });
    expect(core.previewSubmission(saved.id).ready).toBe(false); expect(() => core.submitGeneration(saved.id)).toThrow(expect.objectContaining({ code: "PROJECT_NOT_READY" }));
    expect(core.listJobs()).toEqual([]);
  });

  it("does not call a cleared dynamic video directory ready, and the real official planner refuses a missing model", () => {
    const saved = create(); replaceDynamicModelProfiles(null, []);
    expect(core.previewSubmission(saved.id)).toMatchObject({ ready: false, warnings: expect.arrayContaining([expect.stringContaining("尚未在模型目录确认")]) });
    expect(() => core.submitGeneration(saved.id)).toThrow(expect.objectContaining({ code: "PROJECT_NOT_READY" }));
    const plan = planOfficialJob({ id: "not-enqueued", kind: "generation", promptSnapshot: saved.prompt, references: [], parameters: { ...projectGenerationSettings(saved), platformUrl: saved.platformUrl } } as any,
      { context_ref: "synthetic", project_id: "B", avp_session_id: "B-session", mode: "capability" }, [], {}, new Set());
    expect(plan.supported).toBe(false); expect(core.listJobs()).toEqual([]);
  });

  it.each([{ duration: 2, resolution: "720p" }, { duration: 45, resolution: "720p" }, { duration: 4, resolution: "540p" }])(
    "retains exact previously accepted video controls after directory clear for metadata/prompt/binding only: %j", settings => {
      const declaration = { ...profile(), minDuration: settings.duration, maxDuration: settings.duration,
        durations: [settings.duration], resolutions: [settings.resolution] };
      activate("B", "B-session", declaration);
      const saved = create(settings), originalSettings = projectGenerationSettings(saved);
      replaceDynamicModelProfiles(null, []);
      expect(projectGenerationSettings(core.updateProject(saved.id, { name: "Rename with no active directory" }))).toEqual(originalSettings);
      const prompted = core.updateProject(saved.id, { prompt: "Local prompt only" });
      expect(projectGenerationSettings(prompted)).toEqual(originalSettings);
      const bound = core.updateProject(saved.id, { platformUrl: url("B", "") });
      expect(projectGenerationSettings(bound)).toEqual(originalSettings);
      expect(new URL(bound.platformUrl).searchParams.get("sessionId")).toBeNull();
      const restored = core.updateProject(saved.id, { platformUrl: saved.platformUrl });
      expect(projectGenerationSettings(restored)).toEqual(originalSettings);
      expect(core.previewSubmission(saved.id)).toMatchObject({ ready: false, warnings: expect.arrayContaining([expect.stringContaining("尚未在模型目录确认")]) });
      expect(() => core.submitGeneration(saved.id)).toThrow(expect.objectContaining({ code: "PROJECT_NOT_READY" }));
      // The previous snapshot permits retention only. Editing a generation
      // control must not authorize this unknown profile under legacy fallback.
      expect(() => core.updateProject(saved.id, { audioEnabled: true })).toThrow();
      expect(() => create({ modelName: name, ...settings })).toThrow();
      expect(projectGenerationSettings(core.getProject(saved.id))).toEqual(originalSettings); expect(core.listJobs()).toEqual([]);
    },
  );

  it("keeps director validate/prepare strict even after a permitted foreign-scope metadata save", () => {
    const saved = create(); activate("A", "A-session"); core.updateProject(saved.id, { name: "Local save only" });
    const manifest = parseDirectorManifest({ version: 1, projectId: saved.id, prompt: saved.prompt, materials: [], settings: projectGenerationSettings(saved) });
    const before = core.getProject(saved.id);
    expect(() => core.validateDirectorRun(manifest)).toThrow(expect.objectContaining({ code: "MODEL_CATALOG_TARGET" }));
    expect(() => core.prepareDirectorRun(manifest)).toThrow(expect.objectContaining({ code: "MODEL_CATALOG_TARGET" }));
    expect(core.getProject(saved.id)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });

  it("does not use result reuse to bypass the same target guard", () => {
    const saved = create(), job = core.submitGeneration(saved.id);
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
    core.recordJobExecutionState(job.id, { officialReceipt: { taskId: 901, eventId: 801, projectId: "B", sessionId: "B-session" },
      officialAttempt: { state: "accepted", actor: "a".repeat(64), projectId: "B", sessionId: "B-session" } },
    { status: "completed", platformTaskId: "official:901", outputUrl: "https://example.invalid/synthetic.mp4" });
    const result = core.listResults(saved.id)[0], input = { ...resultReuseInput(result), requestId: randomUUID() };
    activate("A", "A-session");
    expect(() => core.previewResultReuse(result.id, input)).toThrow(expect.objectContaining({ code: "MODEL_CATALOG_TARGET" }));
    expect(() => core.submitResultReuse(result.id, input)).toThrow(expect.objectContaining({ code: "MODEL_CATALOG_TARGET" }));
    expect(core.listJobs()).toHaveLength(1); expect(core.getJob(job.id).promptSnapshot).toBe(saved.prompt);
  });

  it.each([{ duration: Infinity }, { duration: 86_401 }, { duration: -2 }, { duration: 4.5 }, { modelName: "x".repeat(257) },
    { modelName: "bad\u0000model" }, { aspectRatio: "x".repeat(65) }, { aspectRatio: "bad\nratio" }, { resolution: "x".repeat(65) }, { resolution: "bad\u007fresolution" }])(
    "still rejects malformed/unbounded scalars on the deferred local-write boundary: %j", patch => {
      const saved = create(); activate("A", "A-session"); const before = core.getProject(saved.id);
      expect(() => core.updateProject(saved.id, patch)).toThrow(); expect(core.getProject(saved.id)).toEqual(before); expect(core.listJobs()).toEqual([]);
    },
  );
});
