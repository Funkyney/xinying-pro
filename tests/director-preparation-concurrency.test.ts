import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import type { DirectorManifest } from "../src/shared/contracts";

describe("cross-handle local preparation and portrait queue boundaries", () => {
  let temporary: string, database: XinyingDatabase, otherDatabase: XinyingDatabase;
  let core: XinyingService, other: XinyingService, projectId: string, file: string;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-preparation-race-"));
    const paths = createAppPaths(path.join(temporary, "data"));
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    projectId = core.createProject({ name: "并发准备", prompt: "@图1", mode: "reference-to-video", platformProjectId: "catalog",
      platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }).id;
    file = path.join(temporary, "reference.png"); fs.writeFileSync(file, "synthetic-image-content");
    otherDatabase = new XinyingDatabase(paths.databasePath); otherDatabase.db.pragma("busy_timeout = 5");
    other = new XinyingService(otherDatabase, paths);
  });
  afterEach(() => {
    vi.restoreAllMocks(); otherDatabase.close(); database.close();
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-preparation-race-/);
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  function raceAtCopy(directory: string, operation: () => unknown) {
    const copy = fs.copyFileSync, state = { attempted: false, errorCode: "" };
    vi.spyOn(fs, "copyFileSync").mockImplementation((...args) => {
      copy(...args);
      if (state.attempted || !String(args[1]).startsWith(directory + path.sep)) return;
      state.attempted = true;
      try { operation(); } catch (error) { state.errorCode = String((error as { code?: unknown }).code ?? ""); }
    });
    return state;
  }
  it("serializes a competing import before its first shared-asset copy and reuses the committed reference", () => {
    const manifest: DirectorManifest = { version: 1, projectId, count: 1, prompt: "@图1 原始方案", replaceMaterials: true,
      settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: file }] };
    const race = raceAtCopy(core.paths.sharedMediaDir, () => other.prepareDirectorRun(manifest));
    const first = core.prepareDirectorRun(manifest);
    expect(race).toEqual({ attempted: true, errorCode: "LOCAL_PREPARATION_BUSY" });
    const second = other.prepareDirectorRun(manifest);
    expect(second.preview.orderedLabels).toEqual(first.preview.orderedLabels);
    expect(second.project.materialOrder).toEqual(first.project.materialOrder);
    expect(core.listReferences(projectId)).toHaveLength(1); expect(core.listSharedMedia()).toHaveLength(1);
    expect(core.listJobs()).toHaveLength(0);
  });
  it("cannot queue two portrait authorizations when the second handle races the portrait import", () => {
    const [reference] = core.addReferences(projectId, [file]);
    const race = raceAtCopy(core.paths.portraitsDir, () => other.authorizeReference(reference.id, projectId, true));
    const original = core.authorizeReference(reference.id, projectId, true);
    expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
    expect(race).toEqual({ attempted: true, errorCode: "LOCAL_PREPARATION_BUSY" });
    expect(other.authorizeReference(reference.id, projectId, true).id).toBe(original.id);
    expect(core.listJobsByKind("portrait-review").map(job => job.id)).toEqual([original.id]);
    expect(core.listPortraits()).toHaveLength(1);
    expect(fs.readdirSync(core.paths.jobSnapshotsDir)).toEqual([original.id]);
  });
  it("serializes direct portrait submissions before snapshot copy without changing the existing active-review error", () => {
    const [portrait] = core.addPortraits([file], true);
    const race = raceAtCopy(core.paths.jobSnapshotsDir, () => other.submitPortraitReview(portrait.id, projectId));
    const original = core.submitPortraitReview(portrait.id, projectId);
    expect(core.listJobsByKind("portrait-review")).toHaveLength(1);
    expect(race).toEqual({ attempted: true, errorCode: "LOCAL_PREPARATION_BUSY" });
    expect(() => other.submitPortraitReview(portrait.id, projectId)).toThrow(/已有活动审核任务/);
    expect(core.listJobsByKind("portrait-review").map(job => job.id)).toEqual([original.id]);
    expect(fs.readdirSync(core.paths.jobSnapshotsDir)).toEqual([original.id]);
  });
  it("obtains the writer reservation even when called inside an existing deferred AI preparation transaction", () => {
    const [reference] = core.addReferences(projectId, [file]);
    const race = raceAtCopy(core.paths.portraitsDir, () => other.authorizeReference(reference.id, projectId, true));
    const original = database.transaction(() => core.authorizeReference(reference.id, projectId, true));
    expect(race).toEqual({ attempted: true, errorCode: "LOCAL_PREPARATION_BUSY" });
    expect(other.authorizeReference(reference.id, projectId, true).id).toBe(original.id);
    expect(core.listJobs()).toHaveLength(1);
  });
  it("does not copy or change the workbench if another process owns the SQLite writer", () => {
    const manifest: DirectorManifest = { version: 1, projectId, count: 1, prompt: "@图1", replaceMaterials: true,
      settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: file }] };
    const before = core.getProject(projectId), copy = vi.spyOn(fs, "copyFileSync");
    database.db.pragma("busy_timeout = 5"); otherDatabase.db.exec("BEGIN IMMEDIATE");
    try { expect(() => core.prepareDirectorRun(manifest)).toThrow(expect.objectContaining({ code: "LOCAL_PREPARATION_BUSY" })); }
    finally { otherDatabase.db.exec("ROLLBACK"); }
    expect(copy).not.toHaveBeenCalled(); expect(core.getProject(projectId)).toEqual(before);
    expect(core.listReferences(projectId)).toEqual([]); expect(core.listSharedMedia()).toEqual([]); expect(core.listJobs()).toEqual([]);
  });
  it("preserves a removed reference file if a later preparation step rolls back", () => {
    const [original] = core.addReferences(projectId, [file]), before = core.getProject(projectId);
    const next = path.join(temporary, "next.png"); fs.writeFileSync(next, "synthetic-next-image");
    const manifest: DirectorManifest = { version: 1, projectId, count: 1, prompt: "@图1 失败方案", replaceMaterials: true,
      settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: next }] };
    const update = core.updateProject.bind(core);
    vi.spyOn(core, "updateProject").mockImplementation((id, input) => {
      if (input.prompt === manifest.prompt) throw Error("Synthetic later preparation failure");
      return update(id, input);
    });
    expect(() => core.prepareDirectorRun(manifest)).toThrow("Synthetic later preparation failure");
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual([original]);
    expect(fs.readFileSync(original.filePath, "utf8")).toBe("synthetic-image-content");
  });
  it("only removes the retired local copy after the outer preparation transaction commits", () => {
    const [original] = core.addReferences(projectId, [file]);
    const manifest: DirectorManifest = { version: 1, projectId, count: 1, prompt: "无参考新方案", replaceMaterials: true,
      settings: { mode: "text-to-video", autoPortraitAudit: true }, materials: [] };
    database.transaction(() => {
      core.prepareDirectorRun(manifest);
      expect(core.listReferences(projectId)).toEqual([]); expect(fs.existsSync(original.filePath)).toBe(true);
      expect(other.listReferences(projectId)).toEqual([original]);
    });
    expect(fs.existsSync(original.filePath)).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe("synthetic-image-content");
  });
});
