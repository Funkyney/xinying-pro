import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { fileHashes, assertFileHashes } from "./lib/verifier-evidence.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-web-result-ui-"));
const evidence = path.join(root, "test-results", `web-result-sync-ui-${randomUUID()}`); fs.mkdirSync(evidence);
const hashes = fileHashes(root, ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ipc-handlers.js", "dist-electron/main/job-worker.js",
  "dist-electron/main/playwright-adapter.js", "dist-electron/main/web-generation-results.js", "dist-electron/main/web-generation-scope.js",
  "scripts/fixtures/web-result-sync-ui.cjs", "scripts/verify-web-result-sync-ui.mjs"]);
let app, report = { status: "running", temporary, evidence, hashes, productionMainStarted: false, realServiceCalls: 0 };
const save = () => fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); save();
try {
  app = await electron.launch({ args: [path.join(root, "scripts/fixtures/web-result-sync-ui.cjs"), root, temporary], cwd: root, env: { ...process.env, XINYING_DISABLE_AUTO_UPDATE: "1" } });
  const page = await app.firstWindow(); page.setDefaultTimeout(15000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "确认生成", exact: true }).click();
  const status = page.getByRole("region", { name: "心影提交状态" });
  await status.getByText("已提交心影", { exact: true }).waitFor();
  const before = await app.evaluate(() => globalThis.webResultFixture.stats());
  assert.equal(before.submission.count, 3); assert.equal(before.dispatches, 3); assert.equal(before.queries, 0);
  assert.equal(before.submission.successBoundary, "heart-generating");
  const button = status.getByRole("button", { name: "同步本批结果（只读）", exact: true });
  await button.click(); await button.waitFor({ state: "hidden" });
  const after = await app.evaluate(() => globalThis.webResultFixture.stats());
  assert.equal(after.queries, 1); assert.equal(after.dispatches, 3); assert.equal(after.background, 1); assert.equal(after.network, 0);
  assert.equal(after.old.status, "running"); assert.equal(after.results.length, 3);
  assert.deepEqual(after.submission.jobs.map(job => job.status), ["completed", "completed", "completed"]);
  assert.equal(after.project.platformUrl, before.project.platformUrl); assert.equal(after.project.prompt, before.project.prompt);
  assert.deepEqual(after.submission.jobs.map(job => job.id), before.submission.jobs.map(job => job.id));
  assert.deepEqual(after.results.map(item => item.outputUrl).sort(), [101, 102, 103].map(task => `https://media.example/original-${task}.mp4`));
  const screenshots = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    const file = path.join(evidence, `completed-${width}.png`); await page.screenshot({ path: file }); screenshots.push(file);
  }
  assert.deepEqual(errors, []);
  const closed = await app.evaluate(() => globalThis.webResultFixture.shutdown());
  await app.close(); app = null; assertFileHashes(root, hashes);
  report = { ...report, status: "passed", completedAt: new Date().toISOString(), queries: after.queries, fixtureSubmissions: after.dispatches,
    realModelCalls: 0, realGenerationCalls: 0, results: after.results.length, originalUrlsNotPosters: true, unrelatedOldJobUnchanged: true,
    exactBatchJobIdsPreserved: true, targetAndDraftPreserved: true, screenshots, ...closed }; save();
  console.log(JSON.stringify(report, null, 2));
} catch (error) { report = { ...report, status: "failed", error: String(error.stack ?? error) }; save(); throw error; }
finally { if (app) { try { await app.evaluate(() => globalThis.webResultFixture?.shutdown()); } catch {} await app.close(); } }
// Preserve each isolated profile and its failure evidence. Never use production data.
