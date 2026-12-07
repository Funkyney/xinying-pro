import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { WebsiteHistoryService } from "../dist-electron/main/website-history-service.js";
import { websiteHistoryRequestScript } from "../dist-electron/main/website-history-bridge.js";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Explicit, read-only diagnosis of the user's preview's own website session.
// No navigation, Cookies, storage, headers, OAuth reuse, production DB, context
// switch, draft writes, upload, generation or retry of an accepted task.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 4);
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const requested = process.argv[3]; assert.match(requested, /^[A-Za-z0-9_-]{1,512}$/);
const receipt = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview/data/preview-browser.json"), "utf8"));
assert.ok(Number.isInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const pages = browser.contexts().flatMap(context => context.pages());
  const renderer = pages.filter(page => {
    try {
      const url = new URL(page.url()); if (url.protocol !== "file:" || url.search || url.hash) return false;
      return fileURLToPath(url) === path.join(layout.directory, "resources/app.asar/dist/index.html");
    } catch { return false; }
  });
  assert.equal(renderer.length, 1);
  const app = renderer[0];
  const snapshot = () => app.evaluate(async () => {
    const status = await window.xinying.officialMcp.status();
    return { projectId: status.remoteProjectId, sessionId: status.sessionId, connected: status.connected,
      jobs: (await window.xinying.jobs.list()).map(job => job.id),
      projects: (await window.xinying.projects.list()).map(project => JSON.stringify(project)) };
  });
  const before = await snapshot();
  const catalog = await app.evaluate(() => window.xinying.platformProjects.catalog());
  const websites = pages.filter(page => {
    try { const url = new URL(page.url()); return url.protocol === "https:" && ["blueaivideo.com", "www.blueaivideo.com"].includes(url.hostname); } catch { return false; }
  });
  assert.equal(websites.length, 1, "Open/login to the preview's own website first; no browser was opened or redirected");
  const website = websites[0], reads = [];
  const read = async query => {
    reads.push(query.kind);
    const result = await website.evaluate(websiteHistoryRequestScript(query));
    assert.equal(result?.ok, true, `Read-only ${query.kind} failed safely`);
    return result.data;
  };
  const initialUser = await read({ kind: "account" });
  const core = { getPlatformCatalog: () => structuredClone(catalog) };
  const service = new WebsiteHistoryService(core, read);
  const reports = [];
  for (const projectId of new Set([requested, before.projectId])) {
    if (!projectId) continue;
    const project = catalog.projects.find(project => project.id === projectId && project.available); assert.ok(project);
    const directory = await service.conversations(projectId);
    const first = directory.items[0];
    const history = first ? await service.page(projectId, first.id) : null;
    reports.push({ projectId, complete: directory.complete, conversations: directory.items.length,
      firstHistoryRecords: history?.entries.length ?? 0, firstHistoryHasMore: history?.hasMore ?? false,
      originalEventEditable: history?.entries.filter(entry => !entry.editUnavailableReason).length ?? 0 });
    assert.equal(directory.complete, true, "Did not label a partial directory as a successful live verification");
  }
  assert.deepEqual(await read({ kind: "account" }), initialUser);
  assert.deepEqual(await snapshot(), before, "Local drafts/jobs or MCP target changed");
  const report = { ok: true, sourceBridgeAndServiceOnRealWebsite: true, runningPackageDirectory: layout.directory,
    projects: reports, sameLoginAcrossProjects: true, mcpTargetAndDraftsUnchanged: true,
    readKinds: [...new Set(reads)], credentialsReadOrExported: false, uploads: 0, generations: 0,
    runningPackagePatched: false, published: false, checkedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(repo, "test-results/website-history-live-read.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
