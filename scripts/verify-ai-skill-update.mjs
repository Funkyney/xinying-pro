import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-update-native-")), reportFile = path.join(repo, "test-results/ai-skill-update.json"), attemptFile = path.join(repo, "test-results/ai-skill-update-attempt.json");
fs.mkdirSync(path.dirname(reportFile), { recursive: true }); fs.writeFileSync(attemptFile, JSON.stringify({ attemptId, startedAt, status: "running", temporary }, null, 2));
const renderer = fs.readdirSync(path.join(repo, "dist/assets")).filter(file => /\.(?:js|css)$/.test(file)).map(file => "dist/assets/" + file);
const paths = ["src/main/ai/skills.ts", "src/main/ai/skill-resources.ts", "src/main/ai/skill-manifests.ts", "src/main/ai/service.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts", "src/renderer/AiSkillsSettings.tsx", "src/renderer/ai-director.css", "package.json", "package-lock.json",
  "scripts/fixtures/ai-skill-update.cjs", "scripts/verify-ai-skill-update.mjs", "dist/index.html", "dist-electron/main/ai/skills.js", "dist-electron/main/ai/skill-resources.js", "dist-electron/main/ai/skill-manifests.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", ...renderer];
const hashes = () => Object.fromEntries(paths.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")])), beforeHashes = hashes();
const screenshots = [], geometry = [], resourceGeometry = [], manifestGeometry = []; let app, exited, failure, evidence;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-skill-update.cjs"), repo, temporary], cwd: temporary, env });
  exited = new Promise(resolve => app.process().once("exit", (code, signal) => resolve({ code, signal })));
  const page = await app.firstWindow(), errors = []; page.setDefaultTimeout(12_000); page.on("pageerror", error => errors.push(error.message));
  const openMore = async () => {
    const more = page.getByRole("button", { name: "更多", exact: true });
    // Scroll collapses the production tab bar: its first press expands it,
    // rather than opening the menu. Observe that state instead of double-toggling.
    if (await page.locator(".global-tabbar").evaluate(node => node.classList.contains("compact"))) await more.click();
    if (await more.getAttribute("aria-expanded") !== "true") await more.click();
    await page.getByRole("region", { name: "更多功能", exact: true }).waitFor();
  };
  const open = async () => { await openMore(); await page.getByRole("button", { name: "设置", exact: true }).click(); };
  await open(); const settings = page.getByRole("region", { name: "AI 技能管理", exact: true }), updateSource = settings.getByLabel("director-fixture 更新来源", { exact: true }); await updateSource.waitFor();
  assert.equal((await app.evaluate(() => globalThis.skillUpdateFixture.stats())).pickers, 0);
  await updateSource.selectOption("folder"); await page.waitForFunction(() => !document.querySelector('[aria-label="director-fixture 更新来源"]').disabled);
  assert.equal(await settings.getByRole("region", { name: "技能更新预览", exact: true }).count(), 0);
  await app.evaluate(() => globalThis.skillUpdateFixture.accept(true)); await updateSource.selectOption("folder");
  const preview = settings.getByRole("region", { name: "技能更新预览", exact: true }); await preview.waitFor(); assert.ok((await preview.textContent()).includes("v1 → v2"));
  await preview.getByRole("button", { name: "确认更新…", exact: true }).click(); await settings.getByRole("status").filter({ hasText: "已取消更新" }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.skillUpdateFixture.stats())).backups, 0);
  // A real active-record change must reject the old preview before another native approval.
  await app.evaluate(() => globalThis.skillUpdateFixture.enable(true)); await preview.getByRole("button", { name: "确认更新…", exact: true }).click();
  await settings.getByRole("alert").filter({ hasText: "已变化" }).waitFor(); assert.equal((await app.evaluate(() => globalThis.skillUpdateFixture.stats())).confirmations.length, 1);
  await app.evaluate(() => globalThis.skillUpdateFixture.enable(false)); await updateSource.selectOption("folder"); await preview.waitFor();
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      await openMore(); await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await page.getByRole("button", { name: "更多", exact: true }).click();
    }
    await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    await preview.evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
    const box = await preview.evaluate(node => { const button = node.querySelector("button"), rect = button.getBoundingClientRect(), nav = document.querySelector(".global-tabbar").getBoundingClientRect(); return { width: node.clientWidth, scrollWidth: node.scrollWidth, buttonTop: rect.top, buttonBottom: rect.bottom, navTop: nav.top, viewportHeight: innerHeight, topmost: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button }; });
    assert.ok(box.scrollWidth <= box.width + 2 && box.buttonTop >= 0 && box.buttonBottom < box.navTop && box.topmost, JSON.stringify(box));
    const file = path.join(temporary, `skill-update-${width}-${theme}.png`); await page.screenshot({ path: file }); screenshots.push(file); geometry.push({ viewportWidth: width, viewportHeight: height, theme, ...box });
  }
  const resources = preview.getByLabel("director-fixture 资源与工具声明检查", { exact: true });
  await resources.locator("summary").click();
  const resourceText = await resources.textContent();
  assert.ok(resourceText.includes("2 项资源问题") && resourceText.includes("2 项工具声明") && resourceText.includes("包外路径，未访问") && resourceText.includes("fixture_docs") && resourceText.includes("连接及可用性未核验"));
  assert.ok(resourceText.includes("SKILL.json") && resourceText.includes("agents/openai.yaml") && resourceText.includes("FIXTURE_ACCESS_KEY") && resourceText.includes("按来源分别列出"));
  assert.ok(!resourceText.includes("FIXTURE_SECRET") && !resourceText.includes("https://"));
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      await openMore(); await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await page.getByRole("button", { name: "更多", exact: true }).click();
    }
    await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    await resources.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const box = await resources.evaluate(node => { const rect = node.getBoundingClientRect(), nav = document.querySelector(".global-tabbar").getBoundingClientRect(), header = document.querySelector(".topbar"); return { width: node.clientWidth, scrollWidth: node.scrollWidth, top: rect.top, bottom: rect.bottom, navTop: nav.top, headerBottom: header?.getBoundingClientRect().bottom ?? 80 }; });
    assert.ok(box.scrollWidth <= box.width + 2 && box.top >= box.headerBottom && box.bottom < box.navTop, JSON.stringify(box));
    const file = path.join(temporary, `skill-resources-${width}-${theme}.png`); await page.screenshot({ path: file }); screenshots.push(file); resourceGeometry.push({ viewportWidth: width, viewportHeight: height, theme, ...box });
  }
  await resources.locator("summary").click();
  const manifests = preview.getByLabel("director-fixture 依赖清单与版本要求", { exact: true });
  assert.equal(await manifests.evaluate(node => node.open), false); await manifests.locator("summary").click();
  const manifestText = await manifests.textContent();
  assert.ok(manifestText.includes("2 条依赖声明") && manifestText.includes("1 项版本要求") && manifestText.includes("版本符合；非运行验证") && manifestText.includes("Pillow") && manifestText.includes("fixture-never-installed"));
  assert.ok(manifestText.includes("不代表依赖已安装") && !manifestText.includes("FIXTURE_SECRET") && !manifestText.includes("https://"));
  for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height });
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      await openMore(); await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await page.getByRole("button", { name: "更多", exact: true }).click();
    }
    await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    await manifests.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const box = await manifests.evaluate(node => { const rect = node.getBoundingClientRect(), nav = document.querySelector(".global-tabbar").getBoundingClientRect(), header = document.querySelector(".topbar"); return { width: node.clientWidth, scrollWidth: node.scrollWidth, top: rect.top, bottom: rect.bottom, navTop: nav.top, headerBottom: header?.getBoundingClientRect().bottom ?? 80 }; });
    assert.ok(box.scrollWidth <= box.width + 2 && box.top >= box.headerBottom && box.bottom < box.navTop, JSON.stringify(box));
    const file = path.join(temporary, `skill-manifests-${width}-${theme}.png`); await page.screenshot({ path: file }); screenshots.push(file); manifestGeometry.push({ viewportWidth: width, viewportHeight: height, theme, ...box });
  }
  await app.evaluate(() => { globalThis.skillUpdateFixture.mutateSource(); globalThis.skillUpdateFixture.approve(true); });
  await preview.getByRole("button", { name: "确认更新…", exact: true }).click(); await settings.getByRole("status").filter({ hasText: "技能已更新" }).waitFor();
  const stats = await app.evaluate(() => globalThis.skillUpdateFixture.stats()); assert.deepEqual([stats.version, stats.enabled, stats.backups, stats.candidateVersion], ["2", false, 1, "9"]);
  assert.equal(stats.resourceInspection.issueCount, 2); assert.equal(stats.resourceInspection.toolCount, 2);
  assert.deepEqual(stats.resourceInspection.tools.map(tool => [tool.document, tool.name]), [["SKILL.json", "FIXTURE_ACCESS_KEY"], ["agents/openai.yaml", "fixture_docs"]]);
  assert.equal(stats.dependencyInspection.packageCount, 2); assert.equal(stats.dependencyInspection.checkedManifests, 2); assert.equal(stats.dependencyInspection.runtimes[0].state, "compatible");
  assert.deepEqual([stats.network, stats.subprocesses, stats.generationAttempts, stats.jobs], [0, 0, 0, 0]); assert.equal(stats.pickers, 3); assert.equal(stats.confirmations.length, 2);
  await page.reload(); await open(); await updateSource.waitFor(); assert.ok((await settings.textContent()).includes("v2"));
  const persistence = await app.evaluate(() => globalThis.skillUpdateFixture.shutdown()); assert.deepEqual(errors, []);
  evidence = { attemptId, startedAt, verifiedAt: new Date().toISOString(), outcome: "passed", temporary, screenshots, geometry, resourceGeometry, manifestGeometry, ...persistence, nativeSourceChooser: "fixture", nativeConfirmation: "fixture", realModel: false, realPlatform: false };
} catch (error) { failure = error; }
finally { if (app) { await app.close(); const exit = await exited; if (exit.code !== 0 || exit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(exit)}`); if (evidence) evidence.nativeExit = exit; } }
if (!failure) try { assert.deepEqual(hashes(), beforeHashes); } catch (error) { failure = error; }
if (failure) { fs.writeFileSync(attemptFile, JSON.stringify({ attemptId, startedAt, status: "failed", temporary, error: String(failure.stack ?? failure) }, null, 2)); throw failure; }
evidence.hashes = beforeHashes; fs.writeFileSync(reportFile, JSON.stringify(evidence, null, 2)); fs.writeFileSync(attemptFile, JSON.stringify({ attemptId, startedAt, status: "passed", temporary, reportSha256: createHash("sha256").update(fs.readFileSync(reportFile)).digest("hex") }, null, 2));
console.log(JSON.stringify({ reportFile, ...evidence }, null, 2));
