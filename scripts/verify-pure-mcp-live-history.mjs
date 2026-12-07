import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// One authorized, non-replayable re-edit acceptance, confined to a known
// acceptance draft. Uses public App history/update/preview/manual-submit IPC;
// local file import uses that package's isolated CLI. No credential access,
// browser/host identity, context mutation, UI gesture or lifecycle control.
assert.equal(process.platform, "win32");
assert.equal(process.argv.length, 5);
assert.ok(["--confirm", "--observe-existing"].includes(process.argv[4]));
const observeOnly = process.argv[4] === "--observe-existing";
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directories = process.argv.slice(2, 4).map(value => fs.realpathSync.native(path.resolve(value)));
for (const directory of directories) {
  assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
  assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
  assert.equal(path.basename(directory), "win-unpacked");
}
const [runningDirectory, clientDirectory] = directories;
const running = packagedLayout(runningDirectory), client = packagedLayout(clientDirectory);
assert.equal(running.localPreview && client.localPreview, true);
const draftId = "94ca13e1-dbe9-4421-be0d-54f0c58e876a";
const expected = { project: "eca5efb3719144159a1ac9baef612913", session: "cdd0879e-5a3e-4098-8bae-63d7b3ecd234" };
const previousDirectory = path.join(repo, "test-results/pure-mcp-app-live-20261202-order-batch");
const baseline = JSON.parse(fs.readFileSync(path.join(previousDirectory, ".xinying-run.json"), "utf8"));
assert.equal(baseline.projectId, draftId);
const oldHashes = baseline.materials.map(item => createHash("sha256").update(fs.readFileSync(item.path)).digest("hex"));
assert.equal(oldHashes.length, 3);
const output = path.join(repo, "test-results/pure-mcp-app-live-20261202-history-replace");
if (!observeOnly) fs.mkdirSync(output); // Existing directory forbids replay, including failures.
const write = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2), { flag: "wx" });
const requestId = "pure-mcp-app-own-history-replace-20261202-01";
if (!observeOnly) write("intent.json", { requestId, localDraftId: draftId, expected, paidCreatesAllowed: 1, repeatAllowed: false,
  originalTaskIds: [2258535, 2258539], finalOrder: ["new-blue-marker", "original-portrait", "original-scene"] });
else {
  assert.equal(JSON.parse(fs.readFileSync(path.join(output, "intent.json"), "utf8")).requestId, requestId);
  assert.equal(fs.existsSync(path.join(output, "report.json")), false, "Already verified; no further action");
}
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
const ordinaryJson = file => {
  const stat = fs.lstatSync(file); assert.equal(stat.isFile() && !stat.isSymbolicLink(), true);
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
assert.deepEqual(ordinaryJson(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const receiptFile = path.join(profile, "data/preview-browser.json"), endpoint = ordinaryJson(receiptFile);
assert.ok(Number.isInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
let dispatched = false, localJobId;
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try {
      const url = new URL(page.url());
      if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url);
      return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === runningDirectory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1);
  const page = pages[0];
  const assertScope = async () => {
    assert.deepEqual(ordinaryJson(receiptFile), endpoint);
    const status = await page.evaluate(() => window.xinying.officialMcp.status());
    assert.equal(status.connected && status.enabled && status.runtimeAvailable, true);
    assert.equal(status.remoteProjectId, expected.project); assert.equal(status.sessionId, expected.session);
    assert.equal(browser.contexts().flatMap(context => context.pages()).some(value => /^https?:/.test(value.url())), false);
    return status;
  };
  const finishExisting = async ({ replacementHash, prompt, order, startedAt }) => {
    // Observe the same persisted job. Do not use an async waitForFunction
    // predicate (its Promise can be treated as truthy by browser polling).
    const deadline = Date.now() + 180000;
    let job;
    while (true) {
      job = await page.evaluate(id => window.xinying.jobs.status(id), localJobId);
      if (job.parameters.officialAttempt?.state === "accepted" && Number.isSafeInteger(job.parameters.officialReceipt?.taskId)
        || ["failed", "needs-human", "needs-login", "cancelled"].includes(job.status)) break;
      if (Date.now() >= deadline) throw Error("Original job observation timed out; do not replay submission");
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    const diagnostics = await page.evaluate(id => window.xinying.jobs.diagnostics(id), localJobId);
    write(`diagnostics-observation-${Date.now()}.json`, diagnostics);
    const attempt = job.parameters.officialAttempt, receipt = job.parameters.officialReceipt;
    assert.equal(diagnostics.submission.state, "accepted"); assert.equal(diagnostics.snapshot.snapshotRequestMatch, true);
    assert.equal(attempt.state, "accepted"); assert.ok(receipt.taskId);
    assert.equal(attempt.body.prompt, prompt); assert.equal(attempt.body.auto_portrait_audit, true);
    assert.equal(attempt.body.image.length, 3);
    assert.equal(attempt.body.image[1].material_id, 2088209); assert.equal(attempt.body.image[2].material_id, 2088240);
    assert.ok(Number.isSafeInteger(attempt.body.image[0].material_id));
    assert.equal([2088240, 2088209, 2088247].includes(attempt.body.image[0].material_id), false);
    assert.equal(job.references.length, 1); assert.equal(job.references[0].sha256, replacementHash);
    assert.deepEqual(job.parameters.conversationHistorySource.materialOrder, order);
    await assertScope();
    const currentJobs = await page.evaluate(() => window.xinying.jobs.list());
    const previousIds = ["d1d872cf-4941-42f0-bf87-355323cb939d", "a4183741-dac6-4f92-bc07-5216c0e1279d"];
    assert.deepEqual(currentJobs.filter(item => item.projectId === draftId && !previousIds.includes(item.id)).map(item => item.id), [localJobId]);
    const report = { ok: true, requestId, localJobId, officialTaskId: receipt.taskId, elapsedToObservationMs: Date.now() - startedAt,
      originalScopeUnchanged: true, ownAppOAuthAndRuntime: true, actualPublicHistoryEditAndManualSubmitIpc: true,
      actualGuiGesture: false, newPaidCreates: 1, observerCreatedTasks: 0, reusedCloudMaterialIds: [2088209, 2088240],
      replacedMaterialId: 2088247, finalImageIds: attempt.body.image.map(item => item.material_id),
      explicitAutomaticImageAudit: true, immutableSnapshotMatchesRequest: true, clientTimings: diagnostics.clientTimings,
      stoppedAtAcceptedReceipt: true, renderedResultVerified: false, appRestarted: false, published: false };
    write("report.json", report); console.log(JSON.stringify({ ...report, output }));
  };
  if (observeOnly) {
    localJobId = ordinaryJson(path.join(output, "queued.json")).localJobId;
    assert.match(localJobId, /^[a-f0-9-]{36}$/);
    const edited = ordinaryJson(path.join(output, "edited-project.json")), dispatch = ordinaryJson(path.join(output, "dispatch.json"));
    await assertScope();
    await finishExisting({ replacementHash: edited.replacementHash, prompt: edited.project.prompt,
      order: edited.project.historySource.materialOrder, startedAt: Date.parse(dispatch.at) });
  } else {
  assert.equal((await assertScope()).busy, false);
  const original = await page.evaluate(async id => ({ draft: (await window.xinying.projects.list()).find(item => item.id === id),
    references: await window.xinying.references.list(id), jobs: await window.xinying.jobs.list() }), draftId);
  assert.ok(original.draft); assert.equal(original.draft.prompt, baseline.prompt);
  assert.equal(original.draft.historySource ?? null, null);
  for (const [key, value] of Object.entries(baseline.settings)) assert.deepEqual(original.draft[key], value, `Original ${key} changed`);
  assert.deepEqual(original.references.map(item => item.sha256), oldHashes);
  assert.deepEqual(original.draft.materialOrder, original.references.map(item => `reference:${item.id}`));
  assert.deepEqual(original.jobs.filter(item => item.projectId === draftId).map(item => item.platformTaskId).sort(), ["official:2258535", "official:2258539"]);
  assert.equal(original.jobs.some(item => ["queued", "submitting"].includes(item.status)), false);
  write("original-project.json", { project: original.draft, references: original.references });
  const history = await page.evaluate(({ id, session }) => window.xinying.platformProjects.history(id, session), { id: draftId, session: expected.session });
  const entry = history.entries.find(item => item.officialTaskId === 2258539 && item.source.localJobId === "a4183741-dac6-4f92-bc07-5216c0e1279d");
  assert.ok(entry); assert.equal(entry.editUnavailableReason, "");
  assert.match(entry.source.bindingId, /^[a-f0-9]{64}$/);
  assert.deepEqual(entry.source.materials.map(item => item.officialMaterialId), [2088240, 2088209, 2088247]);
  assert.deepEqual(await page.evaluate(async id => (await window.xinying.projects.list()).find(item => item.id === id), draftId), original.draft);
  assert.equal((await assertScope()).busy, false);
  const replacement = path.join(output, "01-blue-marker-replacement.png");
  await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#e2e8f0"/><circle cx="360" cy="640" r="160" fill="#2563eb"/></svg>')).png().toFile(replacement);
  const replacementHash = createHash("sha256").update(fs.readFileSync(replacement)).digest("hex");
  const env = { ELECTRON_RUN_AS_NODE: "1", APPDATA: process.env.APPDATA, PATH: path.join(process.env.SystemRoot, "System32") };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const imported = await promisify(execFile)(client.executable, [path.join(client.archive, "dist-electron/cli/index.js"), "refs", "add", draftId, "--file", replacement],
    { cwd: clientDirectory, env, windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
  assert.equal(JSON.parse(imported.stdout).ok, true);
  const references = await page.evaluate(id => window.xinying.references.list(id), draftId);
  assert.equal(references.length, 4); assert.deepEqual(references.slice(0, 3), original.references);
  const added = references.find(item => item.sha256 === replacementHash); assert.ok(added);
  const prompt = "@图1只参考蓝色圆形道具；@图2只参考成年虚拟人物；@图3只参考场景。固定机位，人物站在简洁背景前轻轻点头，蓝色圆形道具在人物身旁，保持自然光照，不添加其他人物。";
  const order = [`reference:${added.id}`, "history:input:1", "history:input:0"];
  const edited = await page.evaluate(async ({ id, input }) => {
    await window.xinying.projects.update(id, input);
    return window.xinying.jobs.preview(id);
  }, { id: draftId, input: { ...entry.settings, prompt, historySource: { ...entry.source, materialOrder: order } } });
  assert.equal(edited.ready, true); assert.equal(edited.references.length, 1);
  assert.equal(edited.references[0].sha256, replacementHash);
  assert.deepEqual(edited.project.historySource.materialOrder, order);
  assert.deepEqual(edited.orderedLabels.map(item => item.split(" · ").at(-1)), [added.name, entry.source.materials[1].name, entry.source.materials[0].name]);
  for (const [key, value] of Object.entries(baseline.settings)) assert.deepEqual(edited.project[key], value);
  write("edited-project.json", { project: edited.project, orderedLabels: edited.orderedLabels, replacementHash });
  assert.equal((await assertScope()).busy, false);
  // Persist intent before ONE IPC call. A timeout is not permission to replay.
  assert.match(edited.snapshotDigest, /^[a-f0-9]{64}$/, "This paid probe requires the new keyed manual-submit package; do not use an old running package");
  const manualRequest = { requestId: randomUUID(), snapshotDigest: edited.snapshotDigest };
  const startedAt = Date.now();
  write("dispatch.json", { requestId, manualRequest, localDraftId: draftId, at: new Date(startedAt).toISOString(), repeatAllowed: false });
  dispatched = true;
  const queued = await page.evaluate(({ id, request }) => window.xinying.jobs.submit(id, 1, request), { id: draftId, request: manualRequest });
  assert.ok(queued.id); localJobId = queued.id;
  write("queued.json", { localJobId, batchId: queued.parameters.batchId });
  console.log(JSON.stringify({ stage: "one-manual-history-submit-queued", localJobId, requestId }));
  await finishExisting({ replacementHash, prompt, order, startedAt });
  }
} catch (error) {
  write(observeOnly ? `failure-observation-${Date.now()}.json` : "failure.json", { at: new Date().toISOString(), error: String(error), dispatched, localJobId: localJobId ?? null, repeatAllowed: false });
  throw error;
} finally { await browser.close(); }
