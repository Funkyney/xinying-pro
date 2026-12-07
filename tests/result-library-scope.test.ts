import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { PlatformCatalogSnapshot, PlatformResult, Project } from "../src/shared/contracts";
import { officialProjectResultRows, resultLibraryProjects, resultLibraryRows } from "../src/shared/result-library-scope";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";

const platformUrl = "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session";
const project = (id = "original", patch: Partial<Project> = {}): Project => ({
  id, name: "同名草稿", platformUrl, platformProjectId: "catalog", platformWorkspaceId: "team", ...patch,
}) as Project;
const row = (id: string, patch: Partial<PlatformResult> = {}): PlatformResult => ({
  id, projectId: "draft", platformProjectId: "catalog", platformTaskId: "official:99", jobId: "job",
  source: "personal", mediaKind: "video", name: "video.mp4", prompt: "完整生成提示词", outputUrl: `https://media.example/${id}.mp4?signature=exact`,
  previewUrl: null, outputPath: null, marked: false, available: true, createdAt: "2026-12-07T08:24:00Z", lastSeenAt: "2099-01-01T00:00:00Z",
  parameters: { platformUrl, executionEngine: "official-mcp", officialReceipt: {
    taskId: 99, projectId: "remote", contextSessionId: "session", conversationScope: "pro-local",
  } }, references: [], ...patch,
});
const scope = [project(), project("draft")];
const catalog = (): PlatformCatalogSnapshot => ({ workspaces: [{ id: "team", name: "官网空间" }],
  projects: [{ id: "catalog", workspaceId: "team", name: "官网项目", remoteId: "remote" }],
  currentWorkspaceId: "team", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: "" }) as PlatformCatalogSnapshot;

it("shows one official project for many conversations/re-edit drafts, using authoritative names only", () => {
  const drafts = [...scope, project("another-session", { name: "某个完全不同的草稿名", platformUrl: platformUrl.replace("sessionId=session", "sessionId=next") })];
  const before = structuredClone(drafts), directory = catalog();
  expect(resultLibraryProjects(drafts, directory)).toEqual([{ id: "catalog", name: "官网项目", workspaceId: "team", workspaceName: "官网空间",
    remoteProjectId: "remote", localProjectIds: ["original", "draft", "another-session"] }]);
  expect(drafts).toEqual(before); expect(directory).toEqual(catalog());
});

it("keeps distinct official IDs and workspaces separate even when names are identical", () => {
  const directory = catalog();
  directory.projects.push({ ...directory.projects[0], id: "second", remoteId: "remote-2" },
    { ...directory.projects[0], id: "third", remoteId: "remote-3", workspaceId: "team-2" });
  directory.workspaces.push({ ...directory.workspaces[0], id: "team-2", name: "第二空间" });
  const drafts = [project(), project("second", { platformProjectId: "second", platformUrl: platformUrl.replace("remote", "remote-2") }),
    project("third", { platformProjectId: "third", platformWorkspaceId: "team-2", platformUrl: platformUrl.replace("remote", "remote-3") })];
  expect(resultLibraryProjects(drafts, directory)).toHaveLength(3);
  expect(new Set(resultLibraryProjects(drafts, directory).map(item => item.id)).size).toBe(3);
});

it("uses exact identity for uncatalogued caches and rejects ambiguous or conflicting draft identities", () => {
  const empty = { ...catalog(), projects: [], workspaces: [] };
  expect(resultLibraryProjects(scope, empty)).toEqual([{ id: "catalog", name: "官网项目 remote", workspaceId: "team", workspaceName: "已缓存空间",
    remoteProjectId: "remote", localProjectIds: ["original", "draft"] }]);
  expect(resultLibraryProjects([project("unknown", { platformUrl: "" })], empty)).toEqual([]);
  expect(resultLibraryProjects([project(), project("conflict", { platformUrl: platformUrl.replace("remote", "other") })], empty)).toEqual([]);
  expect(resultLibraryProjects([project(), project("workspace", { platformWorkspaceId: "other" })], empty)).toEqual([]);
  expect(resultLibraryProjects([project(), project("conflict", { platformUrl: platformUrl.replace("remote", "other") }),
    project("workspace", { platformWorkspaceId: "other" }), project("unbound", { platformProjectId: "" })], catalog())[0].localProjectIds).toEqual(["original"]);
});

it("aggregates project-wide cached conversations while keeping original editable owners and tab sources", () => {
  const drafts = [...scope, project("next", { platformUrl: platformUrl.replace("sessionId=session", "sessionId=next") })];
  const selected = resultLibraryProjects(drafts, catalog())[0];
  const complete = row("complete"), cached = row("cache", { projectId: "original", outputUrl: complete.outputUrl, jobId: null, parameters: undefined, marked: true });
  const next = row("next", { projectId: "next", createdAt: "2026-12-07T08:25:00Z", parameters: undefined });
  const team = row("team", { source: "project", projectId: "original", outputUrl: complete.outputUrl, jobId: null, parameters: undefined });
  const duplicateTeam = { ...team, id: "team-copy", projectId: "draft" };
  const inputs = [cached, complete, next, team, duplicateTeam], before = structuredClone(inputs);
  const actual = officialProjectResultRows(inputs, selected);
  expect(actual).toHaveLength(3); expect(actual[0]).toEqual({ ...next, clipMarkersMs: [] });
  expect(actual.find(item => item.source === "personal" && item.id !== "next")).toEqual({ ...complete, marked: true, clipMarkersMs: [] });
  expect(actual.filter(item => item.source === "project")).toHaveLength(1);
  expect(inputs).toEqual(before); expect(officialProjectResultRows(actual, selected)).toEqual(actual);
});

it.each(["owner", "catalog", "material", "parameters", "workspace", "receipt"])("excludes conflicting %s from project-wide results", kind => {
  const selected = resultLibraryProjects(scope, catalog())[0], conflict = row("conflict");
  if (kind === "owner") conflict.projectId = "other";
  if (kind === "catalog") conflict.platformProjectId = "other";
  if (kind === "material") conflict.officialMaterial = { materialId: 1, remoteProjectId: "other" };
  if (kind === "parameters") conflict.parameters!.platformUrl = platformUrl.replace("remote", "other");
  if (kind === "workspace") conflict.parameters!.platformWorkspaceId = "other";
  if (kind === "receipt") (conflict.parameters!.officialReceipt as Record<string, unknown>).projectId = "other";
  expect(officialProjectResultRows([conflict, row("valid")], selected).map(item => item.id)).toEqual(["valid"]);
});

it("merges the same confirmed conversation's re-edit drafts before sorting, counting and filtering", () => {
  const newer = Array.from({ length: 5 }, (_, index) => row(`latest-${index}`, { createdAt: `2026-12-07T08:2${4 - index}:00Z` }));
  const old = row("old", { projectId: "original", createdAt: "2026-12-07T06:52:00Z" });
  const image = row("image", { projectId: "original", mediaKind: "image", createdAt: "2026-12-01T00:00:00Z" });
  const rows = resultLibraryRows([old, image, ...newer.reverse()], scope, scope[0]);
  expect(rows).toHaveLength(7);
  expect(rows.filter(item => item.mediaKind === "video").map(item => item.id)).toEqual(["latest-0", "latest-1", "latest-2", "latest-3", "latest-4", "old"]);
  expect(rows[0].projectId).toBe("draft");
});

it.each(["project", "session", "workspace", "missing-workspace", "missing-target", "same-name", "no-receipt", "wrong-receipt", "wrong-task", "no-parameters", "team-cache", "conflicting-material"])("does not import %s from another local draft", kind => {
  const projects = structuredClone(scope), candidate = row("candidate");
  if (kind === "project") projects[1].platformUrl = platformUrl.replace("remote", "other");
  if (kind === "session") projects[1].platformUrl = platformUrl.replace("sessionId=session", "sessionId=other");
  if (kind === "workspace") projects[1].platformWorkspaceId = "other";
  if (kind === "missing-workspace") projects.forEach(item => item.platformWorkspaceId = "");
  if (kind === "missing-target") projects[0].platformUrl = "";
  if (kind === "same-name") projects[1].platformUrl = "";
  if (kind === "no-receipt") delete candidate.parameters!.officialReceipt;
  if (kind === "wrong-receipt") (candidate.parameters!.officialReceipt as Record<string, unknown>).contextSessionId = "other";
  if (kind === "wrong-task") candidate.platformTaskId = "official:100";
  if (kind === "no-parameters") delete candidate.parameters;
  if (kind === "team-cache") candidate.source = "project";
  if (kind === "conflicting-material") candidate.officialMaterial = { materialId: 1, remoteProjectId: "remote", sessionId: "other" };
  const current = row("current", { projectId: "original" });
  expect(resultLibraryRows([candidate, current], projects, projects[0]).map(item => item.id)).toEqual(["current"]);
});

it("accepts exact official conversation evidence without a local job but not project-only evidence", () => {
  const exact = row("official", { jobId: null, parameters: undefined, officialMaterial: { materialId: 1, remoteProjectId: "remote", sessionId: "session" } });
  const uncertain = row("uncertain", { jobId: null, parameters: undefined, officialMaterial: { materialId: 2, remoteProjectId: "remote" } });
  expect(resultLibraryRows([uncertain, exact], scope, scope[0]).map(item => item.id)).toEqual(["official"]);
});

it("deduplicates only identical originals, retains the complete editable local row and merges annotations", () => {
  const complete = row("complete"), cache = row("cache", { projectId: "original", outputUrl: complete.outputUrl, jobId: null, parameters: undefined,
    references: undefined, marked: true, platformMarked: true, clipMarkersMs: [3000, 1000, 1000] });
  const input = [cache, complete], snapshot = structuredClone(input);
  const actual = resultLibraryRows(input, scope, scope[0]);
  expect(actual).toHaveLength(1);
  expect(actual[0]).toEqual({ ...complete, marked: true, platformMarked: true, clipMarkersMs: [1000, 3000] });
  expect(input).toEqual(snapshot);
  expect(resultLibraryRows(actual, scope, scope[0])).toEqual(actual);
});

it("does not collapse distinct outputs, previews, signed originals or upgraded versions of one task/material", () => {
  const material = { materialId: 1, remoteProjectId: "remote", sessionId: "session" };
  const rows = [row("first", { officialMaterial: material }), row("second", { officialMaterial: material }),
    row("signed", { outputUrl: row("first").outputUrl!.replace("exact", "different"), officialMaterial: material }),
    row("preview", { outputUrl: "https://media.example/first_720p.mp4", officialMaterial: material }),
    row("upgraded", { outputUrl: "https://media.example/first_4k.mp4", officialMaterial: material })];
  expect(resultLibraryRows(rows, scope, scope[0])).toHaveLength(5);
});

it("can deduplicate exact material identifiers without URLs, but not identical names or task IDs", () => {
  const material = { materialId: 1, remoteProjectId: "remote", sessionId: "session" };
  expect(resultLibraryRows([row("a", { outputUrl: null, officialMaterial: material }), row("b", { outputUrl: null, officialMaterial: material })], scope, scope[0])).toHaveLength(1);
  expect(resultLibraryRows([row("a", { outputUrl: null }), row("b", { outputUrl: null })], scope, scope[0])).toHaveLength(2);
});

it("keeps the unselected/global projection unchanged", () => {
  const input = [row("a"), row("b")];
  expect(resultLibraryRows(input, scope, null)).toEqual(input);
});

it("serves a merged read-only library across SQLite restarts without changing strict list scope or targets", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-library-")), paths = createAppPaths(directory);
  let db = new XinyingDatabase(paths.databasePath);
  try {
    let core = new XinyingService(db, paths);
    const original = core.createProject({ name: "原稿", platformUrl, platformProjectId: "catalog", platformWorkspaceId: "team" });
    const draft = core.createProject({ name: "重新编辑", platformUrl, platformProjectId: "catalog", platformWorkspaceId: "team", mode: "text-to-video", prompt: "我的最新视频" });
    const otherSession = core.createProject({ name: "另一会话", platformUrl: platformUrl.replace("sessionId=session", "sessionId=next"), platformProjectId: "catalog", platformWorkspaceId: "team" });
    core.syncPlatformCatalog(catalog());
    const next = row("another-session", { projectId: otherSession.id, jobId: null, parameters: undefined, createdAt: "2026-12-02T00:00:00Z" });
    core.syncPlatformResults(otherSession.id, [next], "personal", { exactOriginalUrls: true });
    const generation = core.submitGeneration(draft.id);
    core.recordJobExecutionState(generation.id, { executionEngine: "official-mcp", officialReceipt: row("latest").parameters!.officialReceipt },
      { status: "completed", platformTaskId: "official:99", outputUrl: row("latest").outputUrl, completedAt: row("latest").createdAt });
    const old = row("old", { projectId: original.id, jobId: null, parameters: undefined, createdAt: "2026-12-01T00:00:00Z" });
    core.syncPlatformResults(original.id, [old], "personal", { exactOriginalUrls: true });
    const before = { projects: core.listProjects(), jobs: core.listJobs() };
    const verify = () => {
      expect(core.listResults(original.id).map(item => item.id)).toEqual(["old"]);
      const library = core.listResultLibrary(original.id);
      expect(library.map(item => item.id)).toEqual([`job:${generation.id}`, "old"]);
      expect(library[0]).toMatchObject({ projectId: draft.id, jobId: generation.id, prompt: "我的最新视频", parameters: { platformUrl: draft.platformUrl } });
      expect(core.getResult(library[0].id).parameters).toEqual(library[0].parameters);
      expect(core.listOfficialProjectResults("catalog").map(item => item.id)).toEqual([`job:${generation.id}`, "another-session", "old"]);
      expect({ projects: core.listProjects(), jobs: core.listJobs() }).toEqual(before);
      expect(() => core.listResultLibrary("")).toThrow("请选择结果库项目");
      expect(() => core.listResultLibrary("missing")).toThrow();
      expect(() => core.listOfficialProjectResults("")).toThrow("请选择要查看的官网项目");
      expect(() => core.listOfficialProjectResults(original.id)).toThrow("暂无可读取的本地记录");
    };
    verify(); db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); verify();
  } finally {
    db.close();
    if (path.dirname(directory) !== os.tmpdir() || !path.basename(directory).startsWith("xinying-result-library-")) throw Error("Unsafe fixture path");
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
