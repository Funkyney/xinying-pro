import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Job, PlatformResult, Project } from "../src/shared/contracts";
import { enrichOfficialResultGenerationMetadata as enrich } from "../src/core/result-generation-metadata";
import { resultTimestamp } from "../src/shared/platform-results";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { resultVideoQuality } from "../src/shared/result-quality";

const platformUrl = "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session";
const url = "https://media.example/original.mp4?signature=exact";
const project = (id = "original"): Project => ({ id, platformUrl, platformProjectId: "catalog", platformWorkspaceId: "team" }) as Project;
const job = (patch: Partial<Job> = {}): Job => ({ id: "job", kind: "generation", status: "completed", projectId: "draft", platformTaskId: "official:99",
  parameters: { platformUrl, mode: "reference-to-video", officialReceipt: { taskId: 99, projectId: "remote", contextSessionId: "session", conversationScope: "pro-local" },
    officialOutputs: [{ url, mediaKind: "video" }] }, outputUrl: url, completedAt: "2026-12-07T08:24:29.527Z", promptSnapshot: "新提示词 @图1",
  references: [], ...patch }) as Job;
const result = (patch: Partial<PlatformResult> = {}): PlatformResult => ({ id: "material", projectId: "original", platformProjectId: "catalog",
  source: "project", mediaKind: "video", platformTaskId: "material:remote:42", jobId: null,
  officialMaterial: { materialId: 42, remoteProjectId: "remote", timestampSource: "first-seen" },
  createdAt: "2099-01-01T00:00:00Z", lastSeenAt: "2099-01-02T00:00:00Z", prompt: "", name: "clip", outputUrl: url,
  previewUrl: "https://media.example/cover.jpg", outputPath: null, available: true, marked: true, clipMarkersMs: [1000], ...patch });
const projects = [project(), project("draft")];

describe("exact original generation metadata across local drafts", () => {
  it.each([false, true])("recovers missing all-member display quality for the exact accepted original (sample=%s)", draftMode => {
    const generation = job(); generation.parameters = { ...generation.parameters, draftMode, resolution: "4k" };
    const original = result(); const before = structuredClone(original);
    const [item] = enrich([original], projects, [generation]);
    expect(item.officialMaterial?.videoQuality).toEqual({ draft: draftMode, resolution: "4k" });
    expect(resultVideoQuality(item)).toEqual({ draft: draftMode, resolution: draftMode ? null : "4k" });
    expect(item.jobId).toBeNull(); expect(item.parameters).toBeUndefined(); expect(item.references).toBeUndefined();
    expect(item.source).toBe("project"); expect(original).toEqual(before);
  });
  it("does not overwrite explicit official draft/quality or let image settings leak into video badges", () => {
    const generation = job(); generation.parameters = { ...generation.parameters, draftMode: true, resolution: "4k" };
    const [item] = enrich([result({ officialMaterial: { materialId: 42, remoteProjectId: "remote", videoQuality: { draft: false, resolution: "1080p" } } })], projects, [generation]);
    expect(item.officialMaterial?.videoQuality).toEqual({ draft: false, resolution: "1080p" });
    generation.parameters.mode = "image-generation";
    expect(enrich([result({ mediaKind: "image" })], projects, [generation])[0].officialMaterial?.videoQuality).toBeUndefined();
  });
  it("restores completion time and missing prompt without trusting an imported generation plan", () => {
    const original = result(), before = structuredClone(original);
    const [item] = enrich([original], projects, [job()]);
    expect(item).toMatchObject({ createdAt: job().completedAt, prompt: job().promptSnapshot, jobId: null,
      officialMaterial: { timestampSource: "local-job" }, marked: true, clipMarkersMs: [1000] });
    expect(resultTimestamp(item)).toBe(Date.parse(job().completedAt!));
    expect(item.parameters).toBeUndefined(); expect(item.references).toBeUndefined();
    expect(item.outputUrl).toBe(url); expect(item.previewUrl).toBe(original.previewUrl); expect(original).toEqual(before);
  });
  it("keeps the server prompt and ignores late job updates, sync, downloads and archive time", () => {
    const [item] = enrich([result({ prompt: "官网原文" })], projects, [job({ updatedAt: "2099-01-01T00:00:00Z" })]);
    expect(item.prompt).toBe("官网原文"); expect(item.createdAt).toBe(job().completedAt);
  });
  it("matches all exact original artifacts, not just the first image", () => {
    const second = "https://media.example/second.png?signature=second";
    const generation = job(); generation.parameters = { ...generation.parameters, mode: "image-generation",
      officialOutputs: [{ url, mediaKind: "image" }, { url: second, mediaKind: "image" }] };
    expect(enrich([result({ mediaKind: "image", outputUrl: second })], projects, [generation])[0].createdAt).toBe(generation.completedAt);
  });
  it.each(["signature", "preview", "project", "session", "workspace", "ambiguous", "unaccepted", "receipt", "task", "unfinished", "missing-time", "kind"])("does not associate %s matches", kind => {
    const original = result(), generation = job(), scope = structuredClone(projects);
    generation.parameters = { ...generation.parameters, draftMode: true, resolution: "4k" };
    if (kind === "signature") original.outputUrl = url.replace("exact", "different");
    if (kind === "preview") { original.outputUrl = "https://media.example/cover.jpg"; generation.outputUrl = null; }
    if (kind === "project") original.officialMaterial!.remoteProjectId = "other";
    if (kind === "session") original.officialMaterial!.sessionId = "other";
    if (kind === "workspace") scope[1].platformWorkspaceId = "other-team";
    if (kind === "unaccepted") delete generation.parameters.officialReceipt;
    if (kind === "receipt") generation.parameters.officialReceipt = { taskId: 99, projectId: "other", contextSessionId: "session", conversationScope: "pro-local" };
    if (kind === "task") generation.platformTaskId = "official:100";
    if (kind === "unfinished") generation.status = "running";
    if (kind === "missing-time") generation.completedAt = null;
    if (kind === "kind") original.mediaKind = "image";
    const candidates = kind === "ambiguous" ? [generation, job({ id: "duplicate" })] : [generation];
    expect(enrich([original], scope, candidates)).toEqual([original]);
  });
});

let fixture: { directory: string; db: XinyingDatabase } | undefined;
afterEach(() => {
  if (!fixture) return; fixture.db.close();
  if (path.dirname(fixture.directory) !== os.tmpdir() || !path.basename(fixture.directory).startsWith("xinying-result-generation-")) throw Error("Unsafe fixture path");
  fs.rmSync(fixture.directory, { recursive: true, force: true }); fixture = undefined;
});
it("repairs existing cached all-member rows on list/detail across resync and SQLite reopen without duplicating or moving them", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-generation-")), paths = createAppPaths(directory);
  let db = new XinyingDatabase(paths.databasePath); fixture = { directory, db };
  let core = new XinyingService(db, paths);
  const original = core.createProject({ name: "原项目", platformUrl, platformProjectId: "catalog", platformWorkspaceId: "team" });
  const draft = core.createProject({ name: "原项目 · 重新编辑", platformUrl, platformProjectId: "catalog", platformWorkspaceId: "team", mode: "text-to-video", prompt: "新提示词" });
  core.updateProject(draft.id, { resolution: "4k", draftMode: false });
  const generation = core.submitGeneration(draft.id);
  core.recordJobExecutionState(generation.id, { executionEngine: "official-mcp" });
  core.recordJobExecutionState(generation.id, { officialReceipt: job().parameters.officialReceipt, officialOutputs: job().parameters.officialOutputs },
  { status: "completed", platformTaskId: "official:99", outputUrl: url, completedAt: job().completedAt });
  const cache = result({ projectId: original.id });
  const older = result({ id: "old", projectId: original.id, outputUrl: "https://media.example/old.mp4", createdAt: "2026-12-03T00:00:00Z",
    officialMaterial: { materialId: 2, remoteProjectId: "remote", timestampSource: "server" } });
  core.syncPlatformResults(original.id, [older, cache], "project", { exactOriginalUrls: true });
  core.setClipMarker(cache.id, 2000, true);
  const assertRepaired = () => {
    const rows = core.listResults(original.id).filter(item => item.source === "project");
    expect(rows.map(item => item.id)).toEqual(["material", "old"]);
    expect(rows[0]).toMatchObject({ projectId: original.id, source: "project", jobId: null, createdAt: job().completedAt, prompt: "新提示词",
      marked: true, clipMarkersMs: [2000], officialMaterial: { timestampSource: "local-job", videoQuality: { draft: false, resolution: "4k" } } });
    expect(core.getResult(cache.id)).toEqual(rows[0]);
    expect(rows[0].parameters).toBeUndefined(); expect(core.listJobs()).toHaveLength(1); expect(core.listProjects()).toHaveLength(2);
  };
  assertRepaired();
  core.syncPlatformResults(original.id, [cache, older], "project", { exactOriginalUrls: true }); assertRepaired();
  db.db.prepare("UPDATE jobs SET archived_at = ? WHERE id = ?").run("2099-01-01T00:00:00Z", generation.id);
  db.close(); db = new XinyingDatabase(paths.databasePath); fixture.db = db; core = new XinyingService(db, paths);
  const archivedRows = core.listResults(original.id).filter(item => item.source === "project");
  expect(archivedRows.map(item => item.id)).toEqual(["material", "old"]);
  expect(archivedRows[0].createdAt).toBe(job().completedAt); expect(core.getResult(cache.id).prompt).toBe("新提示词");
  expect(resultVideoQuality(archivedRows[0])).toEqual({ draft: false, resolution: "4k" });
});
