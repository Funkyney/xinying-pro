import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-resolution-native-")), reportFile = path.join(repo, "test-results/ai-skill-resolution.json"), attemptFile = path.join(repo, "test-results/ai-skill-resolution-attempt.json");
const attemptDirectory = path.join(repo, "test-results", `ai-skill-resolution-${attemptId}`); fs.mkdirSync(attemptDirectory, { recursive: true });
for (const [file, name] of [[reportFile, "previous-report.json"], [attemptFile, "previous-attempt.json"]]) if (fs.existsSync(file)) fs.copyFileSync(file, path.join(attemptDirectory, name), fs.constants.COPYFILE_EXCL);
const attempt = value => { const text = JSON.stringify({ attemptId, startedAt, temporary, ...value }, null, 2); fs.writeFileSync(attemptFile, text); fs.writeFileSync(path.join(attemptDirectory, "attempt.json"), text); };
attempt({ status: "running" });
const renderer = fs.readdirSync(path.join(repo, "dist/assets")).filter(file => /\.(?:js|css)$/.test(file)).map(file => "dist/assets/" + file);
const files = ["src/main/ai/skills.ts", "src/main/ai/skill-dependency-resolution.ts", "src/main/ai/skill-manifests.ts", "src/main/ai/skill-version-requirements.ts", "src/main/ai/python-runtime.ts", "src/main/ai/service.ts", "src/main/ai/ipc.ts", "src/main/preload.ts", "src/shared/ai-contracts.ts", "src/shared/ipc.ts", "src/renderer/AiSkillsSettings.tsx", "src/renderer/AiSkillDependencyCheck.tsx", "src/renderer/ai-director.css", "scripts/fixtures/ai-skill-resolution.cjs", "scripts/verify-ai-skill-resolution.mjs", "dist/index.html", "dist-electron/main/ai/skills.js", "dist-electron/main/ai/skill-dependency-resolution.js", "dist-electron/main/ai/skill-manifests.js", "dist-electron/main/ai/skill-version-requirements.js", "dist-electron/main/ai/python-runtime.js", "dist-electron/main/ai/service.js", "dist-electron/main/ai/ipc.js", "dist-electron/main/preload.js", ...renderer];
files.push("src/main/ai/skill-python-imports.ts", "dist-electron/main/ai/skill-python-imports.js", "tests/ai-skill-python-imports.test.ts", "tests/ai-skill-resolution.test.ts", "tests/ai-skill-resolution-ui.test.ts");
files.push("src/main/ai/skill-node-imports.ts", "dist-electron/main/ai/skill-node-imports.js", "tests/ai-skill-node-imports.test.ts", "package.json", "package-lock.json", "node_modules/@babel/parser/lib/index.js", "node_modules/@babel/parser/package.json", "node_modules/@babel/parser/LICENSE");
const hashes = () => Object.fromEntries(files.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex")])), before = hashes();
const screenshots = [], geometry = [], importGeometry = []; let app, exited, failure, evidence;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/ai-skill-resolution.cjs"), repo, temporary], cwd: temporary, env });
  exited = new Promise(resolve => app.process().once("exit", (code, signal) => resolve({ code, signal })));
  const page = await app.firstWindow(), errors = []; page.setDefaultTimeout(12_000); page.on("pageerror", error => errors.push(error.message));
  const openMore = async () => { const more = page.getByRole("button", { name: "更多", exact: true }); if (await page.locator(".global-tabbar").evaluate(node => node.classList.contains("compact"))) await more.click(); if (await more.getAttribute("aria-expanded") !== "true") await more.click(); await page.getByRole("region", { name: "更多功能", exact: true }).waitFor(); };
  const open = async () => { await openMore(); await page.getByRole("button", { name: "设置", exact: true }).click(); };
  await open(); const settings = page.getByRole("region", { name: "AI 技能管理", exact: true }), panel = settings.getByLabel("resolution-fixture 本机依赖定位", { exact: true }); await panel.waitFor();
  assert.equal((await app.evaluate(() => globalThis.skillResolutionFixture.stats())).probes.length, 0); assert.equal(await panel.evaluate(node => node.open), false); await panel.locator("summary").click();
  const select = panel.getByLabel("resolution-fixture 依赖定位脚本", { exact: true }), button = panel.getByRole("button", { name: "检查依赖位置", exact: true });
  assert.equal(await select.inputValue(), ""); assert.equal(await button.isDisabled(), true);
  const result = panel.getByRole("region", { name: "resolution-fixture 依赖定位结果", exact: true });
  const run = async script => { await select.selectOption(script); await button.click(); await result.getByRole("status").filter({ hasText: "定位检查完成" }).waitFor(); };
  for (const script of ["scripts/main.cjs", "scripts/main.py"]) {
    await run(script); const text = await result.textContent();
    assert.ok(text.includes(script.endsWith("py") ? "定位到分发包元数据" : "定位到模块入口")); assert.ok(text.includes("当前检查范围未定位到")); assert.ok(text.includes("不是运行验收"));
    assert.ok(!text.includes("FIXTURE_SECRET") && !text.includes("SECRET_MARKER") && !text.includes("SECRET_ADDRESS"));
    assert.ok(text.includes("包版本符合（非运行验收）") && text.includes("包版本不符合") && text.includes("包版本未核验"));
    const packages = result.locator(":scope > ul > li"); assert.equal(await packages.count(), 5);
    if (script.endsWith("py")) {
      assert.equal(await packages.filter({ hasText: "条件未求值" }).count(), 1);
      assert.equal(await packages.filter({ hasText: "包版本不符合" }).count(), 1);
      const imports = result.getByRole("region", { name: "resolution-fixture Python 静态导入检查", exact: true });
      assert.equal(await imports.locator("li").count(), 6);
      assert.ok((await imports.textContent()).includes("1 处相对导入、1 处疑似动态导入未定位"));
      assert.ok((await imports.locator("li").filter({ hasText: "fixture_python_missing" }).textContent()).includes("当前隔离路径未定位到"));
      assert.ok((await imports.locator("li").filter({ hasText: "fixture_parent" }).textContent()).includes("定位到顶层候选（脚本相邻目录）"));
      assert.ok((await imports.locator("li").filter({ hasText: "fixture_optional_missing" }).textContent()).includes("不代表本次必需"));
      assert.ok(!(await imports.textContent()).includes("SECRET_DYNAMIC"));
    } else {
      assert.ok((await packages.filter({ hasText: "fixture-prerelease" }).textContent()).includes("2.0.0-beta.2+fixture.1"));
      assert.equal(await packages.filter({ hasText: "包版本不符合" }).count(), 1);
      const imports = result.getByRole("region", { name: "resolution-fixture Node.js 静态引用检查", exact: true });
      assert.equal(await imports.locator("li").count(), 6);
      assert.ok((await imports.textContent()).includes("1 处相对引用、1 处动态／自定义查找、1 处其他引用未定位"));
      assert.ok((await imports.locator("li").filter({ hasText: "fixture-package/sub" }).textContent()).includes("require：当前包内路径未定位到 · import：定位到入口"));
      assert.ok((await imports.locator("li").filter({ hasText: "fixture-node-missing" }).textContent()).includes("当前包内路径未定位到"));
      assert.ok((await imports.locator("li").filter({ hasText: "@fixture/scoped/entry" }).textContent()).includes("import：定位到入口"));
      assert.ok((await imports.locator("li").filter({ hasText: "fixture-optional-missing" }).textContent()).includes("不代表本次必需"));
      assert.ok(!(await imports.textContent()).includes("SECRET_DYNAMIC"));
    }
    for (const [width, height] of [[1440, 1000], [1120, 760]]) for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width, height });
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) { await openMore(); await page.getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click(); await page.getByRole("button", { name: "更多", exact: true }).click(); }
      await button.scrollIntoViewIfNeeded();
      await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
      const box = await button.evaluate(node => { const p = node.closest("details"), rect = node.getBoundingClientRect(), nav = document.querySelector(".global-tabbar").getBoundingClientRect(); return { width: p.clientWidth, scrollWidth: p.scrollWidth, top: rect.top, bottom: rect.bottom, navTop: nav.top, selectHeight: p.querySelector("select").getBoundingClientRect().height, captionOpacity: Number(getComputedStyle(p.querySelector(".ai-caption")).opacity), topmost: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node }; });
      assert.ok(box.scrollWidth <= box.width + 2 && box.top >= 80 && box.bottom < box.navTop && box.topmost && box.selectHeight >= 38 && box.captionOpacity >= .86, JSON.stringify(box));
      const file = path.join(temporary, `skill-resolution-${script.endsWith("py") ? "python" : "node"}-${width}-${theme}.png`); await page.screenshot({ path: file }); screenshots.push(file); geometry.push({ script, viewportWidth: width, viewportHeight: height, theme, ...box });
      {
        const language = script.endsWith("py") ? "Python 静态导入检查" : "Node.js 静态引用检查";
        const imports = result.getByRole("region", { name: `resolution-fixture ${language}`, exact: true });
        await imports.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const bounds = await imports.evaluate(node => { const rect = node.getBoundingClientRect(), nav = document.querySelector(".global-tabbar").getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, width: node.clientWidth, scrollWidth: node.scrollWidth, navTop: nav.top, modules: node.querySelectorAll("li").length }; });
        assert.ok(bounds.width + 2 >= bounds.scrollWidth && bounds.top >= 80 && bounds.bottom < bounds.navTop && bounds.modules === 6, JSON.stringify(bounds));
        const image = path.join(temporary, `skill-${script.endsWith("py") ? "python" : "node"}-imports-${width}-${theme}.png`); await page.screenshot({ path: image }); screenshots.push(image); importGeometry.push({ script, viewportWidth: width, viewportHeight: height, theme, ...bounds });
      }
    }
  }
  // Delay only stdin for the fixed, real helper. No fake interpreter or fake package result.
  await select.selectOption("scripts/main.cjs"); await app.evaluate(() => globalThis.skillResolutionFixture.hold()); await button.click();
  await page.waitForFunction(() => document.body.textContent.includes("正在用本机解释器定位依赖")); await panel.getByRole("button", { name: "停止检查", exact: true }).click();
  await panel.getByRole("alert").filter({ hasText: "停止" }).waitFor(); assert.equal((await app.evaluate(() => globalThis.skillResolutionFixture.stats())).liveProbeProcesses, 0);
  // Package edits during an in-flight lookup must invalidate its target, not turn an old result into current readiness.
  await app.evaluate(() => globalThis.skillResolutionFixture.hold()); await button.click(); await page.waitForFunction(() => document.body.textContent.includes("正在用本机解释器定位依赖"));
  await app.evaluate(() => { const f = globalThis.skillResolutionFixture; f.change(); f.release(f.stats().probes.length - 1); });
  await panel.getByRole("alert").filter({ hasText: "发生变化" }).waitFor(); assert.equal(await result.count(), 0); await app.evaluate(() => globalThis.skillResolutionFixture.restore());
  // Navigating away cancels precisely this lookup and waits for its process to terminate.
  await app.evaluate(() => globalThis.skillResolutionFixture.hold()); await button.click(); await page.waitForFunction(() => document.body.textContent.includes("正在用本机解释器定位依赖"));
  await page.getByRole("button", { name: "总览", exact: true }).click();
  await app.evaluate(() => globalThis.skillResolutionFixture.drain());
  await open(); await panel.waitFor(); assert.equal(await result.count(), 0); assert.equal((await app.evaluate(() => globalThis.skillResolutionFixture.stats())).liveProbeProcesses, 0);
  await page.reload(); await open(); await panel.waitFor(); assert.equal(await result.count(), 0);
  const persistence = await app.evaluate(() => globalThis.skillResolutionFixture.shutdown()); assert.deepEqual(errors, []);
  assert.equal(persistence.probes.length, 5); assert.ok(persistence.probes.every(probe => probe.closed)); assert.deepEqual([persistence.network, persistence.generationAttempts, persistence.confirmations, persistence.prohibitedProcesses], [0, 0, 0, 0]);
  const python = persistence.probes.find(probe => probe.runtime === "python").pythonImports;
  assert.equal(python.status, "parsed"); assert.equal(python.moduleCount, 6); assert.equal(python.relativeImportCount, 1); assert.equal(python.dynamicImportCount, 1);
  assert.ok(python.modules.some(item => item.name === "fixture_python_missing" && item.state === "missing"));
  const node = persistence.probes.find(probe => probe.runtime === "node" && probe.nodeImports).nodeImports;
  assert.equal(node.status, "parsed"); assert.equal(node.moduleCount, 6); assert.equal(node.relativeImportCount, 1); assert.equal(node.dynamicImportCount, 1); assert.equal(node.unsupportedImportCount, 1);
  assert.ok(node.modules.some(item => item.name === "fixture-package/sub" && item.commonjs === "missing" && item.esm === "located"));
  evidence = { attemptId, startedAt, verifiedAt: new Date().toISOString(), outcome: "passed", temporary, screenshots, geometry, importGeometry, ...persistence, realNodeRuntime: true, realManagedPython: true, pythonStaticImportsVerified: true, nodeStaticReferencesVerified: true, skillParserNotLoaded: true, pythonImportsExecuted: false, nodeReferencesExecuted: false, packageVersionComparisons: ["npm-match", "npm-mismatch", "npm-prerelease", "npm-tag-unknown", "python-match", "python-mismatch", "python-condition-unknown", "python-address-unknown"], realModel: false, realPlatform: false, delayedStdin: "fixture-only" };
} catch (error) { failure = error; }
finally { if (app) { await app.close(); const exit = await exited; if (exit.code !== 0 || exit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(exit)}`); if (evidence) evidence.nativeExit = exit; } }
if (!failure) try { assert.deepEqual(hashes(), before); } catch (error) { failure = error; }
if (failure) { attempt({ status: "failed", error: String(failure.stack ?? failure) }); throw failure; }
evidence.hashes = before; const serialized = JSON.stringify(evidence, null, 2); fs.writeFileSync(reportFile, serialized); fs.writeFileSync(path.join(attemptDirectory, "report.json"), serialized); attempt({ status: "passed", reportSha256: createHash("sha256").update(fs.readFileSync(reportFile)).digest("hex") }); console.log(JSON.stringify({ reportFile, ...evidence }, null, 2));
