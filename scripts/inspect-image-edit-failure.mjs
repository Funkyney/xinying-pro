import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Bounded observation of this app's own public API/UI. No submission, upload,
// context switch, credential access, browser-profile inspection or task retry.
assert.equal(process.argv.length, 3);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const profile = path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview");
const read = file => { const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink()); return JSON.parse(fs.readFileSync(file, "utf8")); };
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
    const clean = value => String(value ?? "").replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]").replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]").slice(0, 1500);
    const api = window.xinying, before = await api.officialMcp.status();
    const id = localStorage.getItem("xinying:ai-conversation");
    const detail = id ? await api.ai.conversation(id) : null;
    const drafts = Object.keys(localStorage).filter(key => key.startsWith("xinying:chat-image-quick-edit:v1:")).slice(-12).map(key => {
      const draft = JSON.parse(localStorage.getItem(key));
      return { key, requestId: draft.requestId, modelName: draft.modelName, aspectRatio: draft.aspectRatio, resolution: draft.resolution, attempted: draft.attempted, prompt: clean(draft.prompt) };
    });
    const catalog = !before.busy && before.connected ? await api.generationCapabilities("image-generation") : null;
    const after = await api.officialMcp.status();
    if (before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId) throw Error("Binding changed during observation");
    return { checkedAt: new Date().toISOString(), alerts: [...document.querySelectorAll('[role="alert"],.ai-image-quick-edit [role="status"]')].map(node => clean(node.textContent)), drafts,
      imageEditMessages: detail?.messages.filter(value => value.imageEdit).slice(-6).map(value => ({ id: value.id, input: { modelName: value.imageEdit.input.modelName, autoPortraitAudit: value.imageEdit.input.autoPortraitAudit }, phase: value.imageEdit.phase })),
      catalog, bindingUnchanged: true, generated: false };
  });
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
