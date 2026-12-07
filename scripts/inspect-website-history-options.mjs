import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { websiteHistoryRequestScript } from "../dist-electron/main/website-history-bridge.js";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Diagnose only the history already open in the owned preview. Fixed read
// endpoint; no login/navigation/context changes, credentials, uploads or CREATE.
// Project content, prompts, material URLs/IDs and raw responses stay in origin.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok(process.argv.length === 3 || process.argv.length === 5);
const requestedProjectName = process.argv[3], requestedSession = process.argv[4];
if (requestedSession) assert.match(requestedSession, /^[A-Za-z0-9_-]{1,512}$/);
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const receipt = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview/data/preview-browser.json"), "utf8"));
assert.ok(Number.isInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const pages = browser.contexts().flatMap(context => context.pages());
  const apps = pages.filter(page => {
    try { const u = new URL(page.url()); return u.protocol === "file:" && !u.search && !u.hash
      && fileURLToPath(u) === path.join(layout.directory, "resources/app.asar/dist/index.html"); } catch { return false; }
  });
  assert.equal(apps.length, 1);
  const app = apps[0];
  const snapshot = () => app.evaluate(async () => {
    const s = await window.xinying.officialMcp.status();
    return { project: s.remoteProjectId, session: s.sessionId, connected: s.connected,
      drafts: JSON.stringify(await window.xinying.projects.list()), jobs: JSON.stringify(await window.xinying.jobs.list()) };
  });
  const before = await snapshot(); assert.ok(before.connected && before.project && before.session);
  if (!requestedSession) assert.equal(await app.locator(".website-history-continuation").count(), 1, "No visible history; did not choose another");
  const source = requestedSession ? "" : await app.locator(".website-history-continuation").innerText();
  let selected = requestedSession ?? / · ([A-Za-z0-9_-]{1,512})\s*\n生成目标：/.exec(source)?.[1]; assert.ok(selected, "No explicit history source; did not choose another");
  const catalog = await app.evaluate(() => window.xinying.platformProjects.catalog());
  const visibleProjectName = requestedProjectName ?? (await app.locator(".website-history-browser > header h2").innerText()).replace(/ · 官网历史$/, "");
  const projects = catalog.projects.filter(p => p.available && p.name === visibleProjectName);
  assert.equal(projects.length, 1, "Visible history project is ambiguous");
  const members = await app.evaluate(async ({ projectId, sessionId }) => (await window.xinying.websiteHistory.conversations(projectId)).items
    .filter(row => row.id === sessionId || sessionId.length >= 8 && sessionId.length <= 12 && row.id.startsWith(sessionId)).map(row => row.id),
    { projectId: projects[0].id, sessionId: selected });
  assert.equal(members.length, 1, "Source is not uniquely in the requested project's directory; did not read another");
  selected = members[0];
  const websites = browser.contexts().flatMap(context => context.pages()).filter(page => { try { const u = new URL(page.url()); return u.protocol === "https:"
    && ["blueaivideo.com", "www.blueaivideo.com"].includes(u.hostname); } catch { return false; } });
  assert.equal(websites.length, 1);
  const query = websiteHistoryRequestScript({ kind: "history", projectId: projects[0].remoteId, sessionId: selected });
  const projected = await websites[0].evaluate(`(async () => {
    const response = await (${query});
    if (!response?.ok || !Array.isArray(response.data?.grouped_records)) throw Error("Fixed history read failed");
    const shape = v => v === undefined ? "missing" : v === null ? "null" : Array.isArray(v) ? { array: v.map(shape) }
      : typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k,x]) => [k,shape(x)]))
        : typeof v === "string" ? { stringLength: v.length, ...(v === "web_search" ? { known: v } : {}) } : v;
    return response.data.grouped_records.map(r => {
      const p = r.task_create_params ?? r.task_create_parmas ?? {};
      return { eventId: r.event_id, tools: shape(p.tools), inspiration: shape(p.inspiration), promptInspiration: shape(p.promptInspiration_dict),
        options: Object.fromEntries(["background_color","image_generation_numbers","is_final_from_draft","duration","generateAudio","auto_portrait_audit","prompt_optimizer","is_draft","enhance_video_hd","web_search"].map(k=>[k,shape(p[k])])) };
    });
  })()`);
  const reasons = await app.evaluate(async ({ projectId, sessionId }) => {
    const value = await window.xinying.websiteHistory.page(projectId, sessionId);
    return value.entries.map(e => ({ eventId: e.eventId, reason: e.editUnavailableReason, presentSettings: Object.keys(e.settings) }));
  }, { projectId: projects[0].id, sessionId: selected });
  assert.deepEqual(await snapshot(), before);
  console.log(JSON.stringify({ explicitlySelectedHistoryOnly: true, projected, reasons, draftsAndMcpTargetUnchanged: true, uploads: 0, generations: 0, credentialsRead: false }));
} finally { await browser.close(); }
