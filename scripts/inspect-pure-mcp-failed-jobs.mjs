import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Local public task diagnostics. Explicit --inspect-options and
// --inspect-portrait-library allow official read-only metadata/cache refresh.
// Never resume, submit, upload, change scope, inspect credentials or restart.
assert.equal(process.platform, "win32");
assert.ok(process.argv.length === 3 || process.argv.length === 4 && ["--inspect-options", "--inspect-portrait-library"].includes(process.argv[3]));
const inspectOptions = process.argv[3] === "--inspect-options";
const inspectPortraitLibrary = process.argv[3] === "--inspect-portrait-library";
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(directory), "win-unpacked");
assert.equal(packagedLayout(directory).localPreview, true);
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
const read = file => {
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink());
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
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try {
      const url = new URL(page.url());
      if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url);
      return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1, "Exact owned preview renderer not found");
  assert.deepEqual(read(endpointFile), endpoint);
  const result = await pages[0].evaluate(async ({ inspectOptions, inspectPortraitLibrary }) => {
    const api = window.xinying;
    const before = await api.officialMcp.status();
    const originalJobs = await api.jobs.list(), drafts = JSON.stringify(await api.projects.list());
    const jobs = [];
    for (const item of [...originalJobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4)) {
      const job = await api.jobs.status(item.id);
      const events = await api.jobs.events(item.id);
      const diagnostic = await api.jobs.diagnostics(item.id);
      const p = job.parameters ?? {};
      const currentDraft = JSON.parse(drafts).find(value => value.id === job.projectId);
      jobs.push({ id: job.id, kind: job.kind, createdAt: job.createdAt, updatedAt: job.updatedAt, status: job.status,
        error: job.error, errorCode: job.errorCode, automationStage: job.automationStage,
        mode: p.mode, modelName: p.modelName, videoFormat: p.videoFormat, resolution: p.resolution, executionEngine: p.executionEngine,
        officialAttemptState: p.officialAttempt?.state ?? null, hasOfficialReceipt: Boolean(p.officialReceipt),
        hasPlatformTaskId: Boolean(job.platformTaskId),
        ...(job.kind === "portrait-review" ? { portrait: {
          localId: job.portraitId,
          materialId: p.officialPortraitAttempt?.materialId ?? p.officialPortraitReceipt?.materialId ?? null,
          mediaKind: p.officialPortraitAttempt?.kind ?? p.officialPortraitReceipt?.kind ?? null,
          attemptState: p.officialPortraitAttempt?.state ?? null,
          receiptConfirmed: Boolean(p.officialPortraitReceipt),
          uploadPending: Boolean(p.officialUploadPending),
          agreementConfirmed: p.officialPortraitAttempt?.body?.agreement_confirmed === true,
          ownerType: p.officialPortraitAttempt?.body?.owner_type ?? null,
          applicationScopes: p.officialPortraitAttempt?.body?.application_scope_list ?? [],
          itemFields: Object.keys(p.officialPortraitAttempt?.body?.items?.[0] ?? {}).sort(),
          registeredNameLength: p.officialPortraitAttempt?.body?.items?.[0]?.display_name?.length ?? null,
          returnedCode: p.officialPortraitAttempt?.returned?.code ?? null,
          localState: (await api.portraits.list()).find(value => value.id === job.portraitId)?.platformStatus ?? null,
        } } : {}),
        flags: Object.fromEntries(["audioEnabled", "networkEnabled", "autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance"].map(key => [key, p[key]])),
        currentSavedFlags: currentDraft ? Object.fromEntries(["networkEnabled", "smartBalance", "draftMode"].map(key => [key, currentDraft[key]])) : null,
        inspirationShape: p.inspiration == null ? "absent" : { type: typeof p.inspiration, keys: Object.keys(p.inspiration) },
        events: events.map(event => ({ code: event.code, level: event.level, message: event.message, createdAt: event.createdAt })),
        diagnostic });
    }
    let options;
    if (inspectOptions) {
      if (!before.connected || before.connecting || before.busy) throw Error("Official connection not idle; no read-only contract inspection");
      const latest = [...originalJobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (!latest || latest.status !== "needs-human") throw Error("Latest failed task not available");
      const draft = (await api.projects.list()).find(value => value.id === latest.projectId);
      if (!draft) throw Error("Failed task draft not found");
      const target = new URL(draft.platformUrl);
      if (target.searchParams.get("projectId") !== before.remoteProjectId || target.searchParams.get("sessionId") !== before.sessionId) throw Error("Failed task draft not in original bound context; no inspection");
      // Public application API: current Pro OAuth/context only. No plugin/CLI
      // credentials, business mutation or alternate account is used.
      const inspected = await api.officialMcp.test(draft.id);
      const capabilities = await api.generationCapabilities(draft.mode);
      const contract = inspected.contractInspection;
      options = { checkedAt: contract?.checkedAt, declaredFields: contract?.declaredFields,
        requestProjection: contract?.requestProjection, declarationSurvey: contract?.declarationSurvey,
        model: contract?.model ? { modelName: contract.model.modelName, modelVariant: contract.model.modelVariant,
          features: contract.model.features, unavailableReason: contract.model.unavailableReason } : null,
        mapping: capabilities.models.filter(value => value.name === draft.modelName).map(value => ({ name: value.name, optionTransmission: value.optionTransmission })) };
    }
    let portraitLibrary;
    if (inspectPortraitLibrary) {
      if (!before.connected || before.connecting || before.busy) throw Error("Official connection not idle");
      const job = [...originalJobs].filter(value => value.kind === "portrait-review").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (!job || !job.projectId || job.status !== "needs-human") throw Error("No paused portrait task");
      const current = await api.jobs.status(job.id), target = new URL(current.parameters.platformUrl);
      if (target.searchParams.get("projectId") !== before.remoteProjectId || target.searchParams.get("sessionId") !== before.sessionId) throw Error("Original task scope changed");
      const local = (await api.portraits.list()).find(value => value.id === job.portraitId);
      if (!local) throw Error("Original local portrait missing");
      // Existing public official read; cache refresh only. Never approve by
      // display name or treat absence from the active library as no creation.
      const rows = await api.portraits.sync(job.projectId);
      portraitLibrary = { originalJobId: job.id, matchingNames: rows.filter(value => value.displayName === local.displayName).map(value => ({
        officialPortraitId: value.officialPortraitId, mediaKind: value.mediaKind, available: value.available,
      })), matchedByNameOnly: true, localApprovalChanged: false, noRegistrationRetried: true };
    }
    const after = await api.officialMcp.status();
    if (before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId
      || JSON.stringify(await api.jobs.list()) !== JSON.stringify(originalJobs)
      || JSON.stringify(await api.projects.list()) !== drafts) throw Error("Local state changed during observation");
    return { checkedAt: new Date().toISOString(), jobs, ...(options ? { options } : {}), ...(portraitLibrary ? { portraitLibrary } : {}), localStateUnchanged: true, resubmitted: false, generated: false };
  }, { inspectOptions, inspectPortraitLibrary });
  const output = path.join(path.dirname(directory), `failed-jobs-diagnosis-${Date.now()}.json`);
  fs.writeFileSync(output, JSON.stringify(result, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...result, output }));
} finally { await browser.close(); }
