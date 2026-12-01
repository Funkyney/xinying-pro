import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { parseDirectorManifest } from "../src/core/director-manifest";
import { generationOptions } from "../src/shared/generation-options";
import { imageBackgroundLabel, validImageBackground } from "../src/shared/image-background";
import { XINYING_IMAGE_PROFILES } from "../src/shared/model-profiles";
import { projectDraft, recoverProjectDraft } from "../src/shared/project-draft";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties } from "./official-mcp-fixture";

describe("image background as an explicit creative setting, not an output-format guess", () => {
  it("only offers the four current string-background generation models, including Sunburst", () => {
    expect(XINYING_IMAGE_PROFILES.filter(profile => profile.imageBackgrounds?.length).map(profile => profile.name).sort()).toEqual([
      "Seedream 5.5", "Seedream 5.5(海外版)", "GPT Image 2.5 Flare", "GPT Image 2.5 Sunburst",
    ].sort());
    expect(generationOptions({ modelName: "GPT Image 2 稳定版" })).not.toHaveProperty("imageBackground");
    expect(generationOptions({ imageBackground: "default" }).imageBackground).toBe("default");
    expect(generationOptions({ imageBackground: "transparent" }).imageBackground).toBe("transparent");
    expect(validImageBackground(null)).toBe(false); expect(validImageBackground([0, 0, 0, 0])).toBe(false);
    expect(imageBackgroundLabel("transparent")).toContain("透明通道");
  });
  it("does not leak retained image-only draft settings into a video request", () => {
    const task = job(); task.parameters.imageBackground = "transparent";
    const planned = planOfficialJob(task, context, [model], properties);
    expect(planned.supported).toBe(true);
    expect(planned.supported && planned.body).not.toHaveProperty("background_color");
    expect(task.parameters.imageBackground).toBe("transparent");
  });
  it("accepts image background in strict manifests but rejects unknown keys and invalid values", () => {
    const manifest = { version: 1, projectId: "fixture", prompt: "不改写", materials: [], settings: { imageBackground: "transparent" } };
    expect(parseDirectorManifest(manifest).settings?.imageBackground).toBe("transparent");
    for (const value of [null, false, [], "white", "TRANSPARENT"]) expect(() => parseDirectorManifest({ ...manifest, settings: { imageBackground: value } })).toThrow();
    expect(() => parseDirectorManifest({ ...manifest, settings: { background_color: "transparent" } })).toThrow();
  });
});

describe("image background persistent project and draft settings", () => {
  let root: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-image-background-")); const paths = createAppPaths(root); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); });
  afterEach(() => { db.close(); if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-image-background-")) fs.rmSync(root, { recursive: true, force: true }); });
  const input = { name: "透明素材", prompt: "  提示词原文。\n", modelName: "GPT Image 2.5 Sunburst", mode: "image-generation" as const, resolution: "2K", networkEnabled: false,
    imageBackground: "transparent" as const, platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=original" };
  it("survives actual SQLite reopening and creates immutable snapshots, with explicit return to model default", () => {
    const project = core.createProject(input), task = core.submitGeneration(project.id), paths = core.paths;
    expect(project.imageBackground).toBe("transparent"); expect(task.parameters.imageBackground).toBe("transparent");
    db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.getProject(project.id).imageBackground).toBe("transparent");
    const reset = core.updateProject(project.id, { imageBackground: "default" });
    expect(core.getJob(task.id).parameters.imageBackground).toBe("transparent"); expect(reset.imageBackground).toBe("default");
    expect(core.submitGeneration(project.id).parameters.imageBackground).toBe("default");
  });
  it("preserves local background editing across unrelated remote changes", () => {
    const project = core.createProject(input), base = projectDraft(project), local = { ...base, imageBackground: "opaque" as const };
    const changed = core.updateProject(project.id, { prompt: "另一个界面更新的提示词" });
    const recovered = recoverProjectDraft(changed, { version: 1, projectId: project.id, editId: "fixture", base, value: local });
    expect(recovered.imageBackground).toBe("opaque"); expect(recovered.prompt).toBe(changed.prompt);
  });
  it.each([null, "white", false, [0, 0, 0, 0]])("does not normalize invalid %j into a permissive default", value => {
    expect(() => core.createProject({ ...input, imageBackground: value as any })).toThrow("图片背景");
    const project = core.createProject(input);
    expect(() => core.updateProject(project.id, { imageBackground: value as any })).toThrow("图片背景");
    expect(core.getProject(project.id).imageBackground).toBe("transparent");
  });
  it("refuses an incompatible image model change until the user explicitly changes background", () => {
    const project = core.createProject(input);
    expect(() => core.updateProject(project.id, { modelName: "GPT Image 2 稳定版" })).toThrow("不支持此背景");
    expect(core.getProject(project.id).modelName).toBe(input.modelName);
    expect(core.updateProject(project.id, { modelName: "GPT Image 2 稳定版", imageBackground: "default" }).imageBackground).toBe("default");
  });
});
