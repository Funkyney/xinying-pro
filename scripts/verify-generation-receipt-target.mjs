import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";
import { createAttemptArchive, fileHashes, assertFileHashes, sha256 } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-receipt-target-"));
const archive = createAttemptArchive(repo, "generation-receipt-target", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const inputs = ["scripts/fixtures/generation-receipt-target.cjs", "scripts/verify-generation-receipt-target.mjs", "scripts/lib/verifier-evidence.mjs",
  "src/cli/director-run.ts", "src/main/ai/service.ts", "src/main/ai/generation-submission.ts", "src/shared/generation-receipt-target.ts", "src/shared/ai-contracts.ts", "src/renderer/AiGenerationSubmissionStatus.tsx",
  "tests/director-receipt-target.test.ts", "tests/ai-generation-submission.test.ts", "tests/ai-generation-plan-ui.test.ts",
  "dist/index.html", "dist-electron/cli/director-run.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/generation-submission.js", "dist-electron/shared/generation-receipt-target.js",
  "dist-electron/main/preload.js", "dist-electron/main/ai/ipc.js", ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
const before = fileHashes(repo, inputs), env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let application, fixturePage, exited, closed = false, shutdown = false, failure, nativeExit, stats, output = "", failureView = null;
const screenshots = [];
assert.ok(process.argv.length === 2 || process.argv.length === 4 && process.argv[2] === "--packaged",
  "Usage: verify-generation-receipt-target.mjs [--packaged <local-preview-win-unpacked-directory>]");
const packaged = process.argv.length === 4;
let packageIdentity = null, packageRoot = null, executablePath, entry = path.join(repo, "scripts/fixtures/generation-receipt-target.cjs");
const resourceCopies = [];
try {
  if (packaged) {
    assert.equal(process.platform, "win32", "Packaged Mac acceptance is not implemented");
    const directory = fs.realpathSync(path.resolve(process.argv[3])), executable = path.join(directory, "心影Pro.exe");
    packageRoot = path.join(directory, "resources/app.asar");
    packageIdentity = { executable: sha256(fs.readFileSync(executable)), asar: sha256(fs.readFileSync(packageRoot)) };
    const asar = createRequire(import.meta.url)("@electron/asar");
    assert.match(JSON.parse(asar.extractFile(packageRoot, "package.json")).version, /^0\.5\.0-local\.ai-client\.\d+$/);
    for (const [file, hash] of Object.entries(before)) if (/^(?:dist|dist-electron)\//.test(file)) {
      assert.equal(sha256(asar.extractFile(packageRoot, path.normalize(file))), hash, `Stale packaged input: ${file}`);
    }
    const host = path.join(temporary, "host"); fs.mkdirSync(host);
    const copy = (source, target) => {
      const stat = fs.lstatSync(source); assert.equal(stat.isSymbolicLink(), false);
      if (stat.isDirectory()) { fs.mkdirSync(target); for (const name of fs.readdirSync(source)) copy(path.join(source, name), path.join(target, name)); }
      else { assert.ok(stat.isFile()); fs.copyFileSync(source, target); const hash = sha256(fs.readFileSync(source));
        assert.equal(sha256(fs.readFileSync(target)), hash); resourceCopies.push({ file: path.relative(directory, source), sha256: hash }); }
    };
    for (const name of fs.readdirSync(directory)) if (fs.lstatSync(path.join(directory, name)).isFile() || name === "locales") copy(path.join(directory, name), path.join(host, name));
    const resources = path.join(host, "resources"), fixtureApp = path.join(resources, "app"); fs.mkdirSync(resources); fs.mkdirSync(fixtureApp);
    assert.equal(fs.existsSync(path.join(resources, "app.asar")), false, "Never copy production main into fixture host");
    fs.writeFileSync(path.join(fixtureApp, "package.json"), JSON.stringify({ name: "xinying-receipt-target-fixture", version: "0.0.0", main: "fixture.cjs" }));
    fs.writeFileSync(path.join(fixtureApp, "fixture.cjs"), `process.argv=[process.execPath,${JSON.stringify(entry)},${JSON.stringify(packageRoot)},${JSON.stringify(temporary)}];require(${JSON.stringify(entry)});`);
    executablePath = path.join(host, "心影Pro.exe"); assert.equal(sha256(fs.readFileSync(executablePath)), packageIdentity.executable);
  }
  application = await electron.launch({ ...(packaged ? { executablePath } : {}), args: packaged ? [] : [entry, repo, temporary], cwd: temporary, env });
  const child = application.process(); child.stdout?.on("data", chunk => { output = (output + String(chunk)).slice(-16_384); }); child.stderr?.on("data", chunk => { output = (output + String(chunk)).slice(-16_384); });
  exited = new Promise(resolve => child.once("close", (code, signal) => { closed = true; resolve({ code, signal }); }));
  const page = await application.firstWindow(); fixturePage = page; page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const cases = await application.evaluate(() => globalThis.fixture.cases());
  for (const item of cases) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#ai-conversation-history").getByRole("button", { name: item.title, exact: true }).click();
    const status = page.getByRole("region", { name: "可编辑生成方案" }).locator('[aria-label="心影提交状态"]');
    await status.getByLabel("第 1 条实际回执目标").getByText(`unexpected-${item.engine}`, { exact: true }).waitFor();
    await status.getByText("回执目标不一致", { exact: true }).waitFor();
    assert.ok((await status.innerText()).includes("1 / 2 条目标一致"));
    assert.ok(!(await status.innerText()).includes("已达到生成中边界"));
    assert.ok((await status.getByLabel("生成目标绑定标识").innerText()).includes("approved-session"));
    assert.ok((await status.getByLabel("第 1 条实际回执目标").innerText()).includes(`unexpected-${item.engine}`));
    assert.equal(await status.getByRole("button", { name: /继续剩余/ }).count(), 0);
    for (const [theme, width, height] of [["light", 1440, 1000], ["dark", 1120, 760]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await status.scrollIntoViewIfNeeded();
      const layout = await status.evaluate(node => ({ width: node.clientWidth, contentWidth: node.scrollWidth }));
      assert.ok(layout.width > 200 && layout.contentWidth <= layout.width + 1, JSON.stringify(layout));
      const target = path.join(archive.directory, `${item.engine}-${theme}-${width}.png`);
      if (packaged) {
        const capture = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
        fs.writeFileSync(target, Buffer.from(capture, "base64"));
      } else await page.screenshot({ path: target, animations: "disabled" });
      screenshots.push({ path: target, sha256: sha256(fs.readFileSync(target)), theme, width, height, layout });
    }
  }
  stats = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.equal(stats.network, 0); assert.equal(stats.subprocesses, 0); assert.equal(stats.mutations, 0); assert.equal(stats.sqliteReopened, true);
  for (const item of stats.cases) { assert.equal(item.status, "failed"); assert.equal(item.successBoundary, null); assert.equal(item.continuationCount, 0); assert.equal(item.originalsUnchanged, true); }
  assert.deepEqual(errors, []); await application.close(); nativeExit = await exited; assert.deepEqual(nativeExit, { code: 0, signal: null });
} catch (error) {
  failure = error;
  if (fixturePage && !fixturePage.isClosed()) {
    failureView = await fixturePage.locator("body").innerText().catch(() => "Unable to read synthetic fixture page");
    await fixturePage.screenshot({ path: path.join(archive.directory, "failure.png"), animations: "disabled" }).catch(() => undefined);
  }
}
finally {
  if (application && !closed) {
    if (!shutdown) await application.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined);
    await application.close().catch(error => { failure ??= error; });
  }
}
if (exited) nativeExit = await exited;
if (!failure) try { assertFileHashes(repo, before); } catch (error) { failure = error; }
if (!failure && packaged) try {
  assert.deepEqual({ executable: sha256(fs.readFileSync(path.join(path.dirname(path.dirname(packageRoot)), "心影Pro.exe"))), asar: sha256(fs.readFileSync(packageRoot)) }, packageIdentity);
} catch (error) { failure = error; }
if (failure) { archive.attempt({ status: "failed", error: String(failure.stack ?? failure), nativeExit, output, failureView }); throw failure; }
const report = { verifiedAt: new Date().toISOString(), scope: "compiled renderer / sandbox preload / trusted IPC / original submission executor / real SQLite close-reopen; platform receipts and native dialogs synthetic",
  stats, screenshots, nativeExit, inputHashes: before, packaged, packageRoot, packageIdentity, resourceCopies,
  originalPackagedExecutableLaunched: false, productionMainStarted: false, productionProfileAccessed: false, realModelCalls: 0, realPlatformCalls: 0, fullGoalComplete: false };
const reportSha256 = archive.report(report); archive.attempt({ status: "passed", reportSha256, nativeExit });
console.log(JSON.stringify({ reportPath: path.join(archive.directory, "report.json"), reportSha256, stats, screenshots }, null, 2));
