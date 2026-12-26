import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { parseDirectorManifest } from "../src/core/director-manifest";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { generationOptions } from "../src/shared/generation-options";
import { imageOutputFormatLabel, validImageOutputFormat } from "../src/shared/image-output-format";
import { imageGenerationIssues } from "../src/shared/image-generation-constraints";
import { quickOptionsIssue, quickPlanInput, type AiQuickGenerationOptions } from "../src/shared/ai-quick-generation";
import { projectDraft, projectGenerationSettings, projectModelSwitch, recoverProjectDraft } from "../src/shared/project-draft";

const models = JSON.parse(fs.readFileSync(new URL("./fixtures/official-generation-models-20261215.json", import.meta.url), "utf8")).models;
const create = JSON.parse(fs.readFileSync(new URL("./fixtures/official-generation-create-20261215.json", import.meta.url), "utf8"));
const target = "https://blueaivideo.com/avpAgent?projectId=synthetic-project&sessionId=synthetic-session";
const image = { name: "Synthetic image format", prompt: "Keep this prompt exactly", modelName: "GPT Image 2.6 Flare", mode: "image-generation" as const,
  aspectRatio: "16:9", resolution: "2K", networkEnabled: false, imageOutputFormat: "gif" as const, platformUrl: target };
const temporaryParent = fs.realpathSync(os.tmpdir());
let root: string, db: XinyingDatabase, core: XinyingService;
beforeEach(() => {
  replaceDynamicModelProfiles("e".repeat(64), inspectGenerationModelCatalog(models, create).flatMap(entry => entry.profile ? [entry.profile] : []), { projectId: "synthetic-project", sessionId: "synthetic-session" });
  root = fs.realpathSync(fs.mkdtempSync(path.join(temporaryParent, "xinying-image-format-")));
  const paths = createAppPaths(root); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline image format regression forbids network"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); replaceDynamicModelProfiles(null, []); db.close();
  expect(path.dirname(root)).toBe(temporaryParent); expect(path.basename(root)).toMatch(/^xinying-image-format-/);
  expect(fs.lstatSync(root).isSymbolicLink()).toBe(false); expect(fs.realpathSync(root)).toBe(root);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("independent image output format, never a video output alias", () => {
  it("serializes only explicit formats and validates strict image settings", () => {
    expect(generationOptions({})).not.toHaveProperty("imageOutputFormat");
    for (const imageOutputFormat of ["default", "png", "gif"] as const) {
      expect(validImageOutputFormat(imageOutputFormat)).toBe(true);
      expect(generationOptions({ imageOutputFormat }).imageOutputFormat).toBe(imageOutputFormat);
      expect(parseDirectorManifest({ version: 1, projectId: "fixture", prompt: "x", materials: [], settings: { imageOutputFormat } }).settings?.imageOutputFormat).toBe(imageOutputFormat);
    }
    for (const value of [null, false, "jpeg", "PNG", []]) {
      expect(validImageOutputFormat(value)).toBe(false);
      expect(() => parseDirectorManifest({ version: 1, projectId: "fixture", prompt: "x", materials: [], settings: { imageOutputFormat: value } })).toThrow();
    }
    expect(imageOutputFormatLabel("gif")).toBe("GIF");
  });
  it("persists GIF through real SQLite reload and immutable local job snapshots", () => {
    const project = core.createProject(image), first = core.submitGeneration(project.id), paths = core.paths;
    expect(first.parameters).toMatchObject({ imageOutputFormat: "gif", videoFormat: "mp4", mode: "image-generation", resolution: "2K" });
    db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.getProject(project.id).imageOutputFormat).toBe("gif");
    core.updateProject(project.id, { imageOutputFormat: "png" });
    expect(core.getJob(first.id).parameters.imageOutputFormat).toBe("gif");
    expect(core.submitGeneration(project.id).parameters.imageOutputFormat).toBe("png");
    core.updateProject(project.id, { imageOutputFormat: "default" });
    expect(core.getProject(project.id).imageOutputFormat).toBe("default");
  });
  it("rejects incompatible direct updates but adapts formats on an explicit model selection", () => {
    const project = core.createProject(image), before = core.getProject(project.id);
    expect(() => core.updateProject(project.id, { imageBackground: "transparent" })).toThrow("仅支持 PNG");
    expect(() => core.updateProject(project.id, { modelName: "Seedream 5.5" })).toThrow("不支持此输出格式");
    expect(core.getProject(project.id)).toEqual(before);
    const selection = projectModelSwitch(before, "Seedream 5.5"); expect(selection.imageOutputFormat).toBe("default");
    expect(selection).toMatchObject({ modelName: "Seedream 5.5" });
    expect(core.getProject(project.id)).toEqual(before);
    expect(core.updateProject(project.id, { modelName: "Seedream 5.5", imageOutputFormat: "default" }).imageOutputFormat).toBe("default");
  });
  it("freezes and recovers independent image format without borrowing a changed workbench", () => {
    const project = core.createProject(image), base = projectDraft(project), local = { ...base, imageOutputFormat: "png" as const };
    const remote = core.updateProject(project.id, { prompt: "Changed elsewhere" });
    expect(projectGenerationSettings(project).imageOutputFormat).toBe("gif");
    expect(recoverProjectDraft(remote, { version: 1, projectId: project.id, editId: "synthetic", base, value: local })).toMatchObject({ imageOutputFormat: "png", prompt: "Changed elsewhere" });
  });
  it("saves/applies the chosen format in the actual Agent plan service without modifying the workbench during save", () => {
    const project = core.createProject({ ...image, imageOutputFormat: "default" });
    const store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    const id = store.create(project.id).conversation.id, plans = new AiGenerationPlanService(store, new AiWorkspaceService(store, db), core);
    const before = core.getProject(project.id);
    const plan = plans.save(id, { prompt: image.prompt, count: 1, materials: [], settings: { mode: "image-generation", modelName: image.modelName, resolution: "4K", imageOutputFormat: "gif" } }, 0);
    expect(plan.manifest.settings?.imageOutputFormat).toBe("gif"); expect(core.getProject(project.id)).toEqual(before);
    expect(plans.apply(id, plan.revision, true).project).toMatchObject({ imageOutputFormat: "gif", resolution: "4K" });
    expect(core.submitGeneration(project.id).parameters.imageOutputFormat).toBe("gif");
  });
  it("shares image-format validation and explicit model default across quick generation and the workbench", () => {
    const options: AiQuickGenerationOptions = { mode: "text-image", modelName: image.modelName, aspectRatio: "16:9", resolution: "2K", count: 1, networkEnabled: false, imageBackground: "opaque", imageOutputFormat: "gif" };
    expect(quickOptionsIssue(options)).toBeNull();
    expect(quickPlanInput("Unchanged prompt", options, []).settings?.imageOutputFormat).toBe("gif");
    expect(quickPlanInput("Unchanged prompt", { ...options, imageOutputFormat: undefined }, []).settings?.imageOutputFormat).toBe("default");
    expect(quickOptionsIssue({ ...options, imageBackground: "transparent" })).toContain("仅支持 PNG");
    expect(imageGenerationIssues({ ...options, imageBackground: "transparent" })).toContain("透明背景仅支持 PNG，不能使用 GIF；请修改背景或图片格式");
    expect(quickOptionsIssue({ ...options, modelName: "Seedream 5.5" })).toContain("不支持此图片输出格式");
  });
});
