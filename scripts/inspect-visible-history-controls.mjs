import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Read only the already rendered controls; no navigation, remote read, reuse,
// context switch, draft write, upload or generation. Never exports prompts.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok(process.argv.length === 3 || process.argv.length === 4 && process.argv[3] === "--scan-local-projects");
const scan = process.argv[3] === "--scan-local-projects";
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const endpoint = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview/data/preview-browser.json"), "utf8"));
assert.ok(Number.isInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const pages = browser.contexts().flatMap(c => c.pages()).filter(page => {
    try { const u = new URL(page.url()); return u.protocol === "file:" && !u.search && !u.hash
      && fileURLToPath(u) === path.join(layout.directory, "resources/app.asar/dist/index.html"); } catch { return false; }
  });
  assert.equal(pages.length, 1);
  const result = await pages[0].evaluate(async scan => {
    const api = window.xinying;
    const status = await window.xinying.officialMcp.status();
    const before = { projects: JSON.stringify(await api.projects.list()), jobs: JSON.stringify(await api.jobs.list()) };
    const scans = [];
    if (scan) {
      const catalog = await api.platformProjects.catalog();
      const local = JSON.parse(before.projects);
      const ids = catalog.projects.filter(p => p.available && !local.some(draft => draft.platformProjectId === p.id)).slice(0, 4).map(p => p.id);
      for (const projectId of ids) {
        const project = catalog.projects.find(p => p.id === projectId);
        const item = { projectId, name: project.name, localDraftCount: local.filter(p => p.platformProjectId === projectId).length, currentTarget: project.remoteId === status.remoteProjectId, sessions: [] };
        try {
          const directory = await api.websiteHistory.conversations(projectId);
          item.conversationCount = directory.items.length;
          for (const session of directory.items.slice(0, 2)) {
            try {
              const page = await api.websiteHistory.page(projectId, session.id);
              item.sessions.push({ sessionId: session.id, entries: page.entries.map(e => ({ eventId: e.eventId,
                reason: e.editUnavailableReason, modelName: e.settings.modelName, mode: e.settings.mode,
                settingsPresent: Object.keys(e.settings), materialCount: e.source.materials.length })) });
            } catch (error) { item.sessions.push({ sessionId: session.id, error: String(error) }); }
          }
        } catch (error) { item.error = String(error); }
        scans.push(item);
      }
    }
    const after = await api.officialMcp.status();
    if (status.remoteProjectId !== after.remoteProjectId || status.sessionId !== after.sessionId
      || JSON.stringify(await api.projects.list()) !== before.projects || JSON.stringify(await api.jobs.list()) !== before.jobs) throw Error("Observed state changed; no mutation performed by inspector");
    return { target: { project: status.remoteProjectId, session: status.sessionId, connected: status.connected },
      browserOpen: Boolean(document.querySelector(".website-history-browser[open]")),
      notices: [...document.querySelectorAll(".website-history-continuation,.project-conversation-notice,.project-conversation-error")].map(node => node.textContent),
      entries: [...document.querySelectorAll(".conversation-history-entry")].map(node => {
        const button = [...node.querySelectorAll("button")].find(b => b.textContent.includes("重新编辑"));
        return { disabled: button?.disabled, reason: button?.title,
          hints: [...node.querySelectorAll("small.conversation-history-hint")].map(n => n.textContent),
          specification: node.querySelector(".conversation-history-entry-content > span")?.textContent };
      }), ...(scan ? { scans } : {}), mutation: false };
  }, scan);
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
