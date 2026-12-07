import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Exact original-task read through Pro's existing public API and OAuth binding.
// Never submit, retry, accept a rejected receipt, switch context or read secrets.
assert.equal(process.argv.length, 4);
assert.match(process.argv[3], /^[a-f0-9-]{36}$/);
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
  const result = await pages[0].evaluate(async jobId => {
    const api = window.xinying, before = await api.officialMcp.status();
    const original = await api.jobs.status(jobId), attempt = original.parameters.officialAttempt;
    if (!before.connected || before.connecting || before.busy || (await api.ai.status()).operationInProgress) throw Error("App not idle; no inspection");
    if (!attempt?.receiptRejected || original.parameters.officialReceipt || original.status !== "needs-human") throw Error("Not an original rejected receipt");
    if (attempt.projectId !== before.remoteProjectId || attempt.sessionId !== before.sessionId) throw Error("Not in original bound context; no switch");
    const projects = JSON.stringify(await api.projects.list());
    const stable = value => {
      const { lastCheckedAt, updatedAt, parameters, ...rest } = value;
      const { officialReceiptInspection, ...restParameters } = parameters;
      return JSON.stringify({ ...rest, parameters: restParameters });
    };
    if (!original.parameters.officialReceiptInspection) await api.jobs.refreshReceipts([jobId]);
    const current = await api.jobs.status(jobId), after = await api.officialMcp.status();
    if (stable(current) !== stable(original) || projects !== JSON.stringify(await api.projects.list())
      || before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId) throw Error("Unexpected task or binding mutation");
    return { checkedAt: new Date().toISOString(), jobId, inspection: current.parameters.officialReceiptInspection ?? null,
      originalReceiptStillRejected: current.parameters.officialAttempt.receiptRejected === true, noSubmissionOrContextChange: true };
  }, process.argv[3]);
  const output = path.join(layout.outputRoot, `original-receipt-inspection-${Date.now()}.json`);
  fs.writeFileSync(output, JSON.stringify(result, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...result, output }));
} finally { await browser.close(); }
