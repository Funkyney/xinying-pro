import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// --inspect is read-only. --roundtrip exercises ONLY the two explicitly named
// previously remembered sessions in the same original project through Pro's
// public IPC. No credentials, OAuth, default context, uploads or generation.
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
const layout = packagedLayout(directory); assert.equal(layout.localPreview, true);
const inspect = process.argv[3] === "--inspect";
assert.ok(inspect && process.argv.length === 4 || process.argv[3] === "--roundtrip" && process.argv.length === 6);
if (!inspect) assert.equal(layout.metadata.xinyingConversationResume, "exact-ref-v1");
const originalId = process.argv[4], targetId = process.argv[5];
if (!inspect) { assert.match(originalId, /^[A-Za-z0-9_-]{1,512}$/); assert.match(targetId, /^[A-Za-z0-9_-]{1,512}$/); assert.notEqual(originalId, targetId); }
const profile = path.join(process.env.APPDATA, "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, ".xinying-preview-profile.json"), "utf8")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpointFile = path.join(profile, "data/preview-browser.json");
const endpointText = fs.readFileSync(endpointFile, "utf8"), receipt = JSON.parse(endpointText);
assert.ok(Number.isInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try { const url = new URL(page.url()); if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url); return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1); assert.equal(fs.readFileSync(endpointFile, "utf8"), endpointText);
  const result = await pages[0].evaluate(async ({ inspect, originalId, targetId }) => {
    const api = window.xinying, initial = await api.officialMcp.status();
    if (!initial.connected || !initial.enabled || initial.busy || !initial.remoteProjectId || !initial.sessionId) throw Error("Original MCP scope not idle and bound");
    const ai = await api.ai.status(); if (ai.running || ai.operationInProgress) throw Error("AI activity present; no switch");
    const projects = await api.projects.list(), jobs = await api.jobs.list();
    const matches = projects.filter(p => { try { const url = new URL(p.platformUrl); return url.searchParams.get("projectId") === initial.remoteProjectId && url.searchParams.get("sessionId") === initial.sessionId; } catch { return false; } });
    if (matches.length !== 1) throw Error("Original local draft not unique; no selection");
    const draft = matches[0], rows = await api.platformProjects.conversations(draft.platformProjectId);
    const baseline = { projectId: initial.remoteProjectId, catalogProjectId: draft.platformProjectId, localProjectId: draft.id, originalSessionId: initial.sessionId,
      savedSessionIds: rows.filter(row => row.source === "official-mcp").map(row => row.id), jobs: jobs.length, projects: projects.length };
    if (inspect) return { inspected: true, ...baseline, sessionChanged: false };
    if (initial.sessionId !== originalId || !baseline.savedSessionIds.includes(originalId) || !baseline.savedSessionIds.includes(targetId)) throw Error("Explicit known session pair differs; no selection");
    const content = p => { const { platformUrl, historySource, updatedAt, ...rest } = p; return rest; };
    const references = JSON.stringify(await api.references.list(draft.id)), trace = [];
    let failed = false;
    for (const id of [targetId, originalId, targetId, originalId]) {
      try {
        const opened = await api.platformProjects.open(draft.platformProjectId, id, draft.id);
        const after = await api.officialMcp.status(), url = new URL(opened.platformUrl);
        if (url.searchParams.get("sessionId") !== id || url.searchParams.get("projectId") !== initial.remoteProjectId
          || after.sessionId !== id || after.remoteProjectId !== initial.remoteProjectId) throw Error("Exact target readback mismatch");
        trace.push({ requestedSessionId: id, confirmedSessionId: after.sessionId, accepted: true });
      } catch (error) {
        const after = await api.officialMcp.status();
        trace.push({ requestedSessionId: id, accepted: false, boundSessionId: after.sessionId,
          error: String(error.message).replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^(?:(?:Error|AppError):\s*)+/i, "") });
        failed = true; break; // No replay, fallback, creation or blind rollback.
      }
    }
    const final = await api.officialMcp.status(), finalProjects = await api.projects.list(), current = finalProjects.find(p => p.id === draft.id);
    const unchangedContent = JSON.stringify(content(current)) === JSON.stringify(content(draft));
    const otherDraftsUnchanged = JSON.stringify(finalProjects.filter(p => p.id !== draft.id)) === JSON.stringify(projects.filter(p => p.id !== draft.id));
    const jobsUnchanged = JSON.stringify(await api.jobs.list()) === JSON.stringify(jobs);
    const referencesUnchanged = JSON.stringify(await api.references.list(draft.id)) === references;
    return { ...baseline, ok: !failed && trace.length === 4 && final.sessionId === originalId && unchangedContent && otherDraftsUnchanged && jobsUnchanged && referencesUnchanged,
      trace, unchangedContent, otherDraftsUnchanged, jobsUnchanged, referencesUnchanged, finalSessionId: final.sessionId,
      originalTargetRestored: final.sessionId === originalId && final.remoteProjectId === initial.remoteProjectId, busyAfter: final.busy };
  }, { inspect, originalId, targetId });
  const report = { ...result, checkedAt: new Date().toISOString(), packageDirectory: directory,
    officialIdentity: "Pro own OAuth via public IPC", uploads: 0, generations: 0, credentialsExported: false, published: false };
  const reportPath = path.join(path.dirname(directory), `conversation-resume-${inspect ? "inspection" : "live"}-${Date.now()}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { flag: "wx" });
  process.stdout.write(JSON.stringify({ ...report, reportPath }) + "\n");
  if (!inspect && !result.ok) process.exitCode = 1;
} finally { await browser.close(); }
