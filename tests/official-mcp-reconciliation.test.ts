import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { matchesOfficialIntent } from "../src/main/official-mcp/reconciliation";
import { hasConfirmedGenerationReceipt } from "../src/cli/director-run";
import { context, model, properties } from "./official-mcp-fixture";

describe("official lost-receipt reconciliation (read-only fixture responses)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService;
  let rows: any[], more: boolean, responseScope: any, liveContext: any, clientId: string, beforeResponse: (() => void) | undefined;
  let official: OfficialMcpService, runtime: any, callTool: ReturnType<typeof vi.fn>, createBody: any, creates: number, jobId: string;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-reconcile-")); const paths = createAppPaths(root);
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    rows = []; more = false; responseScope = { project_id: context.project_id, avp_session_id: context.avp_session_id }; liveContext = context; clientId = "fixture-client"; creates = 0; beforeResponse = undefined;
    runtime = { available: vi.fn(async () => true), upload: vi.fn(), install: vi.fn() };
    callTool = vi.fn(async (name: string, args: any = {}) => {
      if (name === "get_current_context") return { active_context: liveContext };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "t2v_session_task_query" ? { project_id: {}, avp_session_id: {}, event_id: {}, check_event_ids: {} } : properties } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { createBody = structuredClone(args.body); creates++; throw new Error("fixture lost HTTP response after server accepted"); }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_query") { beforeResponse?.(); return { code: 0, data: { ...responseScope, grouped_records: structuredClone(rows), has_more_before: more } }; }
      throw new Error(`Unexpected fixture tool: ${name} ${args.api_code}`);
    });
    official = new OfficialMcpService(core, { store: { available: () => true, read: () => ({ clientId }) }, connecting: false } as any, runtime, { callTool, reset: vi.fn() });
    const project = core.createProject({ name: "隔离测试", prompt: "  精确的提示词\n", modelName: model.model_name, mode: "text-to-video", smartBalance: true,
      networkEnabled: false, duration: 5, resolution: "720p", videoFormat: "mp4", platformWorkspaceId: "team", platformProjectId: "catalog",
      platformUrl: `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
    jobId = core.updateJob(core.submitGeneration(project.id).id, { status: "submitting" }).id;
    await expect(official.submitIfSupported(core.getJob(jobId))).rejects.toThrow("lost HTTP response");
    core.updateJob(jobId, { status: "needs-human" });
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No network allowed"); }));
  });
  afterEach(() => { db.close(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }); });
  const row = (eventId = 71, taskId = 81, patch: any = {}) => ({ event_id: eventId, task_status: "PROCESSING", task_create_parmas: { ...createBody, project_id: context.project_id, avp_session_id: context.avp_session_id },
    img2video_result: { base_task_id: taskId, base_task_status: "PROCESSING", prompt: createBody.prompt, create_time: "2026-11-27T08:00:00Z" }, ...patch });
  const queryCalls = () => callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_query");
  it("stores the exact sent request before dispatch, never claims a similar task automatically, and read-backs a human selection", async () => {
    const before = core.getJob(jobId); expect(before.parameters.officialAttempt).toMatchObject({ state: "sending", body: createBody, projectId: context.project_id, sessionId: context.avp_session_id });
    rows = [row(), row(72, 82, { task_create_parmas: { ...createBody, duration: 10 } })];
    const page = await official.submissionCandidates(jobId);
    expect(page.candidates.map(item => item.matchesIntent)).toEqual([true, false]); expect(core.getJob(jobId)).toEqual(before);
    const selected = page.candidates[0]; expect(official.receiptSelection(jobId, selected.selectionId)).toEqual(selected);
    const bound = await official.bindSubmissionReceipt(jobId, selected.selectionId);
    expect(bound).toMatchObject({ status: "running", platformTaskId: "official:81", platformExecutionId: "81", parameters: { officialReceipt: { eventId: 71, taskId: 81, projectId: context.project_id, sessionId: context.avp_session_id } } });
    expect(hasConfirmedGenerationReceipt(bound)).toBe(true); expect(creates).toBe(1); expect(runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    expect(queryCalls().map(([, args]) => args.body)).toEqual([{ project_id: context.project_id, avp_session_id: context.avp_session_id }, { project_id: context.project_id, avp_session_id: context.avp_session_id, check_event_ids: "71" }]);
    expect(callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
    await expect(official.bindSubmissionReceipt(jobId, selected.selectionId)).rejects.toThrow("不是待核对");
  });
  it("an empty page is still unknown, not proof that paid creation can be replayed", async () => {
    const before = core.getJob(jobId), page = await official.submissionCandidates(jobId);
    expect(page.candidates).toEqual([]); expect(page.message).toContain("不等于未提交"); expect(core.getJob(jobId)).toEqual(before);
    await expect(official.submitIfSupported(before)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }); expect(creates).toBe(1);
  });
  it("refuses reconciliation while the original dispatch is still live", async () => {
    core.updateJob(jobId, { status: "submitting" });
    await expect(official.submissionCandidates(jobId)).rejects.toMatchObject({ code: "OFFICIAL_RECONCILE_IN_FLIGHT" });
    expect(queryCalls()).toHaveLength(0); expect(creates).toBe(1);
  });
  it.each(["prompt", "duration", "model_variant", "missing"])("will not associate a %s mismatch even with the same apparent content", async field => {
    const snapshot = { ...createBody }; if (field === "missing") delete snapshot.aspect; else snapshot[field] = field === "duration" ? "5" : "different";
    rows = [row(71, 81, { task_create_parmas: snapshot })]; const page = await official.submissionCandidates(jobId);
    expect(page.candidates[0].matchesIntent).toBe(false);
    await expect(official.bindSubmissionReceipt(jobId, page.candidates[0].selectionId)).rejects.toThrow("失效"); expect(creates).toBe(1);
  });
  it("checks mixed material identities and order, not just prompt equality", () => {
    const expected = { image: [{ material_id: 1 }, { portrait_id: "portrait-2" }], audio: [{ material_id: 3 }] };
    expect(matchesOfficialIntent(expected, { ...expected, metadata: true })).toBe(true);
    expect(matchesOfficialIntent(expected, { ...expected, image: [...expected.image].reverse() })).toBe(false);
    expect(matchesOfficialIntent(expected, { ...expected, image: [expected.image[0]] })).toBe(false);
    expect(matchesOfficialIntent(expected, { ...expected, audio: [{ material_id: "3" }] })).toBe(false);
  });
  it.each(["project", "session", "account"])("does not query a different %s or switch context to find a match", async change => {
    if (change === "project") liveContext = { ...context, project_id: "other" };
    if (change === "session") liveContext = { ...context, avp_session_id: "other" };
    if (change === "account") clientId = "other-client";
    await expect(official.submissionCandidates(jobId)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(queryCalls()).toHaveLength(0); expect(callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it.each(["scope", "duplicate", "status"])("rejects inconsistent official %s responses", async change => {
    rows = [row()];
    if (change === "scope") responseScope = { ...responseScope, avp_session_id: "other" };
    if (change === "duplicate") rows.push(row());
    if (change === "status") rows[0].img2video_result.base_task_status = "FAIL";
    if (change === "status") expect((await official.submissionCandidates(jobId)).candidates[0].matchesIntent).toBe(false);
    else await expect(official.submissionCandidates(jobId)).rejects.toThrow("官方");
    expect(core.getJob(jobId).parameters.officialReceipt).toBeUndefined();
  });
  it("old digest-only intents remain visible but cannot be falsely reconstructed", async () => {
    const attempt = { ...(core.getJob(jobId).parameters.officialAttempt as any) }; delete attempt.body;
    core.recordJobExecutionState(jobId, { officialAttempt: attempt }); rows = [row()];
    const page = await official.submissionCandidates(jobId); expect(page.candidates[0]).toMatchObject({ matchesIntent: false }); expect(page.candidates[0].reason).toContain("旧提交");
  });
  it.each(["changed", "missing", "expired", "forged"])("revalidates %s selection before binding without a paid retry", async change => {
    rows = [row()]; const page = await official.submissionCandidates(jobId); let selection = page.candidates[0].selectionId;
    if (change === "changed") rows = [row(71, 999)];
    if (change === "missing") rows = [];
    if (change === "expired") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
    if (change === "forged") selection = "b64665d3-2d31-49ea-ae0d-31dfbd56c518";
    await expect(official.bindSubmissionReceipt(jobId, selection)).rejects.toThrow();
    expect(core.getJob(jobId).parameters.officialReceipt).toBeUndefined(); expect(creates).toBe(1); vi.restoreAllMocks();
  });
  it("cannot count the same official task as two local takes", async () => {
    rows = [row()]; const selected = (await official.submissionCandidates(jobId)).candidates[0];
    const second = core.submitGeneration(core.getJob(jobId).projectId!).id;
    core.updateJob(second, { platformTaskId: "official:81" });
    await expect(official.bindSubmissionReceipt(jobId, selected.selectionId)).rejects.toMatchObject({ code: "OFFICIAL_RECONCILE_MISMATCH" });
  });
  it("permits bounded explicit pagination but never loops a stuck cursor", async () => {
    rows = [row(71, 81)]; more = true;
    expect((await official.submissionCandidates(jobId)).nextCursor).toBe(71);
    await expect(official.submissionCandidates(jobId, 71)).rejects.toThrow("游标未前进");
    rows = [row(70, 80)]; expect((await official.submissionCandidates(jobId, 71)).nextCursor).toBe(70);
    expect(queryCalls()).toHaveLength(3);
  });
  it("stops local receipt changes when its owner closes during the official read", async () => {
    rows = [row()]; const selection = (await official.submissionCandidates(jobId)).candidates[0].selectionId;
    let allowed = true; beforeResponse = () => { allowed = false; };
    await expect(official.bindSubmissionReceipt(jobId, selection, () => { if (!allowed) throw new Error("closing"); })).rejects.toThrow("closing");
    expect(core.getJob(jobId).parameters.officialReceipt).toBeUndefined();
  });
  it("recognizes original acceptance even if rendering later failed, without replacing the failed generation", async () => {
    rows = [row(71, 81, { task_status: "FAIL", img2video_result: { base_task_id: 81, base_task_status: "FAIL" } })];
    const selected = (await official.submissionCandidates(jobId)).candidates[0]; const bound = await official.bindSubmissionReceipt(jobId, selected.selectionId);
    expect(bound.status).toBe("failed"); expect(hasConfirmedGenerationReceipt(bound)).toBe(true); expect(creates).toBe(1);
  });
});
