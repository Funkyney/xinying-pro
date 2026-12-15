import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationTargetService, projectGenerationTarget } from "../src/main/ai/generation-target";
import type { AiGenerationTarget } from "../src/shared/ai-contracts";
import type { OfficialMcpProject, OfficialMcpProjectPage, Project } from "../src/shared/contracts";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";
import { platformWorkspaceGroups } from "../src/shared/platform-workspace-groups";
import { officialProjectCatalog } from "../src/main/official-mcp/project-directory";
import { legacyWebsiteWorkspaceCatalog, migrationDirectoryItems, otherWorkspaceAuthorizationScope, workspaceAuthorizationScope } from "./fixtures/platform-workspace-migration";

describe("AI conversation project/session binding (isolated local fixtures)", () => {
  let root: string; let db: XinyingDatabase; let core: XinyingService; let store: AiStore; let targets: AiGenerationTargetService;
  let plans: AiGenerationPlanService; let project: Project; let id: string; let idle: ReturnType<typeof vi.fn>;
  const next = (p: Project, session = "session-b"): AiGenerationTarget => { const url = new URL(p.platformUrl); url.searchParams.set("sessionId", session); return projectGenerationTarget({ ...p, platformUrl: url.toString() }); };
  const input = { prompt: "静止的海面", count: 1, materials: [], settings: { mode: "text-to-video" as const } };
  const officialChoice: OfficialMcpProject = { contextRef: "observed-official-choice", projectId: "official-remote-two", projectName: "官网中的新项目", teamId: "official-team", teamName: "创作团队", groupId: "official-group", groupName: "创作组织", spaceType: "TEAM" };
  const directory = (choice = officialChoice, scope?: string) => {
    const projects = vi.fn(async (_query: string, page: number): Promise<OfficialMcpProjectPage> => ({ items: [choice], total: 53, page, pageSize: 25, hasMore: page < 3 }));
    const selection = vi.fn((contextRef: string) => { if (contextRef !== choice.contextRef) throw Error("目录选择已失效"); return choice; });
    const open = vi.fn(async (p: Project, session?: string) => next(p, session));
    const accountScope = () => scope;
    targets.configure({ directory: { projects, selection, accountScope }, conversations: async () => [], open });
    return { projects, selection, open, accountScope };
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-target-")); const paths = createAppPaths(path.join(root, "data"));
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    project = core.createProject({ name: "主片", mode: "text-to-video", prompt: "保留工作台草稿", platformWorkspaceId: "team", platformProjectId: "catalog-not-remote",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-not-catalog&sessionId=session-a" });
    project = core.getProject(project.id);
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(project.id).conversation.id;
    idle = vi.fn(); targets = new AiGenerationTargetService(store, core, idle);
    plans = new AiGenerationPlanService(store, new AiWorkspaceService(store, db), core);
    targets.configure({ conversations: async () => [], open: async (p, session) => next(p, session) });
  });
  afterEach(async () => {
    await targets.shutdown(); db.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-target-")) fs.rmSync(root, { recursive: true, force: true });
  });
  const otherProject = () => core.createProject({ name: "新 MCP 项目", mode: "text-to-video", prompt: "目标项目原草稿",
    platformWorkspaceId: "other-team", platformProjectId: "other-catalog", platformUrl: "https://blueaivideo.com/avpAgent?projectId=other-remote&sessionId=other-session" });
  it("follows the durable shared selection A → B → A without editing historical jobs or sibling chats", () => {
    const plan = plans.save(id, input, 0), other = otherProject();
    const sibling = store.create(project.id).conversation.id, siblingBefore = targets.state(sibling).conversation;
    const job = core.submitGeneration(project.id); db.db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(job.id);
    const frozen = core.getJob(job.id);
    core.selectGenerationProject(other.id);
    expect(() => plans.assertCurrent(id, 1)).toThrow("同步");
    const b = targets.followCurrent(id, { expectedRevision: 0, expectedPlanRevision: plan.revision, plan: { ...input, prompt: "未保存的编辑" } }, plans);
    expect(b).toMatchObject({ conversation: { id, projectId: other.id }, target: { sessionId: "other-session" }, generationPlan: { manifest: { prompt: "未保存的编辑" } } });
    core.selectGenerationProject(project.id);
    const a = targets.followCurrent(id, { expectedRevision: b.revision, expectedPlanRevision: b.generationPlan!.revision }, plans);
    expect(a.generationPlan?.target.localProjectId).toBe(project.id); expect(a.generationPlan?.manifest.prompt).toBe("未保存的编辑");
    expect(store.getConversation(sibling)).toEqual(siblingBefore); expect(core.getJob(job.id)).toEqual(frozen);
    expect(core.currentGenerationProject()?.id).toBe(project.id);
    expect(targets.followCurrent(id, { expectedRevision: a.revision, expectedPlanRevision: a.generationPlan!.revision }, plans).revision).toBe(a.revision);
  });
  it("can select a project without inventing a session, but cannot submit to it", () => {
    plans.save(id, input, 0); const other = otherProject();
    core.updateProject(other.id, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=other-remote" });
    core.selectGenerationProject(other.id);
    const result = targets.followCurrent(id, { expectedRevision: 0, expectedPlanRevision: 1 }, plans);
    expect(result.target?.sessionId).toBe(""); expect(() => plans.assertCurrent(id, result.generationPlan!.revision)).toThrow("会话");
  });
  it("keeps the chat usable and the old plan intact if an old source is missing during shared following", () => {
    const media = path.join(root, "missing-after-selection.png"); fs.writeFileSync(media, "fixture-image");
    new AiWorkspaceService(store, db).grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    const plan = plans.save(id, { ...input, materials: [{ kind: "file", path: media }], settings: { mode: "reference-to-video" } }, 0);
    fs.unlinkSync(media); const other = otherProject(); core.selectGenerationProject(other.id);
    const result = targets.followCurrent(id, { expectedRevision: 0, expectedPlanRevision: plan.revision }, plans);
    expect(result.target?.localProjectId).toBe(other.id); expect(result.planSyncError).toBeTruthy();
    expect(result.generationPlan).toBeUndefined(); expect(store.generationPlan(id)).toEqual(plan);
    expect(plans.context(id).target.localProjectId).toBe(other.id);
    expect(() => plans.assertCurrent(id, plan.revision)).toThrow("目标");
    const repaired = plans.save(id, { ...input, prompt: "移除失效素材后的方案" }, plan.revision);
    expect(plans.assertCurrent(id, repaired.revision).target.localProjectId).toBe(other.id); expect(core.listJobs()).toEqual([]);
  });
  it("serializes shared selections and rejects AI work while the selection is pending", async () => {
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    const operation = targets.sharedSelection(() => promise);
    expect(targets.isBusy()).toBe(true);
    await expect(targets.sharedSelection(async () => undefined)).rejects.toThrow("切换");
    expect(() => targets.selectProject(id, otherProject().id, 0)).toThrow("处理");
    release(); await operation; expect(targets.isBusy()).toBe(false);
  });
  it("settles an old unknown new-session intent only after an explicit successful shared selection", async () => {
    const other = otherProject(), request = randomUUID();
    db.db.prepare("INSERT INTO ai_generation_target_requests VALUES (?,?,?,0,'unknown','待核对')").run(request, id, other.id);
    await expect(targets.sharedSelection(async () => { throw Error("官方未核实"); })).rejects.toThrow();
    expect((db.db.prepare("SELECT status FROM ai_generation_target_requests WHERE request_id=?").get(request) as { status: string }).status).toBe("unknown");
    await targets.sharedSelection(async () => core.selectGenerationProject(other.id));
    expect((db.db.prepare("SELECT status FROM ai_generation_target_requests WHERE request_id=?").get(request) as { status: string }).status).toBe("resolved");
    expect(targets.followCurrent(id, { expectedRevision: 0, expectedPlanRevision: 0 }, plans).target?.localProjectId).toBe(other.id);
    expect(core.listJobs()).toEqual([]);
  });
  it("offers the newly selected header target without changing an existing chat", () => {
    targets.state(id); const other = otherProject(), before = store.getConversation(id);
    expect(targets.state(id, other.id)).toMatchObject({ target: { localProjectId: project.id }, selectedTarget: { localProjectId: other.id, sessionId: "other-session" } });
    expect(store.getConversation(id)).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it("rebinds the original chat and its full proposal locally, retaining history, models, permissions and both workbenches", () => {
    const media = path.join(root, "reference.png"); fs.writeFileSync(media, "fixture-image");
    const workspace = new AiWorkspaceService(store, db); workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    const draftAttachments = [{ id: randomUUID(), path: media, name: "reference.png", kind: "image" as const, bytes: 13, sourceVersion: "fixture", modifiedAt: "" }];
    store.update(id, { draft: "还没发送的文字", draftAttachments: draftAttachments as never });
    store.ensureGenerationModels(id);
    const sibling = store.create(project.id).conversation.id; targets.state(sibling);
    const plan = plans.save(id, { prompt: "@图1 不改变原提示词", count: 2, materials: [{ kind: "file", path: media }], settings: { mode: "reference-to-video", duration: 8, aspectRatio: "1:1", resolution: "1080p" } }, 0);
    const before = store.getConversation(id), siblingBefore = store.getConversation(sibling), other = otherProject();
    const originals = [core.getProject(project.id), core.getProject(other.id)];
    const open = vi.fn(); targets.configure({ conversations: async () => [], open });
    const result = targets.rebindCurrent(id, { target: projectGenerationTarget(other), expectedRevision: 0, expectedPlanRevision: 1 }, plans);
    expect(result).toMatchObject({ revision: 1, conversation: { id, projectId: other.id }, target: { localProjectId: other.id }, generationPlan: { revision: 2, targetRevision: 1 } });
    expect(result.generationPlan!.manifest).toEqual({ ...plan.manifest, projectId: other.id });
    expect(result.generationPlan!.sources).toEqual(plan.sources); expect(result.generationPlan!.materialLabels).toEqual(plan.materialLabels);
    expect(store.getConversation(id)).toMatchObject({ draft: before.draft, draftAttachments: before.draftAttachments, workspace: before.workspace,
      generationModels: before.generationModels, generationModelsRevision: before.generationModelsRevision, engineThreadId: before.engineThreadId });
    expect(store.getConversation(sibling)).toEqual(siblingBefore);
    expect([core.getProject(project.id), core.getProject(other.id)]).toEqual(originals);
    expect(open).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
    expect(() => plans.assertCurrent(id, 1)).toThrow("更新"); expect(plans.assertCurrent(id, 2).target.localProjectId).toBe(other.id);
  });
  it("includes unsaved human prompt and settings edits when rebinding", () => {
    const plan = plans.save(id, input, 0), other = otherProject();
    const edited = { ...input, prompt: "还未点击保存的修改", count: 3, settings: { ...plan.manifest.settings, duration: 8 } };
    const result = targets.rebindCurrent(id, { target: projectGenerationTarget(other), expectedRevision: 0, expectedPlanRevision: 1, plan: edited }, plans);
    expect(result.generationPlan?.manifest).toMatchObject({ prompt: edited.prompt, count: 3, settings: { duration: 8 } });
    expect(core.listJobs()).toHaveLength(0);
  });
  it("locally adopts a changed session in the same project and refreshes the plan without restoring the old session", () => {
    plans.save(id, input, 0); core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    const open = vi.fn(); targets.configure({ conversations: async () => [], open });
    const result = targets.rebindCurrent(id, { target: projectGenerationTarget(core.getProject(project.id)), expectedRevision: 0, expectedPlanRevision: 1 }, plans);
    expect(result).toMatchObject({ matchesWorkbench: true, target: { sessionId: "session-b" }, generationPlan: { revision: 2, target: { sessionId: "session-b" } } });
    expect(plans.assertCurrent(id, 2).manifest.prompt).toBe(input.prompt); expect(open).not.toHaveBeenCalled();
  });
  it.each(["target", "plan", "session"])("rejects a stale %s snapshot without changing the chat or plan", kind => {
    const plan = plans.save(id, input, 0), other = otherProject(), target = projectGenerationTarget(other), before = store.getConversation(id);
    if (kind === "session") core.updateProject(other.id, { platformUrl: next(other, "later-session").platformUrl });
    expect(() => targets.rebindCurrent(id, { target, expectedRevision: kind === "target" ? 8 : 0, expectedPlanRevision: kind === "plan" ? 8 : 1 }, plans)).toThrow("变化");
    expect(store.getConversation(id)).toEqual(before); expect(store.generationPlan(id)).toEqual(plan);
  });
  it("rolls back a rebind when a source is missing rather than discarding the plan or silently dropping materials", () => {
    const media = path.join(root, "source.png"); fs.writeFileSync(media, "fixture-image");
    new AiWorkspaceService(store, db).grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    const plan = plans.save(id, { ...input, materials: [{ kind: "file", path: media }], settings: { mode: "reference-to-video" } }, 0);
    const other = otherProject(), before = store.getConversation(id); fs.unlinkSync(media);
    expect(() => targets.rebindCurrent(id, { target: projectGenerationTarget(other), expectedRevision: 0, expectedPlanRevision: 1 }, plans)).toThrow();
    expect(store.getConversation(id)).toEqual(before); expect(store.generationPlan(id)).toEqual(plan); expect(core.listJobs()).toHaveLength(0);
  });
  it("does not replay or rewrite paused jobs when rebinding a chat to a different current MCP project", () => {
    plans.save(id, input, 0); const job = core.submitGeneration(project.id), other = otherProject();
    db.db.prepare("UPDATE jobs SET status='needs-human' WHERE id=?").run(job.id);
    const frozen = core.getJob(job.id);
    const result = targets.rebindCurrent(id, { target: projectGenerationTarget(other), expectedRevision: 0, expectedPlanRevision: 1 }, plans);
    expect(result.target?.localProjectId).toBe(other.id); expect(core.getJob(job.id)).toEqual(frozen); expect(core.listJobs()).toHaveLength(1);
  });
  it("blocks local rebinds during live submissions or an AI turn", () => {
    plans.save(id, input, 0); const other = otherProject();
    const choice = { target: projectGenerationTarget(other), expectedRevision: 0, expectedPlanRevision: 1 };
    idle.mockImplementationOnce(() => { throw Error("停止 AI 回复"); });
    expect(() => targets.rebindCurrent(id, choice, plans)).toThrow("停止 AI 回复");
    core.submitGeneration(project.id); expect(() => targets.rebindCurrent(id, choice, plans)).toThrow("正在提交");
    expect(targets.state(id).target?.localProjectId).toBe(project.id);
  });
  it("pins local, catalog, remote and session identities independently, without navigating or generating", () => {
    expect(targets.state(id)).toMatchObject({ revision: 0, matchesWorkbench: true, target: { localProjectId: project.id, catalogProjectId: "catalog-not-remote", remoteProjectId: "remote-not-catalog", sessionId: "session-a" } });
    core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    expect(targets.state(id)).toMatchObject({ matchesWorkbench: false, target: { sessionId: "session-a" }, workbenchTarget: { sessionId: "session-b" } });
    expect(core.listJobs()).toHaveLength(0);
  });
  it("migrates a legacy conversation from its saved plan, not a later workbench session", () => {
    const plan = plans.save(id, input, 0); const old = store.getConversation(id);
    delete old.generationTarget; delete old.targetRevision; store.saveConversation(old);
    core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    expect(targets.state(id).target).toEqual(plan.target); expect(() => plans.save(id, input, 1)).toThrow("不会自动改绑");
  });
  it("selects a different local project without altering any workbench or losing the AI draft", () => {
    store.update(id, { draft: "导演草稿不能丢" }); const second = core.createProject({ name: "另一项目" });
    const secondBefore = core.getProject(second.id); const result = targets.selectProject(id, second.id, 0);
    expect(result.conversation).toMatchObject({ projectId: second.id, draft: "导演草稿不能丢" }); expect(result.revision).toBe(1); expect(result.target).toBeNull();
    expect(core.getProject(project.id)).toEqual(project); expect(core.getProject(second.id)).toEqual(secondBefore);
    expect(() => targets.selectProject(id, project.id, 0)).toThrow("已变化");
  });
  it("does not adopt a changed shared session merely by reselecting the same project", () => {
    targets.state(id); core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    expect(targets.selectProject(id, project.id, 0).target?.sessionId).toBe("session-a");
  });
  it.each(["other-session", "other-project", "other-project-same-session"])("explicitly adopts the current workbench locally despite paused jobs in a known %s", async variant => {
    targets.state(id); const plan = plans.save(id, input, 0);
    const job = core.submitGeneration(project.id);
    db.db.prepare("UPDATE jobs SET status='needs-human' WHERE id=?").run(job.id);
    if (variant !== "other-session") db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ platformUrl: `https://blueaivideo.com/avpAgent?projectId=other-remote&sessionId=${variant === "other-project-same-session" ? "session-b" : "session-a"}` }), job.id);
    const jobs = db.db.prepare("SELECT * FROM jobs").all();
    core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    const before = core.getProject(project.id), open = vi.fn();
    targets.configure({ conversations: async () => [], open });
    const choice = { action: "select" as const, sessionId: "session-b", expectedRevision: 0 };
    const token = targets.confirmationToken(id, 0, choice);
    const result = await targets.selectConversation(id, choice, token);
    expect(result).toMatchObject({ revision: 1, matchesWorkbench: true, target: { sessionId: "session-b" } });
    expect(open).not.toHaveBeenCalled(); expect(core.getProject(project.id)).toEqual(before);
    expect(db.db.prepare("SELECT * FROM jobs").all()).toEqual(jobs);
    expect(store.generationPlan(id)).toEqual(plan); expect(() => plans.assertCurrent(id, 1)).toThrow("重新保存");
  });
  it.each(["queued", "submitting", "same-session", "missing-session", "missing-project", "empty-project", "duplicate-project", "duplicate-session", "untrusted-host", "invalid-url"])("still blocks %s jobs when adopting the current workbench", variant => {
    targets.state(id); const job = core.submitGeneration(project.id);
    core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    const url = variant === "same-session" ? next(project).platformUrl
      : variant === "missing-session" ? "https://blueaivideo.com/avpAgent?projectId=remote-not-catalog"
      : variant === "missing-project" ? "https://blueaivideo.com/avpAgent?sessionId=session-a"
      : variant === "empty-project" ? "https://blueaivideo.com/avpAgent?projectId=%20&sessionId=session-a"
      : variant === "duplicate-project" ? `${project.platformUrl}&projectId=other-remote`
      : variant === "duplicate-session" ? `${project.platformUrl}&sessionId=other-session`
      : variant === "untrusted-host" ? project.platformUrl.replace("blueaivideo.com", "example.com")
      : variant === "invalid-url" ? "invalid" : project.platformUrl;
    db.db.prepare("UPDATE jobs SET status=?, parameters_json=? WHERE id=?").run(["queued", "submitting"].includes(variant) ? variant : "needs-human", JSON.stringify({ platformUrl: url }), job.id);
    const choice = { action: "select" as const, sessionId: "session-b", expectedRevision: 0 };
    expect(() => targets.confirmationToken(id, 0, choice)).toThrow("待处理任务");
    expect(() => targets.selectConversation(id, choice)).toThrow("待处理任务");
    expect(targets.state(id).target?.sessionId).toBe("session-a");
  });
  it("does not exempt paused jobs for a real remote switch or new-session request", () => {
    targets.state(id); const job = core.submitGeneration(project.id);
    db.db.prepare("UPDATE jobs SET status='needs-human' WHERE id=?").run(job.id);
    core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    for (const choice of [{ action: "select" as const, sessionId: "session-c", expectedRevision: 0 }, { action: "new" as const, requestId: randomUUID(), expectedRevision: 0 }]) {
      expect(() => targets.confirmationToken(id, 0, choice)).toThrow("待处理任务");
      expect(() => targets.selectConversation(id, choice)).toThrow("待处理任务");
    }
  });
  it("rechecks a local-adoption confirmation against concurrent workbench changes", () => {
    targets.state(id); core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    const choice = { action: "select" as const, sessionId: "session-b", expectedRevision: 0 };
    const token = targets.confirmationToken(id, 0, choice);
    core.updateProject(project.id, { prompt: "更晚的草稿" });
    expect(() => targets.selectConversation(id, choice, token)).toThrow("确认期间");
    expect(targets.state(id).target?.sessionId).toBe("session-a");
  });
  it("keeps pending AI submissions and live model turns blocking local adoption", () => {
    targets.state(id); core.updateProject(project.id, { platformUrl: next(project).platformUrl });
    const choice = { action: "select" as const, sessionId: "session-b", expectedRevision: 0 };
    const pending = vi.spyOn(store, "pendingSubmissions").mockReturnValue([{} as never]);
    expect(() => targets.confirmationToken(id, 0, choice)).toThrow("回执待核对"); pending.mockRestore();
    idle.mockImplementation(() => { throw Error("停止 AI 回复"); });
    expect(() => targets.selectConversation(id, choice)).toThrow("停止 AI 回复");
  });
  it("switches explicitly, preserves prompt/materials and leaves other AI conversations pinned", async () => {
    const other = store.create(project.id).conversation.id; targets.state(other); const plan = plans.save(id, input, 0);
    const value = await targets.selectConversation(id, { action: "select", sessionId: "session-b", expectedRevision: 0 });
    expect(value).toMatchObject({ matchesWorkbench: true, revision: 1, target: { sessionId: "session-b" } });
    expect(core.getProject(project.id).prompt).toBe(project.prompt); expect(targets.state(other).target?.sessionId).toBe("session-a");
    expect(store.generationPlan(id)).toEqual(plan); expect(() => plans.assertCurrent(id, 1)).toThrow("变化");
    expect(plans.save(id, input, 1).target.sessionId).toBe("session-b"); expect(core.listJobs()).toHaveLength(0);
  });
  it("does not revive old approvals after switching away and back to the exact same URL", async () => {
    plans.save(id, input, 0);
    await targets.selectConversation(id, { action: "select", sessionId: "session-b", expectedRevision: 0 });
    await targets.selectConversation(id, { action: "select", sessionId: "session-a", expectedRevision: 1 });
    expect(core.getProject(project.id).platformUrl).toBe(project.platformUrl); expect(() => plans.assertCurrent(id, 1)).toThrow("旧版确认不再有效");
  });
  it.each(["remote", "session", "workspace", "local"])("rejects mismatched %s receipts without mutating any binding", async mismatch => {
    targets.state(id); targets.configure({ conversations: async () => [], open: async p => {
      const target = next(p); if (mismatch === "remote") { target.remoteProjectId = "wrong"; target.platformUrl = target.platformUrl.replace("remote-not-catalog", "wrong"); }
      if (mismatch === "session") target.sessionId = "wrong";
      if (mismatch === "workspace") target.workspaceId = "other-team";
      if (mismatch === "local") target.localProjectId = randomUUID(); return target;
    } });
    await expect(targets.selectConversation(id, { action: "select", sessionId: "session-b", expectedRevision: 0 })).rejects.toThrow("未更改本地绑定");
    expect(core.getProject(project.id)).toEqual(project); expect(targets.state(id).revision).toBe(0);
  });
  it("rechecks changes made while native confirmation was open, before calling the gateway", () => {
    const token = targets.confirmationToken(id, 0); const open = vi.fn(); targets.configure({ conversations: async () => [], open });
    core.updateProject(project.id, { prompt: "用户刚修改" });
    expect(() => targets.selectConversation(id, { action: "select", sessionId: "session-b", expectedRevision: 0 }, token)).toThrow("确认期间"); expect(open).not.toHaveBeenCalled();
  });
  it("rejects changes made during remote selection and never rolls back newer workbench content", async () => {
    targets.configure({ conversations: async () => [], open: async p => { core.updateProject(p.id, { prompt: "等待期间新草稿" }); return next(p); } });
    await expect(targets.selectConversation(id, { action: "select", sessionId: "session-b", expectedRevision: 0 })).rejects.toThrow("未覆盖当前内容");
    expect(core.getProject(project.id).prompt).toBe("等待期间新草稿"); expect(targets.state(id).target?.sessionId).toBe("session-a");
  });
  it("deduplicates explicit new-session requests and saves uncertain state across restarts", async () => {
    const open = vi.fn(async () => { throw new Error("network receipt lost"); }); targets.configure({ conversations: async () => [], open });
    const requestId = randomUUID(); const request = { action: "new" as const, requestId, expectedRevision: 0 };
    await expect(targets.selectConversation(id, request)).rejects.toThrow("receipt lost");
    expect(targets.state(id).pendingCreation?.requestId).toBe(requestId);
    expect((await targets.selectConversation(id, request)).pendingCreation).not.toBeNull(); expect(open).toHaveBeenCalledOnce();
    await targets.shutdown(); targets = new AiGenerationTargetService(store, core);
    expect(targets.state(id).pendingCreation).not.toBeNull();
    expect(() => targets.selectConversation(id, { ...request, requestId: randomUUID() })).toThrow("通道尚未就绪");
    targets.configure({ conversations: async () => [], open });
    expect(() => targets.selectConversation(id, { ...request, requestId: randomUUID() })).toThrow("不重复新建"); expect(open).toHaveBeenCalledOnce();
    const other = store.create(project.id).conversation.id;
    expect(() => targets.selectConversation(other, request)).toThrow("编号已用于其他操作");
  });
  it("lets a human resolve an uncertain creation by explicitly choosing an existing session", async () => {
    targets.configure({ conversations: async () => [], open: async () => { throw new Error("unknown creation"); } });
    await expect(targets.selectConversation(id, { action: "new", requestId: randomUUID(), expectedRevision: 0 })).rejects.toThrow();
    const open = vi.fn(async (p: Project, session?: string) => next(p, session)); targets.configure({ conversations: async () => [], open });
    const result = await targets.selectConversation(id, { action: "select", sessionId: "session-a", expectedRevision: 0 });
    expect(result.pendingCreation).toBeNull(); expect(open).toHaveBeenCalledOnce(); expect(result.revision).toBe(1);
  });
  it("does not navigate twice while one new-session request is live, and drains on shutdown", async () => {
    let release!: (value: AiGenerationTarget) => void;
    const open = vi.fn(() => new Promise<AiGenerationTarget>(resolve => { release = resolve; })); targets.configure({ conversations: async () => [], open });
    const request = { action: "new" as const, requestId: randomUUID(), expectedRevision: 0 };
    const running = targets.selectConversation(id, request); await Promise.resolve(); expect(targets.isBusy()).toBe(true);
    await targets.selectConversation(id, request); expect(open).toHaveBeenCalledOnce();
    expect(() => targets.selectProject(id, null, 0)).toThrow("正在处理");
    let drained = false; const stopped = targets.shutdown().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(next(project)); await expect(running).rejects.toThrow("正在退出"); await stopped;
    expect(targets.state(id).pendingCreation).not.toBeNull(); expect(core.getProject(project.id)).toEqual(project);
  });
  it("creates a new session exactly once and records a completed intent without creating jobs", async () => {
    const open = vi.fn(async (p: Project) => next(p)); targets.configure({ conversations: async () => [], open });
    const request = { action: "new" as const, requestId: randomUUID(), expectedRevision: 0 };
    expect((await targets.selectConversation(id, request)).target?.sessionId).toBe("session-b");
    await targets.selectConversation(id, request); expect(open).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(0);
    expect(db.db.prepare("SELECT status FROM ai_generation_target_requests WHERE request_id = ?").get(request.requestId)).toEqual({ status: "completed" });
  });
  it("blocks live AI turns and queued generation jobs without contacting the gateway", () => {
    idle.mockImplementation(() => { throw new Error("请先停止 AI 回复"); });
    expect(() => targets.selectProject(id, null, 0)).toThrow("停止 AI"); idle.mockImplementation(() => undefined);
    core.submitGeneration(project.id); expect(() => targets.selectProject(id, null, 0)).toThrow("待处理任务");
  });
  it("loads scoped conversations only on request, retaining exact known empty sessions", async () => {
    const conversations = vi.fn(async () => [{ id: "other-project", projectId: "wrong", title: "不能混入", updatedAt: "", isCurrent: false }]);
    targets.configure({ conversations, open: async p => next(p) }); targets.state(id); expect(conversations).not.toHaveBeenCalled();
    expect(await targets.conversations(id)).toMatchObject([{ id: "session-a", projectId: "catalog-not-remote" }]); expect(conversations).toHaveBeenCalledOnce();
  });
  it("projects cached official bindings without hydrating large project prompts or calling the web", () => {
    const list = vi.spyOn(core, "listProjects"); const conversations = vi.fn();
    targets.configure({ cachedConversations: () => [{ id: "cached-session", projectId: project.platformProjectId, title: "官方 MCP 对话", updatedAt: "", isCurrent: false }], conversations, open: async p => next(p) });
    expect(targets.state(id).cachedConversations).toMatchObject([{ id: "cached-session" }]); expect(list).not.toHaveBeenCalled(); expect(conversations).not.toHaveBeenCalled();
  });
  it("serializes target changes against a live web read and drains that read before shutdown", async () => {
    let release!: (value: []) => void; targets.configure({ conversations: () => new Promise(resolve => { release = resolve; }), open: async p => next(p) });
    const reading = targets.conversations(id);
    expect(() => targets.selectProject(id, null, 0)).toThrow("正在读取会话");
    let drained = false; const stopped = targets.shutdown().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release([]); await expect(reading).rejects.toThrow("正在退出"); await stopped; expect(drained).toBe(true);
  });
  it("does not return a late list to a different AI target version", async () => {
    targets.configure({ conversations: async () => { store.update(id, { targetRevision: 1 }); return []; }, open: async p => next(p) });
    await expect(targets.conversations(id)).rejects.toThrow("未使用旧项目");
  });
  it("queries the official directory only on demand, preserving local projects, selection and drafts", async () => {
    const gateway = directory(); store.update(id, { draft: "不能因查询清空" }); const catalog = core.getPlatformCatalog();
    expect(targets.state(id).officialDirectoryAvailable).toBe(true); expect(gateway.projects).not.toHaveBeenCalled();
    expect(await targets.projects(id, "  团队  ", 2)).toMatchObject({ total: 53, page: 2 });
    expect(gateway.projects).toHaveBeenCalledExactlyOnceWith("团队", 2); expect(gateway.open).not.toHaveBeenCalled();
    expect(core.listProjects()).toHaveLength(1); expect(core.getPlatformCatalog()).toEqual(catalog); expect(core.getProject(project.id)).toEqual(project);
    expect(store.getConversation(id).draft).toBe("不能因查询清空"); expect(core.listJobs()).toHaveLength(0);
  });
  it("adds a selected official-only project atomically without a guessed session or changing the global catalog selection", () => {
    const gateway = directory(); store.update(id, { draft: "保留导演输入" }); const before = core.getPlatformCatalog();
    const result = targets.selectOfficialProject(id, officialChoice.contextRef, 0);
    expect(result).toMatchObject({ revision: 1, target: { catalogProjectId: officialChoice.projectId, remoteProjectId: officialChoice.projectId, workspaceId: officialChoice.teamId, sessionId: "" }, conversation: { draft: "保留导演输入" } });
    expect(result.conversation.projectId).not.toBe(project.id); expect(result.matchesWorkbench).toBe(true);
    expect(core.getPlatformCatalog()).toMatchObject({ currentWorkspaceId: before.currentWorkspaceId, currentProjectId: before.currentProjectId, projects: [{ remoteId: officialChoice.projectId, isCurrent: false }] });
    expect(core.getProject(project.id)).toEqual(project); expect(gateway.open).not.toHaveBeenCalled(); expect(gateway.projects).not.toHaveBeenCalled();
    expect(core.listProjects()).toHaveLength(2); expect(core.listJobs()).toHaveLength(0);
    const saved = plans.save(id, input, 0); expect(() => plans.assertCurrent(id, saved.revision)).toThrow("不会自动新建");
    expect(() => targets.selectOfficialProject(id, officialChoice.contextRef, 0)).toThrow("已变化"); expect(core.listProjects()).toHaveLength(2);
  });
  it("imports a new same-team Director project into the established workspace without changing prior bindings", () => {
    const catalog = workspaceAliasesCatalog(1, 1); core.syncPlatformCatalog(catalog);
    const original = core.getProject(project.id), gateway = directory();
    const result = targets.selectOfficialProject(id, officialChoice.contextRef, 0);
    expect(result.target).toMatchObject({ workspaceId: "legacy-hashed-team", remoteProjectId: officialChoice.projectId, sessionId: "" });
    expect(core.getPlatformCatalog().workspaces.map(({ lastSeenAt: _seen, ...workspace }) => workspace))
      .toEqual(catalog.workspaces.map(({ lastSeenAt: _seen, ...workspace }) => workspace));
    expect(platformWorkspaceGroups(core.getPlatformCatalog())).toHaveLength(2);
    expect(core.getProject(project.id)).toEqual(original); expect(gateway.open).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it.each([workspaceAuthorizationScope, otherWorkspaceAuthorizationScope])("imports a private Director choice within only its verified authorization scope %s", scope => {
    const catalog = officialProjectCatalog(migrationDirectoryItems(), legacyWebsiteWorkspaceCatalog(), [], "", "before", workspaceAuthorizationScope);
    core.syncPlatformCatalog(catalog);
    const choice = { ...officialChoice, teamId: "", teamName: "", spaceType: "PRIVATE" }, gateway = directory(choice, scope);
    const original = core.getProject(project.id);
    const result = targets.selectOfficialProject(id, choice.contextRef, 0);
    expect(result.target?.workspaceId).toBe(scope === workspaceAuthorizationScope ? "legacy-personal-hash" : `official-private:${scope}:official-group`);
    expect(core.getPlatformCatalog().workspaces).toHaveLength(scope === workspaceAuthorizationScope ? 2 : 3);
    expect(core.getProject(project.id)).toEqual(original); expect(gateway.open).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("does not overwrite an original private workspace's explicit foreign authorization scope", () => {
    const catalog = officialProjectCatalog(migrationDirectoryItems(), legacyWebsiteWorkspaceCatalog(), [], "", "before", workspaceAuthorizationScope);
    core.syncPlatformCatalog(catalog);
    const choice = { ...officialChoice, projectId: "old-private", teamId: "", teamName: "", spaceType: "PRIVATE" };
    directory(choice, otherWorkspaceAuthorizationScope);
    const before = core.getPlatformCatalog();
    expect(() => targets.selectOfficialProject(id, choice.contextRef, 0)).toThrow("授权作用域");
    expect(core.getPlatformCatalog()).toEqual(before); expect(core.listJobs()).toEqual([]);
  });
  it.each(["team", "group"])("rejects a conflicting official %s before changing Director workspace evidence", owner => {
    const choice = { ...officialChoice, projectId: "remote-not-catalog" }; directory(choice);
    core.syncPlatformCatalog({ ...core.getPlatformCatalog(), workspaces: [{ id: "team", name: "同名空间", kind: "team", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: "before" }],
      projects: [{ id: "catalog-not-remote", workspaceId: "team", name: "原目录", shortId: "old", remoteId: choice.projectId,
        remoteTeamId: owner === "team" ? "foreign" : choice.teamId, remoteGroupId: owner === "group" ? "foreign" : choice.groupId,
        homeUrl: `https://blueaivideo.com/home?projectId=${choice.projectId}`, available: true, isCurrent: true, sortOrder: 0, lastSeenAt: "before" }] });
    const before = core.getPlatformCatalog();
    expect(() => targets.selectOfficialProject(id, choice.contextRef, 0)).toThrow("冲突");
    expect(core.getPlatformCatalog()).toEqual(before); expect(core.getProject(project.id)).toEqual(project);
  });
  it("reuses the unique original local draft without adopting a newer shared session or rewriting its catalog ID", () => {
    const choice = { ...officialChoice, projectId: "remote-not-catalog" }; const gateway = directory(choice);
    targets.state(id); core.updateProject(project.id, { platformUrl: next(project).platformUrl }); const before = core.getProject(project.id);
    const result = targets.selectOfficialProject(id, choice.contextRef, 0);
    expect(result).toMatchObject({ revision: 0, matchesWorkbench: false, target: { sessionId: "session-a", catalogProjectId: "catalog-not-remote" } });
    expect(core.getProject(project.id)).toEqual(before); expect(core.listProjects()).toHaveLength(1); expect(gateway.open).not.toHaveBeenCalled();
  });
  it("repairs a legacy local draft's missing catalog before reading sessions without changing its content, aliases or global selection", async () => {
    const choice = { ...officialChoice, projectId: "remote-not-catalog" }; const gateway = directory(choice);
    const before = core.getPlatformCatalog(); store.update(id, { draft: "未发送的导演输入" });
    const result = targets.selectOfficialProject(id, choice.contextRef, 0);
    const repaired = core.getPlatformCatalog();
    expect(repaired).toMatchObject({ currentWorkspaceId: before.currentWorkspaceId, currentProjectId: before.currentProjectId,
      workspaces: [{ id: "team", available: true, isCurrent: false }],
      projects: [{ id: "catalog-not-remote", workspaceId: "team", remoteId: choice.projectId, available: true, isCurrent: false }] });
    expect(result).toMatchObject({ revision: 0, target: { sessionId: "session-a" }, conversation: { draft: "未发送的导演输入" } });
    const conversations = vi.fn(async (local: Project) => {
      const catalog = core.getPlatformCatalog();
      const entry = catalog.projects.find(item => item.id === local.platformProjectId && item.available);
      expect(entry?.remoteId).toBe(choice.projectId); expect(catalog.workspaces.find(item => item.id === entry?.workspaceId)?.available).toBe(true);
      return [{ id: "real-observed-session", projectId: entry!.id, title: "可读取的已有会话", updatedAt: "", isCurrent: false }];
    });
    targets.configure({ directory: gateway, conversations, open: gateway.open });
    expect(await targets.conversations(id)).toContainEqual(expect.objectContaining({ id: "real-observed-session", projectId: "catalog-not-remote" }));
    expect(core.getProject(project.id)).toEqual(project); expect(gateway.open).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("refreshes a legacy draft's unavailable catalog and repairs its observed missing workspace without rewriting known labels", () => {
    const choice = { ...officialChoice, projectId: "remote-not-catalog" }; directory(choice);
    const stamp = new Date().toISOString();
    core.syncPlatformCatalog({ ...core.getPlatformCatalog(), workspaces: [{ id: "team", name: "原空间名", kind: "team", description: "保留说明", available: false, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
      projects: [{ id: "catalog-not-remote", workspaceId: "team", name: "原目录项目名", shortId: "old-alias", remoteId: "", homeUrl: "", available: false, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }] });
    targets.selectOfficialProject(id, choice.contextRef, 0);
    expect(core.getPlatformCatalog()).toMatchObject({ workspaces: [{ name: "原空间名", description: "保留说明", available: true, isCurrent: true }], projects: [{ name: "原目录项目名", shortId: "old-alias", remoteId: choice.projectId, available: true, isCurrent: true }] });
    // Deliberate legacy-corruption fixture: the production catalog writer
    // correctly refuses to create an orphaned entry in the first place.
    db.db.prepare("UPDATE settings SET value_json = ? WHERE key = 'platform_catalog'").run(JSON.stringify({ ...core.getPlatformCatalog(), workspaces: [] }));
    targets.selectOfficialProject(id, choice.contextRef, 0);
    expect(core.getPlatformCatalog().workspaces).toMatchObject([{ id: "team", name: choice.teamName, available: true }]);
    expect(core.getProject(project.id)).toEqual(project);
  });
  it.each(["remote", "workspace", "alias", "url"])("refuses a legacy draft's conflicting %s catalog identity without mutation", scenario => {
    const choice = { ...officialChoice, projectId: "remote-not-catalog" }; directory(choice);
    const stamp = new Date().toISOString();
    core.syncPlatformCatalog({ ...core.getPlatformCatalog(), workspaces: [{ id: "other-space", name: "其他空间", kind: "team", description: "", available: true, isCurrent: false, sortOrder: 0, lastSeenAt: stamp }, { id: "team", name: "原空间", kind: "team", description: "", available: true, isCurrent: false, sortOrder: 1, lastSeenAt: stamp }],
      projects: [{ id: scenario === "alias" ? "other-alias" : "catalog-not-remote", workspaceId: scenario === "workspace" ? "other-space" : "team", name: "原目录", shortId: "old", remoteId: scenario === "remote" ? "other-remote" : choice.projectId,
        homeUrl: scenario === "url" ? "https://blueaivideo.com/home?projectId=other-remote" : "", available: true, isCurrent: false, sortOrder: 0, lastSeenAt: stamp }] });
    const before = core.getPlatformCatalog();
    expect(() => targets.selectOfficialProject(id, choice.contextRef, 0)).toThrow("冲突");
    expect(core.getPlatformCatalog()).toEqual(before); expect(core.getProject(project.id)).toEqual(project); expect(targets.state(id).revision).toBe(0);
  });
  it("rolls a repaired legacy catalog back when binding a different AI conversation fails", () => {
    directory({ ...officialChoice, projectId: "remote-not-catalog" });
    const other = store.create(null).conversation.id; targets.state(other); const before = core.getPlatformCatalog();
    vi.spyOn(store, "update").mockImplementationOnce(() => { throw Error("fixture legacy pin failure"); });
    expect(() => targets.selectOfficialProject(other, officialChoice.contextRef, 0)).toThrow("legacy pin failure");
    expect(core.getPlatformCatalog()).toEqual(before); expect(core.getProject(project.id)).toEqual(project); expect(targets.state(other).target).toBeNull();
  });
  it("does not repair a catalog or bind to another local draft with a pending generation", () => {
    directory({ ...officialChoice, projectId: "remote-not-catalog" });
    const other = store.create(null).conversation.id; core.submitGeneration(project.id); const before = core.getPlatformCatalog();
    expect(() => targets.selectOfficialProject(other, officialChoice.contextRef, 0)).toThrow("待处理任务");
    expect(core.getPlatformCatalog()).toEqual(before); expect(targets.state(other).target).toBeNull();
  });
  it("requires an explicit local draft when one official project maps to multiple drafts", () => {
    core.createProject({ name: "另一草稿", platformUrl: project.platformUrl }); directory({ ...officialChoice, projectId: "remote-not-catalog" });
    expect(() => targets.selectOfficialProject(id, officialChoice.contextRef, 0)).toThrow("多个本地草稿");
    expect(core.listProjects()).toHaveLength(2); expect(targets.state(id).revision).toBe(0);
  });
  it.each(["unknown", "missing-space", "conflicting-id"])("rejects %s directory bindings without a local mutation", scenario => {
    const choice = scenario === "missing-space" ? { ...officialChoice, teamId: "", groupId: "" } : officialChoice;
    directory(choice);
    if (scenario === "conflicting-id") {
      const stamp = new Date().toISOString();
      core.syncPlatformCatalog({ ...core.getPlatformCatalog(), workspaces: [{ id: "other", name: "其他空间", kind: "team", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
        projects: [{ id: officialChoice.projectId, remoteId: "different-remote", name: "不同项目", workspaceId: "other", shortId: "other", homeUrl: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }] });
    }
    const before = core.getPlatformCatalog();
    expect(() => targets.selectOfficialProject(id, scenario === "unknown" ? "not-observed" : choice.contextRef, 0)).toThrow();
    expect(core.getPlatformCatalog()).toEqual(before); expect(core.listProjects()).toHaveLength(1); expect(targets.state(id).revision).toBe(0);
  });
  it("preserves existing catalog aliases and selection while refreshing confirmed availability", () => {
    directory(); const stamp = new Date().toISOString();
    core.syncPlatformCatalog({ ...core.getPlatformCatalog(), currentWorkspaceId: "original-space", currentProjectId: "original-catalog",
      workspaces: [{ id: "catalog-space-alias", name: "原空间名称", kind: "team", description: "", available: false, isCurrent: false, sortOrder: 0, lastSeenAt: stamp }],
      projects: [{ id: "catalog-project-alias", remoteId: officialChoice.projectId, name: officialChoice.projectName, workspaceId: "catalog-space-alias", shortId: "alias", homeUrl: "", available: false, isCurrent: false, sortOrder: 0, lastSeenAt: stamp }] });
    const result = targets.selectOfficialProject(id, officialChoice.contextRef, 0);
    expect(result.target).toMatchObject({ catalogProjectId: "catalog-project-alias", workspaceId: "catalog-space-alias", remoteProjectId: officialChoice.projectId });
    expect(core.getPlatformCatalog()).toMatchObject({ currentWorkspaceId: "original-space", currentProjectId: "original-catalog", workspaces: [{ available: true, isCurrent: false }], projects: [{ available: true, isCurrent: false }] });
  });
  it("rolls the catalog and new local project back if pinning the AI target fails", () => {
    directory(); targets.state(id); const before = core.getPlatformCatalog();
    vi.spyOn(store, "update").mockImplementationOnce(() => { throw Error("fixture target transaction failure"); });
    expect(() => targets.selectOfficialProject(id, officialChoice.contextRef, 0)).toThrow("transaction failure");
    expect(core.listProjects()).toHaveLength(1); expect(core.getPlatformCatalog()).toEqual(before); expect(targets.state(id).revision).toBe(0);
  });
  it("waits for an actual directory read before changing targets or closing, and discards its late result", async () => {
    let finish!: (value: OfficialMcpProjectPage) => void; const gateway = directory();
    gateway.projects.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const reading = targets.projects(id); await Promise.resolve();
    expect(() => targets.selectOfficialProject(id, officialChoice.contextRef, 0)).toThrow("正在读取");
    let drained = false; const closing = targets.shutdown().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    finish({ items: [officialChoice], total: 1, page: 1, pageSize: 25, hasMore: false });
    await expect(reading).rejects.toThrow("正在退出"); await closing; expect(drained).toBe(true); expect(core.listProjects()).toHaveLength(1);
  });
  it("validates directory queries and blocks importing during a reply or pending generation", async () => {
    const gateway = directory();
    for (const [query, page] of [["x".repeat(201), 1], ["", 0], ["", NaN]] as Array<[string, number]>) await expect(targets.projects(id, query, page)).rejects.toThrow("无效");
    expect(gateway.projects).not.toHaveBeenCalled(); idle.mockImplementation(() => { throw Error("请先停止 AI 回复"); });
    expect(() => targets.selectOfficialProject(id, officialChoice.contextRef, 0)).toThrow("停止 AI"); idle.mockImplementation(() => undefined);
    core.submitGeneration(project.id); expect(() => targets.selectOfficialProject(id, officialChoice.contextRef, 0)).toThrow("待处理任务");
    expect(core.listProjects()).toHaveLength(1);
  });
});
