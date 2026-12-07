import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-chat-delivery-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
const evidence = path.join(repo, "test-results", `ai-chat-delivery-${attemptId}`); fs.mkdirSync(evidence, { recursive: true });
const hash = value => createHash("sha256").update(value).digest("hex"), screenshots = [];
const module = { exports: {} }; new Function("require", "module", "exports", ts.transpileModule(fs.readFileSync(path.join(repo, "tests/fixtures/ai-documents.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText)(createRequire(import.meta.url), module, module.exports);
const { documentZip, wordFixture, workbookFixture, pdfFixture } = module.exports;
const presentation = documentZip({
  "ppt/presentation.xml": '<p:presentation xmlns:p="p" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId r:id="slide"/></p:sldIdLst></p:presentation>',
  "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="slide" Type="x/slide" Target="slides/slide1.xml"/></Relationships>',
  "ppt/slides/slide1.xml": '<sld><p><t>春日海边拍摄方案</t></p></sld>',
});
fs.writeFileSync(path.join(content, "plan.pptx"), presentation);
fs.writeFileSync(path.join(content, "brief.zip"), documentZip({ "brief.txt": "镜头要求：保持海边日光", "script.docx": wordFixture() }));
fs.writeFileSync(path.join(content, "script.docx"), wordFixture()); fs.writeFileSync(path.join(content, "budget.xlsx"), workbookFixture()); fs.writeFileSync(path.join(content, "brief.pdf"), pdfFixture());
fs.mkdirSync(path.join(content, "references")); fs.writeFileSync(path.join(content, "references", "note.txt"), "目录应可继续按需读取");
await sharp({ create: { width: 320, height: 240, channels: 3, background: "#78aaa9" } }).png().toFile(path.join(content, "reference.png"));
const originals = Object.fromEntries(fs.readdirSync(content).filter(name => fs.statSync(path.join(content, name)).isFile()).map(name => [name, hash(fs.readFileSync(path.join(content, name)))]));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  const enter = async () => { await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click(); await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor({ state: "visible" }); await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled); };
  await enter(); const initial = await application.evaluate(() => globalThis.fixture.stats());
  const files = ["reference.png", "plan.pptx", "brief.zip", "script.docx", "budget.xlsx", "brief.pdf", "references"].map(name => path.join(content, name));
  const cdp = await page.context().newCDPSession(page), box = await page.locator(".ai-composer").boundingBox(); assert.ok(box);
  const data = { items: [], files, dragOperationsMask: 1 }, point = { x: box.x + box.width / 2, y: box.y + box.height / 2, data };
  await page.evaluate(() => { window.dragEvidence = []; for (const type of ["dragenter", "dragover", "drop"]) document.addEventListener(type, event => window.dragEvidence.push({ type, types: [...event.dataTransfer.types], files: event.dataTransfer.files.length, target: event.target.className, trusted: event.isTrusted }), true); });
  await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...point }); await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...point });
  await cdp.send("Input.dispatchDragEvent", { type: "drop", ...point });
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip').length === 7);
  assert.deepEqual((await application.evaluate(() => globalThis.fixture.stats())).conversation.draftAttachments.map(item => item.name), files.map(file => path.basename(file)));
  for (const [name, expected] of [["plan.pptx", "春日海边拍摄方案"], ["brief.zip", "保持海边日光"]]) {
    await page.getByRole("button", { name: `预览附件 ${name}`, exact: true }).click();
    await page.locator(".ai-attachment-preview pre").filter({ hasText: expected }).waitFor();
    await page.getByRole("button", { name: "关闭附件预览", exact: true }).click();
  }
  const prepared = await application.evaluate(() => globalThis.fixture.prepare());
  assert.equal(prepared.images, 1); for (const text of ["春日海边拍摄方案", "保持海边日光", "导演脚本", "镜头一", "Director script page 1", "note.txt"]) assert.ok(prepared.context.includes(text), text);
  await application.evaluate(() => globalThis.fixture.begin()); await page.getByText(/图片 · 正在生成/).waitFor();
  await application.evaluate(() => globalThis.fixture.finish()); await page.getByText(/2 个结果已进入结果库/).waitFor();
  const results = page.locator(".ai-chat-result-grid .ai-chat-result"); assert.equal(await results.count(), 2);
  await results.locator("img").first().waitFor(); await page.waitForFunction(() => [...document.querySelectorAll(".ai-chat-result-grid img")].every(image => image.complete && image.naturalWidth === 320));
  await results.first().getByRole("button", { name: /^查看 / }).click(); await page.locator(".ai-chat-result-expanded img").waitFor();
  const download = results.nth(1).getByRole("button", { name: "下载原件", exact: true }); await download.click();
  await page.waitForFunction(() => !document.querySelector(".ai-chat-result-grid .ai-chat-result:nth-child(2) footer button").disabled);
  assert.equal((await application.evaluate(() => globalThis.fixture.stats())).downloaded, false);
  await application.evaluate(() => globalThis.fixture.allowSave()); await download.click(); await results.nth(1).getByText("原件已保存", { exact: true }).waitFor();
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.equal(stats.exports.length, 1); assert.equal(stats.exports[0], stats.messages.find(message => message.generationDelivery).generationDelivery.results[1].id);
  assert.equal(stats.results.length, 2); assert.equal(stats.jobs, 1); assert.equal(stats.network, 0); assert.equal(stats.subprocesses, 0); assert.equal(stats.saves, 2);
  assert.equal(hash(fs.readFileSync(path.join(content, "download.png"))), originals["reference.png"]);
  assert.equal(stats.conversation.draft, initial.conversation.draft); assert.equal(stats.conversation.workspace.platformUpload, false);
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.evaluate(() => { const node = document.querySelector(".ai-transcript"); if (node) node.scrollTop = node.scrollHeight; });
      const screenshot = path.join(evidence, `${width}-${theme}.png`); await page.screenshot({ path: screenshot, animations: "disabled" }); screenshots.push(screenshot);
      const geometry = await page.locator(".ai-chat-result-expanded").evaluate(node => ({ visible: node.checkVisibility(), width: node.clientWidth, scrollWidth: node.scrollWidth }));
      assert.ok(geometry.visible && geometry.scrollWidth <= geometry.width + 2, JSON.stringify(geometry));
    }
  }
  await page.reload(); await enter(); await page.getByText(/2 个结果已进入结果库/).waitFor();
  assert.equal(await page.locator(".ai-chat-generation").count(), 1); assert.equal((await application.evaluate(() => globalThis.fixture.stats())).jobs, 1);
  for (const [name, digest] of Object.entries(originals)) assert.equal(hash(fs.readFileSync(path.join(content, name))), digest);
  assert.deepEqual(errors, []); const reopened = await application.evaluate(() => globalThis.fixture.shutdown());
  assert.equal(reopened.messages.filter(message => message.generationDelivery).length, 1); assert.equal(reopened.conversation.draft, initial.conversation.draft);
  await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated actual Electron renderer/preload/trusted IPC/SQLite/document workers; synthetic official receipt and local image/download fixture", checks: ["native external file/folder drag", "real PPTX/ZIP/DOCX/XLSX/PDF content and image decode", "background completion with two distinct shared library result IDs", "right-side preview", "native save cancellation then exact selected original bytes", "reload/reopened SQLite no duplicate or generation", "both themes/two window sizes", "originals/draft/permissions preserved"], screenshots, temporary, network: stats.network, subprocesses: stats.subprocesses, realModelVerified: false, realOfficialGenerationVerified: false };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  const dragEvidence = await page?.evaluate(() => window.dragEvidence).catch(() => undefined);
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ error: String(error.stack ?? error), temporary, dragEvidence }, null, 2)); throw error;
} finally { if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); } }
