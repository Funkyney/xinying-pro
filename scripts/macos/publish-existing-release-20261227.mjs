import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { assertMacReleaseEvidence, assertSingleMacReport, assertSameUniversalMacReports } from "../verify-resolution-case-mac-release-20261227.mjs";

export const repository = "Funkyney/xinying-pro";
export const releaseId = 498948848;
export const releaseTag = "v1.0.17";
export const releaseCommit = "ff17be474014e96ecf9b837d7be9f3e7cac0f44f";
export const sourceInventorySha256 = "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc";
const publishedBytes = fs.readFileSync(new URL("../qa/release-macos-published-windows-20261227.json", import.meta.url));
assert.equal(createHash("sha256").update(publishedBytes).digest("hex"), "a11af8ddf8c14c377c3e91c0abb5079ab02bd68f3f7b8196c886d8f2f6d68c57", "Independently reviewed published baseline changed");
export const publishedBaseline = JSON.parse(publishedBytes.toString("utf8"));
export const windowsAssetPins = Object.freeze([
  { name: "latest.yml", id: 949074994, size: 358, digest: "sha256:eb6754fa8431c158bcd872ebdef9514f912f06e9f592b93754c027467a01f3a5" },
  { name: "Xinying-Pro-1.0.17-win-x64.exe", id: 949074827, size: 418618611, digest: "sha256:d12f9c3aca747e4b6830e09e68a88768829935e7cdd5906dca3a77bda4720ef6" },
  { name: "Xinying-Pro-1.0.17-win-x64.exe.blockmap", id: 949074887, size: 437086, digest: "sha256:39536bd4f36248a98687ca99279c35e268d09f4ebd0924c41e4fa6bbdc2597a0" },
]);
export const macInstallNames = Object.freeze(["dmg", "dmg.blockmap", "zip", "zip.blockmap"].map(suffix => `Xinying-Pro-1.0.17-mac-universal.${suffix}`));
export const reportNames = Object.freeze(["intel", "arm64", "combined"].map(host => `macos-1.0.17-native-${host}.json`));
const oldMacNames = ["dmg", "dmg.blockmap", "zip", "zip.blockmap"].map(suffix => `Xinying-Pro-1.0.15-mac-universal.${suffix}`);
const releaseFields = ["id", "tag_name", "target_commitish", "name", "body", "draft", "prerelease", "created_at", "published_at"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const assetIdentity = asset => ({ name: asset.name, id: asset.id, size: asset.size, digest: asset.digest });
const releaseIdentity = release => Object.fromEntries(releaseFields.map(key => [key, release[key]]));
const oneAsset = (release, name) => {
  const matches = release.assets.filter(asset => asset.name === name);
  assert.equal(matches.length, 1, `Expected exactly one existing release asset: ${name}`);
  return matches[0];
};
const sameAsset = (actual, expected) => assert.deepEqual(assetIdentity(actual), expected, `Existing protected asset changed: ${expected.name}`);
async function state(client) {
  const [release, tag, latest] = await Promise.all([client.release(), client.tag(), client.latest()]);
  assert.equal(release.id, releaseId); assert.equal(release.tag_name, releaseTag); assert.equal(release.target_commitish, releaseCommit);
  assert.equal(release.draft, false); assert.equal(release.prerelease, false);
  assert.equal(tag.object.type, "commit"); assert.equal(tag.object.sha, releaseCommit, "Published tag must remain fixed");
  assert.equal(latest.id, releaseId, "Do not change or follow a different latest release");
  assert(Array.isArray(release.assets) && release.assets.length < 100, "Complete bounded release assets required");
  assert.equal(new Set(release.assets.map(asset => asset.name)).size, release.assets.length, "Ambiguous asset names");
  for (const pin of windowsAssetPins) sameAsset(oneAsset(release, pin.name), pin);
  assert.deepEqual(windowsAssetPins, publishedBaseline.windowsAssets);
  for (const pin of publishedBaseline.preservedMacAssets) sameAsset(oneAsset(release, pin.name), pin);
  return release;
}
export async function captureExistingRelease(client) {
  const release = await state(client), metadata = oneAsset(release, "latest-mac.yml");
  const bytes = Buffer.from(await client.downloadMetadata(metadata));
  assert(bytes.length > 0 && bytes.length <= 64 * 1024); assert.equal(bytes.length, metadata.size);
  assert.equal(`sha256:${hash(bytes)}`, metadata.digest, "Original Mac metadata digest changed");
  assert.equal(metadata.digest, publishedBaseline.originalMacMetadata.digest); assert.equal(metadata.size, publishedBaseline.originalMacMetadata.size);
  assert.equal(yaml.load(bytes.toString("utf8")).version, "1.0.15");
  return { schemaVersion: 1, kind: "existing-1.0.17-mac-supplement-baseline", release: releaseIdentity(release),
    tagCommit: releaseCommit, latestReleaseId: releaseId, windows: windowsAssetPins.map(pin => ({ ...pin })),
    oldMacInstallers: oldMacNames.map(name => assetIdentity(oneAsset(release, name))),
    metadata: { ...assetIdentity(metadata), sha256: hash(bytes), base64: bytes.toString("base64") } };
}
function baselineBytes(baseline) {
  assert.equal(baseline.schemaVersion, 1); assert.equal(baseline.kind, "existing-1.0.17-mac-supplement-baseline");
  assert.equal(baseline.release.id, releaseId); assert.equal(baseline.release.tag_name, releaseTag);
  assert.equal(baseline.release.target_commitish, releaseCommit); assert.equal(baseline.tagCommit, releaseCommit);
  assert.equal(baseline.latestReleaseId, releaseId); assert.deepEqual(baseline.windows, windowsAssetPins);
  assert.deepEqual(baseline.oldMacInstallers.map(asset => asset.name), oldMacNames);
  assert.deepEqual(baseline.oldMacInstallers, publishedBaseline.preservedMacAssets);
  const bytes = Buffer.from(baseline.metadata.base64, "base64");
  assert.equal(bytes.toString("base64"), baseline.metadata.base64); assert.equal(hash(bytes), baseline.metadata.sha256);
  assert.equal(`sha256:${hash(bytes)}`, baseline.metadata.digest); assert.equal(bytes.length, baseline.metadata.size);
  assert.equal(baseline.metadata.digest, publishedBaseline.originalMacMetadata.digest); assert.equal(baseline.metadata.size, publishedBaseline.originalMacMetadata.size);
  assert.equal(baseline.metadata.name, "latest-mac.yml"); assert(Number.isSafeInteger(baseline.metadata.id) && baseline.metadata.id > 0);
  return bytes;
}
async function immutableState(client, baseline, exactSupplementedBody) {
  const release = await state(client), identity = releaseIdentity(release);
  if (exactSupplementedBody && identity.body === exactSupplementedBody) identity.body = baseline.release.body;
  assert.deepEqual(identity, baseline.release, "Release title/body/target/state must remain unchanged");
  for (const pin of baseline.oldMacInstallers) sameAsset(oneAsset(release, pin.name), pin);
  return release;
}
export async function fileDescriptor(directory, name) {
  assert.equal(path.basename(name), name); const root = fs.realpathSync(directory), file = path.join(root, name), info = fs.lstatSync(file);
  assert(info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size < 2 ** 31, `Ordinary bounded asset required: ${name}`);
  assert.equal(fs.realpathSync(file), file);
  const sha256 = createHash("sha256"), sha512 = createHash("sha512");
  for await (const bytes of fs.createReadStream(file)) { sha256.update(bytes); sha512.update(bytes); }
  return { name, file, size: info.size, digest: `sha256:${sha256.digest("hex")}`, sha512: sha512.digest("base64") };
}
export async function readMacPayload(directory) {
  const files = await Promise.all([...macInstallNames, ...reportNames, "latest-mac.yml"].map(name => fileDescriptor(directory, name)));
  const byName = Object.fromEntries(files.map(file => [file.name, file]));
  const metadata = yaml.load(fs.readFileSync(byName["latest-mac.yml"].file, "utf8")); assert.equal(metadata.version, "1.0.17");
  assert(Array.isArray(metadata.files) && metadata.files.length === 2);
  for (const suffix of ["zip", "dmg"]) {
    const file = byName[`Xinying-Pro-1.0.17-mac-universal.${suffix}`], rows = metadata.files.filter(row => row.url === file.name);
    assert.equal(rows.length, 1); assert.equal(rows[0].size, file.size); assert.equal(rows[0].sha512, file.sha512);
  }
  const primary = metadata.files.find(row => row.url === metadata.path); assert(primary); assert.equal(metadata.sha512, primary.sha512);
  const zip = byName["Xinying-Pro-1.0.17-mac-universal.zip"];
  const reports = reportNames.map(name => JSON.parse(fs.readFileSync(byName[name].file, "utf8")));
  const evidence = assertMacReleaseEvidence();
  assertSingleMacReport(reports[0], evidence); assertSingleMacReport(reports[1], evidence);
  assert.deepEqual(reports[2], assertSameUniversalMacReports(reports.slice(0, 2), evidence), "Combined report must be reproduced from both complete native reports");
  for (const [index, name] of reportNames.entries()) {
    const report = reports[index];
    assert.equal(report.ok, true); assert.equal(report.packagedVersion, "1.0.17");
    assert.equal(report.currentSourceFiles, 556); assert.equal(report.currentSourceInventorySha256, sourceInventorySha256);
    assert.equal(report.universalZipName, zip.name); assert.equal(report.universalZipBytes, zip.size); assert.equal(report.universalZipSha256, zip.digest.slice(7));
    if (index < 2) { assert.equal(report.testedPlatform, "darwin"); assert.equal(report.testedArch, index === 0 ? "x64" : "arm64"); }
    else { assert.equal(report.kind, "resolution-case-mac-release-same-universal-native-acceptance"); assert.equal(report.sameUniversalPackageBothArchitecturesVerified, true); }
  }
  return { files: files.filter(file => file.name !== "latest-mac.yml"), metadata: byName["latest-mac.yml"] };
}
export const notesMarker = "xinying-macos-1.0.17-supplement";
export async function prependMacNotes(client, baseline, section, beforeWrite, expectedMetadata) {
  assert(typeof section === "string" && section.split(`<!-- ${notesMarker} -->`).length === 2 && section.split(`<!-- /${notesMarker} -->`).length === 2);
  assert(!String(baseline.release.body).includes(notesMarker), "Captured original body already contains a different supplement");
  const body = section + "\n\n" + baseline.release.body;
  const current = await state(client), withoutBody = value => ({ ...releaseIdentity(value), body: baseline.release.body });
  assert.deepEqual(withoutBody(current), baseline.release);
  if (expectedMetadata) sameAsset(oneAsset(current, "latest-mac.yml"), assetIdentity(expectedMetadata));
  if (current.body === body) return { bodyUpdated: false, bodyAlreadyIdentical: true };
  assert.equal(current.body, baseline.release.body, "Release body changed concurrently; Mac update preserved, notes not overwritten");
  await beforeWrite();
  // Re-fetch immediately before the sole permitted release PATCH. Never send
  // title, target, draft, prerelease, tag or make_latest fields.
  const rechecked = await state(client);
  assert.equal(rechecked.body, baseline.release.body, "Release body changed concurrently; Mac update preserved, notes not overwritten");
  if (expectedMetadata) sameAsset(oneAsset(rechecked, "latest-mac.yml"), assetIdentity(expectedMetadata));
  await client.prependBody({ body });
  const after = await state(client); assert.deepEqual(withoutBody(after), baseline.release); assert.equal(after.body, body);
  if (expectedMetadata) sameAsset(oneAsset(after, "latest-mac.yml"), assetIdentity(expectedMetadata));
  return { bodyUpdated: true, originalBodyPreservedAsExactSuffix: true };
}
export async function publishMacSupplement(client, baseline, payload, { workflowSha, notes } = {}) {
  assert(typeof workflowSha === "string" && /^[a-f0-9]{40}$/.test(workflowSha));
  assert(typeof notes === "string" && notes.startsWith(`<!-- ${notesMarker} -->`));
  assert.equal(payload.metadata.name, "latest-mac.yml");
  assert.deepEqual(payload.files.map(file => file.name).sort(), [...macInstallNames, ...reportNames].sort(), "Only the complete Mac installer/report payload may be uploaded");
  const exactSupplementedBody = notes + "\n\n" + baseline.release.body;
  const beforeWrite = async () => { const main = await client.main(); assert.equal(main.object.type, "commit"); assert.equal(main.object.sha, workflowSha, "Workflow source is no longer current main; no new write"); };
  const oldBytes = baselineBytes(baseline); let current = await immutableState(client, baseline, exactSupplementedBody);
  const matchesOriginalMetadata = asset => asset.name === "latest-mac.yml" && asset.size === baseline.metadata.size && asset.digest === baseline.metadata.digest;
  const originalMetadata = async release => { const asset = oneAsset(release, "latest-mac.yml"); assert(matchesOriginalMetadata(asset), "Concurrent Mac metadata changed");
    assert(Buffer.from(await client.downloadMetadata(asset)).equals(oldBytes), "Current original metadata bytes differ"); return asset; };
  const alreadySwitched = oneAsset(current, "latest-mac.yml").digest === payload.metadata.digest && oneAsset(current, "latest-mac.yml").size === payload.metadata.size;
  if (!alreadySwitched) await originalMetadata(current);
  const ensureAsset = async descriptor => {
    current = await immutableState(client, baseline, exactSupplementedBody);
    const found = current.assets.find(asset => asset.name === descriptor.name);
    if (found) { assert.equal(found.size, descriptor.size, `Existing Mac asset conflicts: ${descriptor.name}`); assert.equal(found.digest, descriptor.digest, `Existing Mac asset conflicts: ${descriptor.name}`); return found; }
    await beforeWrite(); const uploaded = await client.upload(descriptor);
    assert.equal(uploaded.name, descriptor.name); assert.equal(uploaded.size, descriptor.size); assert.equal(uploaded.digest, descriptor.digest);
    return uploaded;
  };
  const backupName = `latest-mac.before-1.0.17-${hash(oldBytes)}.yml`;
  await ensureAsset({ name: backupName, bytes: oldBytes, size: oldBytes.length, digest: `sha256:${hash(oldBytes)}` });
  for (const file of payload.files) { assert([...macInstallNames, ...reportNames].includes(file.name)); await ensureAsset(file); }
  current = await immutableState(client, baseline, exactSupplementedBody);
  // GitHub has no atomic content replacement for a named release asset.
  // Preserve the old bytes first, switch metadata last, and compensate only
  // this exact metadata ID. Installers/reports/Windows assets are never deleted.
  let switching = false, uploadedMetadata;
  try {
    if (alreadySwitched) uploadedMetadata = oneAsset(current, "latest-mac.yml");
    else {
      const previous = await originalMetadata(current); await beforeWrite(); switching = true;
      await client.removeMetadata(previous);
      await beforeWrite(); uploadedMetadata = await client.upload(payload.metadata);
    }
    assert.equal(uploadedMetadata.name, "latest-mac.yml"); assert.equal(uploadedMetadata.digest, payload.metadata.digest); assert.equal(uploadedMetadata.size, payload.metadata.size);
    current = await immutableState(client, baseline, exactSupplementedBody); sameAsset(oneAsset(current, "latest-mac.yml"), assetIdentity(uploadedMetadata));
  } catch (error) {
    if (!switching) throw error;
    // A lost upload response is inspected once. Never overwrite concurrent
    // metadata or retry an unconfirmed destructive operation automatically.
    const live = await state(client), metadata = live.assets.find(asset => asset.name === "latest-mac.yml");
    if (metadata) {
      if (metadata.digest === baseline.metadata.digest && metadata.size === baseline.metadata.size) throw error;
      assert(uploadedMetadata && metadata.id === uploadedMetadata.id, "Unknown or concurrent Mac metadata ID; backup retained, compensation stopped");
      sameAsset(metadata, assetIdentity(uploadedMetadata));
      await client.removeMetadata(metadata);
    }
    const restored = await client.upload({ name: "latest-mac.yml", bytes: oldBytes, size: oldBytes.length, digest: baseline.metadata.digest });
    assert.equal(restored.digest, baseline.metadata.digest); assert.equal(restored.size, baseline.metadata.size);
    await state(client);
    throw new Error(`Mac metadata switch failed; previous metadata restored from ${backupName}: ${error.message}`);
  }
  const noteReport = await prependMacNotes(client, baseline, notes, beforeWrite, uploadedMetadata);
  return { ok: true, releaseId, releaseTag, tagCommit: releaseCommit, windowsAssetsUnchanged: true, oldMacInstallersPreserved: true,
    titleTargetTagAndLatestUnchanged: true, backupName, macMetadataAssetId: uploadedMetadata.id, controlledCompensationNotAtomic: true, ...noteReport };
}

export function githubRequestPlan(method, endpoint, { accept = "application/vnd.github+json", descriptor } = {}) {
  const args = ["api", "--method", method, endpoint, "-H", `Accept: ${accept}`];
  if (descriptor) {
    let length;
    if (descriptor.file) { const info = fs.lstatSync(descriptor.file); assert(info.isFile() && !info.isSymbolicLink()); length = info.size; }
    else { assert(Buffer.isBuffer(descriptor.bytes), "A known byte buffer or ordinary input file is required"); length = descriptor.bytes.byteLength; }
    assert(Number.isSafeInteger(length) && length > 0 && length < 2 ** 31, "Known bounded upload length required");
    if (descriptor.size !== undefined) assert.equal(descriptor.size, length, "Input size changed before upload");
    // gh api --input - cannot infer an io.Reader's length. Its explicit
    // Content-Length handling sets req.ContentLength instead of chunking.
    args.push("-H", `Content-Type: ${descriptor.contentType ?? "application/octet-stream"}`, "-H", `Content-Length: ${length}`, "--input", "-");
  }
  return { args, timeoutMs: method === "POST" && descriptor ? 20 * 60_000 : 2 * 60_000 };
}
export function githubClient() {
  const api = (method, endpoint, options = {}) => new Promise((resolve, reject) => {
    const { descriptor } = options, { args, timeoutMs } = githubRequestPlan(method, endpoint, options);
    const child = spawn("gh", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    const chunks = []; let size = 0; child.stdout.on("data", bytes => { size += bytes.length; if (size > 1024 * 1024) child.kill(); else chunks.push(bytes); });
    child.stderr.resume(); child.on("error", () => { clearTimeout(timer); reject(new Error("GitHub CLI unavailable")); });
    child.on("close", code => { clearTimeout(timer); return code === 0 && size <= 1024 * 1024 ? resolve(Buffer.concat(chunks))
      : reject(new Error(timedOut ? `GitHub ${method} operation timed out; receipt unknown, not automatically replayed` : `GitHub ${method} operation failed; no credentials or raw response exported`)); });
    child.stdin.on("error", () => {});
    if (descriptor?.file) fs.createReadStream(descriptor.file).on("error", () => child.kill()).pipe(child.stdin);
    else child.stdin.end(descriptor?.bytes);
  });
  const json = async (method, endpoint, options) => JSON.parse((await api(method, endpoint, options)).toString("utf8"));
  const base = `repos/${repository}`;
  const metadataIds = new Set();
  const readRelease = async () => { const result = await json("GET", `${base}/releases/tags/${releaseTag}`); for (const asset of result.assets ?? []) if (asset.name === "latest-mac.yml") metadataIds.add(asset.id); return result; };
  return {
    release: readRelease, tag: () => json("GET", `${base}/git/ref/tags/${releaseTag}`), latest: () => json("GET", `${base}/releases/latest`), main: () => json("GET", `${base}/git/ref/heads/main`),
    downloadMetadata: asset => { assert.equal(asset.name, "latest-mac.yml"); return api("GET", `${base}/releases/assets/${asset.id}`, { accept: "application/octet-stream" }); },
    upload: descriptor => { assert([...macInstallNames, ...reportNames, "latest-mac.yml"].includes(descriptor.name) || /^latest-mac\.before-1\.0\.17-[a-f0-9]{64}\.yml$/.test(descriptor.name));
      return json("POST", `https://uploads.github.com/${base}/releases/${releaseId}/assets?name=${encodeURIComponent(descriptor.name)}`, { descriptor }).then(asset => { if (asset.name === "latest-mac.yml") metadataIds.add(asset.id); return asset; }); },
    removeMetadata: asset => { assert.equal(asset.name, "latest-mac.yml"); assert(metadataIds.has(asset.id), "Only an observed Mac metadata ID may be removed"); return api("DELETE", `${base}/releases/assets/${asset.id}`); },
    prependBody: value => { assert.deepEqual(Object.keys(value), ["body"]); assert(typeof value.body === "string" && value.body.startsWith(`<!-- ${notesMarker} -->`));
      return json("PATCH", `${base}/releases/${releaseId}`, { descriptor: { bytes: Buffer.from(JSON.stringify(value)), contentType: "application/json" } }); },
  };
}
async function main(args) {
  const client = githubClient();
  if (args.length === 2 && args[0] === "capture") {
    const directory = path.resolve(args[1]); fs.mkdirSync(directory, { recursive: true }); const baseline = await captureExistingRelease(client);
    fs.writeFileSync(path.join(directory, "baseline.json"), JSON.stringify(baseline, null, 2) + "\n", { flag: "wx" });
    fs.writeFileSync(path.join(directory, "latest-mac.previous.yml"), baselineBytes(baseline), { flag: "wx" });
    console.log(JSON.stringify({ ok: true, releaseId, releaseTag, tagCommit: releaseCommit, windowsAssetsVerified: 3, capturedMacMetadataSha256: baseline.metadata.sha256 }));
  } else if (args.length === 5 && args[0] === "publish") {
    const baseline = JSON.parse(fs.readFileSync(path.join(path.resolve(args[2]), "baseline.json"), "utf8"));
    console.log(JSON.stringify(await publishMacSupplement(client, baseline, await readMacPayload(path.resolve(args[1])), {
      workflowSha: args[3], notes: fs.readFileSync(path.resolve(args[4]), "utf8") }), null, 2));
  } else throw Error("Usage: capture <backup-dir> | publish <Mac-payload-dir> <backup-dir> <workflow-sha> <notes-file>");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
