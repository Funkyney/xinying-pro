import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-app-quit-runtime-"));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, child, closed = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/app-quit.cjs"), repo, temporary], cwd: temporary, env });
  child = application.process(); child.once("close", () => { closed = true; });
  const page = await application.firstWindow(); page.setDefaultTimeout(15_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await page.getByRole("button", { name: "退出前草稿验证", exact: true }).first().click();
  await application.evaluate(() => globalThis.fixture.blockWrites(true));
  await page.locator("#ai-director-prompt").fill("退出前最后一个字：完整保留"); await application.evaluate(() => globalThis.fixture.close());
  const failed = await application.evaluate(async () => {
    const limit = Date.now() + 15_000;
    while (Date.now() < limit) { const state = globalThis.fixture.state(); if (state.flushFailures === 1) return state; await new Promise(resolve => setTimeout(resolve, 20)); }
    throw Error("Native close did not report the expected draft failure");
  });
  await page.waitForFunction(() => !document.getElementById("root").inert);
  assert.equal(failed.flushFailures, 1); assert.equal(failed.freezes, 0); assert.equal(failed.finalized, 0); assert.equal(failed.frozen, false);
  assert.equal(await page.locator("#ai-director-prompt").inputValue(), "退出前最后一个字：完整保留");
  await application.evaluate(() => globalThis.fixture.blockWrites(false));
  const projectId = await application.evaluate(() => globalThis.fixture.projectId);
  await page.evaluate(id => { void window.xinying.projects.update(id, { prompt: "synthetic held operation" }); }, projectId);
  await application.evaluate(() => globalThis.fixture.close());
  await page.waitForFunction(() => document.getElementById("root").inert);
  const waiting = await application.evaluate(async () => {
    const limit = Date.now() + 15_000;
    while (Date.now() < limit) { const state = globalThis.fixture.state(); if (state.frozen) return state; await new Promise(resolve => setTimeout(resolve, 20)); }
    throw Error("Native close did not freeze new work");
  });
  assert.equal(waiting.frozen, true); assert.ok(waiting.active >= 1); assert.equal(waiting.finalized, 0);
  const rejected = await page.evaluate(async () => {
    const errors = [];
    for (const action of [() => window.xinying.projects.create({ name: "must not create", mode: "text-to-video" }), () => window.xinying.ai.conversations()]) {
      try { await action(); errors.push("unexpected success"); } catch (error) { errors.push(String(error)); }
    }
    return errors;
  });
  assert.ok(rejected.every(error => error.includes("暂停新操作"))); assert.deepEqual(errors, []);
  const exited = new Promise((resolve, reject) => { child.once("exit", (code, signal) => { if (signal || code !== 0) reject(Error(`Fixture exited ${code}/${signal}`)); else resolve(); }); });
  await application.evaluate(() => globalThis.fixture.release()).catch(error => { if (!/closed|Target page|destroyed/.test(String(error))) throw error; });
  await exited;
  const result = JSON.parse(fs.readFileSync(path.join(temporary, "completed.json"), "utf8"));
  const files = ["dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/main.js", "dist-electron/main/app-quit.js", "dist-electron/main/app-activity.js", "dist-electron/main/renderer-quit.js", "dist-electron/main/ipc-handlers.js", "dist-electron/main/ai/ipc.js", "scripts/fixtures/app-quit.cjs", "scripts/verify-app-quit.mjs", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
  const buildHashes = Object.fromEntries(files.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")]));
  const report = { generatedAt: new Date().toISOString(), scope: "real native window close with production renderer/preload/trusted IPC/SQLite and quit barriers, fresh synthetic profile; no production main, model or platform calls; not installation/update or complete backup acceptance", ...result, failedAttempt: failed, waitingForActiveOperation: waiting, newCoreAndAiOperationsRejected: true, processExitCode: child.exitCode, buildHashes };
  fs.mkdirSync(path.join(repo, "test-results"), { recursive: true }); fs.writeFileSync(path.join(repo, "test-results/app-quit.json"), JSON.stringify(report, null, 2)); process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  if (application && child && !closed && child.exitCode === null) await application.evaluate(async () => globalThis.fixture?.cleanup()).catch(() => undefined);
  if (application && child?.exitCode === null) await application.close();
  if (!child || child.exitCode !== null) {
    assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-app-quit-runtime-/);
    fs.rmSync(temporary, { recursive: true, force: true });
  } else process.stderr.write(`Fixture handle not terminal; retained ${temporary}\n`);
}
