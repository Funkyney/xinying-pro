import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-plan-repeat-"));
const evidence = path.join(repo, "test-results", `ai-plan-repeat-${randomUUID()}`);
fs.mkdirSync(evidence, { recursive: true });
const content = path.join(temporary, "content"); fs.mkdirSync(content);
for (const [name, color] of [["reference.png", "#6599aa"], ["second.png", "#b58e64"]]) await sharp({ create: { width: 320, height: 320, channels: 3, background: color } }).png().toFile(path.join(content, name));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const state = () => application.evaluate(() => globalThis.fixture.repeatState());
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--plan-repeat"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await application.evaluate(() => globalThis.fixture.seedRepeatPlan());
  const enter = async () => {
    await page.getByRole("navigation", { name: "主要导航", exact: true }).getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    const toggle = page.getByRole("button", { name: "切换生成方案", exact: true });
    await toggle.waitFor();
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await page.locator(".ai-generation-plan").waitFor();
  };
  await enter();
  const initial = await state(), repeat = page.getByRole("button", { name: "再生成一批", exact: true });
  assert.equal(initial.submission.status, "submitted"); assert.equal(initial.jobs.length, 2);
  await repeat.waitFor(); assert.equal(await repeat.isDisabled(), false);
  await repeat.click(); await page.locator(".ai-generation-plan [role='alert']").getByText(/已取消生成/).waitFor();
  const cancelled = await state();
  assert.deepEqual(cancelled.plan, initial.plan); assert.deepEqual(cancelled.jobs, initial.jobs); assert.equal(cancelled.confirmations, 1);
  await application.evaluate(() => globalThis.fixture.setGenerationApproval(true));
  await repeat.dblclick();
  await application.evaluate(() => globalThis.fixture.drain());
  await page.waitForFunction(revision => {
    const button = document.querySelector('.ai-plan-actions .primary');
    return button?.textContent === '再生成一批' && !button.disabled && document.querySelector('.ai-generation-plan')?.textContent.includes(`版本 ${revision}`);
  }, initial.plan.revision + 1);
  const next = await state();
  assert.equal(next.plan.revision, initial.plan.revision + 1); assert.deepEqual(next.plan.manifest, initial.plan.manifest);
  assert.deepEqual(next.plan.sources, initial.plan.sources); assert.deepEqual(next.plan.materialLabels, initial.plan.materialLabels);
  assert.equal(next.submission.repeatedFromSubmissionId, initial.submission.id); assert.notEqual(next.submission.requestId, initial.submission.requestId);
  assert.equal(next.submission.status, "submitted"); assert.equal(next.jobs.length, 4); assert.equal(next.confirmations, 2);
  assert.deepEqual(next.workspace, initial.workspace);
  for (const old of initial.jobs) assert.deepEqual(next.jobs.find(job => job.id === old.id), old);
  for (const job of next.jobs) { assert.equal(job.prompt, initial.plan.manifest.prompt); assert.deepEqual(job.names, ["second.png", "reference.png"]); }
  const replay = await page.evaluate(async previous => window.xinying.ai.repeatGenerationPlan(previous.conversationId, previous.planRevision, previous.id, true), initial.submission);
  assert.equal(replay.submission.id, next.submission.id); assert.equal((await state()).confirmations, 2);
  await page.reload(); await enter(); assert.equal(await repeat.isDisabled(), false);
  const screenshots = [];
  for (const [theme, width, height] of [["light", 1440, 1000], ["dark", 1100, 800]]) {
    await page.setViewportSize({ width, height }); await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await repeat.scrollIntoViewIfNeeded();
    const geometry = await repeat.evaluate(node => { const box = node.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: innerWidth, height: innerHeight }; });
    assert.ok(geometry.left >= 0 && geometry.right <= width && geometry.top >= 0 && geometry.bottom <= height);
    const screenshot = path.join(evidence, `${theme}-${width}.png`); await page.screenshot({ path: screenshot, animations: "disabled" }); screenshots.push(screenshot);
  }
  await repeat.click();
  await page.waitForFunction(revision => {
    const button = document.querySelector('.ai-plan-actions .primary');
    return button?.textContent === '再生成一批' && !button.disabled && document.querySelector('.ai-generation-plan')?.textContent.includes(`版本 ${revision}`);
  }, next.plan.revision + 1);
  await application.evaluate(() => globalThis.fixture.drain());
  const final = await state();
  assert.equal(final.jobs.length, 6); assert.equal(final.confirmations, 3); assert.equal(final.network, 0); assert.equal(final.subprocesses, 0); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.markRepeatUnknown());
  const unknown = await state(); assert.equal(unknown.submission.status, "attention");
  await page.reload(); await enter();
  const regenerate = page.getByRole("button", { name: "重新生成", exact: true });
  assert.equal(await regenerate.isDisabled(), false); await regenerate.dblclick();
  await page.waitForFunction(revision => {
    const button = document.querySelector('.ai-plan-actions .primary');
    return button?.textContent === '再生成一批' && !button.disabled && document.querySelector('.ai-generation-plan')?.textContent.includes(`版本 ${revision}`);
  }, unknown.plan.revision + 1);
  await application.evaluate(() => globalThis.fixture.drain());
  const regenerated = await state();
  assert.equal(regenerated.jobs.length, 8); assert.equal(regenerated.confirmations, 4);
  assert.notEqual(regenerated.submission.requestId, unknown.submission.requestId);
  assert.equal(regenerated.submission.repeatedFromSubmissionId, unknown.submission.id);
  assert.deepEqual(regenerated.plan.manifest, unknown.plan.manifest);
  for (const old of unknown.jobs) assert.deepEqual(regenerated.jobs.find(job => job.id === old.id), old);
  assert.equal(regenerated.network, 0); assert.equal(regenerated.subprocesses, 0); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated compiled production renderer/preload/trusted IPC/SQLite/shared executor; fixture official receipts only", checks: ["repeat enabled after acceptance, no finished-render wait", "native cancel leaves plan and old jobs unchanged", "double click creates one new batch", "exact prompt, material order, count, model and settings retained", "lost-reply replay returns exact batch", "repeat survives renderer reload", "third human batch accepted", "light/dark button visible", "unknown old receipt permits explicit regeneration after reload", "regeneration retains all old jobs without recovery or replay"], syntheticJobs: 8, realPaidGeneration: false, network: 0, subprocesses: 0, temporary, screenshots };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(repo, "test-results/ai-plan-repeat.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, diagnostic: application ? await state().catch(() => undefined) : undefined }, null, 2)); throw error;
} finally {
  if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); }
}
