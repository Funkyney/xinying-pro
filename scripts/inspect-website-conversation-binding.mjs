import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { websiteHistoryRequestScript } from "../dist-electron/main/website-history-bridge.js";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Read fixed directory endpoints through the preview's own website client.
// Export only schema shapes, never references, user content or credentials.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 3);
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const receipt = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview/data/preview-browser.json"), "utf8"));
assert.ok(Number.isInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const pages = browser.contexts().flatMap(context => context.pages());
  const renderers = pages.filter(page => {
    try { const url = new URL(page.url()); return url.protocol === "file:" && !url.search && !url.hash
      && fileURLToPath(url) === path.join(layout.directory, "resources/app.asar/dist/index.html"); } catch { return false; }
  });
  assert.equal(renderers.length, 1);
  const app = renderers[0];
  const snapshot = () => app.evaluate(async () => {
    const s = await window.xinying.officialMcp.status();
    return { project: s.remoteProjectId, session: s.sessionId, connected: s.connected,
      drafts: JSON.stringify(await window.xinying.projects.list()), jobs: JSON.stringify(await window.xinying.jobs.list()) };
  });
  const before = await snapshot(); assert.ok(before.project && before.session && before.connected);
  const websites = pages.filter(page => { try { const u = new URL(page.url()); return u.protocol === "https:"
    && ["blueaivideo.com", "www.blueaivideo.com"].includes(u.hostname); } catch { return false; } });
  assert.equal(websites.length, 1);
  const website = websites[0];
  const read = async query => { const result = await website.evaluate(websiteHistoryRequestScript(query)); assert.equal(result?.ok, true); return result.data; };
  const account = await read({ kind: "account" });
  const project = await read({ kind: "project", projectId: before.project });
  const overview = await read({ kind: "overview", projectId: before.project, teamId: project.teamId });
  const legacy = await read({ kind: "sessions", projectId: before.project, page: 1 });
  const rows = [...(overview.projects?.independent ?? []), ...(overview.outside_sessions?.items ?? []),
    ...(overview.projects?.groups ?? []).flatMap(g => g.sessions ?? []), ...(overview.runtime_groups ?? []).flatMap(g => g.sessions ?? []), ...(legacy.sessions ?? [])];
  const allowedKeys = new Set(["context_ref", "mcp_context_ref", "project_id", "avp_session_id", "session_context", "session_kind", "workspace_mode", "runtime_agent_ref", "skill_ref", "mode", "type", "context"]);
  const shape = (value, depth = 0) => value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "object"
    ? depth >= 3 ? "object" : Object.fromEntries(Object.entries(value).filter(([key]) => allowedKeys.has(key)).map(([key, child]) => [key, shape(child, depth + 1)])) : typeof value;
  assert.deepEqual(await read({ kind: "account" }), account);
  assert.deepEqual(await snapshot(), before);
  console.log(JSON.stringify({ rowCount: rows.length, shapes: [...new Set(rows.map(row => JSON.stringify(shape(row))))].map(value => JSON.parse(value)),
    contextLikeRootFieldNames: [...new Set(rows.flatMap(row => Object.keys(row).filter(key => /^[A-Za-z_]{1,96}$/.test(key) && /context|ref/i.test(key))))],
    sessionContextFieldNames: [...new Set(rows.flatMap(row => row.session_context && typeof row.session_context === "object" && !Array.isArray(row.session_context)
      ? Object.keys(row.session_context).filter(key => /^[A-Za-z_]{1,96}$/.test(key)) : []))],
    contextAndDraftsUnchanged: true, referencesExported: false, switched: false, generated: false }));
} finally { await browser.close(); }
