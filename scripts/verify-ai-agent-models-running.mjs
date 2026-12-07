import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Open the AI director in the explicitly replaced local preview, inspect only
// model controls and public status. Do not type, switch models/targets, send,
// create a conversation or call a model/official business capability.
assert.equal(process.argv.length, 3);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layout = pureMcpPreviewLayout(process.argv[2], repo);
assert.equal(layout.metadata.xinyingAgentModels, "single-agent-human-model-lock-v1");
const profile = path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview");
const read = file => {
  const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink());
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpoint = read(path.join(profile, "data/preview-browser.json"));
assert.ok(Number.isInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try { return fileURLToPath(page.url()) === path.join(layout.archive, "dist/index.html"); } catch { return false; }
  });
  assert.equal(pages.length, 1, "Exact updated renderer missing");
  const page = pages[0];
  const before = await page.evaluate(async () => ({ official: await window.xinying.officialMcp.status(), jobIds: (await window.xinying.jobs.list()).map(item => item.id) }));
  if (!(await page.locator(".ai-composer").isVisible())) {
    await page.locator(".global-director-button").click();
  }
  await page.getByRole("combobox", { name: "生图模型", exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".ai-agent-models")?.disabled === false);
  const ui = await page.locator(".ai-composer").evaluate(node => ({
    imageModel: node.querySelector('[aria-label="生图模型"]').value,
    videoModel: node.querySelector('[aria-label="视频模型"]').value,
    agentCount: node.querySelectorAll(".ai-agent-badge").length,
    oldModeSwitchCount: node.querySelectorAll('[aria-label="创作模式"]').length,
    fullAccessPresent: Boolean(node.querySelector('[aria-label="完全访问"]')),
    horizontalOverflow: node.scrollWidth > node.clientWidth,
  }));
  assert.equal(ui.agentCount, 1); assert.equal(ui.oldModeSwitchCount, 0); assert.equal(ui.fullAccessPresent, true); assert.equal(ui.horizontalOverflow, false);
  const after = await page.evaluate(async () => ({ official: await window.xinying.officialMcp.status(), ai: await window.xinying.ai.status(), skills: await window.xinying.ai.skills(), jobIds: (await window.xinying.jobs.list()).map(item => item.id) }));
  assert.deepEqual(after.jobIds, before.jobIds);
  for (const key of ["connected", "enabled", "remoteProjectId", "sessionId"]) assert.equal(after.official[key], before.official[key]);
  const report = { ok: true, checkedAt: new Date().toISOString(), packageDirectory: layout.directory, ui,
    aiConfigured: after.ai.configured, thinkingModel: after.ai.model, seedance20Enabled: after.skills.some(skill => skill.name === "seedance-20" && skill.enabled),
    officialBindingPreserved: true, jobListPreserved: true, sentOrGenerated: false, credentialsReadOrExported: false, published: false };
  fs.writeFileSync(path.join(layout.outputRoot, "agent-models-live-ui.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
