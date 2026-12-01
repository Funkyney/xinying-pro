import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import type { DirectorManifest, ReferenceRole } from "../src/shared/contracts";
import { parseMaterialKey } from "../src/shared/material-order";

describe("director material roles are independent of workbench history", () => {
  let temporary: string, content: string, database: XinyingDatabase, core: XinyingService;
  let store: AiStore, plans: AiGenerationPlanService, conversationId: string, projectId: string;
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const file = (name: string) => {
    const destination = path.join(content, name);
    fs.writeFileSync(destination, `synthetic reference: ${name}`);
    return destination;
  };
  const input = (materials: DirectorManifest["materials"]): DirectorManifest => ({
    version: 1, projectId, prompt: "  保持提示词原文与参考素材顺序。\r\n",
    count: 2, replaceMaterials: true, materials,
  });
  const orderedRoles = () => {
    const project = core.getProject(projectId), references = core.listReferences(projectId);
    return project.materialOrder.map(key => references.find(reference => reference.id === parseMaterialKey(key)?.id)?.role);
  };

  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-material-roles-"));
    content = path.join(temporary, "content"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(temporary, "pro"));
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    projectId = core.createProject({ name: "素材用途隔离验证", prompt: "工作台原文", mode: "reference-to-video",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session", autoPortraitAudit: true }).id;
    store = new AiStore(database, codec); conversationId = store.create(projectId).conversation.id;
    const workspace = new AiWorkspaceService(store, database);
    workspace.grant(conversationId, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
  });
  afterEach(() => {
    database.close();
    // This test owns only the directory just returned by mkdtempSync above.
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-material-roles-")) fs.rmSync(temporary, { recursive: true, force: true });
  });

  it.each([".png", ".webp", ".mp4", ".mp3"])("uses the displayed Other role for a new %s file instead of upload defaults", extension => {
    const source = file(`new${extension}`), materials: DirectorManifest["materials"] = [{ kind: "file", path: source, containsPerson: false }];
    // Seedance does not accept audio as the only reference. Supply a scene,
    // rather than weakening that independent submission requirement.
    if (extension === ".mp3") materials.push({ kind: "file", path: file("audio-scene.png") });
    const manifest = input(materials);
    const prepared = core.prepareDirectorRun(manifest);
    expect(prepared.materials[0].role).toBe("other"); expect(orderedRoles()).toEqual(materials.map(() => "other"));
    expect(prepared.authorizationReferenceIds).toEqual([]); expect(prepared.preview.ready).toBe(true);
    expect(manifest.materials[0]).not.toHaveProperty("role"); expect(core.listJobs()).toEqual([]);
    expect(fs.readFileSync(source, "utf8")).toBe(`synthetic reference: new${extension}`);
  });

  it.each([".png", ".webp", ".mp4", ".mp3"])("does not inherit a cached Character role when the new %s plan leaves it unspecified", extension => {
    const source = file(`reused${extension}`), [reference] = core.addReferences(projectId, [source]);
    core.updateReferenceRole(reference.id, "character");
    const materials: DirectorManifest["materials"] = [{ kind: "file", path: source, containsPerson: false }];
    if (extension === ".mp3") materials.push({ kind: "file", path: file("audio-scene.png") });
    const manifest = input(materials);
    const before = structuredClone(manifest), prepared = core.prepareDirectorRun(manifest);
    expect(prepared.materials[0]).toMatchObject({ referenceId: reference.id, role: "other", authorizationState: "not-needed" });
    expect(orderedRoles()).toEqual(materials.map(() => "other")); expect(prepared.preview.ready).toBe(true);
    expect(core.listReferences(projectId)).toHaveLength(materials.length); expect(core.listPortraits()).toEqual([]);
    expect(core.listJobs()).toEqual([]); expect(manifest).toEqual(before);
  });

  it("keeps AI save → apply → immutable batch consistent and retains the old roles in the workbench backup", () => {
    const image = file("scene.png"), video = file("motion.mp4"), audio = file("voice.wav");
    const references = core.addReferences(projectId, [image, video, audio]);
    references.forEach(reference => core.updateReferenceRole(reference.id, "character"));
    const before = core.getProject(projectId), oldReferences = core.listReferences(projectId);
    const manifest = input([{ kind: "file", path: video, containsPerson: false }, { kind: "file", path: image }, { kind: "file", path: audio }]);
    const plan = plans.save(conversationId, { prompt: manifest.prompt, count: manifest.count, materials: manifest.materials }, 0, true);
    expect(plan.authorizationCount).toBe(0); expect(core.listReferences(projectId)).toEqual(oldReferences);
    const applied = plans.apply(conversationId, plan.revision, true);
    expect(orderedRoles()).toEqual(["other", "other", "other"]);
    expect(applied.project.prompt).toBe(manifest.prompt); expect(applied.project.platformUrl).toBe(before.platformUrl);
    expect(applied.plan.materialLabels).toEqual(["@视频1", "@图1", "@音频1"]);
    const backup = store.generationWorkbenchBackup(conversationId, applied.backupId);
    expect(backup.value.project).toEqual(before); expect(backup.value.references).toEqual(oldReferences);
    const batch = core.submitGenerationBatch(projectId, plan.manifest.count);
    expect(batch.jobs).toHaveLength(2);
    for (const job of batch.jobs) {
      expect(job.references.map(reference => reference.role)).toEqual(["other", "other", "other"]);
      expect(job.references.map(reference => reference.name)).toEqual(["motion.mp4", "scene.png", "voice.wav"]);
      expect(job.promptSnapshot).toBe(manifest.prompt); expect(job.parameters.autoPortraitAudit).toBe(true);
    }
    core.updateReferenceRole(references[0].id, "product");
    expect(core.getJob(batch.jobs[0].id).references.map(reference => reference.role)).toEqual(["other", "other", "other"]);
  });

  it.each(["first-frame", "last-frame", "scene", "product", "style", "motion", "other"] as ReferenceRole[])("preserves an explicit %s choice instead of applying the default", role => {
    const source = file(`${role}.png`), [reference] = core.addReferences(projectId, [source]); core.updateReferenceRole(reference.id, "character");
    const prepared = core.prepareDirectorRun(input([{ kind: "file", path: source, role }]));
    expect(prepared.materials[0].role).toBe(role); expect(orderedRoles()).toEqual([role]);
    expect(prepared.authorizationReferenceIds).toEqual([]); expect(core.listJobs()).toEqual([]);
  });

  it("only updates selected materials when replaceMaterials is false", () => {
    const selected = file("selected.png"), unselected = file("unselected.png"), [first, second] = core.addReferences(projectId, [selected, unselected]);
    core.updateReferenceRole(first.id, "character"); core.updateReferenceRole(second.id, "product");
    core.prepareDirectorRun({ ...input([{ kind: "file", path: selected }]), replaceMaterials: false });
    expect(core.listReferences(projectId).map(reference => reference.role)).toEqual(["other", "product"]);
    expect(core.getProject(projectId).materialOrder).toHaveLength(2); expect(core.listJobs()).toEqual([]);
  });

  it.each([true, false])("retains the positive-person authorization gate for video (automatic image audit %s)", autoPortraitAudit => {
    core.updateProject(projectId, { autoPortraitAudit });
    const source = file("person.mp4"), manifest = input([{ kind: "file", path: source, containsPerson: true }]);
    const prepared = core.prepareDirectorRun(manifest);
    expect(prepared.authorizationReferenceIds).toHaveLength(1);
    expect(prepared.materials[0]).toMatchObject({ role: "character", containsPerson: true, authorizationState: "required" });
    expect(prepared.preview.ready).toBe(false); expect(orderedRoles()).toEqual(["character"]);
    expect(() => core.submitGeneration(projectId)).toThrow("提交条件"); expect(core.listJobs()).toEqual([]);
  });

  it("does not downgrade an explicit Character request or a cached positive person check", () => {
    const source = file("confirmed-person.mp4"), manifest = input([{ kind: "file", path: source, role: "character", containsPerson: false }]);
    const prepared = core.prepareDirectorRun(manifest);
    expect(prepared.authorizationReferenceIds).toHaveLength(1); expect(orderedRoles()).toEqual(["character"]);
    core.rememberDirectorMediaAnalyses(input([{ kind: "file", path: source, containsPerson: true }]));
    const before = core.getProject(projectId), references = core.listReferences(projectId);
    expect(() => core.prepareDirectorRun(input([{ kind: "file", path: source, containsPerson: false }]))).toThrow("不能降级");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual(references); expect(core.listJobs()).toEqual([]);
  });

  it("still rejects missing video person checks before mutating any existing role", () => {
    const source = file("unchecked.mp4"), [reference] = core.addReferences(projectId, [source]); core.updateReferenceRole(reference.id, "product");
    const before = core.getProject(projectId), references = core.listReferences(projectId);
    expect(() => core.prepareDirectorRun(input([{ kind: "file", path: source }]))).toThrow("人物检查");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual(references); expect(core.listJobs()).toEqual([]);
  });
});
