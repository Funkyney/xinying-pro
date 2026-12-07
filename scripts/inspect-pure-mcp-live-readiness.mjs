import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Read public status (or explicitly requested read-only metadata) from an
// ALREADY RUNNING owned preview. Never
// launch/quit/reload it, start OAuth, read credential files or change contexts.
// In particular this is not an OAuth/upload/generation acceptance probe.
assert.equal(process.platform, "win32");
const explicitContractPrefix = "--inspect-contracts=";
const explicitContracts = process.argv[3]?.startsWith(explicitContractPrefix) ? process.argv[3].slice(explicitContractPrefix.length).split(",") : null;
if (explicitContracts) assert.ok(explicitContracts.length >= 1 && explicitContracts.length <= 8
  && new Set(explicitContracts).size === explicitContracts.length
  && explicitContracts.every(code => /^[A-Za-z][A-Za-z0-9_-]{0,95}$/.test(code)));
assert.ok(process.argv.length === 3 || process.argv.length === 4 && (explicitContracts || ["--generation-options", "--image-generation-options", "--image-output-evidence", "--library-contract", "--library-sync", "--library-ui", "--history", "--ai-readiness", "--capability-catalog", "--platform-contracts", "--remaining-contracts", "--native-tools"].includes(process.argv[3])));
const inspectOptions = ["--generation-options", "--image-generation-options"].includes(process.argv[3]);
const inspectionMode = process.argv[3] === "--image-generation-options" ? "image-generation" : "reference-to-video";
const inspectLibrary = process.argv[3] === "--library-contract";
const syncLibrary = process.argv[3] === "--library-sync";
const inspectLibraryUi = process.argv[3] === "--library-ui";
const inspectHistory = process.argv[3] === "--history";
const inspectAi = process.argv[3] === "--ai-readiness";
const inspectCatalog = process.argv[3] === "--capability-catalog";
const inspectNativeTools = process.argv[3] === "--native-tools";
const inspectPlatformContracts = process.argv[3] === "--platform-contracts";
const inspectRemainingContracts = process.argv[3] === "--remaining-contracts";
const inspectImageOutput = process.argv[3] === "--image-output-evidence";
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const directory = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(directory), "win-unpacked");
const layout = packagedLayout(directory);
assert.equal(layout.localPreview, true);
assert.equal(layout.metadata.version, "1.0.0");
assert.ok(process.env.APPDATA);
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
function readOrdinary(file) {
  const stat = fs.lstatSync(file);
  assert.equal(stat.isFile() && !stat.isSymbolicLink(), true);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
assert.deepEqual(readOrdinary(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const receiptFile = path.join(profile, "data/preview-browser.json");
const receipt = readOrdinary(receiptFile);
assert.ok(Number.isSafeInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535);
assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { noDefaults: true, timeout: 5000 });
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try {
      const url = new URL(page.url());
      if (url.protocol !== "file:" || url.search || url.hash) return false;
      const file = fileURLToPath(url);
      // Chromium may canonicalize only part of a Windows path's casing. Check
      // the real containing directory, not a lowercased URL or ASAR pseudo-file.
      return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === directory;
    } catch { return false; }
  });
  assert.equal(pages.length, 1, "Exact owned packaged renderer not found; did not inspect another app");
  assert.deepEqual(readOrdinary(receiptFile), receipt, "Preview endpoint changed; do not use a stale target");
  const readiness = await pages[0].evaluate(async () => {
    const value = await window.xinying.officialMcp.status();
    return { connected: value.connected, connecting: value.connecting, enabled: value.enabled,
      secureStorageAvailable: value.secureStorageAvailable, runtimeAvailable: value.runtimeAvailable,
      busy: value.busy, hasBoundProject: Boolean(value.remoteProjectId), hasBoundSession: Boolean(value.sessionId) };
  });
  for (const value of Object.values(readiness)) assert.equal(typeof value, "boolean");
  let nativeToolCatalog;
  if (inspectNativeTools) {
    assert.equal(readiness.connected && readiness.enabled && readiness.hasBoundProject && readiness.hasBoundSession && !readiness.busy, true);
    nativeToolCatalog = await pages[0].evaluate(async () => {
      const before = await window.xinying.officialMcp.status();
      const drafts = JSON.stringify(await window.xinying.projects.list()), jobs = JSON.stringify(await window.xinying.jobs.list());
      const catalog = await window.xinying.officialMcp.toolCatalog();
      const after = await window.xinying.officialMcp.status();
      if (!after.connected || before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId
        || catalog.projectId !== before.remoteProjectId || catalog.sessionId !== before.sessionId) throw Error("Original native discovery scope changed");
      if (JSON.stringify(await window.xinying.projects.list()) !== drafts || JSON.stringify(await window.xinying.jobs.list()) !== jobs) throw Error("Local data changed during tool discovery");
      return { checkedAt: catalog.checkedAt, items: catalog.items, contextUnchanged: true, localDraftsAndJobsUnchanged: true,
        discoveredToolsExecuted: false, nativeProtocolDiscovery: true };
    });
  }
  let capabilityCatalog;
  if (inspectCatalog || inspectPlatformContracts || inspectRemainingContracts || explicitContracts) {
    assert.equal(readiness.connected && readiness.enabled && readiness.hasBoundProject && readiness.hasBoundSession && !readiness.busy, true);
    capabilityCatalog = await pages[0].evaluate(async contractSurvey => {
      const before = await window.xinying.officialMcp.status();
      const catalog = await window.xinying.officialMcp.capabilities();
      const contracts = [];
      if (contractSurvey) {
        // Focused documentation survey of names actually returned by this
        // live catalog, NOT a supported-API allowlist or an execution route.
        const requested = Array.isArray(contractSurvey) ? contractSurvey : contractSurvey === "remaining"
          ? ["mix_artwork_list", "mix_artwork_dir_list", "candidate_list", "candidate_get_by_ids", "artwork_save", "artwork_dir_create", "mproject_list", "mproject_detail"]
          : ["material_list", "material_detail", "mix_artwork_update", "project_tree", "project_list", "project_update", "t2v_session_task_query", "task_list", "task_list_v3"];
        for (const code of requested) {
          const choice = catalog.items.find(item => item.apiCode === code);
          if (!choice) { contracts.push({ apiCode: code, catalogAbsent: true }); continue; }
          const current = await window.xinying.officialMcp.status();
          if (!current.connected || current.remoteProjectId !== before.remoteProjectId || current.sessionId !== before.sessionId) throw Error("Original scope changed; stopped documentation survey");
          contracts.push(await window.xinying.officialMcp.inspectCapability(choice.selectionId));
        }
      }
      const after = await window.xinying.officialMcp.status();
      if (!after.connected || before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId
        || catalog.projectId !== before.remoteProjectId || catalog.sessionId !== before.sessionId) throw Error("Original official scope changed; no further discovery");
      // API names only: do not export ephemeral selections, opaque context
      // references, credentials, raw documents or user content.
      return { checkedAt: catalog.checkedAt, apiCodes: catalog.items.map(item => item.apiCode), ...(contractSurvey ? { contracts } : {}), contextUnchanged: true };
    }, explicitContracts ?? (inspectRemainingContracts ? "remaining" : inspectPlatformContracts ? "platform" : null));
  }
  let aiReadiness;
  if (inspectAi) aiReadiness = await pages[0].evaluate(async () => {
    const status = await window.xinying.ai.status(), skills = await window.xinying.ai.skills();
    const seedance = skills.find(skill => skill.name === "seedance-20");
    // Never return even a masked key, provider URL, paths or conversation text.
    return { configured: status.configured, secureStorageAvailable: status.secureStorageAvailable,
      runtimeAvailable: status.runtimeAvailable, running: status.running, model: status.model,
      modelVerified: status.modelVerified, totalSkills: skills.length, seedance20Installed: Boolean(seedance),
      seedance20Enabled: Boolean(seedance?.enabled), seedance20FileCount: seedance?.fileCount ?? 0,
      seedance20MissingReferences: seedance?.missingReferences?.length ?? 0 };
  });
  let imageOutputEvidence;
  if (inspectImageOutput) {
    // Local evidence ONLY. Never query the remote task or regenerate to fill a
    // report. Derive the exact existing task from its exclusive dispatch files.
    const evidence = path.join(repo, "test-results/pure-mcp-app-live-20261202-image-output");
    const intent = readOrdinary(path.join(evidence, "intent.json"));
    const manifest = readOrdinary(path.join(evidence, ".xinying-run.json"));
    const result = readOrdinary(path.join(evidence, "mcp-result.json"));
    assert.equal(intent.scenario, "image-output"); assert.equal(intent.repeatAllowed, false);
    assert.equal(result.data.requestId, intent.requestId); assert.equal(result.data.successBoundary, "heart-generating");
    assert.equal(result.data.batch.jobs.length, 1); assert.equal(manifest.materials.length, 0);
    const task = result.data.batch.jobs[0];
    imageOutputEvidence = await pages[0].evaluate(async input => {
      const before = await window.xinying.officialMcp.status();
      if (!before.connected || before.remoteProjectId !== input.expected.remoteProjectId || before.sessionId !== input.expected.sessionId) throw Error("Original image acceptance scope differs; no evidence read");
      const job = await window.xinying.jobs.status(input.task.id);
      const attempt = job.parameters.officialAttempt, receipt = job.parameters.officialReceipt, body = attempt?.body;
      if (!body || attempt.state !== "accepted" || job.projectId !== input.projectId || job.platformTaskId !== input.task.platformTaskId
        || job.parameters.mode !== "image-generation" || attempt.projectId !== before.remoteProjectId || attempt.sessionId !== before.sessionId
        || receipt?.taskId !== Number(input.task.platformTaskId.replace(/^official:/, ""))
        || body.model_variant !== "gpt-image-2:txt2img" || body.prompt !== input.prompt || body.aspect !== input.settings.aspectRatio
        || body.resolution !== input.settings.resolution || body.image_generation_numbers !== 1) throw Error("Original accepted image request is not exactly verifiable");
      const forbidden = ["image", "video", "audio", "duration", "generateAudio", "output_format"];
      if (forbidden.some(key => Object.hasOwn(body, key))) throw Error("Image request unexpectedly contains video/reference fields");
      const hash = async value => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      const actualDigest = await hash({ project: attempt.projectId, session: attempt.sessionId, body });
      if (actualDigest !== attempt.requestDigest) throw Error("Image request digest does not match the persisted dispatch");
      const after = await window.xinying.officialMcp.status();
      if (after.remoteProjectId !== before.remoteProjectId || after.sessionId !== before.sessionId || !after.connected) throw Error("Official scope changed during image evidence read");
      return { localJobId: job.id, officialTaskId: receipt.taskId, requestedMode: job.parameters.mode,
        actualModelVariant: body.model_variant, actualAspect: body.aspect, actualResolution: body.resolution,
        actualImageCount: body.image_generation_numbers, exactPromptMatches: true, requestDigestVerified: true,
        absentVideoAndReferenceFields: forbidden, referenceInputs: 0, noFileUploadNeeded: true,
        targetVerification: receipt.targetVerification, originalContextUnchanged: true, localReadOnly: true,
        remoteTaskQueried: false, generated: false, renderedImageVerified: false };
    }, { task, expected: intent.expected, projectId: manifest.projectId, prompt: manifest.prompt, settings: manifest.settings });
  }
  let generationInspection;
  if (inspectOptions) {
    assert.equal(readiness.connected && readiness.enabled && readiness.hasBoundProject && readiness.hasBoundSession && !readiness.busy, true);
    generationInspection = await pages[0].evaluate(async mode => {
      const before = await window.xinying.officialMcp.status();
      const capabilities = await window.xinying.generationCapabilities(mode);
      const after = await window.xinying.officialMcp.status();
      if (before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId || !after.connected) throw Error("Original official target changed");
      return { target: { projectName: after.projectName, remoteProjectId: after.remoteProjectId, sessionId: after.sessionId }, capabilities,
        localDrafts: (await window.xinying.projects.list()).map(value => ({ id: value.id, name: value.name, platformUrl: value.platformUrl,
          platformProjectId: value.platformProjectId, platformWorkspaceId: value.platformWorkspaceId, modelName: value.modelName })),
        jobs: (await window.xinying.jobs.list()).map(value => ({ id: value.id, status: value.status, platformTaskId: value.platformTaskId })) };
    }, inspectionMode);
  }
  let libraryInspection;
  if (inspectLibrary) {
    assert.equal(readiness.connected && readiness.enabled && readiness.hasBoundProject && readiness.hasBoundSession && !readiness.busy, true);
    libraryInspection = await pages[0].evaluate(async () => {
      const before = await window.xinying.officialMcp.status();
      let stage = "catalog", contract, error;
      try {
        const catalog = await window.xinying.officialMcp.capabilities();
        const choice = catalog.items.find(item => item.apiCode === "material_list");
        if (!choice) throw Error("material_list was not returned in the current catalog");
        stage = "document";
        contract = await window.xinying.officialMcp.inspectCapability(choice.selectionId);
      } catch (value) { error = { name: value.name, message: value.message }; }
      const after = await window.xinying.officialMcp.status();
      if (before.remoteProjectId !== after.remoteProjectId || before.sessionId !== after.sessionId || !after.connected) throw Error("Original official target changed");
      return { stage, ...(contract ? { contract } : {}), ...(error ? { error } : {}), contextUnchanged: true };
    });
  }
  let historyInspection;
  if (inspectHistory) {
    assert.equal(readiness.connected && readiness.enabled && readiness.hasBoundProject && readiness.hasBoundSession && !readiness.busy, true);
    historyInspection = await pages[0].evaluate(async () => {
      // These drafts were created solely by the previous live acceptance probe.
      // Do not change the visible selection, edit a draft, switch context, or
      // issue any upload/CREATE merely to inspect existing accepted records.
      const expected = { project: "eca5efb3719144159a1ac9baef612913", session: "cdd0879e-5a3e-4098-8bae-63d7b3ecd234" };
      const before = await window.xinying.officialMcp.status();
      if (before.remoteProjectId !== expected.project || before.sessionId !== expected.session || !before.connected || before.busy) throw Error("Original acceptance scope is not idle and bound; no history read");
      const draftId = "94ca13e1-dbe9-4421-be0d-54f0c58e876a";
      const drafts = await window.xinying.projects.list(), draft = drafts.find(item => item.id === draftId);
      if (!draft) throw Error("Known isolated acceptance draft not found");
      const url = new URL(draft.platformUrl);
      if (url.searchParams.get("projectId") !== expected.project || url.searchParams.get("sessionId") !== expected.session) throw Error("Acceptance draft target changed; no history read");
      const jobs = (await window.xinying.jobs.list()).filter(item => item.projectId === draftId);
      const acceptedIds = ["official:2258535", "official:2258539", "official:2259368"];
      if (jobs.length < 2 || jobs.length > 3 || !jobs.every(item => acceptedIds.includes(item.platformTaskId))
        || !acceptedIds.slice(0, 2).every(id => jobs.some(job => job.platformTaskId === id))) throw Error("Acceptance draft jobs changed; no history read");
      let page, error;
      try { page = await window.xinying.platformProjects.history(draftId, expected.session); }
      catch (value) { error = { name: value.name, message: value.message }; }
      const after = await window.xinying.officialMcp.status();
      if (after.remoteProjectId !== expected.project || after.sessionId !== expected.session || !after.connected) throw Error("Original official scope changed");
      const currentDraft = (await window.xinying.projects.list()).find(item => item.id === draftId);
      if (JSON.stringify(currentDraft) !== JSON.stringify(draft)) throw Error("Acceptance draft changed during history read; no further action");
      return { localDraftId: draftId, contextUnchanged: true, draftUnchanged: true, busyAfter: after.busy,
        ...(error ? { error } : {}), ...(page ? { sessionMatches: page.sessionId === expected.session, hasMore: page.hasMore,
          entries: page.entries.map(item => ({ officialTaskId: item.officialTaskId, localJobId: item.source.localJobId ?? null,
            localPersistedStatus: jobs.find(job => job.id === item.source.localJobId)?.status,
            eventId: item.eventId, status: item.status, mediaKind: item.mediaKind, hasPrompt: Boolean(item.prompt),
            hasImmutableBinding: /^[a-f0-9]{64}$/.test(item.source.bindingId ?? ""),
            hasOutput: Boolean(item.outputUrl), editUnavailableReason: item.editUnavailableReason,
            settings: { modelName: item.settings.modelName, mode: item.settings.mode, aspectRatio: item.settings.aspectRatio,
              duration: item.settings.duration, resolution: item.settings.resolution, videoFormat: item.settings.videoFormat,
              audioEnabled: item.settings.audioEnabled, networkEnabled: item.settings.networkEnabled,
              autoPortraitAudit: item.settings.autoPortraitAudit, promptOptimizer: item.settings.promptOptimizer,
              draftMode: item.settings.draftMode, smartBalance: item.settings.smartBalance },
            materials: item.source.materials.map(material => ({ key: material.key, kind: material.kind, label: material.label,
              officialMaterialId: material.officialMaterialId, officialPortraitId: material.officialPortraitId,
              hasPreview: Boolean(material.previewUrl), hasOriginal: Boolean(material.originalUrl) })) })) } : {}) };
    });
  }
  let librarySyncInspection;
  if (syncLibrary) {
    assert.equal(readiness.connected && readiness.enabled && readiness.hasBoundProject && readiness.hasBoundSession && !readiness.busy, true);
    librarySyncInspection = await pages[0].evaluate(async () => {
      const expected = { project: "eca5efb3719144159a1ac9baef612913", session: "cdd0879e-5a3e-4098-8bae-63d7b3ecd234" };
      const draftId = "486f65b6-baa5-4f3c-826f-87539be7442a";
      const before = await window.xinying.officialMcp.status();
      if (!before.connected || before.busy || before.remoteProjectId !== expected.project || before.sessionId !== expected.session) throw Error("Original scope is not idle and bound; no library sync");
      const drafts = await window.xinying.projects.list(), draft = drafts.find(item => item.id === draftId);
      if (!draft) throw Error("Original isolated draft not found");
      const target = new URL(draft.platformUrl);
      if (target.searchParams.get("projectId") !== expected.project || target.searchParams.get("sessionId") !== expected.session) throw Error("Original isolated draft target differs");
      const jobs = await window.xinying.jobs.list();
      const assertUnchanged = async () => {
        const current = await window.xinying.officialMcp.status();
        if (!current.connected || current.remoteProjectId !== expected.project || current.sessionId !== expected.session) throw Error("Original official scope changed; stop read verification");
        if (JSON.stringify(await window.xinying.projects.list()) !== JSON.stringify(drafts)) throw Error("A draft changed; no further read verification");
        if (JSON.stringify(await window.xinying.jobs.list()) !== JSON.stringify(jobs)) throw Error("Job state changed; no further read verification");
      };
      const summarize = rows => ({
        total: rows.length,
        personal: rows.filter(item => item.source === "personal").length,
        project: rows.filter(item => item.source === "project").length,
        images: rows.filter(item => item.mediaKind === "image").length,
        videos: rows.filter(item => item.mediaKind === "video").length,
        officialMaterialIdentities: rows.filter(item => item.officialMaterial?.remoteProjectId === expected.project).length,
        originals: rows.filter(item => Boolean(item.outputUrl)).length,
        previews: rows.filter(item => Boolean(item.previewUrl)).length,
        distinctOriginalAndPreview: rows.filter(item => item.outputUrl && item.previewUrl && item.outputUrl !== item.previewUrl).length,
        remoteFavorites: rows.filter(item => item.platformMarked === true).length,
        localFavorites: rows.filter(item => item.marked).length,
        clipMarkerItems: rows.filter(item => item.clipMarkersMs?.length).length,
        earliest: rows.length ? rows.map(item => item.createdAt).sort()[0] : null,
        latest: rows.length ? rows.map(item => item.createdAt).sort().at(-1) : null,
      });
      const previous = await window.xinying.results.list(draftId), reads = [];
      for (const source of ["personal", "project"]) {
        await assertUnchanged();
        const start = performance.now();
        let error, result;
        try { result = await window.xinying.results.sync(draftId, source); }
        catch (value) { error = { name: value.name, message: value.message }; }
        await assertUnchanged();
        reads.push({ source, durationMs: Math.round(performance.now() - start), ...(error ? { error } : { returned: summarize(result) }) });
      }
      const final = await window.xinying.results.list(draftId);
      const retainedAnnotations = previous.every(old => {
        const current = final.find(item => item.id === old.id);
        return current && (!old.marked || current.marked) && (old.clipMarkersMs ?? []).every(marker => current.clipMarkersMs?.includes(marker))
          && (!old.outputUrl || Boolean(current.outputUrl));
      });
      await assertUnchanged();
      return { localDraftId: draftId, reads, before: summarize(previous), after: summarize(final),
        contextUnchanged: true, allDraftsUnchanged: true, allJobsUnchanged: true, retainedCachedOriginalsAndAnnotations: retainedAnnotations,
        busyAfter: (await window.xinying.officialMcp.status()).busy, remoteQueriesOnly: true, urlsAndPromptsExported: false };
    });
  }
  let libraryUiInspection;
  if (inspectLibraryUi) {
    const page = pages[0];
    const baseline = await page.evaluate(async () => {
      const status = await window.xinying.officialMcp.status();
      if (!status.connected || status.busy || status.remoteProjectId !== "eca5efb3719144159a1ac9baef612913"
        || status.sessionId !== "cdd0879e-5a3e-4098-8bae-63d7b3ecd234") throw Error("Original official scope differs; no UI observation");
      const drafts = await window.xinying.projects.list(), jobs = await window.xinying.jobs.list();
      const draft = drafts.find(item => item.id === "486f65b6-baa5-4f3c-826f-87539be7442a");
      if (!draft || draft.platformProjectId !== status.remoteProjectId || draft.platformWorkspaceId !== "2c466e698cb344ed9a39bb710a883f44") throw Error("Original local draft differs");
      const url = new URL(draft.platformUrl);
      if (url.searchParams.get("projectId") !== status.remoteProjectId || url.searchParams.get("sessionId") !== status.sessionId) throw Error("Original local draft binding differs");
      const rows = await window.xinying.results.list(draft.id);
      return { project: status.remoteProjectId, session: status.sessionId, draftId: draft.id,
        drafts: JSON.stringify(drafts), jobs: JSON.stringify(jobs),
        personal: rows.filter(item => item.source === "personal").length,
        projectCount: rows.filter(item => item.source === "project").length };
    });
    // Only choose a LOCAL cache view whose remote project AND conversation
    // already match. This select does not call an official context operation.
    const compactNavigation = page.locator(".global-tabbar.compact");
    // A background/minimized Electron window can suspend animation frames;
    // use renderer events, not native input or an assertion about mouse hit areas.
    if (await compactNavigation.count() === 1) await compactNavigation.getByRole("button", { name: "更多", exact: true }).dispatchEvent("click");
    const libraryButton = page.getByRole("button", { name: "结果库", exact: true });
    if (await libraryButton.count() !== 1) {
      const screenshot = path.join(path.dirname(directory), `pure-mcp-live-library-navigation-unavailable-${Date.now()}.png`);
      await page.screenshot({ path: screenshot });
      console.log(JSON.stringify({ libraryNavigationUnavailable: true, screenshot,
        buttons: await page.getByRole("button").allTextContents(),
        headings: await page.getByRole("heading").allTextContents() }));
      throw Error("Expected result-library navigation was not available; no UI action performed");
    }
    await libraryButton.dispatchEvent("click");
    await page.locator(".results-page .heading-actions select").selectOption(baseline.draftId);
    const personal = page.getByRole("tab", { name: /^我的生成/ });
    const project = page.getByRole("tab", { name: /^项目素材库/ });
    await personal.locator("strong").filter({ hasText: new RegExp(`^${baseline.personal}$`) }).waitFor();
    await project.locator("strong").filter({ hasText: new RegExp(`^${baseline.projectCount}$`) }).waitFor();
    await project.dispatchEvent("click");
    if (baseline.projectCount) await page.locator(".result-card").nth(Math.min(baseline.projectCount, 120) - 1).waitFor();
    const screenshot = path.join(path.dirname(directory), `pure-mcp-live-library-${Date.now()}.png`);
    await page.screenshot({ path: screenshot });
    const observations = { renderedCards: await page.locator(".result-card").count(),
      personalTab: await personal.innerText(), projectTab: await project.innerText(),
      errors: await page.locator(".error-banner").allTextContents(),
      imagePreviewState: await page.locator(".result-preview img").evaluateAll(images => ({ mounted: images.length,
        loaded: images.filter(item => item.complete && item.naturalWidth > 0).length,
        failed: images.filter(item => item.complete && item.naturalWidth === 0).length })),
      loadMoreAvailable: await page.getByRole("button", { name: "继续加载 120 个", exact: true }).count() === 1 };
    await page.evaluate(async expected => {
      const status = await window.xinying.officialMcp.status();
      if (!status.connected || status.remoteProjectId !== expected.project || status.sessionId !== expected.session) throw Error("Original official binding changed");
      if (JSON.stringify(await window.xinying.projects.list()) !== expected.drafts || JSON.stringify(await window.xinying.jobs.list()) !== expected.jobs) throw Error("Draft/job changed during local UI observation");
    }, baseline);
    libraryUiInspection = { ...observations, screenshot, expectedPersonal: baseline.personal, expectedProject: baseline.projectCount,
      originalProjectAndConversationUnchanged: true, draftsAndJobsUnchanged: true, localCacheViewSelectedOnly: true,
      rendererEventsNotNativeMouse: true, remoteSyncRequested: false, uploadOrGenerationRequested: false };
  }
  const report = { checkedAt: new Date().toISOString(), exactOwnedPreviewVerified: true, readOnlyPublicStatus: true, readiness,
    ...(nativeToolCatalog ? { nativeToolCatalog } : {}),
    ...(capabilityCatalog ? { capabilityCatalog } : {}),
    ...(aiReadiness ? { aiReadiness } : {}),
    ...(imageOutputEvidence ? { imageOutputEvidence } : {}),
    ...(generationInspection ? { generationInspection } : {}),
    ...(libraryInspection ? { libraryInspection } : {}),
    ...(historyInspection ? { historyInspection } : {}),
    ...(librarySyncInspection ? { librarySyncInspection } : {}),
    ...(libraryUiInspection ? { libraryUiInspection } : {}),
    authStarted: false, projectOrSessionChanged: false, appRestarted: false, generated: false,
    credentialsExported: false, appOwnOAuthVerified: false, liveUploadAndReceiptVerified: false };
  const reportPath = path.join(path.dirname(directory), `pure-mcp-live-readiness-${Date.now()}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...report, reportPath }));
} finally {
  // Disconnect this observer; browser.close() on a CDP connection does not
  // request the user's Electron lifecycle shutdown.
  await browser.close();
}
