import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

// Explicit repair acceptance test only: one NEW synthetic adult portrait in
// Pro's unchanged bound scope. Never replays the user's unknown registration,
// uses another identity, generates media or reads credential/browser stores.
assert.equal(process.argv.length, 5);
assert.ok(["--confirm-new-synthetic-registration", "--continue-local-import-only"].includes(process.argv[4]));
const continueImportOnly = process.argv[4] === "--continue-local-import-only";
assert.equal(process.platform, "win32");
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const owned = value => {
  const directory = fs.realpathSync.native(path.resolve(value));
  assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
  assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
  assert.equal(path.basename(directory), "win-unpacked");
  const layout = packagedLayout(directory); assert.equal(layout.localPreview, true);
  return { directory, ...layout };
};
const running = owned(process.argv[2]), client = owned(process.argv[3]);
const output = path.join(repo, "test-results/live-portrait-registration-20261206-01");
if (!continueImportOnly) fs.mkdirSync(output); // A prior dispatch is never permission to replay.
else {
  assert.equal(fs.existsSync(path.join(output, "queued.json")), false);
  assert.equal(fs.existsSync(path.join(output, "dispatch-intent.json")), false);
}
const write = (name, data) => fs.writeFileSync(path.join(output, name), JSON.stringify(data, null, 2), { flag: "wx" });
const read = file => { const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink()); return JSON.parse(fs.readFileSync(file, "utf8")); };
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const receiptFile = path.join(profile, "data/preview-browser.json"), endpoint = read(receiptFile);
assert.ok(Number.isSafeInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try { const url = new URL(page.url()); if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url); return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === running.directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1); assert.deepEqual(read(receiptFile), endpoint);
  const page = pages[0];
  const originalId = "9b9adc6a-6556-487d-92fe-8caa95915fdf";
  const before = await page.evaluate(async originalId => {
    const status = await window.xinying.officialMcp.status(), job = await window.xinying.jobs.status(originalId);
    if (!status.connected || !status.enabled || !status.runtimeAvailable || status.busy) throw Error("Pro not idle and ready");
    const target = new URL(job.parameters.platformUrl);
    if (target.searchParams.get("projectId") !== status.remoteProjectId || target.searchParams.get("sessionId") !== status.sessionId) throw Error("Original target changed");
    return { projectId: job.projectId, remoteProjectId: status.remoteProjectId, sessionId: status.sessionId,
      original: JSON.stringify(job), drafts: JSON.stringify(await window.xinying.projects.list()) };
  }, originalId);
  assert.equal(typeof before.projectId, "string");
  const source = path.join(repo, "test-results/virtual-portrait/synthetic-adult-portrait.png");
  const stat = fs.lstatSync(source); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 1000);
  const sha256 = createHash("sha256").update(fs.readFileSync(source)).digest("hex");
  const intent = { test: "new-synthetic-adult-portrait", localProjectId: before.projectId, remoteProjectId: before.remoteProjectId,
    sessionId: before.sessionId, sourceSha256: sha256, newRegistrationsAllowed: 1, repeatAllowed: false, noGeneration: true,
    originalJobId: originalId, originalRegistrationWillNotBeRetried: true };
  if (!continueImportOnly) write("intent.json", intent);
  else assert.deepEqual(read(path.join(output, "intent.json")), intent);
  const env = { ELECTRON_RUN_AS_NODE: "1", APPDATA: process.env.APPDATA, PATH: path.join(process.env.SystemRoot, "System32") };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
  const cli = args => {
    const text = execFileSync(client.executable, [path.join(client.archive, "dist-electron/cli/index.js"), ...args],
      { cwd: client.directory, env, windowsHide: true, encoding: "utf8", timeout: 30000 });
    const result = JSON.parse(text); assert.equal(result.ok, true); return result.data;
  };
  const added = continueImportOnly ? await page.evaluate(() => window.xinying.portraits.list())
    : cli(["portrait", "add", "--file", source, "--consent"]);
  // CLI add returns the entire local library, not only the new import. Exact
  // managed bytes and the exclusive intent's timestamp identify this import.
  const importedAfter = fs.statSync(path.join(output, "intent.json")).birthtimeMs - 1000;
  const matches = added.filter(row => row.name === path.basename(source) && Date.parse(row.createdAt) >= importedAfter
    && row.platformStatus === "local" && row.consentConfirmed && path.dirname(row.filePath) === path.join(profile, "data/portraits")
    && createHash("sha256").update(fs.readFileSync(row.filePath)).digest("hex") === sha256);
  assert.equal(matches.length, 1);
  const portraitId = matches[0].id;
  assert.equal((await page.evaluate(() => window.xinying.jobs.list())).some(row => row.portraitId === portraitId), false);
  write("local-import.json", { portraitId, sourceSha256: sha256 });
  const name = "MCP独立授权修复验收1206-01";
  await page.evaluate(({ portraitId, name }) => window.xinying.portraits.update(portraitId, { displayName: name }), { portraitId, name });
  write("dispatch-intent.json", { portraitId, projectId: before.projectId, state: "will-submit-once-no-replay" });
  const queued = cli(["portrait", "submit", portraitId, "--project-id", before.projectId, "--confirm"]);
  write("queued.json", { localJobId: queued.id, portraitId, status: queued.status });
  await waitForSnapshot(() => page.evaluate(id => window.xinying.jobs.status(id), queued.id),
    job => ["running", "completed", "failed", "needs-human", "needs-login"].includes(job.status),
    { label: "existing independent portrait job leaves local queue", timeoutMs: 60000, intervalMs: 500 });
  // A second bounded wait is only for an already accepted audit; no write replay.
  const first = await page.evaluate(id => window.xinying.jobs.status(id), queued.id);
  if (first.status === "running") await waitForSnapshot(() => page.evaluate(id => window.xinying.jobs.status(id), queued.id),
    job => ["completed", "failed", "needs-human", "needs-login"].includes(job.status),
    { label: "original accepted portrait audit", timeoutMs: 45000, intervalMs: 1000 }).catch(() => {});
  const result = await page.evaluate(async ({ id, portraitId, originalId, before }) => {
    const status = await window.xinying.officialMcp.status(), job = await window.xinying.jobs.status(id), p = job.parameters;
    if (status.remoteProjectId !== before.remoteProjectId || status.sessionId !== before.sessionId
      || JSON.stringify(await window.xinying.jobs.status(originalId)) !== before.original
      || JSON.stringify(await window.xinying.projects.list()) !== before.drafts) throw Error("Original state changed during test");
    const local = (await window.xinying.portraits.list()).find(value => value.id === portraitId);
    return { localJobId: id, portraitId, status: job.status, errorCode: job.errorCode, errorMessage: job.errorMessage,
      attemptState: p.officialPortraitAttempt?.state ?? null, materialId: p.officialPortraitAttempt?.materialId ?? null,
      acceptedItems: p.officialPortraitReceipt?.items ?? [], portraitStatus: local?.platformStatus,
      events: (await window.xinying.jobs.events(id)).map(({ code, message }) => ({ code, message })),
      ownAppOAuthUsed: p.executionEngine === "official-mcp", originalJobAndDraftsUnchanged: true, contextUnchanged: true, originalRegistrationRetried: false, generated: false };
  }, { id: queued.id, portraitId, originalId, before });
  write("report.json", result); console.log(JSON.stringify({ output, ...result }));
} finally { await browser.close(); }
