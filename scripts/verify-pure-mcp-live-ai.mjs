import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Use only the public IPC of the exact ALREADY RUNNING owned preview. Never
// read credentials, change permissions/context, restart, or replay a request.
assert.equal(process.platform, "win32");
const mode = process.argv[3];
assert.ok(["inspect", "test", "prepare", "skill", "observe", "skill-text", "observe-text", "review-plan", "submit-plan", "accepted-evidence"].includes(mode));
const retainedPrefix = "--retained-from=";
const retainedSource = process.argv[4]?.startsWith(retainedPrefix) ? process.argv[4].slice(retainedPrefix.length) : null;
assert.equal(process.argv.length, mode === "submit-plan" || mode === "accepted-evidence" && retainedSource ? 5 : 4);
if (mode === "submit-plan") assert.equal(process.argv[4], "--confirm");
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(directory), "win-unpacked");
assert.equal(packagedLayout(directory).localPreview, true);
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
const read = file => {
  const stat = fs.lstatSync(file);
  assert.equal(stat.isFile() && !stat.isSymbolicLink(), true);
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpointFile = path.join(profile, "data/preview-browser.json"), endpoint = read(endpointFile);
assert.ok(Number.isSafeInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const output = path.join(path.dirname(directory), "live-ai-acceptance");
fs.mkdirSync(output, { recursive: true });
let acceptedSource = output, previousAcceptance;
if (retainedSource) {
  assert.equal(mode, "accepted-evidence", "Retained evidence is local read-only; it cannot authorize another operation");
  const previousEvidenceFile = fs.realpathSync.native(path.resolve(retainedSource));
  assert.match(path.basename(previousEvidenceFile), /^accepted-evidence-\d+\.json$/);
  acceptedSource = path.dirname(previousEvidenceFile);
  assert.equal(path.basename(acceptedSource), "live-ai-acceptance");
  const previousRoot = path.dirname(acceptedSource);
  assert.equal(path.dirname(previousRoot), path.join(repo, "test-results"));
  assert.match(path.basename(previousRoot), /^pure-mcp-preview-[\w-]+$/);
  assert.notEqual(previousRoot, path.dirname(directory));
  const previousDirectory = fs.realpathSync.native(path.join(previousRoot, "win-unpacked"));
  const previousLayout = packagedLayout(previousDirectory);
  assert.equal(previousLayout.localPreview, true);
  const switched = read(path.join(path.dirname(directory), "authorized-switch.json"));
  assert.equal(switched.ok, true);
  assert.ok(switched.userSaveExitConfirmed === true
    || switched.userRequestedLocalUpdate === true && switched.normalQuitCompleted === true,
  "Retained evidence requires an authorized switch with the real application save/quit barrier");
  assert.equal(fs.realpathSync.native(switched.previous), previousDirectory);
  assert.equal(fs.realpathSync.native(switched.next), directory);
  previousAcceptance = read(previousEvidenceFile);
  assert.equal(previousAcceptance.ok, true);
  assert.equal(previousAcceptance.successBoundary, "heart-generating");
  if (!fs.existsSync(path.join(acceptedSource, "preparation.json"))) {
    // A second switch retains an observation, not a duplicate preparation or
    // dispatch. Follow its explicit original source only, never search for a
    // different task or manufacture another submission to fill the gap.
    assert.equal(previousAcceptance.retainedAcceptedTaskVerified, true);
    assert.equal(previousAcceptance.restarted, true);
    assert.equal(fs.realpathSync.native(previousAcceptance.currentPackageDirectory), previousDirectory);
    const originalSource = fs.realpathSync.native(previousAcceptance.previousEvidenceDirectory);
    assert.equal(path.basename(originalSource), "live-ai-acceptance");
    const originalRoot = path.dirname(originalSource);
    assert.equal(path.dirname(originalRoot), path.join(repo, "test-results"));
    assert.match(path.basename(originalRoot), /^pure-mcp-preview-[\w-]+$/);
    assert.equal(packagedLayout(path.join(originalRoot, "win-unpacked")).localPreview, true);
    const preparation = read(path.join(originalSource, "preparation.json"));
    const intent = read(path.join(originalSource, "plan-submit-intent.json"));
    assert.equal(preparation.conversationId, previousAcceptance.conversationId);
    assert.equal(intent.conversationId, previousAcceptance.conversationId);
    assert.equal(intent.planId, previousAcceptance.planId);
    assert.equal(intent.revision, previousAcceptance.revision);
    assert.equal(intent.repeatAllowed, false);
    acceptedSource = originalSource;
  }
}
const write = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2), { flag: "wx" });
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try {
      const url = new URL(page.url());
      if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url);
      return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1);
  assert.deepEqual(read(endpointFile), endpoint);
  const page = pages[0];
  const result = await page.evaluate(async mode => {
    const app = window.xinying;
    const before = await app.officialMcp.status(), state = await app.ai.status();
    if (!before.connected || !before.enabled || before.busy || !before.runtimeAvailable
      || before.remoteProjectId !== "eca5efb3719144159a1ac9baef612913"
      || before.sessionId !== "cdd0879e-5a3e-4098-8bae-63d7b3ecd234") throw Error("Original official scope not ready");
    // `running` reports the local engine process, NOT whether a turn is busy.
    if (!state.configured || !state.runtimeAvailable) throw Error("Own Pro AI is not configured");
    for (const row of await app.ai.conversations()) {
      if (!["inspect", "observe", "observe-text"].includes(mode) && (await app.ai.conversation(row.id)).messages.some(m => m.status === "streaming")) throw Error("An AI turn is active; do not interfere");
    }
    const jobs = JSON.stringify(await app.jobs.list()), drafts = JSON.stringify(await app.projects.list());
    const start = performance.now();
    let verified = false;
    if (mode === "test") { const result = await app.ai.test(); verified = result.modelVerified; }
    const status = await app.ai.status();
    const conversations = await app.ai.conversations();
    const details = [];
    for (const row of conversations) {
      const detail = await app.ai.conversation(row.id);
      details.push({ id: row.id, title: row.title, projectId: row.projectId, messageCount: detail.messages.length,
        latestStatus: detail.messages.at(-1)?.status, latestRole: detail.messages.at(-1)?.role,
        workspace: detail.conversation.workspace, hasDraft: Boolean(detail.conversation.draft),
        planRevision: detail.generationPlan?.revision ?? null, submission: detail.generationSubmission?.status ?? null,
        ...(mode === "test" && row.title === "API 连接验证" ? { messages: detail.messages.map(m => ({ role: m.role, status: m.status, text: m.text })), executions: detail.executions } : {}) });
    }
    const after = await app.officialMcp.status();
    if (after.remoteProjectId !== before.remoteProjectId || after.sessionId !== before.sessionId
      || JSON.stringify(await app.jobs.list()) !== jobs || JSON.stringify(await app.projects.list()) !== drafts) throw Error("Original platform scope/drafts/jobs changed");
    return { mode, verified, elapsedMs: Math.round(performance.now() - start),
      status: { configured: status.configured, running: status.running, model: status.model, modelVerified: status.modelVerified, runtimeAvailable: status.runtimeAvailable },
      conversations: details, originalPlatformScopeUnchanged: true, draftsAndJobsUnchanged: true, generationRequested: false };
  }, mode);
  write(`${mode === "accepted-evidence" ? "accepted-preflight" : mode}-${Date.now()}.json`, result);
  console.log(JSON.stringify({ output, ...result }));
  if (mode === "prepare") {
    assert.equal(result.status.modelVerified, true);
    const assets = path.join(repo, "test-results/pure-mcp-ai-live-20261202");
    fs.mkdirSync(assets); // Exclusive preparation; never silently repeat it.
    fs.copyFileSync(path.join(repo, "test-results/virtual-portrait/synthetic-adult-portrait.png"), path.join(assets, "02-original-adult.png"), fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(path.join(repo, "test-results/pure-mcp-app-live-20261202-order-batch/99-geometric-scene.png"), path.join(assets, "01-gray-scene.png"), fs.constants.COPYFILE_EXCL);
    const prepared = await page.evaluate(async root => {
      const app = window.xinying, status = await app.officialMcp.status();
      const projects = await app.projects.list();
      const template = projects.find(p => p.platformProjectId === status.remoteProjectId
        && new URL(p.platformUrl).searchParams.get("sessionId") === status.sessionId);
      if (!template) throw Error("Original local binding not found; no new platform context");
      const draft = await app.projects.create({ name: "AI + Seedance20 纯 MCP 验收 20261202", prompt: "",
        modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "9:16", duration: 4, resolution: "480p",
        audioEnabled: false, videoFormat: "mp4", networkEnabled: false, autoPortraitAudit: true,
        promptOptimizer: false, draftMode: false, smartBalance: true, inspiration: {},
        platformUrl: template.platformUrl, platformProjectId: template.platformProjectId, platformWorkspaceId: template.platformWorkspaceId });
      const detail = await app.ai.createConversation(draft.id), id = detail.conversation.id;
      await app.ai.updateConversation(id, { title: "完整 Seedance20 → 纯 MCP 本机验收", skillName: "seedance-20" });
      // Real public IPC opens the real native dialog. The agent neither
      // supplies its response nor writes a grant behind that dialog.
      window.__pureMcpLiveAiGrant = { conversationId: id, status: "awaiting-native-confirmation" };
      void app.ai.configureWorkspace(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true })
        .then(() => { window.__pureMcpLiveAiGrant = { conversationId: id, status: "confirmed" }; })
        .catch(() => { window.__pureMcpLiveAiGrant = { conversationId: id, status: "not-confirmed" }; });
      return { conversationId: id, localProjectId: draft.id, workspace: root,
        expected: { remoteProjectId: status.remoteProjectId, sessionId: status.sessionId },
        nativePermissionRequested: true, grantedByAgent: false, generationRequested: false };
    }, assets);
    write("preparation.json", prepared);
    console.log(JSON.stringify({ stage: "awaiting-real-native-workspace-confirmation", ...prepared }));
  }
  if (mode === "skill") {
    const preparation = read(path.join(output, "preparation.json"));
    const state = await page.evaluate(id => window.xinying.ai.conversation(id), preparation.conversationId);
    assert.deepEqual(state.conversation.workspace, { root: preparation.workspace, mode: "read-only", cloudAnalysis: true, platformUpload: true },
      "Real native workspace confirmation is still required; did not fabricate a grant");
    assert.equal(state.messages.length, 0);
    assert.equal(state.generationPlan ?? null, null);
    const text = `使用完整 Seedance20 技能及按需引用的子技能，为一个安全原创的独立短镜头写精炼提示词并保存为 Pro 可编辑生成方案。请实际读取 [skill:seedance-prompt-short] 及需要的引用资料，不能只凭技能名称说已使用。不运行脚本，不访问未授权目录，不切换官方身份、项目或会话。\n\n本轮只保存方案，不申请上传或提交，不调用 request_generation。\n\n素材固定顺序：@图片1 = 01-gray-scene.png，仅参考灰色背景与地面；@图片2 = 02-original-adult.png，仅参考这位 AI 创作的原创成年人物身份与服装，没有真人 IP。请根据附件实际画面写作，不猜未查看内容。\n创作意图：一声安静友好的招呼。人物位于灰色空间，朝镜头轻轻点头一次后保持自然表情；单一缓慢推近，单侧柔和窗光，无文字、无标志。保持两项原始素材顺序，成片仅 4 秒、9:16、480p、MP4、不生成声音。\n本测试明确选择 Seedance 2.5 全能参考、官方自动图片人物审核开启、networkEnabled=false、smartBalance=true、promptOptimizer=false、draftMode=false、inspiration={}；这些是独立测试的明确选择，不是偷偷改变现有用户方案。先 get_generation_options 核实模型及传递依据，再 get_generation_context 获取真实绑定与版本；不支持则说明，不改走网页或更改开关。\n提示词用 60–100 个英文词，保留 @图片1/@图片2 标签与单一主参考职责。然后 save_generation_plan，count=1，materials 使用附件原始文件绝对路径，不能用临时归档路径、Base64或猜测的远端ID。保存后简短说明素材顺序和版本即可。`;
    // Claim BEFORE dispatch. Failure/unknown never causes an automatic resend.
    write("skill-dispatched.json", { conversationId: preparation.conversationId, startedAt: new Date().toISOString(), skillName: "seedance-20", repeatAllowed: false,
      requestedUpload: false, requestedGeneration: false });
    const started = await page.evaluate(async ({ id, root, text }) => {
      const app = window.xinying;
      const current = await app.ai.conversation(id);
      if (current.messages.length || !current.conversation.workspace?.cloudAnalysis) throw Error("Acceptance conversation changed");
      const paths = ["01-gray-scene.png", "02-original-adult.png"].map(name => `${root}\\${name}`);
      const attached = await app.ai.addAttachments(id, paths);
      await app.ai.send({ conversationId: id, text, attachmentIds: attached.draftAttachments.map(item => item.id), skillName: "seedance-20" });
      return { conversationId: id, attachments: attached.draftAttachments.map(item => ({ id: item.id, name: item.name })), turnStarted: true, generationRequested: false };
    }, { id: preparation.conversationId, root: preparation.workspace, text });
    write("skill-started.json", started);
    console.log(JSON.stringify(started));
  }
  if (mode === "observe") {
    const preparation = read(path.join(output, "preparation.json"));
    const observation = await page.evaluate(async id => {
      const app = window.xinying, detail = await app.ai.conversation(id), audit = await app.ai.fileAudit(id);
      const plan = detail.generationPlan, submission = await app.ai.generationSubmission(id);
      return { conversationId: id, messages: detail.messages.map(m => ({ role: m.role, status: m.status, text: m.text })), executions: detail.executions,
        plan: plan ? { id: plan.id, revision: plan.revision, target: plan.target, manifest: plan.manifest, materialLabels: plan.materialLabels, authorizationCount: plan.authorizationCount } : null,
        submission, fileAudit: audit,
        diagnostics: submission ? await Promise.all(submission.generationJobIds.map(job => app.jobs.diagnostics(job))) : [],
        nativeSubmissionState: window.__pureMcpLiveAiSubmission ?? null,
        actualWorkspace: detail.conversation.workspace, nativePermissionState: window.__pureMcpLiveAiGrant?.status ?? "not-observed" };
    }, preparation.conversationId);
    write(`observation-${Date.now()}.json`, observation);
    console.log(JSON.stringify(observation));
  }
  if (mode === "review-plan" || mode === "submit-plan") {
    const preparation = read(path.join(output, "preparation.json"));
    const detail = await page.evaluate(id => window.xinying.ai.conversation(id), preparation.conversationId);
    assert.equal(detail.messages.at(-1)?.role, "assistant");
    assert.equal(detail.messages.at(-1)?.status, "completed", "Original AI turn has not completed; do not resend");
    assert.equal(detail.executions.at(-1)?.status, "completed");
    assert.equal(detail.generationSubmission ?? null, null, "Original submission exists; observe it, never submit again");
    assert.deepEqual(detail.conversation.workspace, { root: preparation.workspace, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    const plan = detail.generationPlan;
    assert.ok(plan && plan.revision === 1);
    assert.equal(plan.target.localProjectId, preparation.localProjectId);
    assert.equal(plan.target.remoteProjectId, preparation.expected.remoteProjectId);
    assert.equal(plan.target.sessionId, preparation.expected.sessionId);
    assert.equal(plan.manifest.projectId, preparation.localProjectId);
    assert.equal(plan.manifest.count, 1);
    assert.equal(plan.manifest.replaceMaterials, true);
    assert.equal(plan.authorizationCount, 0);
    assert.deepEqual(plan.materialLabels, ["@图1", "@图2"]);
    assert.match(plan.manifest.prompt, /@图片1/);
    assert.match(plan.manifest.prompt, /@图片2/);
    const names = ["01-gray-scene.png", "02-original-adult.png"], roles = ["scene", "character"];
    // The existing director parser always materializes this false default;
    // image auto-audit remains enabled separately in the frozen settings.
    const expectedMaterials = names.map((name, index) => ({ kind: "file", path: fs.realpathSync.native(path.join(preparation.workspace, name)), role: roles[index], authorizeAsPortrait: false }));
    assert.deepEqual(plan.manifest.materials, expectedMaterials, "Original source order or role changed; stop before native fee request");
    const expectedSettings = { modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "9:16", duration: 4,
      resolution: "480p", audioEnabled: false, videoFormat: "mp4", networkEnabled: false, autoPortraitAudit: true,
      promptOptimizer: false, draftMode: false, smartBalance: true, inspiration: {} };
    for (const [key, value] of Object.entries(expectedSettings)) assert.deepEqual(plan.manifest.settings[key], value, `Test setting ${key} changed`);
    const review = { checkedAt: new Date().toISOString(), conversationId: preparation.conversationId, plan,
      actualAiExecution: detail.executions.at(-1), sourceHashes: expectedMaterials.map(item => ({ name: path.basename(item.path),
        sha256: createHash("sha256").update(fs.readFileSync(item.path)).digest("hex") })),
      requestedUpload: false, requestedGeneration: false, originalOrderAndSettingsVerified: true };
    write(`plan-review-${Date.now()}.json`, review);
    console.log(JSON.stringify({ planId: plan.id, revision: plan.revision, originalOrderAndSettingsVerified: true, prompt: plan.manifest.prompt }));
    if (mode === "submit-plan") {
      // Claim BEFORE public IPC dispatch. A cancel, failure or unknown response
      // never authorizes another attempt. This only OPENS real native consent.
      write("plan-submit-intent.json", { conversationId: preparation.conversationId, planId: plan.id, revision: plan.revision,
        startedAt: new Date().toISOString(), repeatAllowed: false, nativeApprovalRequired: true });
      const started = await page.evaluate(async ({ id, revision, manifest }) => {
        const app = window.xinying, current = await app.ai.conversation(id);
        if (current.messages.at(-1)?.status !== "completed" || current.generationSubmission || current.generationPlan?.revision !== revision
          || JSON.stringify(current.generationPlan.manifest) !== manifest || window.__pureMcpLiveAiSubmission) throw Error("Acceptance plan changed; no request made");
        window.__pureMcpLiveAiSubmission = { status: "awaiting-native-confirmation", revision };
        void app.ai.submitGenerationPlan(id, revision, true)
          .then(value => { window.__pureMcpLiveAiSubmission = { status: "started", revision, submissionId: value.id }; })
          .catch(() => { window.__pureMcpLiveAiSubmission = { status: "not-started-or-unknown", revision }; });
        return { conversationId: id, revision, nativeGenerationConfirmationRequested: true, grantedByAgent: false };
      }, { id: preparation.conversationId, revision: plan.revision, manifest: JSON.stringify(plan.manifest) });
      write("plan-submit-native-requested.json", started);
      console.log(JSON.stringify(started));
    }
  }
  if (mode === "accepted-evidence") {
    // Purely local public IPC. Never query the official task or repeat a
    // submission to make an acceptance report appear complete.
    const preparation = read(path.join(acceptedSource, "preparation.json"));
    const intent = read(path.join(acceptedSource, "plan-submit-intent.json"));
    assert.equal(intent.conversationId, preparation.conversationId);
    assert.equal(intent.repeatAllowed, false);
    const sources = ["01-gray-scene.png", "02-original-adult.png"].map((name, index) => ({ name,
      role: ["scene", "character"][index], sha256: createHash("sha256").update(fs.readFileSync(path.join(preparation.workspace, name))).digest("hex") }));
    const evidence = await page.evaluate(async ({ preparation, intent, sources }) => {
      const app = window.xinying, detail = await app.ai.conversation(preparation.conversationId);
      const plan = detail.generationPlan, submission = await app.ai.generationSubmission(preparation.conversationId);
      const require = (condition, reason) => { if (!condition) throw Error(reason); };
      require(plan?.id === intent.planId && plan.revision === intent.revision, "Original approved plan changed");
      require(submission?.status === "submitted" && submission.successBoundary === "heart-generating"
        && submission.planId === plan.id && submission.planRevision === plan.revision && submission.count === 1
        && submission.generationJobIds.length === 1 && submission.authorizationJobIds.length === 0, "Original plan has no unique accepted submission");
      const job = await app.jobs.status(submission.generationJobIds[0]), p = job.parameters;
      const attempt = p.officialAttempt, receipt = p.officialReceipt, body = attempt?.body;
      require(job.projectId === preparation.localProjectId && attempt?.state === "accepted" && Number.isSafeInteger(receipt?.taskId)
        && job.platformTaskId === `official:${receipt.taskId}` && p.executionEngine === "official-mcp", "Official accepted identity is incomplete");
      require(attempt.projectId === preparation.expected.remoteProjectId && attempt.sessionId === preparation.expected.sessionId
        && receipt.projectId === attempt.projectId && receipt.conversationScope === "pro-local"
        && receipt.contextSessionId === attempt.sessionId && receipt.sessionId === undefined, "Accepted target differs from original target");
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({
        project: attempt.projectId, session: attempt.sessionId, body,
      }))))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      require(digest === attempt.requestDigest, "Persisted paid request digest differs");
      const order = p.materialOrder, history = attempt.historyMaterials;
      require(Array.isArray(order) && order.length === 2 && job.references.length === 2 && history?.length === 2
        && body.image?.length === 2 && !body.video?.length && !body.audio?.length, "Approved material count changed");
      for (let i = 0; i < 2; i++) {
        const reference = job.references.find(item => `reference:${item.id}` === order[i]);
        require(reference?.sha256 === sources[i].sha256 && reference.role === sources[i].role
          && history[i].key === order[i] && history[i].slot === "image" && history[i].materialId === body.image[i].material_id,
        "Source bytes, role or official reference order changed");
      }
      require(job.promptSnapshot === plan.manifest.prompt && body.prompt === job.promptSnapshot, "Prompt references differ from approved plan");
      for (const [key, value] of Object.entries(plan.manifest.settings)) require(JSON.stringify(p[key]) === JSON.stringify(value), `Snapshot setting ${key} differs`);
      require(body.auto_portrait_audit === true && !job.authorizationJobIds?.length, "Automatic image review was not retained");
      const diagnostics = await app.jobs.diagnostics(job.id);
      require(diagnostics.submission.state === "accepted" && diagnostics.snapshot.snapshotRequestMatch === true
        && diagnostics.submission.automaticResubmitAllowed === false, "Accepted diagnostic invariants failed");
      const otherJobs = (await app.jobs.list()).filter(item => item.projectId === preparation.localProjectId);
      require(otherJobs.length === 1 && otherJobs[0].id === job.id, "Acceptance draft has extra jobs");
      return { ok: true, conversationId: preparation.conversationId, planId: plan.id, revision: plan.revision,
        submissionId: submission.id, localJobId: job.id, officialTaskId: receipt.taskId,
        sourceHashes: sources, finalOrderedMaterialIds: body.image.map(item => item.material_id),
        exactOriginalTarget: true, conversationAssociation: "pro-local", websiteConversationCardVerified: false,
        sourceBytesAndRolesAndOrderVerified: true, approvedSettingsPreserved: true,
        promptReferencesVerified: true, requestDigestVerified: true, explicitAutomaticImageReview: true,
        singleAcceptedJobInTestDraft: true, successBoundary: submission.successBoundary, clientTimings: diagnostics.clientTimings,
        aiExecution: { id: detail.executions.at(-1).id, model: detail.executions.at(-1).model, elapsedMs: detail.executions.at(-1).elapsedMs },
        localPublicIpcOnly: true, observerCreatedTasks: 0, remoteResultQueried: false, renderedResultVerified: false,
        restarted: false, published: false };
    }, { preparation, intent, sources });
    if (previousAcceptance) {
      for (const key of ["conversationId", "planId", "revision", "submissionId", "localJobId", "officialTaskId", "sourceHashes",
        "finalOrderedMaterialIds", "conversationAssociation", "successBoundary", "aiExecution"]) {
        assert.deepEqual(evidence[key], previousAcceptance[key], `Retained accepted evidence changed: ${key}`);
      }
    }
    const report = { ...evidence, restarted: Boolean(previousAcceptance),
      ...(previousAcceptance ? { retainedAcceptedTaskVerified: true, previousEvidenceDirectory: acceptedSource,
        newGenerationRequested: false, currentPackageDirectory: directory } : {}) };
    write(`accepted-evidence-${Date.now()}.json`, report);
    console.log(JSON.stringify(report));
  }
  if (mode === "skill-text") {
    assert.equal(result.status.modelVerified, true);
    write("skill-text-intent.json", { startedAt: new Date().toISOString(), repeatAllowed: false, source: "Pro-own-configured-api",
      skill: "seedance-20", localFilesRequested: false, uploadRequested: false, generationRequested: false });
    const detail = await page.evaluate(() => window.xinying.ai.createConversation());
    const id = detail.conversation.id;
    write("skill-text-conversation.json", { conversationId: id });
    const started = await page.evaluate(async id => {
      const app = window.xinying;
      await app.ai.updateConversation(id, { title: "完整 Seedance20 独立创作验收（不生成）", skillName: "seedance-20" });
      await app.ai.send({ conversationId: id, skillName: "seedance-20", text: "用完整 Seedance20 技能写一个简短、可直接使用的英文视频提示词。请实际使用 [skill:seedance-prompt-short] 子技能，不只说技能名。Brief is fully decided: one standalone 4-second shot, 16:9, an original plain blue ceramic ball rolls slowly across a light gray tabletop and settles into a shallow circular groove; one slow lateral camera track, soft window light from the left, a quiet rolling sound ending with a soft ceramic click. Keep the ball round with no deformation, no people, text or logos. Use 60–90 English words. This is a prompt-writing-only test: do not query platform capabilities, access workspace files, run scripts, make a generation plan, upload, or submit any generation. Do not ask questions or claim rendered video exists. Read only the selected Skill package resources as needed. Return just the finished prompt." });
      return { conversationId: id, turnStarted: true, localFilesRequested: false, generationRequested: false };
    }, id);
    write("skill-text-started.json", started);
    console.log(JSON.stringify(started));
  }
  if (mode === "observe-text") {
    const { conversationId } = read(path.join(output, "skill-text-conversation.json"));
    const observation = await page.evaluate(async id => {
      const detail = await window.xinying.ai.conversation(id);
      if (detail.conversation.workspace || detail.conversation.projectId || detail.generationPlan || detail.generationSubmission) throw Error("Text-only acceptance scope changed");
      return { conversationId: id, messages: detail.messages.map(m => ({ role: m.role, status: m.status, text: m.text })), executions: detail.executions,
        fileAudit: await window.xinying.ai.fileAudit(id), noWorkspaceGrant: true, noBoundProject: true, noPlanOrSubmission: true };
    }, conversationId);
    write(`text-observation-${Date.now()}.json`, observation);
    console.log(JSON.stringify(observation));
  }
} finally { await browser.close(); }
