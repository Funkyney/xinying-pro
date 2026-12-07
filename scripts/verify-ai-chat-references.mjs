import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-chat-reference-ui-"));
const evidence = path.join(repo, "test-results", `ai-chat-references-${randomUUID()}`); fs.mkdirSync(evidence, { recursive: true });
const content = path.join(temporary, "content"); fs.mkdirSync(content);
for (const [name, background] of [["reference.png", "#6599aa"], ["second.png", "#bb7755"]]) await sharp({ create: { width: 320, height: 240, channels: 3, background } }).png().toFile(path.join(content, name));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-references"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor(); await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled); };
  await enter(); const initial = await application.evaluate(() => globalThis.fixture.stats());
  await application.evaluate(() => globalThis.fixture.begin()); await application.evaluate(() => globalThis.fixture.finish());
  await page.getByText(/2 个结果已进入结果库/).waitFor();
  const cards = page.locator(".ai-chat-result-grid .ai-chat-result"), composer = page.locator(".ai-composer");
  await page.waitForFunction(() => [...document.querySelectorAll(".ai-chat-result-grid img")].length === 2 && [...document.querySelectorAll(".ai-chat-result-grid img")].every(img => img.draggable && img.complete));
  await page.evaluate(() => { window.referenceDrag = []; for (const type of ["dragstart", "dragover", "drop"]) document.addEventListener(type, event => {
    if (type === "dragover") return;
    window.referenceDrag.push({ type, trusted: event.isTrusted, types: [...event.dataTransfer.types], payload: event.dataTransfer.getData("application/x-xinying-chat-image") });
  }, true); });
  await cards.first().locator("img").dragTo(composer);
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip').length === 1);
  await cards.nth(1).getByRole("button", { name: "添加为参考图", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip').length === 2 && !document.querySelector('[aria-label="待发送附件"]').getAttribute("aria-busy").includes("true"));
  const imported = await application.evaluate(() => globalThis.fixture.stats()), sourceIds = imported.messages.find(item => item.generationDelivery).generationDelivery.results.map(item => item.id);
  assert.deepEqual(imported.conversation.draftAttachments.map(item => item.generatedResult.resultId), sourceIds);
  for (const item of imported.conversation.draftAttachments) {
    const result = imported.results.find(value => value.id === item.generatedResult.resultId), source = path.join(content, result.outputUrl.includes("fixture-2.png") ? "second.png" : "reference.png");
    assert.equal(hash(item.path), hash(source));
  }
  await cards.first().getByRole("button", { name: "添加为参考图", exact: true }).click();
  await page.getByText("已添加为参考图，可在输入框上方调整顺序", { exact: true }).first().waitFor();
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).conversation.draftAttachments.length, 2);
  const chips = page.locator('[aria-label="待发送附件"] .ai-attachment-chip');
  await chips.first().getByRole("button", { name: /^后移附件 / }).click();
  await page.waitForFunction(expected => [...document.querySelectorAll('[aria-label="待发送附件"] [data-attachment-id]')].map(node => node.dataset.attachmentId).join() === expected, [...imported.conversation.draftAttachments].reverse().map(item => item.id).join());
  const prepared = await application.evaluate(() => globalThis.fixture.prepare()); assert.equal(prepared.images, 2);
  const records = JSON.parse(prepared.context.split("\n").find(line => line.startsWith("[{"))); assert.deepEqual(records.map(item => item.referenceLabel), ["@图1", "@图2"]);
  const plan = await application.evaluate(() => globalThis.fixture.planFromAttachments()); assert.deepEqual(plan.materialLabels, ["@图1", "@图2"]);
  assert.deepEqual(plan.manifest.materials.map(item => item.path), records.map(item => item.path));
  const screenshots = [];
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const file = path.join(evidence, `${theme}.png`); await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
  }
  const drag = await page.evaluate(() => window.referenceDrag), dropped = drag.find(event => event.type === "drop");
  assert.ok(dropped?.trusted); assert.deepEqual(dropped.types, ["application/x-xinying-chat-image"]);
  assert.deepEqual(Object.keys(JSON.parse(dropped.payload)).sort(), ["conversationId", "resultId", "submissionId"]);
  await page.reload(); await enter();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip').length === 2);
  const final = await application.evaluate(() => globalThis.fixture.stats()); assert.equal(final.jobs, 1); assert.equal(final.network, 0); assert.equal(final.subprocesses, 0); assert.equal(final.saves, 0);
  assert.equal(final.conversation.draft, initial.conversation.draft); assert.deepEqual(final.conversation.workspace, initial.conversation.workspace); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated actual Electron renderer/preload/IPC/SQLite and image worker; synthetic existing generation results; no live model or paid generation", checks: ["trusted native internal image drag with IDs only", "keyboard add-reference alternative", "exact original bytes, not displayed preview", "repeat import dedup", "reorder reflected in per-image labels and saved generation manifest", "actual image analysis worker", "draft/grant preserved", "reload persistence", "light/dark UI"], screenshots, temporary, network: final.network, subprocesses: final.subprocesses, drag, realModelVerified: false, realOfficialGenerationVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  const diagnostic = await page?.evaluate(() => ({ drag: window.referenceDrag, alerts: [...document.querySelectorAll('[role="alert"]')].map(node => node.textContent) })).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, diagnostic }, null, 2)); throw error;
} finally { if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); } }
