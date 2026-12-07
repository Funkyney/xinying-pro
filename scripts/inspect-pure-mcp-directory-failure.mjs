import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Diagnosis only: public read-only directory pages from the ALREADY RUNNING
// owned preview. No sync/cache write, context selection, OAuth, upload or quit.
assert.equal(process.platform, "win32");
assert.equal(process.argv.length, 3);
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(directory), "win-unpacked");
assert.equal(packagedLayout(directory).localPreview, true);
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
const read = file => {
  const info = fs.lstatSync(file); assert.ok(info.isFile() && !info.isSymbolicLink());
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(read(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpointFile = path.join(profile, "data/preview-browser.json"), endpoint = read(endpointFile);
assert.ok(Number.isSafeInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const matches = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try {
      const url = new URL(page.url());
      if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url);
      return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(matches.length, 1); assert.deepEqual(read(endpointFile), endpoint);
  const result = await matches[0].evaluate(async () => {
    const api = window.xinying, before = await api.officialMcp.status();
    if (!before.connected || before.connecting || before.busy) throw Error("Own official connection not idle; no directory query");
    const drafts = await api.projects.list(), jobs = await api.jobs.list(), catalog = await api.platformProjects.catalog();
    const stable = JSON.stringify({ drafts, jobs, catalog });
    const unchanged = async () => {
      const after = await api.officialMcp.status();
      if (!after.connected || after.remoteProjectId !== before.remoteProjectId || after.sessionId !== before.sessionId
        || stable !== JSON.stringify({ drafts: await api.projects.list(), jobs: await api.jobs.list(), catalog: await api.platformProjects.catalog() })) {
        throw Error("Original scope or local data changed; stop diagnosis");
      }
    };
    const items = [], pages = [], fieldIssues = [];
    const checkText = (value, limit, empty) => {
      const issues = [];
      if (typeof value !== "string") return ["type"];
      if (!empty && value.length === 0) issues.push("empty");
      if (value.length > limit) issues.push("length");
      if (value.trim() !== value) issues.push("surrounding-whitespace");
      if (/[\u0000-\u001f\u007f]/.test(value)) issues.push("control-character");
      return issues;
    };
    let total, error = null, directoryComplete = false;
    for (let number = 1; number <= 20; number++) {
      await unchanged();
      let page;
      try { page = await api.officialMcp.projects("", number); }
      catch (value) { error = { stage: "public-projects-page", page: number, message: String(value.message) }; break; }
      await unchanged();
      pages.push({ page: page.page, pageSize: page.pageSize, count: page.items.length, total: page.total, hasMore: page.hasMore });
      if (total !== undefined && total !== page.total) { error = { stage: "total-changed" }; break; }
      total = page.total;
      for (const row of page.items) {
        const index = items.length;
        for (const field of ["contextRef", "projectId", "projectName", "groupId", "groupName", "teamId", "teamName", "spaceType"]) {
          const issues = checkText(row[field], field === "contextRef" ? 8192 : field === "spaceType" ? 64 : 512,
            !["contextRef", "projectId", "projectName"].includes(field));
          if (field === "projectId" && !/^[A-Za-z0-9_-]+$/.test(row[field])) issues.push("identifier-characters");
          if (issues.length) fieldIssues.push({ index, field, issues });
        }
        items.push(row);
      }
      if (!page.hasMore) { directoryComplete = true; break; }
      if (!page.items.length) { error = { stage: "empty-more-page" }; break; }
    }
    // Diagnose the production catalog's exact identity relationships without
    // returning names, opaque context refs, prompts, URLs or workspace IDs.
    const remote = local => { try { return new URL(local.platformUrl).searchParams.get("projectId"); } catch { return null; } };
    const mappingIssues = [], owners = new Map();
    for (const [index, row] of items.entries()) {
      const bound = drafts.filter(local => remote(local) === row.projectId);
      const localIds = new Set(bound.map(local => local.platformProjectId).filter(Boolean));
      const workspaceIds = new Set(bound.map(local => local.platformWorkspaceId).filter(id => id && id !== "legacy"));
      const previous = catalog.projects.filter(old => old.remoteId === row.projectId || remote({ platformUrl: old.homeUrl }) === row.projectId);
      const old = previous[0] ?? catalog.projects.find(value => localIds.has(value.id));
      const workspaceId = old?.workspaceId || [...workspaceIds][0] || row.teamId || `official-private:${row.groupId}`;
      const reasons = [];
      if (previous.length > 1) reasons.push("multiple-cached-remote-matches");
      if (localIds.size > 1) reasons.push("multiple-local-catalog-identities");
      if (workspaceIds.size > 1) reasons.push("multiple-local-workspace-identities");
      if (!row.teamId && !row.groupId) reasons.push("missing-workspace-owner");
      if (old && localIds.size && !localIds.has(old.id)) reasons.push("local-cached-catalog-conflict");
      if (old?.remoteId && old.remoteId !== row.projectId) reasons.push("cached-remote-conflict");
      if (old && workspaceIds.size && !workspaceIds.has(old.workspaceId)) reasons.push("cached-workspace-conflict");
      const owner = JSON.stringify([row.groupId, row.teamId]);
      if (owners.has(workspaceId) && owners.get(workspaceId) !== owner) reasons.push("workspace-owner-conflict");
      owners.set(workspaceId, owner);
      if (reasons.length) mappingIssues.push({ index, boundDraftCount: bound.length, localCatalogIdentityCount: localIds.size,
        localWorkspaceIdentityCount: workspaceIds.size, reasons });
    }
    await unchanged();
    return { checkedAt: new Date().toISOString(), connected: before.connected, runtimeAvailable: before.runtimeAvailable,
      pages, total, observedItems: items.length, directoryComplete, exactCountMatches: directoryComplete && items.length === total,
      duplicateProjectIds: items.length - new Set(items.map(row => row.projectId)).size,
      duplicateContextRefs: items.length - new Set(items.map(row => row.contextRef)).size,
      fieldIssues, mappingIssues, ...(error ? { error } : {}),
      localCatalogProjectCount: catalog.projects.length, localCatalogWorkspaceCount: catalog.workspaces.length,
      cachedDirectoryComplete: catalog.officialDirectory?.complete ?? false, originalContextUnchanged: true,
      localDraftsJobsAndCatalogUnchanged: true, contextSwitchRequested: false, generated: false,
      credentialsOrOpaqueRefsExported: false, appRestarted: false };
  });
  const output = path.join(path.dirname(directory), `directory-failure-diagnosis-${Date.now()}.json`);
  fs.writeFileSync(output, JSON.stringify(result, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...result, output }));
} finally { await browser.close(); }
