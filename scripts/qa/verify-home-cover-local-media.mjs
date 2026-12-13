import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Explicit SOURCE-ONLY service verification, not native picker/renderer E2E.
// No credentials, live QA root, original app profile, model, upload or network.
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const relative = file => path.relative(repository, file).split(path.sep).join("/");
function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1), "Only ordinary unlinked local fixture files are allowed");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Fixture target must not traverse a link");
  return stat;
}
function within(root, file) {
  const rel = path.relative(root, file);
  return rel && !rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel);
}
async function bytes(response, type) {
  assert.equal(response.status, 200); assert.equal(response.headers.get("content-type"), type);
  return Buffer.from(await response.arrayBuffer());
}
export async function verifyHomeCoverLocalMedia() {
  assert.equal(process.versions.electron, undefined, "Run with plain Node against the compiled service, not a live Electron app");
  const area = path.join(repository, "artifacts/home-cover-real-media-20261214");
  ordinary(path.join(repository, "artifacts"), true);
  try { fs.mkdirSync(area, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  ordinary(area, true);
  const root = fs.mkdtempSync(path.join(area, "verification-")); ordinary(root, true);
  const owner = { schemaVersion: 1, kind: "home-cover-real-local-media-service-verification", root, nonce: randomUUID() };
  const ownerPath = path.join(root, ".verification-owner.json");
  fs.writeFileSync(ownerPath, JSON.stringify(owner, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const inputs = path.join(root, "inputs"), evidence = path.join(root, "evidence");
  fs.mkdirSync(inputs); fs.mkdirSync(evidence);
  const managed = path.join(root, "home-cover"), ownedSources = new Set(), deletedSources = [];
  const sourceNames = {
    image: "src/renderer/assets/suite-landscape.jpg",
    day: "src/renderer/assets/floating-logo-lake-motion-day.mp4",
    night: "src/renderer/assets/floating-logo-lake-motion-night.mp4",
  };
  const sourceInfo = Object.fromEntries(Object.entries(sourceNames).map(([kind, name]) => {
    const file = path.join(repository, name), stat = ordinary(file);
    return [kind, { path: name, bytes: stat.size, sha256: sha(fs.readFileSync(file)) }];
  }));
  const report = {
    schemaVersion: 1, kind: owner.kind, root: relative(root), startedAt: new Date().toISOString(),
    status: "running", scope: "Real compiled HomeCoverService with its default AiMediaProcessor; no injected image/probe/frame decoder.",
    sourceMedia: sourceInfo, stages: [], assets: [], deletedCreatedInputCopies: deletedSources,
    nativeFilePickerTested: false, rendererEndToEndTested: false, uiPlaybackSmoothnessTested: false,
    officialProfileOpened: false, liveQaRootOpened: false, credentialsReadOrCopied: false,
    uploads: 0, modelCalls: 0, realGenerations: 0, originalMediaModified: false,
  };
  let currentStage = "setup", networkAttempts = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { networkAttempts++; throw Error("Network forbidden during explicit local service verification"); };
  const record = (stage, details = {}) => { report.stages.push({ stage, status: "passed", ...details }); };
  const selectedCopy = (kind, name) => {
    const source = path.join(repository, sourceNames[kind]), destination = path.join(inputs, name);
    assert(within(root, destination)); ordinary(source);
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL); ownedSources.add(destination);
    assert.equal(sha(fs.readFileSync(destination)), sourceInfo[kind].sha256); return destination;
  };
  const removeSelectedCopy = file => {
    ordinary(root, true); assert.equal(fs.readFileSync(ownerPath, "utf8"), JSON.stringify(owner, null, 2) + "\n");
    assert(ownedSources.has(file) && within(root, file) && path.dirname(file) === inputs, "Deletion is restricted to this run's exact created input copy");
    ordinary(file); fs.unlinkSync(file); ownedSources.delete(file); deletedSources.push(relative(file));
  };
  try {
    const serviceEntry = path.join(repository, "dist-electron/main/home-cover-service.js"); ordinary(serviceEntry);
    const { resolveAiMediaBinary } = require(path.join(repository, "dist-electron/main/ai/media-binaries.js"));
    const binaries = Object.fromEntries(["ffprobe", "ffmpeg"].map(name => {
      const file = resolveAiMediaBinary(name); ordinary(file);
      assert(within(path.join(repository, "vendor/media-tools"), file), "Use the verified repository media bundle, never inherited PATH tools");
      return [name, { path: relative(file), bytes: fs.statSync(file).size, sha256: sha(fs.readFileSync(file)) }];
    }));
    report.compiledService = { path: relative(serviceEntry), sha256: sha(fs.readFileSync(serviceEntry)) }; report.mediaBinaries = binaries;
    const { HomeCoverService } = require(serviceEntry), sharp = require("sharp");
    let service = new HomeCoverService(managed);
    const initial = await service.get(); assert.equal(initial.revision, 0); assert.equal(initial.light.mode, "builtin-motion");
    record("fresh-independent-default-state");
    const posterEvidence = async (asset, label) => {
      const response = await service.response(new Request(asset.posterUrl)), poster = await bytes(response, "image/jpeg");
      const metadata = await sharp(poster, { limitInputPixels: 40_000_000 }).metadata();
      assert.equal(metadata.format, "jpeg"); assert(metadata.width > 0 && metadata.height > 0);
      const file = path.join(evidence, `${label}-poster.jpg`); fs.writeFileSync(file, poster, { flag: "wx", mode: 0o600 });
      return { path: relative(file), bytes: poster.length, sha256: sha(poster), width: metadata.width, height: metadata.height };
    };
    const verifyAsset = async (asset, sourceKind, label) => {
      const type = sourceKind === "image" ? "image/jpeg" : "video/mp4";
      const complete = await bytes(await service.response(new Request(asset.url)), type);
      assert.equal(sha(complete), sourceInfo[sourceKind].sha256);
      const head = await service.response(new Request(asset.url, { method: "HEAD" }));
      assert.equal(head.status, 200); assert.equal(Number(head.headers.get("content-length")), sourceInfo[sourceKind].bytes); assert.equal((await head.arrayBuffer()).byteLength, 0);
      const range = await service.response(new Request(asset.url, { headers: { Range: "bytes=4-127" } }));
      assert.equal(range.status, 206); assert.equal(range.headers.get("content-range"), `bytes 4-127/${complete.length}`);
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), complete.subarray(4, 128));
      const invalid = await service.response(new Request(asset.url, { headers: { Range: `bytes=${complete.length + 1}-` } })); assert.equal(invalid.status, 416);
      const poster = await posterEvidence(asset, label);
      report.assets.push({ label, kind: asset.kind, width: asset.width, height: asset.height, durationSeconds: asset.durationSeconds ?? null, bytes: asset.bytes, completeSha256MatchesOriginal: true, headAndRangePassed: true, poster });
    };

    currentStage = "real-jpeg-import-both";
    const imageInput = selectedCopy("image", "created-image-source.jpg");
    let state = await service.importFile(imageInput, "both", initial.revision); const imageAsset = state.light.asset;
    assert(imageAsset && state.dark.asset.id === imageAsset.id); await verifyAsset(imageAsset, "image", "image-import"); record(currentStage, { revision: state.revision });
    currentStage = "image-source-copy-deleted-managed-copy-survives-restart";
    removeSelectedCopy(imageInput); service = new HomeCoverService(managed); const restartedImage = await service.get(); assert.deepEqual(restartedImage, state);
    assert.equal(sha(await bytes(await service.response(new Request(imageAsset.url)), "image/jpeg")), sourceInfo.image.sha256); record(currentStage);

    currentStage = "real-day-mp4-import-light";
    const dayInput = selectedCopy("day", "created-day-source.mp4");
    state = await service.importFile(dayInput, "light", state.revision); const dayAsset = state.light.asset;
    assert(dayAsset?.kind === "video" && state.dark.asset.id === imageAsset.id); await verifyAsset(dayAsset, "day", "day-import"); record(currentStage, { revision: state.revision });
    currentStage = "day-source-copy-deleted-managed-video-survives-restart";
    removeSelectedCopy(dayInput); service = new HomeCoverService(managed); assert.deepEqual(await service.get(), state);
    assert.equal(sha(await bytes(await service.response(new Request(dayAsset.url)), "video/mp4")), sourceInfo.day.sha256); record(currentStage);

    currentStage = "real-night-mp4-import-dark-independent";
    const nightInput = selectedCopy("night", "created-night-source.mp4");
    state = await service.importFile(nightInput, "dark", state.revision); const nightAsset = state.dark.asset;
    assert(nightAsset?.kind === "video" && state.light.asset.id === dayAsset.id && nightAsset.id !== dayAsset.id); await verifyAsset(nightAsset, "night", "night-import"); record(currentStage, { revision: state.revision });
    currentStage = "night-source-copy-deleted-managed-video-survives-restart";
    removeSelectedCopy(nightInput); service = new HomeCoverService(managed); assert.deepEqual(await service.get(), state);
    assert.equal(sha(await bytes(await service.response(new Request(nightAsset.url)), "video/mp4")), sourceInfo.night.sha256); record(currentStage);

    currentStage = "theme-position-and-motion-persist-independently";
    state = await service.update({ theme: "light", expectedRevision: state.revision, dynamic: false, position: { x: 25, y: 70 } });
    assert.deepEqual(state.light.position, { x: 25, y: 70 }); assert.equal(state.light.dynamic, false); assert.deepEqual(state.dark.position, { x: 50, y: 50 }); assert.equal(state.dark.dynamic, true);
    service = new HomeCoverService(managed); assert.deepEqual(await service.get(), state); record(currentStage, { revision: state.revision });

    currentStage = "real-night-mp4-import-shared";
    const sharedInput = selectedCopy("night", "created-shared-source.mp4");
    state = await service.importFile(sharedInput, "both", state.revision); const sharedAsset = state.light.asset;
    assert(sharedAsset && state.dark.asset.id === sharedAsset.id); await verifyAsset(sharedAsset, "night", "shared-import"); removeSelectedCopy(sharedInput);
    service = new HomeCoverService(managed); assert.deepEqual(await service.get(), state); assert.equal((await service.response(new Request(sharedAsset.url))).status, 200); record(currentStage, { revision: state.revision });

    currentStage = "reset-light-keeps-dark-shared-managed-file";
    state = await service.reset({ theme: "light", expectedRevision: state.revision }); assert.equal(state.light.asset, null); assert.equal(state.dark.asset.id, sharedAsset.id);
    assert.equal((await service.response(new Request(sharedAsset.url, { method: "HEAD" }))).status, 200); record(currentStage, { revision: state.revision });
    currentStage = "reset-both-releases-only-managed-copies";
    state = await service.reset({ theme: "both", expectedRevision: state.revision }); assert.equal(state.light.asset, null); assert.equal(state.dark.asset, null);
    assert.equal((await service.response(new Request(sharedAsset.url))).status, 404); assert.deepEqual(fs.readdirSync(path.join(managed, "files")), []);
    service = new HomeCoverService(managed); assert.deepEqual(await service.get(), state); record(currentStage, { revision: state.revision });
    assert.equal(networkAttempts, 0); assert.equal(ownedSources.size, 0);
    report.status = "passed"; report.finalRevision = state.revision;
  } catch (error) {
    report.status = "failed"; report.failure = { stage: currentStage, name: error.name, message: error.message };
    report.stages.push({ stage: currentStage, status: "failed", message: error.message });
  } finally {
    globalThis.fetch = originalFetch;
    report.finishedAt = new Date().toISOString(); report.networkAttemptsBlocked = networkAttempts;
    report.originalRepositoryFilesUnchanged = Object.entries(sourceInfo).every(([kind, info]) => { const file = path.join(repository, sourceNames[kind]); return ordinary(file).size === info.bytes && sha(fs.readFileSync(file)) === info.sha256; });
    if (!report.originalRepositoryFilesUnchanged) { report.status = "failed"; report.originalMediaModified = true; }
    report.limitations = ["Local compiled-service integration only; not a native picker/renderer end-to-end test.", "Real bundled ffprobe/ffmpeg and the default image worker decoded only the three known repository media assets.", "No real official account, MCP generation, upload, authorization or cloud operation was performed.", "No macOS runtime or continuous UI playback smoothness claim is established."];
    const reportPath = path.join(root, "report.json"); ordinary(root, true);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    report.reportPath = relative(reportPath);
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ["--verify-local"], "Use --verify-local explicitly; no live profile or user-media arguments are accepted");
    const result = await verifyHomeCoverLocalMedia();
    console.log(JSON.stringify({ status: result.status, report: result.reportPath, passedStages: result.stages.filter(stage => stage.status === "passed").length, ...(result.failure ? { failure: result.failure } : {}), nativeUiEndToEnd: false, originalRepositoryFilesUnchanged: result.originalRepositoryFilesUnchanged, networkAttemptsBlocked: result.networkAttemptsBlocked }, null, 2));
    if (result.status !== "passed") process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
