import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-chat-receipt-ui-"));
const evidence = path.join(repo, "test-results", `ai-chat-receipt-${randomUUID()}`); fs.mkdirSync(evidence, { recursive: true });
const content = path.join(temporary, "content"); fs.mkdirSync(content);
await sharp({ create: { width: 64, height: 64, channels: 3, background: "#6599aa" } }).png().toFile(path.join(content, "reference.png"));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, page, closed = false;
const stats = () => application.evaluate(() => new Promise(resolve => setImmediate(() => resolve(globalThis.fixture.stats()))));
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-chat-delivery.cjs"), repo, temporary, "--chat-quick"], cwd: temporary, env });
  page = await application.firstWindow(); page.setDefaultTimeout(15_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const enter = async () => {
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "AI 导演", exact: true }).click();
    await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector("#ai-director-prompt")?.disabled);
  };
  await enter();
  await page.getByRole("combobox", { name: "创作模式", exact: true }).selectOption("text-image");
  await page.getByRole("textbox", { name: "给 AI 导演的消息", exact: true }).fill("仅离线验收回执错误，不连接官方生成");
  await application.evaluate(() => globalThis.fixture.allowGeneration());
  await page.getByRole("button", { name: "确认生成", exact: true }).first().click();
  await page.waitForFunction(() => document.querySelector("#ai-director-prompt")?.value === "");
  await application.evaluate(() => globalThis.fixture.drain());
  await application.evaluate(() => globalThis.fixture.rejectReceipt());
  const card = page.getByLabel("聊天生成任务", { exact: true });
  await card.getByText(/官方任务号：2286845/).waitFor();
  await card.getByText(/分辨率（resolution）/).waitFor();
  assert.equal((await stats()).receiptQueries.length, 0);
  await card.getByRole("button", { name: "查询原任务（不重提）", exact: true }).click();
  await card.getByText(/原任务查询状态：SUCCESS/).waitFor();
  await card.getByText(/提交 2K，返回 null/).waitFor();
  assert.equal(await card.locator("img").count(), 0);
  const checked = await stats();
  assert.equal(checked.jobs, 1); assert.equal(checked.results.length, 0); assert.equal(checked.receiptQueries.length, 1);
  assert.equal(checked.confirmations, 1); assert.equal(checked.network, 0); assert.equal(checked.subprocesses, 0);
  const screenshot = path.join(evidence, "read-only-original-task.png"); await page.screenshot({ path: screenshot, animations: "disabled" });
  await page.reload(); await enter(); await card.getByText(/原任务查询状态：SUCCESS/).waitFor();
  const final = await stats(); assert.equal(final.receiptQueries.length, 1); assert.equal(final.jobs, 1); assert.equal(final.results.length, 0); assert.deepEqual(errors, []);
  await application.evaluate(() => globalThis.fixture.shutdown()); await application.close(); closed = true;
  const report = { verifiedAt: new Date().toISOString(), scope: "isolated production renderer/preload/trusted IPC/worker/SQLite with a synthetic diagnostic adapter",
    checks: ["error and original task number visible in chat", "explicit exact-job read only", "no automatic lookup on mount or reload", "rejected receipt never accepted as an image", "query persists across reload", "no duplicate task, confirmation, network or engine"],
    screenshot, realOfficialGenerationVerified: false, jobs: final.jobs, receiptQueries: final.receiptQueries.length };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => undefined);
  process.stderr.write(`Evidence: ${evidence}\n`); throw error;
} finally { if (application && !closed) { await application.evaluate(async () => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close().catch(() => undefined); } }
