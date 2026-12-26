import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { DEFAULT_XINYING_MODEL, modelProfile, replaceDynamicModelProfiles, type XinyingModelProfile } from "../src/shared/model-profiles";

describe("core validates the selected model declaration without legacy family heuristics", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService;
  const target = { projectId: "fixture-project", sessionId: "fixture-session" };
  const url = `https://blueaivideo.com/agentlab?projectId=${target.projectId}&sessionId=${target.sessionId}`;
  const base = () => ({ ...structuredClone(modelProfile(DEFAULT_XINYING_MODEL)!), outputKind: "video" as const });
  const profile = (patch: Partial<XinyingModelProfile> = {}): XinyingModelProfile => ({ ...base(), name: "Fixture frame model", shortName: "Fixture",
    modes: ["text-to-video", "image-to-video", "first-last-frame"], aspectRatios: ["16:9"], imageAspectRatios: ["adaptive"],
    resolutions: ["540p", "768P", "4K"], minDuration: 2, maxDuration: 8, durations: [2, 3, 8], specialDurations: [-1], adaptiveDuration: false,
    ...patch });
  const install = (value: XinyingModelProfile) => replaceDynamicModelProfiles("a".repeat(64), [value], target);
  const create = (patch: Record<string, unknown> = {}) => core.createProject({ name: "Fixture project", platformUrl: url, platformProjectId: target.projectId,
    platformWorkspaceId: "fixture-workspace", prompt: "A fixed shot", modelName: "Fixture frame model", mode: "text-to-video", duration: 2, resolution: "540p", ...patch });
  const file = (name: string) => { const value = path.join(temporary, name); fs.writeFileSync(value, `synthetic local image ${name}`); return value; };
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-core-model-constraints-"));
    const paths = createAppPaths(temporary); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths); install(profile());
  });
  afterEach(() => {
    replaceDynamicModelProfiles(null, []); database.close();
    if (path.dirname(temporary) !== os.tmpdir() || !path.basename(temporary).startsWith("xinying-core-model-constraints-")) throw Error("Unexpected fixture cleanup target");
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  it("accepts declared 2/3 seconds, exact -1 and unusual resolutions, but not sparse gaps or an undeclared zero", () => {
    expect(create({ duration: 2, resolution: "540p" })).toMatchObject({ duration: 2, resolution: "540p" });
    expect(create({ duration: 3, resolution: "768P" })).toMatchObject({ duration: 3, resolution: "768P" });
    expect(create({ duration: -1, resolution: "4K" })).toMatchObject({ duration: -1, resolution: "4K" });
    expect(() => create({ duration: 4 })).toThrow("明确支持");
    expect(() => create({ duration: 0 })).toThrow();
    const p = create(); expect(() => core.updateProject(p.id, { duration: 4 })).toThrow();
    expect(core.getProject(p.id)).toMatchObject({ duration: 2, modelName: "Fixture frame model" });
    expect(core.listJobs()).toEqual([]);
  });
  it("uses modes and actual first-frame context, not a model name containing Chinese first/last-frame words", () => {
    const p = create({ mode: "first-last-frame", aspectRatio: "adaptive" });
    const refs = core.addReferences(p.id, [file("one.png"), file("two.png")]);
    core.updateReferenceRole(refs[0].id, "first-frame"); core.updateReferenceRole(refs[1].id, "last-frame");
    expect(core.previewSubmission(p.id)).toMatchObject({ ready: true, warnings: [] });
    core.updateProject(p.id, { aspectRatio: "16:9" });
    expect(core.previewSubmission(p.id)).toMatchObject({ ready: false, warnings: [expect.stringContaining("不支持画面比例")] });
    expect(core.getProject(p.id).aspectRatio).toBe("16:9");
    install(profile({ modes: ["text-to-video"] }));
    expect(core.previewSubmission(p.id).warnings).toContain("Fixture 当前不支持该生成模式");
  });
  it("preserves irrelevant old image/video draft parameters and permits a declared optional prompt", () => {
    install(profile({ name: "Fixture optional image", outputKind: "image", modes: ["image-generation"], promptRequired: false, draftModeSupported: false,
      parameterSupport: { aspect: false, resolution: false, duration: false } }));
    const p = create({ modelName: "Fixture optional image", mode: "image-generation", prompt: "", duration: 77, aspectRatio: "old-ratio", resolution: "old-resolution" });
    expect(core.previewSubmission(p.id)).toMatchObject({ ready: true, warnings: [] });
    expect(core.getProject(p.id)).toMatchObject({ prompt: "", duration: 77, aspectRatio: "old-ratio", resolution: "old-resolution" });
    expect(core.validateDirectorRun({ version: 1, projectId: p.id, prompt: "", count: 1, materials: [] })).toMatchObject({ materialCount: 0 });
  });
  it("keeps text-only models usable when only local reference uploads are unverified", () => {
    const issue = "Fixture 官方模型未给出可验证的本地素材上传限制";
    install(profile({ name: "Fixture image upload restricted", outputKind: "image", modes: ["image-generation"], localReferenceIssue: issue, draftModeSupported: false,
      parameterSupport: { aspect: true, resolution: true, duration: false } }));
    const p = create({ modelName: "Fixture image upload restricted", mode: "image-generation" });
    expect(core.previewSubmission(p.id).ready).toBe(true);
    core.addReferences(p.id, [file("local.png")]);
    expect(core.previewSubmission(p.id)).toMatchObject({ ready: false, warnings: [issue] });
    expect(core.listJobs()).toEqual([]);
  });
});
