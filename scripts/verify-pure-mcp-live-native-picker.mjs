import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { assertPreviewSwitchIdle } from "./lib/preview-switch-readiness.mjs";

// One independent, authorized live acceptance. Public IPC only; native file
// dialogs must be completed through actual Windows UI, never a dialog fixture.
// No lifecycle action, credential access, remote context switch, website access
// or automatic replay. This verifies the manual engine, not the external MCP UI.
assert.equal(process.platform, "win32");
assert.equal(process.argv.length, 5);
const phase = process.argv[3];
assert.ok(["prepare", "pick", "pick-visible", "pick-keyboard", "inspect", "replace", "submit", "observe"].includes(phase));
assert.equal(process.argv[4], "--confirm-independent-test");
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.equal(path.basename(directory), "win-unpacked");
assert.equal(path.basename(path.dirname(directory)), "pure-mcp-preview-20261203-plan-drag-final");
const layout = packagedLayout(directory); assert.equal(layout.localPreview, true); assert.equal(layout.metadata.version, "1.0.0");
const output = path.join(repo, "test-results/pure-mcp-live-native-picker-20261203-02");
const read = file => {
  const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink());
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
const load = name => read(path.join(output, name));
const write = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2), { flag: "wx" });
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const objectSha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const expected = { project: "eca5efb3719144159a1ac9baef612913", session: "cdd0879e-5a3e-4098-8bae-63d7b3ecd234" };
if (phase === "prepare") fs.mkdirSync(output); // Exclusive attempt, including failures.
else assert.ok(fs.lstatSync(output).isDirectory() && !fs.lstatSync(output).isSymbolicLink());
const marker = `${phase}-started.json`;
if (!["observe", "inspect"].includes(phase)) write(marker, { at: new Date().toISOString(), phase, noAutomaticReplay: true });
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpointFile = path.join(profile, "data/preview-browser.json"), endpoint = read(endpointFile);
assert.ok(Number.isSafeInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try { const url = new URL(page.url()); if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url); return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1); const page = pages[0];
  const scope = async () => {
    assert.deepEqual(read(endpointFile), endpoint);
    const value = await page.evaluate(async () => {
      const official = await window.xinying.officialMcp.status(), ai = await window.xinying.ai.status();
      return { connected: official.connected, enabled: official.enabled, runtimeAvailable: official.runtimeAvailable,
        busy: official.busy, project: official.remoteProjectId, session: official.sessionId,
        aiRunning: ai.running, ...(typeof ai.operationInProgress === "boolean" ? { aiOperationInProgress: ai.operationInProgress } : {}) };
    });
    assert.ok(value.connected && value.enabled && value.runtimeAvailable);
    assert.equal(value.project, expected.project); assert.equal(value.session, expected.session);
    // `running` denotes a resident engine process, not an active AI turn.
    if (!["observe", "inspect"].includes(phase)) assertPreviewSwitchIdle(value);
    assert.ok(!browser.contexts().flatMap(context => context.pages()).some(value => /^https?:/.test(value.url())));
    return value;
  };
  const state = await scope(); if (phase !== "observe") assert.equal(state.busy, false);
  const previous = await page.evaluate(async () => ({ drafts: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list() }));
  if (phase !== "observe") assert.ok(!previous.jobs.some(value => ["queued", "submitting"].includes(value.status)), "Existing task is active; do not interrupt it");
  if (phase === "prepare") {
    const baseline = read(path.join(repo, "test-results/pure-mcp-app-live-20261202-order-batch/.xinying-run.json"));
    const edited = read(path.join(repo, "test-results/pure-mcp-app-live-20261202-history-replace/edited-project.json"));
    const settings = { ...baseline.settings, networkEnabled: false, smartBalance: true, autoPortraitAudit: true };
    assert.equal(settings.modelName, "Seedance 2.5 全能参考"); assert.equal(settings.mode, "reference-to-video");
    assert.equal(settings.duration, 4); assert.equal(settings.resolution, "480p"); assert.equal(settings.draftMode, false);
    const template = previous.drafts.find(value => {
      try { const url = new URL(value.platformUrl); return url.searchParams.get("projectId") === expected.project && url.searchParams.get("sessionId") === expected.session; }
      catch { return false; }
    }); assert.ok(template);
    const sources = [...baseline.materials.map(value => value.path), path.join(repo, "test-results/pure-mcp-app-live-20261202-history-replace/01-blue-marker-replacement.png")];
    const files = ["90-scene.png", "10-adult.png", "50-red-marker.png", "01-blue-replacement.png"].map((name, index) => {
      assert.ok(fs.lstatSync(sources[index]).isFile() && !fs.lstatSync(sources[index]).isSymbolicLink());
      const file = path.join(output, name); fs.copyFileSync(sources[index], file, fs.constants.COPYFILE_EXCL);
      assert.equal(sha(file), sha(sources[index])); return { file, sha256: sha(file) };
    });
    const draft = await page.evaluate(input => window.xinying.projects.create(input), { ...settings,
      name: "纯MCP原生文件选择器验收 20261203", prompt: edited.project.prompt,
      platformUrl: template.platformUrl, platformProjectId: template.platformProjectId, platformWorkspaceId: template.platformWorkspaceId });
    write("intent.json", { at: new Date().toISOString(), requestId: randomUUID(), draftId: draft.id, expected, settings,
      prompt: edited.project.prompt, files, maxNewPaidTasks: 1, independentScenario: true, repeatAllowed: false,
      originalDrafts: previous.drafts.map(value => ({ id: value.id, sha256: objectSha(value) })),
      originalJobs: previous.jobs.map(value => ({ id: value.id, platformTaskId: value.platformTaskId })),
      package: { directory, executableSha256: sha(layout.executable), asarSha256: sha(layout.archive) } });
    console.log(JSON.stringify({ ok: true, phase, output, localDraftId: draft.id, nativeFilePaths: files.map(value => value.file) }));
  } else {
    const intent = load("intent.json"); assert.equal(intent.repeatAllowed, false);
    assert.equal(intent.package.directory, directory); assert.equal(intent.package.asarSha256, sha(layout.archive));
    const draftId = intent.draftId;
    for (const saved of intent.originalDrafts) assert.equal(objectSha(previous.drafts.find(value => value.id === saved.id)), saved.sha256, "An original draft changed; stop");
    for (const saved of intent.originalJobs) assert.equal(previous.jobs.find(value => value.id === saved.id)?.platformTaskId, saved.platformTaskId);
    if (phase === "inspect") {
      const references = await page.evaluate(id => window.xinying.references.list(id), draftId);
      const jobs = previous.jobs.filter(value => value.projectId === draftId);
      const report = { at: new Date().toISOString(), readOnly: true, draftId, referenceCount: references.length,
        generationJobCount: jobs.length, dispatchIntentExists: fs.existsSync(path.join(output, "dispatch.json")),
        originalDraftsUnchanged: true, originalJobIdentitiesUnchanged: true, noRemoteBusinessCalls: true,
        nativeDialogOutcomeVerified: false, nativePickerTestPassed: false, noAutomaticRetry: true };
      write(`inspection-${Date.now()}.json`, report); console.log(JSON.stringify(report));
    } else if (["pick", "pick-visible", "pick-keyboard"].includes(phase)) {
      if (phase === "pick-visible" || phase === "pick-keyboard") {
        // One explicit recovery after a known cancelled zero-file dialog; not
        // a replay of any upload or generation. Refuse unknown prior outcomes.
        assert.equal(fs.existsSync(path.join(output, "native-add-result.json")), false);
        const failures = fs.readdirSync(output).filter(name => /^failure-pick-\d+\.json$/.test(name));
        assert.equal(failures.length, 1);
        assert.match(load(failures[0]).error, /Native selection cancelled or wrong file count/);
        if (phase === "pick-keyboard") {
          const visibleFailures = fs.readdirSync(output).filter(name => /^failure-pick-visible-\d+\.json$/.test(name));
          assert.equal(visibleFailures.length, 1);
          assert.match(load(visibleFailures[0]).error, /Native selection cancelled or wrong file count/);
          // Final bounded attempt uses the real dialog's keyboard access key,
          // after two known zero-file cancellations. No paid request replay.
        }
      }
      assert.equal((await page.evaluate(id => window.xinying.references.list(id), draftId)).length, 0);
      console.log(JSON.stringify({ stage: "native-add-dialog-requested", draftId }));
      const picked = await page.evaluate(id => window.xinying.references.pickAndAdd(id, false), draftId);
      assert.equal(picked.length, 3, "Native selection cancelled or wrong file count; no retry");
      assert.deepEqual(picked.map(value => value.sha256).sort(), intent.files.slice(0, 3).map(value => value.sha256).sort());
      const ordered = [intent.files[2], intent.files[1], intent.files[0]].map(file => picked.find(value => value.sha256 === file.sha256));
      await page.evaluate(async ({ id, order }) => {
        await window.xinying.references.reorder(id, order.map(value => value.id));
        for (const [index, item] of order.entries()) await window.xinying.references.updateRole(item.id, ["product", "character", "scene"][index]);
      }, { id: draftId, order: ordered });
      const result = await page.evaluate(id => window.xinying.references.list(id), draftId);
      assert.deepEqual(result.map(value => value.sha256), ordered.map(value => value.sha256));
      write("native-add-result.json", { at: new Date().toISOString(), references: result, realNativeDialog: true, dialogMocked: false, reorderedThroughPublicIpc: true });
      console.log(JSON.stringify({ ok: true, phase, referenceCount: result.length }));
    } else if (phase === "replace") {
      const before = load("native-add-result.json").references;
      assert.deepEqual(await page.evaluate(id => window.xinying.references.list(id), draftId), before);
      console.log(JSON.stringify({ stage: "native-replacement-dialog-requested", referenceId: before[0].id }));
      await page.evaluate(id => window.xinying.references.replace(id), before[0].id);
      const after = await page.evaluate(id => window.xinying.references.list(id), draftId);
      assert.deepEqual(after.map(value => value.id), before.map(value => value.id));
      assert.deepEqual(after.map(value => value.sha256), [intent.files[3].sha256, intent.files[1].sha256, intent.files[0].sha256]);
      assert.deepEqual(after.map(value => value.role), ["product", "character", "scene"]);
      write("native-replace-result.json", { at: new Date().toISOString(), references: after, realNativeDialog: true, dialogMocked: false, originalIdsAndPositionsRetained: true });
      console.log(JSON.stringify({ ok: true, phase, referenceCount: after.length }));
    } else {
      const refs = load("native-replace-result.json").references;
      assert.deepEqual(await page.evaluate(id => window.xinying.references.list(id), draftId), refs);
      let request;
      if (phase === "submit") {
        assert.equal(previous.jobs.some(value => value.projectId === draftId), false);
        const preview = await page.evaluate(id => window.xinying.jobs.preview(id), draftId);
        assert.equal(preview.ready, true); assert.match(preview.snapshotDigest, /^[a-f0-9]{64}$/);
        assert.equal(preview.project.prompt, intent.prompt);
        for (const [key, value] of Object.entries(intent.settings)) assert.deepEqual(preview.project[key], value);
        assert.deepEqual(preview.references.map(value => value.sha256), refs.map(value => value.sha256));
        request = { requestId: intent.requestId, snapshotDigest: preview.snapshotDigest };
        write("dispatch.json", { at: new Date().toISOString(), request, previewDigest: preview.snapshotDigest, onlyOneSubmitAllowed: true });
        const job = await page.evaluate(({ id, request }) => window.xinying.jobs.submit(id, 1, request), { id: draftId, request });
        write("queued.json", { localJobId: job.id }); console.log(JSON.stringify({ stage: "one-public-manual-submit", localJobId: job.id }));
      } else request = load("dispatch.json").request;
      const deadline = Date.now() + 180000; let job;
      while (true) {
        const all = await page.evaluate(() => window.xinying.jobs.list());
        const jobs = all.filter(value => value.projectId === draftId); assert.ok(jobs.length <= 1);
        job = jobs[0];
        if (job?.parameters.officialAttempt?.state === "accepted" || job && ["needs-human", "needs-login", "failed", "cancelled"].includes(job.status)) break;
        if (Date.now() >= deadline) throw Error("Original submission observation timed out; observe only, never resubmit");
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      const report = await page.evaluate(async ({ id, request, draftId }) => ({ job: await window.xinying.jobs.status(id),
        diagnostics: await window.xinying.jobs.diagnostics(id), submission: await window.xinying.jobs.submission(draftId, 1, request) }), { id: job.id, request, draftId });
      assert.equal(report.job.parameters.officialAttempt.state, "accepted");
      assert.equal(report.diagnostics.submission.state, "accepted");
      assert.equal(report.diagnostics.snapshot.snapshotRequestMatch, true);
      const attempt = report.job.parameters.officialAttempt, receipt = report.job.parameters.officialReceipt;
      assert.equal(attempt.body.prompt, intent.prompt); assert.equal(attempt.body.auto_portrait_audit, true);
      assert.equal(attempt.body.image.length, 3); assert.ok(receipt.taskId);
      assert.deepEqual(report.job.references.map(value => value.sha256), refs.map(value => value.sha256));
      assert.match(attempt.requestDigest, /^[a-f0-9]{64}$/);
      const digest = createHash("sha256").update(JSON.stringify({ project: attempt.projectId, session: attempt.sessionId, body: attempt.body })).digest("hex");
      assert.equal(digest, attempt.requestDigest);
      const history = attempt.historyMaterials;
      assert.ok(Array.isArray(history) && history.length === 3);
      for (const [index, ref] of refs.entries()) {
        assert.equal(history[index].key, `reference:${ref.id}`);
        assert.equal(history[index].slot, "image");
        assert.equal(history[index].materialId, attempt.body.image[index].material_id);
      }
      await scope();
      const evidence = { ok: true, observedAt: new Date().toISOString(), localDraftId: draftId, localJobId: job.id,
        officialTaskId: receipt.taskId, package: intent.package, ownAppOAuthAndRuntime: true,
        realNativeAddDialog: true, realNativeReplacementDialog: true, dialogMocked: false,
        orderingViaPublicIpcNotPointerGesture: true, submissionViaPublicIpcNotFinancialUi: true,
        orderedSourceHashes: refs.map(value => value.sha256), orderedMaterialIds: attempt.body.image.map(value => value.material_id),
        immutableSnapshotVerified: true, requestDigestVerified: true, explicitAutoPortraitAudit: true,
        targetVerification: receipt.targetVerification, clientTimings: report.diagnostics.clientTimings,
        originalTargetUnchanged: true, stoppedAtAcceptedReceipt: true, newPaidTasks: 1,
        appRestarted: false, latestModelQueuePackage: false, allGuiActionsVerified: false, macVerified: false, published: false };
      write(`accepted-${Date.now()}.json`, evidence); console.log(JSON.stringify(evidence));
    }
    await scope();
  }
} catch (error) {
  write(`failure-${phase}-${Date.now()}.json`, { at: new Date().toISOString(), phase, error: String(error), repeatAllowed: false });
  throw error;
} finally { await browser.close(); }
