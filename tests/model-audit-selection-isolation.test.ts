import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { generationOptions, modelGenerationControlDefaults, modelImageAuditDefault, nativeImageAuditEnabled, resolveGenerationOptionsForOutput, usesDirectImageReferences } from "../src/shared/generation-options";
import { projectGenerationSettings, projectModelSwitch, resolveProjectDraft } from "../src/shared/project-draft";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "../src/shared/generation-model-switch";
import { generationModelAdaptationNote } from "../src/renderer/generation-model-adaptation-note";
import { mediaKindFromMime } from "../src/shared/media";
import { modelProfile, replaceDynamicModelProfiles, XINYING_MODEL_PROFILES, type XinyingModelProfile } from "../src/shared/model-profiles";
import type { Project } from "../src/shared/contracts";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";

const modelName = "HappyWan 全能参考", target = { projectId: "audit-project", sessionId: "audit-session" };
const targetUrl = `https://blueaivideo.com/agentlab?projectId=${target.projectId}&sessionId=${target.sessionId}`;
const profile = (patch: Partial<XinyingModelProfile> = {}): XinyingModelProfile => ({
  ...structuredClone(XINYING_MODEL_PROFILES[0]), name: modelName, shortName: "HappyWan", outputKind: "video",
  modes: ["text-to-video", "reference-to-video"], aspectRatios: ["16:9"], resolutions: ["720p"], videoFormats: ["mp4"],
  minDuration: 4, maxDuration: 4, durations: [4], adaptiveDuration: false, audioSupported: false, networkSearchSupported: false, draftModeSupported: false,
  materialLimits: { maxTotal: 4, image: 4, video: 0, audio: 0, maxVideoDurationSeconds: 0, maxAudioDurationSeconds: 0 },
  officialModelVariant: "happywan-prime:reference2video", autoPortraitAuditSupported: false,
  controlDefaults: { autoPortraitAudit: false }, controlSupport: { autoPortraitAudit: false }, ...patch,
});
const activate = (...profiles: XinyingModelProfile[]) => replaceDynamicModelProfiles("a".repeat(64), profiles, target);
const currentProject = (patch: Partial<Project> = {}): Project => ({
  id: "synthetic", name: "Synthetic audit draft", description: "", prompt: "Preserve original prompt", modelName: "Seedance 2.5 全能参考",
  platformUrl: targetUrl, platformWorkspaceId: "synthetic-space", platformProjectId: "synthetic-catalog", mode: "text-to-video",
  aspectRatio: "16:9", duration: 4, resolution: "720p", videoFormat: "mp4", audioEnabled: false, networkEnabled: false,
  autoPortraitAudit: true, portraitIds: [], materialOrder: [], status: "draft", createdAt: "", updatedAt: "", ...patch,
});
const modelControlFields = ["autoPortraitAudit", "promptOptimizer", "smartBalance", "draftMode", "audioEnabled", "networkEnabled"] as const;
const controlsOff = Object.fromEntries(modelControlFields.map(field => [field, false]));
const controlsOn = Object.fromEntries(modelControlFields.map(field => [field, true]));

beforeEach(() => {
  activate(profile());
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Audit-selection regression must not access a remote service"); }));
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.restoreAllMocks(); replaceDynamicModelProfiles(null, []); });

describe("model-scoped audit defaults are new-selection policy, not historical rewriting", () => {
  it("uses the exact destination default rather than its capability or the previous selected flag", () => {
    expect(modelImageAuditDefault(modelName)).toBe(false);
    activate(profile({ autoPortraitAuditSupported: true, controlDefaults: { autoPortraitAudit: false } }));
    expect(modelImageAuditDefault(modelName)).toBe(false);
    activate(profile({ autoPortraitAuditSupported: true, controlDefaults: { autoPortraitAudit: true } }));
    expect(modelImageAuditDefault(modelName)).toBe(true);
    expect(modelImageAuditDefault("Seedance 2.5 全能参考")).toBe(true);
  });
  it("enables PRO's reviewed Seedance image-audit default even when the raw server default is false, never forcing unsupported editions", () => {
    const seedanceName = "Seedance 2.5 全能参考";
    const seedance = profile({ name: seedanceName, officialModelVariant: "doubao-seedance-2-5-260628:reference2video",
      autoPortraitAuditSupported: true, controlDefaults: { autoPortraitAudit: false } });
    activate(profile(), seedance);
    expect(modelGenerationControlDefaults(seedanceName).autoPortraitAudit).toBe(true);
    expect(projectModelSwitch(currentProject({ modelName }), seedanceName)).toMatchObject({ autoPortraitAudit: true });
    expect(resolveGenerationOptionsForOutput(currentProject({ modelName }), { modelName: seedanceName }))
      .toMatchObject({ supported: true, options: { autoPortraitAudit: true } });
    expect(resolveGenerationOptionsForOutput(currentProject({ modelName }), { modelName: seedanceName, autoPortraitAudit: false }))
      .toMatchObject({ supported: true, options: { autoPortraitAudit: false } });
    activate(profile(), { ...seedance, autoPortraitAuditSupported: false });
    expect(modelImageAuditDefault(seedanceName)).toBe(false);
    activate(profile(), { ...seedance, officialModelVariant: "unverified-seedance-new:reference2video" });
    expect(modelImageAuditDefault(seedanceName)).toBe(false);
  });
  it("does not rewrite historical serialization or an explicit audit=true on an unsupported model", () => {
    const source = { modelName, autoPortraitAudit: true, promptOptimizer: true }, before = structuredClone(source);
    expect(nativeImageAuditEnabled(source)).toBe(true);
    expect(generationOptions(source)).toMatchObject({ autoPortraitAudit: true, promptOptimizer: true });
    expect(source).toEqual(before);
  });
  it("uses only declared control defaults, not feature support, for a new selection", () => {
    activate(profile({ audioSupported: true, networkSearchSupported: true,
      controlSupport: { promptOptimizer: true, audioEnabled: true, smartBalance: true }, controlDefaults: {} }));
    expect(modelGenerationControlDefaults(modelName)).toEqual(controlsOff);
    activate(profile({ controlDefaults: { autoPortraitAudit: true, promptOptimizer: true, smartBalance: true, audioEnabled: true } }));
    expect(modelGenerationControlDefaults(modelName)).toEqual({ ...controlsOn, networkEnabled: false, draftMode: false });
  });
  it("does not let any omitted target control inherit the prior model's on state", () => {
    const base = currentProject(controlsOn), before = structuredClone(base);
    expect(resolveGenerationOptionsForOutput(base, { modelName })).toMatchObject({ supported: true, options: controlsOff });
    expect(base).toEqual(before);
  });
  it.each(modelControlFields)("retains an explicit unsupported target %s=true for validation instead of silently disabling it", field => {
    expect(resolveGenerationOptionsForOutput(currentProject(controlsOff), { modelName, [field]: true }))
      .toMatchObject({ supported: true, options: { [field]: true } });
    expect(resolveGenerationOptionsForOutput(currentProject(controlsOn), { modelName, [field]: false }))
      .toMatchObject({ supported: true, options: { [field]: false } });
  });
  it("preserves an explicit smartBalance flag even when draftMode is also requested; serialization is not validation", () => {
    expect(resolveGenerationOptionsForOutput(currentProject(), { modelName, draftMode: true, smartBalance: true }))
      .toMatchObject({ supported: true, options: { draftMode: true, smartBalance: true } });
  });
  it("keeps existing same-model controls and legacy project-creation defaults unchanged", () => {
    const current = currentProject({ ...controlsOn, draftMode: false });
    expect(resolveGenerationOptionsForOutput(current, { modelName: current.modelName }))
      .toMatchObject({ supported: true, options: { ...controlsOn, draftMode: false } });
    expect(resolveGenerationOptionsForOutput({}, { modelName: current.modelName }))
      .not.toHaveProperty("options.networkEnabled");
    expect(resolveGenerationOptionsForOutput({}, { modelName: current.modelName }))
      .not.toHaveProperty("options.audioEnabled");
  });
  it.each([{}, { autoPortraitAudit: undefined }])("does not inherit Seedance audit=true on an explicit model change with omitted audit: %j", omitted => {
    const base = currentProject(), patch = { modelName, ...omitted }, before = structuredClone(base);
    expect(resolveGenerationOptionsForOutput(base, patch)).toMatchObject({ supported: true, options: { autoPortraitAudit: false } });
    expect(base).toEqual(before); expect(patch).toEqual({ modelName, ...omitted });
  });
  it.each([true, false])("retains an explicit target-model audit=%s instead of silently altering it", autoPortraitAudit => {
    expect(resolveGenerationOptionsForOutput(currentProject(), { modelName, autoPortraitAudit }))
      .toMatchObject({ supported: true, options: { autoPortraitAudit } });
  });
  it("preserves a same-model choice on a prompt/parameter edit", () => {
    expect(resolveGenerationOptionsForOutput(currentProject({ modelName, autoPortraitAudit: true }), {}))
      .toMatchObject({ supported: true, options: { autoPortraitAudit: true } });
  });
  it("resets only on a real model selection and keeps reselecting the current model lossless", () => {
    const base = currentProject(), before = structuredClone(base);
    expect(projectModelSwitch(base, modelName)).toMatchObject({ modelName, autoPortraitAudit: false });
    expect(projectModelSwitch({ ...base, modelName, autoPortraitAudit: false }, base.modelName))
      .toMatchObject({ modelName: base.modelName, autoPortraitAudit: true });
    expect(projectModelSwitch(base, base.modelName)).toEqual({ modelName: base.modelName });
    expect(base).toEqual(before);
  });
  it("routes only exact scoped reviewed reference variants to their own moderation without claiming person-free media", () => {
    expect(usesDirectImageReferences({ modelName, mode: "reference-to-video", autoPortraitAudit: false })).toBe(true);
    activate(profile({ officialModelVariant: "unverified:reference2video" }));
    expect(usesDirectImageReferences({ modelName, mode: "reference-to-video", autoPortraitAudit: false })).toBe(false);
    expect(usesDirectImageReferences({ modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", autoPortraitAudit: false })).toBe(false);
    replaceDynamicModelProfiles(null, []);
    expect(usesDirectImageReferences({ modelName, mode: "reference-to-video", autoPortraitAudit: false })).toBe(false);
  });
});

const appSource = fs.readFileSync(path.resolve("src/renderer/App.tsx"), "utf8");
const appTree = ts.createSourceFile("App.tsx", appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const compiled = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
function selectedNode(predicate: (node: ts.Node) => boolean): ts.Node {
  const matches: ts.Node[] = [];
  const walk = (node: ts.Node) => { if (predicate(node)) matches.push(node); ts.forEachChild(node, walk); };
  walk(appTree); expect(matches).toHaveLength(1); return matches[0];
}
const chooser = selectedNode(node => ts.isVariableDeclaration(node) && node.name.getText(appTree) === "chooseModel");
const reuse = selectedNode(node => ts.isArrowFunction(node) && ts.isBlock(node.body)
  && node.body.statements[0]?.getText(appTree).startsWith("if (!reuseDraft || reuseDraft.modelName") === true);
const chooseDraft = (value: Project, selected: string) => {
  let next = value;
  vm.runInNewContext(compiled(`const ${chooser.getText(appTree)}; chooseModel(selected);`), { selected, project: value,
    draft: value, modelSwitching: false, modelMaterialKinds: [], materialOrder: [], referencesById: new Map(),
    adaptGenerationModelSettings, adaptGenerationModelMaterialRoles, generationModelAdaptationNote, projectGenerationSettings, resolveProjectDraft,
    setPreview: vi.fn(), setModelSwitchNote: vi.fn(),
    setDraft: (change: (current: Project) => Project) => { next = change(next); } });
  return next;
};
const chooseReuse = (value: Project | null, selected: string, imageReuse = false) => {
  let next = value;
  vm.runInNewContext(compiled(`const select = ${reuse.getText(appTree)}; select({ target: { value: selected } });`), {
    selected, reuseDraft: value, imageReuse, viewerPortraits: [], viewerReferences: [], viewer: { parameters: { platformUrl: targetUrl } },
    adaptGenerationModelSettings, generationModelAdaptationNote, mediaKindFromMime, setReuseModelNote: vi.fn(),
    setReuseDraft: (change: Project | null) => { next = change; } });
  return next;
};

describe("the actual workbench and re-edit model-selection handlers", () => {
  it.each(["workbench", "reuse"] as const)("sets the destination audit default on %s selection without mutating its input", route => {
    const base = currentProject(), before = structuredClone(base), choose = route === "workbench" ? chooseDraft : chooseReuse;
    expect(choose(base, modelName)).toMatchObject({ modelName, autoPortraitAudit: false, prompt: base.prompt, duration: base.duration });
    expect(base).toEqual(before);
    expect(choose({ ...base, modelName, autoPortraitAudit: false }, base.modelName)).toMatchObject({ autoPortraitAudit: true });
  });
  it.each(["workbench", "reuse"] as const)("does not reset an explicit current-model choice when %s reselects the same option", route => {
    const base = currentProject({ modelName, autoPortraitAudit: true }), choose = route === "workbench" ? chooseDraft : chooseReuse;
    expect(choose(base, modelName)).toBe(base);
  });
  it("keeps a closed reuse editor closed", () => { expect(chooseReuse(null, modelName)).toBeNull(); });
  it.each(["workbench", "reuse"] as const)("isolates every old-model switch in %s while retaining content and declared defaults", route => {
    const choose = route === "workbench" ? chooseDraft : chooseReuse, base = currentProject(controlsOn), before = structuredClone(base);
    expect(choose(base, modelName)).toMatchObject({ ...controlsOff, prompt: base.prompt, duration: base.duration });
    activate(profile({ audioSupported: true, controlSupport: { audioEnabled: true, promptOptimizer: true, smartBalance: true },
      controlDefaults: { autoPortraitAudit: false, promptOptimizer: true, smartBalance: true, audioEnabled: true } }));
    expect(choose({ ...base, draftMode: false }, modelName)).toMatchObject({ ...controlsOff, promptOptimizer: true, smartBalance: true, audioEnabled: true });
    expect(base).toEqual(before);
  });
  it("uses destination controls in the image-only reuse branch too", () => {
    const name = "Synthetic image target";
    activate(profile({ name, outputKind: "image", modes: ["image-generation"], controlDefaults: {}, autoPortraitAuditSupported: false }));
    expect(chooseReuse(currentProject(controlsOn), name, true)).toMatchObject({ ...controlsOff, modelName: name, mode: "image-generation" });
  });
  it("isolates project-model switching from old switches and follows declared defaults", () => {
    const base = currentProject(controlsOn);
    expect(projectModelSwitch(base, modelName)).toMatchObject(controlsOff);
    activate(profile({ audioSupported: true, controlSupport: { audioEnabled: true, promptOptimizer: true, smartBalance: true },
      controlDefaults: { autoPortraitAudit: false, promptOptimizer: true, smartBalance: true, audioEnabled: true } }));
    expect(projectModelSwitch({ ...base, draftMode: false }, modelName)).toMatchObject({ ...controlsOff, promptOptimizer: true, smartBalance: true, audioEnabled: true });
    expect(projectModelSwitch(base, base.modelName)).toEqual({ modelName: base.modelName });
  });
});

describe("actual Agent save: audit choices belong to the selected model", () => {
  const parent = fs.realpathSync(os.tmpdir()), codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  let temporary: string, db: XinyingDatabase, core: XinyingService, store: AiStore, plans: AiGenerationPlanService, projectId: string, conversationId: string;
  const input = (settings: NonNullable<AiGenerationPlanInput["settings"]> = {}): AiGenerationPlanInput => ({ prompt: "Keep exact prompt", count: 1, materials: [],
    settings: { modelName, mode: "text-to-video", aspectRatio: "16:9", resolution: "720p", duration: 4, videoFormat: "mp4", audioEnabled: false,
      networkEnabled: false, smartBalance: false, promptOptimizer: false, ...settings } });
  beforeEach(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(parent, "xinying-model-audit-scope-")));
    const paths = createAppPaths(path.join(temporary, "synthetic-data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ ...currentProject(), name: "Synthetic untouched workbench" }); projectId = project.id;
    store = new AiStore(db, codec); conversationId = store.create(projectId).conversation.id;
    const workspace = new AiWorkspaceService(store, db); workspace.grant(conversationId, { root: temporary, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
  });
  afterEach(() => {
    db.close(); expect(path.dirname(temporary)).toBe(parent); expect(path.basename(temporary)).toMatch(/^xinying-model-audit-scope-/);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false); expect(fs.realpathSync(temporary)).toBe(temporary); fs.rmSync(temporary, { recursive: true, force: true });
  });
  it("saves an omitted HappyWan audit as its own default, preserving the original Seedance project and plan input", () => {
    const base = core.getProject(projectId), request = input(), before = structuredClone(request);
    const plan = plans.save(conversationId, request, 0);
    expect(plan.manifest.settings).toMatchObject({ modelName, autoPortraitAudit: false });
    expect(core.getProject(projectId)).toEqual(base); expect(request).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it.each([true, false])("does not silently replace an explicit same-model audit=%s when Agent later omits it", autoPortraitAudit => {
    core.updateProject(projectId, { modelName });
    const before = core.getProject(projectId);
    const first = plans.save(conversationId, input({ autoPortraitAudit }), 0);
    const next = plans.save(conversationId, { ...input(), prompt: "Only the prompt changed" }, first.revision);
    expect(next.manifest.settings?.autoPortraitAudit).toBe(autoPortraitAudit);
    expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it.each(modelControlFields)("keeps a saved same-model %s=true on subsequent omitted-field edits instead of using the workbench", field => {
    if (field === "draftMode") activate(profile({ resolutions: ["480p", "720p"] }));
    core.updateProject(projectId, { modelName });
    const first = plans.save(conversationId, input({ [field]: true, ...(field === "draftMode" ? { resolution: "480p" } : {}) }), 0);
    const next = plans.save(conversationId, { ...input({ [field]: undefined, ...(field === "draftMode" ? { resolution: "480p" } : {}) }), prompt: "Only the prompt changed" }, first.revision);
    expect(next.manifest.settings?.[field]).toBe(true);
    expect(core.listJobs()).toEqual([]);
  });
  it("does not inherit any old-model control when the Agent omits all controls", () => {
    const original = core.getProject(projectId);
    core.updateProject(projectId, { ...controlsOn, draftMode: false });
    const request = input(Object.fromEntries(modelControlFields.map(field => [field, undefined]))), before = structuredClone(request);
    const plan = plans.save(conversationId, request, 0);
    expect(plan.manifest.settings).toMatchObject(controlsOff);
    expect(request).toEqual(before); expect(core.getProject(projectId).modelName).toBe(original.modelName); expect(core.listJobs()).toEqual([]);
  });
  it("saves a new reviewed Seedance default on, but preserves a later explicit off choice despite the server default off", () => {
    const seedanceName = "Seedance 2.5 全能参考";
    activate(profile(), profile({ name: seedanceName, officialModelVariant: "doubao-seedance-2-5-260628:reference2video",
      autoPortraitAuditSupported: true, controlDefaults: { autoPortraitAudit: false } }));
    core.updateProject(projectId, { modelName, autoPortraitAudit: false });
    const first = plans.save(conversationId, input({ modelName: seedanceName }), 0);
    expect(first.manifest.settings?.autoPortraitAudit).toBe(true);
    const explicit = plans.save(conversationId, input({ modelName: seedanceName, autoPortraitAudit: false }), first.revision);
    const omitted = plans.save(conversationId, input({ modelName: seedanceName }), explicit.revision);
    expect(explicit.manifest.settings?.autoPortraitAudit).toBe(false);
    expect(omitted.manifest.settings?.autoPortraitAudit).toBe(false);
    expect(core.listJobs()).toEqual([]); expect(core.listPortraits()).toEqual([]);
  });
  it("keeps a human image on the reviewed model's own moderation route without inventing a no-person finding", () => {
    const file = path.join(temporary, "person.png"); fs.writeFileSync(file, "synthetic image bytes; not decoded or uploaded");
    const before = core.mediaAnalysisCache([file]);
    const plan = plans.save(conversationId, { ...input({ mode: "reference-to-video" }), materials: [{ kind: "file", path: file }] }, 0);
    expect(plan.manifest.settings?.autoPortraitAudit).toBe(false); expect(plan.authorizationCount).toBe(0);
    expect(plan.manifest.materials[0]).not.toHaveProperty("containsPerson", false);
    expect(core.mediaAnalysisCache([file])).toEqual(before); expect(core.listPortraits()).toEqual([]); expect(core.listJobs()).toEqual([]);
  });
});
