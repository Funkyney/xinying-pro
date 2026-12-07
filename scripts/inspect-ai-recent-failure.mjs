import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Read the currently selected local AI conversation and bounded failure
// evidence only. No messages, model calls, retries, uploads, remote queries or
// target changes. Do not return settings, headers, keys or browser profiles.
assert.equal(process.argv.length, 3);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layout = pureMcpPreviewLayout(process.argv[2], repo);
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
  assert.equal(pages.length, 1);
  const result = await pages[0].evaluate(async () => {
    const clean = value => String(value ?? "").replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted-key]").replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]").slice(0, 6000);
    const api = window.xinying.ai, id = localStorage.getItem("xinying:ai-conversation");
    if (!id) throw Error("No selected AI conversation; no conversation created");
    const status = await api.status(), detail = await api.conversation(id);
    const plan = detail.generationPlan, submission = detail.generationSubmission;
    return { checkedAt: new Date().toISOString(), conversationId: id,
      status: { configured: status.configured, running: status.running, operationInProgress: status.operationInProgress, model: status.model },
      models: detail.conversation.generationModels, modelsRevision: detail.conversation.generationModelsRevision,
      activity: detail.activity ? { stage: clean(detail.activity.stage), error: clean(detail.activity.error) } : null,
      visibleAlerts: [...document.querySelectorAll('[role="alert"]')].map(node => clean(node.textContent)),
      messages: detail.messages.slice(-8).map(message => ({ id: message.id, role: message.role, status: message.status, createdAt: message.createdAt, text: clean(message.text) })),
      executions: detail.executions?.slice(-3),
      plan: plan ? { id: plan.id, revision: plan.revision, modelRevision: plan.generationModelsRevision, settings: plan.manifest.settings, materialCount: plan.manifest.materials.length } : null,
      submission: submission ? { id: submission.id, status: submission.status, stage: submission.stage, error: clean(submission.error), jobs: submission.jobs } : null,
      modifiedOrSubmitted: false };
  });
  const output = path.join(layout.outputRoot, `ai-recent-failure-${Date.now()}.json`);
  fs.writeFileSync(output, JSON.stringify(result, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...result, output }));
} finally { await browser.close(); }
