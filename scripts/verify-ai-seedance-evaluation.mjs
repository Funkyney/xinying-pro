import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-seedance-evaluation-native-"));
const reportFile = path.join(repo, "test-results/ai-seedance-evaluation.json"), attemptFile = path.join(repo, "test-results/ai-seedance-evaluation-attempt.json");
const attemptDirectory = path.join(repo, "test-results", `ai-seedance-evaluation-${attemptId}`); fs.mkdirSync(attemptDirectory, { recursive: true });
for (const [file, name] of [[reportFile, "previous-report.json"], [attemptFile, "previous-attempt.json"]]) if (fs.existsSync(file)) fs.copyFileSync(file, path.join(attemptDirectory, name), fs.constants.COPYFILE_EXCL);
const attempt = value => { const raw = JSON.stringify({ attemptId, startedAt, temporary, ...value }, null, 2); fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(attemptDirectory, "attempt.json"), raw); };
attempt({ status: "running" });
const require = createRequire(import.meta.url), binary = require(path.join(repo, "dist-electron/main/ai/security.js")).bundledCodexBinary();
const files = ["scripts/lib/wait-for-snapshot.mjs", "tests/verifier-snapshot-wait.test.ts", "package.json", "package-lock.json", "src/main/ai/seedance-evaluation.ts", "src/main/ai/seedance-evaluation-source.ts", "src/main/ai/seedance-evaluation-verdict.ts", "src/main/ai/isolated-turn.ts", "src/main/ai/api-diagnostics.ts", "src/main/ai/api-bridge.ts", "src/main/ai/runtime.ts", "src/main/ai/skills.ts", "src/main/ai/service.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ipc.ts", "src/shared/ai-contracts.ts", "src/shared/seedance-evaluation.ts", "src/renderer/AiSeedanceEvaluationSettings.tsx", "src/renderer/AiSkillsSettings.tsx", "src/renderer/AiDirectorPage.tsx", "src/renderer/ai-conversation-events.ts", "src/renderer/ai-director.css", "scripts/fixtures/ai-seedance-evaluation.cjs", "scripts/verify-ai-seedance-evaluation.mjs",
  "tests/ai-seedance-evaluation.test.ts", "tests/ai-seedance-evaluation-source.test.ts", "tests/ai-seedance-evaluation-verdict.test.ts", "tests/ai-seedance-evaluation-ipc.test.ts", "tests/ai-seedance-evaluation-ui.test.ts", "tests/ai-seedance-evaluation-journal.test.ts", "tests/managed-seedance-evaluation-receipts.test.ts", "tests/fixtures/seedance-evaluation.ts",
  "src/main/ai/seedance-evaluation-journal.ts", "src/main/ai/seedance-evaluation-record.ts", "src/main/managed-receipt-comparison.ts", "src/main/managed-receipt-merge.ts", "src/main/ai/store.ts", "src/core/database.ts", "src/core/database-migration.ts",
  "dist/index.html", "dist-electron/main/preload.js", "dist-electron/shared/seedance-evaluation.js", "dist-electron/core/database.js", "dist-electron/core/database-migration.js", "dist-electron/main/managed-receipt-comparison.js", "dist-electron/main/managed-receipt-merge.js", ...["seedance-evaluation", "seedance-evaluation-source", "seedance-evaluation-verdict", "seedance-evaluation-record", "seedance-evaluation-journal", "store", "isolated-turn", "api-diagnostics", "api-bridge", "runtime", "skills", "service", "ipc"].map(name => `dist-electron/main/ai/${name}.js`),
  path.relative(repo, binary), ...fs.readdirSync(path.join(repo, "dist/assets")).filter(file => /\.(js|css)$/.test(file)).map(file => "dist/assets/" + file)];
const hashes = () => Object.fromEntries(files.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")])), before = hashes();
const screenshots = [], geometry = [], cancellationDispatches = []; let app, exited, failure, evidence, nativeExit;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  // Optional explicit Skill source is read/imported for local schema checks only.
  const index = process.argv.indexOf("--skill-source"), upstream = index >= 0 ? path.resolve(process.argv[index + 1]) : undefined;
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-seedance-evaluation.cjs"), repo, temporary, ...(upstream ? [upstream] : [])], cwd: temporary, env });
  exited = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  const page = await app.firstWindow(), errors = []; page.setDefaultTimeout(15_000); page.on("pageerror", error => errors.push(error.message));
  const waitEvaluation = (phase, requests) => waitForSnapshot(() => page.evaluate(() => window.xinying.ai.seedanceEvaluationStatus()),
    report => report?.status === phase && (requests === undefined || report.requests === requests), { label: `evaluation ${phase}` });
  const openMore = async () => { const more = page.getByRole("button", { name: "更多", exact: true }); if (await page.locator(".global-tabbar").evaluate(node => node.classList.contains("compact"))) await more.click(); if (await more.getAttribute("aria-expanded") !== "true") await more.click(); await page.getByRole("region", { name: "更多功能", exact: true }).waitFor(); };
  const openSettings = async () => { await openMore(); await page.getByRole("button", { name: "设置", exact: true }).click(); };
  await openSettings(); const panel = page.locator(".ai-seedance-evaluation"); await panel.waitFor();
  assert.equal(await panel.evaluate(node => node.open), false); assert.equal((await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats())).providerRequests, 0);
  const expand = async () => { if (!await panel.evaluate(node => node.open)) await panel.locator(":scope > summary").click(); };
  const prepare = async () => { await expand(); await panel.getByRole("button", { name: "预览评测案例（仅本地）", exact: true }).click(); await panel.getByLabel("Seedance20 评测案例预览", { exact: true }).waitFor(); await panel.getByRole("button", { name: "选择全部案例", exact: true }).click(); };
  await prepare(); const run = panel.getByRole("button", { name: "评测所选案例（可能收费）", exact: true });
  assert.equal(await panel.locator('input[type="checkbox"]:checked').count(), 3); await run.click();
  await waitEvaluation("cancelled");
  const rejected = await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats()); assert.equal(rejected.providerRequests, 0); assert.equal(rejected.processes.length, 0);
  await app.evaluate(() => globalThis.seedanceEvaluationFixture.approve()); await run.click();
  await waitEvaluation("completed"); await page.waitForFunction(() => ![...document.querySelectorAll('.ai-seedance-evaluation button')].find(node => node.textContent === '评测所选案例（可能收费）').disabled);
  const successful = await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats());
  assert.equal(successful.providerRequests, 6); assert.equal(successful.report.aggregate.passed, true); assert.equal(successful.report.inputTokens, 180); assert.equal(successful.report.outputTokens, 60); assert.equal(successful.activeEngines, 0);
  assert.deepEqual(successful.requests.map(item => item.judge), [false, true, false, true, false, true]);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) { await openMore(); await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await page.getByRole("button", { name: "更多", exact: true }).click(); }
    for (const [name, node] of [["controls", run], ["result", panel.getByLabel("Seedance20 本次评测结果", { exact: true }).getByRole("status")]]) {
      await node.scrollIntoViewIfNeeded(); await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
      const box = await node.evaluate(node => { const p = node.closest(".ai-seedance-evaluation"), rect = node.getBoundingClientRect(), nav = document.querySelector(".global-tabbar").getBoundingClientRect(); return { width: p.clientWidth, scrollWidth: p.scrollWidth, top: rect.top, bottom: rect.bottom, navTop: nav.top, topmost: node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) }; });
      assert.ok(box.scrollWidth <= box.width + 2 && box.top >= 80 && box.bottom < box.navTop && box.topmost, JSON.stringify({ name, width, height, theme, ...box }));
      const file = path.join(temporary, `seedance-evaluation-${name}-${width}-${theme}.png`); await page.screenshot({ path: file }); screenshots.push(file); geometry.push({ name, viewportWidth: width, viewportHeight: height, theme, ...box });
    }
  }
  await app.evaluate(() => globalThis.seedanceEvaluationFixture.mode("malformed")); await run.click();
  await waitEvaluation("failed");
  const malformed = await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats()); assert.equal(malformed.providerRequests, 8); assert.equal(malformed.report.results[0].verdict, undefined); assert.equal(malformed.report.results[1].status, "skipped");
  const startHold = async stage => {
    const expected = await app.evaluate(() => globalThis.seedanceEvaluationFixture.providerRequestCount()) + 1;
    await app.evaluate(() => globalThis.seedanceEvaluationFixture.mode("hold")); await run.click();
    await waitEvaluation("running", 1);
    // A service-side request count can precede provider dispatch. Test cancellation
    // after the provider actually receives it, rather than racing reload against send.
    const received = await app.evaluate((_, expected) => globalThis.seedanceEvaluationFixture.waitForProviderRequests(expected), expected);
    assert.equal(received, expected); cancellationDispatches.push({ stage, providerRequestsBeforeCancellation: received });
  };
  await startHold("explicit-stop"); await panel.getByRole("button", { name: "停止评测", exact: true }).click();
  await waitEvaluation("cancelled");
  const stopped = await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats()); assert.equal(stopped.providerRequests, 9); assert.equal(stopped.activeEngines, 0);
  await startHold("leave-settings"); await page.getByRole("button", { name: "总览", exact: true }).click();
  await waitEvaluation("cancelled");
  const left = await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats()); assert.equal(left.providerRequests, 10); assert.equal(left.activeEngines, 0);
  await openSettings(); await prepare(); await startHold("renderer-reload"); await page.reload(); await page.waitForFunction(() => !!window.xinying);
  await waitEvaluation("cancelled");
  const reloaded = await app.evaluate(() => globalThis.seedanceEvaluationFixture.stats()); assert.equal(reloaded.providerRequests, 11); assert.equal(reloaded.activeEngines, 0); assert.equal(reloaded.report.requests, 1);
  assert.deepEqual(errors, []); const persistence = await app.evaluate(() => globalThis.seedanceEvaluationFixture.shutdown());
  assert.equal(persistence.processes.length, 5); assert.ok(persistence.processes.every(row => row.closed)); assert.equal(persistence.sqliteReopened, true);
  assert.deepEqual(persistence.journalPersistence, { storedRuns: 6, restoredLatest: true, olderCompletedReplayBlocked: true, resetReplayBlocked: true,
    abruptStopRestored: true, completedCasesRetained: 2, recoveredRequests: 5, additionalProviderRequests: 0, additionalEngines: 0 });
  assert.deepEqual([persistence.network, persistence.generationAttempts, persistence.prohibitedProcesses, persistence.jobs, persistence.scriptRuns], [0, 0, 0, 0, 0]);
  evidence = { attemptId, startedAt, verifiedAt: new Date().toISOString(), outcome: "passed", temporary, screenshots, geometry, cancellationDispatches,
    rejected, successful, malformed, stopped, left, reloaded, persistence,
    realModel: false, realPlatform: false, nativeConfirmation: "fixture-only", actualRendererPreloadIpcServiceSqliteEngine: true,
    scope: "Isolated synthetic responder/judge transport and UI only; optional upstream source inspection is local static evidence, not online quality or freshness" };
} catch (error) { failure = error; }
finally { if (app) { await app.evaluate(async () => { await globalThis.seedanceEvaluationFixture?.shutdown(); }).catch(error => { failure ??= error; }); await app.close().catch(error => { failure ??= error; }); const exit = await exited; nativeExit = exit; if (exit.code !== 0 || exit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(exit)}`); if (evidence) evidence.nativeExit = exit; } }
if (!failure) try { assert.deepEqual(hashes(), before); } catch (error) { failure = error; }
if (failure) { const diagnostic = path.join(temporary, "fixture-failure.txt"); attempt({ status: "failed", nativeExit, diagnostic: fs.existsSync(diagnostic) ? fs.readFileSync(diagnostic, "utf8") : null, error: String(failure.stack ?? failure) }); throw failure; }
evidence.hashes = before; evidence.verifiedAt = new Date().toISOString(); evidence.screenshotHashes = Object.fromEntries(screenshots.map(file => [file, createHash("sha256").update(fs.readFileSync(file)).digest("hex")]));
const serialized = JSON.stringify(evidence, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(attemptDirectory, "report.json"), serialized);
attempt({ status: "passed", reportSha256: createHash("sha256").update(fs.readFileSync(reportFile)).digest("hex") }); console.log(JSON.stringify({ reportFile, attemptId, verifiedAt: evidence.verifiedAt, upstream: evidence.persistence.upstream, providerRequests: evidence.persistence.providerRequests, engines: evidence.persistence.processes, screenshots, geometry, nativeExit: evidence.nativeExit, bindings: files.length }, null, 2));
