import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, _electron as electron } from "playwright-core";
import sharp from "sharp";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Read already accepted test results from the exact user's owned preview via
// public IPC. No credentials, signed URLs or prompts are persisted/reported.
// Download in a separate disposable host through production preload/IPC/core;
// the interactive preview, its dialogs, database and context are not changed.
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
assert.equal(process.argv.length, 3);
const preview = fs.realpathSync.native(path.resolve(process.argv[2]));
assert.equal(path.dirname(path.dirname(preview)), path.join(repo, "test-results"));
assert.match(path.basename(path.dirname(preview)), /^pure-mcp-preview-[\w-]+$/);
assert.equal(path.basename(preview), "win-unpacked"); assert.equal(packagedLayout(preview).localPreview, true);
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.equal(fs.lstatSync(profile).isSymbolicLink(), false);
function readOrdinary(file) { const stat = fs.lstatSync(file); assert.equal(stat.isFile() && !stat.isSymbolicLink(), true); return JSON.parse(fs.readFileSync(file, "utf8")); }
assert.deepEqual(readOrdinary(path.join(profile, ".xinying-preview-profile.json")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpointFile = path.join(profile, "data/preview-browser.json"), endpoint = readOrdinary(endpointFile);
assert.ok(Number.isSafeInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const observer = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
let input;
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = observer.contexts().flatMap(context => context.pages()).filter(page => {
    try { const url = new URL(page.url()), file = fileURLToPath(url); return url.protocol === "file:" && !url.hash && !url.search
      && file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === preview; } catch { return false; }
  });
  assert.equal(pages.length, 1); assert.deepEqual(readOrdinary(endpointFile), endpoint);
  input = await pages[0].evaluate(async () => {
    const expected = { project: "eca5efb3719144159a1ac9baef612913", session: "cdd0879e-5a3e-4098-8bae-63d7b3ecd234" };
    const before = await window.xinying.officialMcp.status();
    if (!before.connected || before.busy || before.remoteProjectId !== expected.project || before.sessionId !== expected.session) throw Error("Original accepted test context differs; stopped");
    const drafts = await window.xinying.projects.list(), jobs = await window.xinying.jobs.list();
    const ownTaskIds = new Set(["official:2258535", "official:2258539", "official:2259368"]);
    const ownJobs = jobs.filter(job => ownTaskIds.has(job.platformTaskId) && job.status === "completed");
    const ownOutputs = new Set(ownJobs.flatMap(job => [job.outputUrl, ...(job.parameters.officialOutputs ?? []).map(item => item.url)]).filter(Boolean));
    const all = await window.xinying.results.list("486f65b6-baa5-4f3c-826f-87539be7442a");
    const project = all.filter(row => row.source === "project" && row.officialMaterial?.remoteProjectId === expected.project && row.outputUrl);
    const unique = rows => [...new Map(rows.map(row => [row.outputUrl, row])).values()];
    const videos = unique(project.filter(row => row.mediaKind === "video" && ownOutputs.has(row.outputUrl))).slice(0, 2);
    const image = project.find(row => row.mediaKind === "image" && [2088240, 2088209, 2088247].includes(row.officialMaterial.materialId));
    if (videos.length !== 2 || !image) throw Error(`Known test original selection incomplete (${videos.length} videos, ${Boolean(image)} image); no download`);
    const after = await window.xinying.officialMcp.status();
    if (!after.connected || after.remoteProjectId !== expected.project || after.sessionId !== expected.session
      || JSON.stringify(await window.xinying.projects.list()) !== JSON.stringify(drafts)
      || JSON.stringify(await window.xinying.jobs.list()) !== JSON.stringify(jobs)) throw Error("Interactive scope changed; stopped");
    return { remoteProjectId: expected.project, sessionId: expected.session, rows: [...videos, image].map(row => ({
      outputUrl: row.outputUrl, mediaKind: row.mediaKind, officialMaterial: row.officialMaterial,
    })) };
  });
} finally { await observer.close(); }
const temporary = fs.mkdtempSync(path.join(repo, "test-results/pure-mcp-original-live-"));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let app, terminal, stage = "isolated-startup";
const digest = async file => { const hash = createHash("sha256"); for await (const chunk of fs.createReadStream(file)) hash.update(chunk); return hash.digest("hex"); };
const ffprobe = path.join(repo, "vendor/media-tools/win32-x64/ffprobe.exe"); assert.equal(fs.statSync(ffprobe).isFile(), true);
const probe = file => JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,width,height,duration:format=duration", "-of", "json", file], { encoding: "utf8", windowsHide: true, timeout: 30000 }));
try {
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/pure-mcp-original-download.cjs"), repo, temporary], cwd: temporary, env });
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  const page = await app.firstWindow(); await page.waitForFunction(() => Boolean(window.xinying));
  const initialized = await app.evaluate((_electron, input) => globalThis.originalDownloadFixture.initialize(input), input);
  input = undefined; // Signed originals stay only in the disposable host's memory/SQLite result source.
  const times = [];
  const timed = async (name, run) => { const started = performance.now(); const value = await run(); times.push({ stage: name, durationMs: Math.round(performance.now() - started) }); return value; };
  await timed("single-original", () => page.evaluate(id => window.xinying.results.download(id), initialized.ids[0]).then(() => {}));
  await timed("batch-originals", () => page.evaluate(ids => window.xinying.results.batchDownload(ids), initialized.ids).then(() => {}));
  const ordinary = await app.evaluate(() => globalThis.originalDownloadFixture.inspect());
  assert.equal(ordinary.mediaRequests, 3); assert.equal(ordinary.blockedNetwork, 0); assert.equal(ordinary.localJobs, 0);
  assert.equal(ordinary.files.length, 4); assert.equal(ordinary.outputs.length, 3);
  const samples = [];
  for (const row of ordinary.results) {
    assert.equal(row.exactOriginalUnchanged, true); assert.ok(row.outputPath); const sha256 = await digest(row.outputPath);
    const copies = [];
    for (const file of ordinary.files) if (await digest(file) === sha256) copies.push(file);
    assert.equal(copies.length, row.id === initialized.ids[0] ? 2 : 1);
    stage = `probe-${row.mediaKind}`;
    const metadata = row.mediaKind === "image" ? await sharp(row.outputPath).metadata().then(value => ({ streams: [{ codec_type: "video", width: value.width, height: value.height }], format: {} })) : probe(row.outputPath);
    const stream = metadata.streams.find(stream => stream.codec_type === "video");
    assert.ok(stream && stream.width > 0 && stream.height > 0);
    if (row.mediaKind === "video") assert.ok(Number(metadata.format.duration ?? stream.duration) > 0);
    samples.push({ id: row.id, officialMaterialId: row.officialMaterialId, kind: row.mediaKind, bytes: fs.statSync(row.outputPath).size,
      sha256, identicalExportCopies: copies.length, width: stream.width, height: stream.height, duration: metadata.format.duration ?? stream.duration ?? null });
  }
  assert.equal(new Set(samples.map(row => row.sha256)).size, 3);
  stage = "marked-export";
  await page.evaluate(id => window.xinying.results.setClipMarker(id, 1000, true), initialized.ids[0]);
  await timed("cached-marked-export", () => page.evaluate(id => window.xinying.results.download(id), initialized.ids[0]).then(() => {}));
  const final = await app.evaluate(() => globalThis.originalDownloadFixture.inspect());
  assert.equal(final.mediaRequests, 3); assert.equal(final.blockedNetwork, 0); assert.equal(final.files.length, 5);
  stage = "marked-packet-and-metadata-readback";
  const originalFile = ordinary.results.find(row => row.id === initialized.ids[0]).outputPath, markedFile = path.join(temporary, "exports/single-marked.mp4");
  const packets = file => execFileSync(ffprobe, ["-v", "error", "-show_packets", "-show_entries", "packet=stream_index,pts,duration,data_hash", "-show_data_hash", "sha256", "-of", "csv=p=0", file], { encoding: "utf8", windowsHide: true, timeout: 30000 });
  assert.equal(packets(markedFile), packets(originalFile));
  assert.equal(await digest(originalFile), samples.find(row => row.id === initialized.ids[0]).sha256);
  const exiftool = path.join(repo, "node_modules/exiftool-vendored.exe/bin/exiftool.exe");
  const metadata = JSON.parse(execFileSync(exiftool, ["-j", "-struct", "-XMP-xmpDM:Tracks", "-charset", "filename=UTF8", "-@", "-"], { input: markedFile + "\n", encoding: "utf8", windowsHide: true, timeout: 30000 }))[0];
  assert.deepEqual(metadata.Tracks.flatMap(track => track.Markers.map(marker => Number(marker.StartTime))), [1000]);
  const shutdown = await app.evaluate(() => globalThis.originalDownloadFixture.shutdown()); await app.close(); await terminal; app = undefined;
  // The disposable database necessarily stores source URLs while exercising
  // persistence. Remove only that owned fixture database after successful
  // verification; retain exports/hashes/report, never signed links or tokens.
  clearFixtureDatabase();
  const report = { ok: true, checkedAt: new Date().toISOString(), temporary, samples, times,
    realExactOfficialMediaRequests: final.mediaRequests, unexpectedMediaRequests: final.blockedNetwork,
    actualProductionPreloadIpcCoreSqliteAndNetwork: true, minimalRendererNotFullAppUi: true, originalPreviewNotRestartedOrEdited: true,
    oauthCredentialsOrBrowserProfileRead: false, officialContextChanged: false, uploaded: false, paidCreates: 0,
    fixtureDialogsOnly: true, originalsAndExportsHashEqual: true, independentArtifactsDistinct: true,
    cachedRepeatDidNotDownloadAgain: true, markerReadbackMs: [1000], markedExportAudioVideoPacketsUnchanged: true,
    originalCacheUnmodifiedByMarkers: true, ...shutdown, fixtureDatabaseRemovedAfterSuccess: true,
    signedMediaUrlsOrPromptsInReport: false, version: "1.0.0", installedOrPublished: false };
  const reportPath = path.join(temporary, "report.json"); fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...report, reportPath }));
} catch {
  // Do not print transport objects or stack traces containing signed URLs.
  console.error(JSON.stringify({ ok: false, temporary, stage, message: "Original download acceptance did not complete; inspect owned sanitized fixture state, no automatic retry or generation" }));
  process.exitCode = 1;
} finally {
  if (app) { await app.evaluate(() => globalThis.originalDownloadFixture.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
  clearFixtureDatabase();
}
function clearFixtureDatabase() {
  const fixtureData = path.join(temporary, "data");
  // Exact files inside this freshly mkdtemp-owned fixture only, never profiles.
  for (const name of ["xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm"]) {
    const file = path.join(fixtureData, name); if (fs.existsSync(file)) fs.rmSync(file);
  }
}
