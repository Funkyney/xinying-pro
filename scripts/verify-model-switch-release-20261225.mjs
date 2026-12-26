import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.16", expectedElectronVersion = "43.9.2";
export const expectedBusinessSourceFiles = 554;
export const expectedBusinessSourceSha256 = "92d18eca8a1bfa78f2ac507776868fec637de9fec5cd71f1aa9b6b483ecb5dea";
export const embeddedDeclarationsSha256 = "bc7418f1cd97a8b9ef446381d711a5a433d803a6d99e33fa0e014a40d8559304";
// Exact fixtures independently reviewed before these pins were approved.
// No old local candidate or historical publication approval is inherited.
export const reviewedPortableReleaseFixtureSha256 = Object.freeze({
  "scripts/fixtures/model-update-release-material-detail-20261224.cjs": "7910d063cb880fee5fb20657e58ca97e48cd3a291c0b891bd43aeaafcb72bbf1",
  "scripts/fixtures/model-update-release-material-library-20261224.cjs": "ed187e0a52b09194674c2413d13862db1e881e99d4407b22d6bd6179c0eab832",
  "scripts/fixtures/model-update-release-video-reference-20261224.cjs": "fb50c56c0aea89898df177402e25d9be5df28165ddd25be888f50eddcf29fea4",
  "scripts/fixtures/model-update-release-model-compatibility-20261224.cjs": "856ad93b0243d2d99961f9c1ca7bea29b0e461d7e2b61c225fd09d9f032c871b",
  "scripts/fixtures/model-update-release-model-display-name-20261224.cjs": "303e4e8777c0390a6e42474374b10a59376235924f8ab5058d1984b720074d8a",
  "scripts/fixtures/model-update-release-video-authorization-legacy-20261224.cjs": "0465994ae0b68930d227e1e15930accd25a59da09ca63d48e1bf1c034c63f1a5",
  "scripts/fixtures/model-update-release-native-20261224.cjs": "ab41aee6eed13df4365ddb9d3caa6b8781aa104186c99c22887e35f41e892aa6",
  // Independently reviewed successor; all seven historical pins stay intact.
  "scripts/fixtures/model-switch-release-native-20261225.cjs": "ca53eb3f957e0017a849331fc948b88b9681ec27c07af0b2ab1666c8c56d0855",
});
export const portableHistoricalFixtureParents = Object.freeze({
  "scripts/fixtures/model-update-release-material-detail-20261224.cjs": { path: "scripts/fixtures/video-authorization-legacy-material-detail-release-20261220.cjs", sha256: "58602241e232e08b34d1d4a967d6ad3087051bef9a9c16065a22430aea7f161f" },
  "scripts/fixtures/model-update-release-material-library-20261224.cjs": { path: "scripts/fixtures/current-packaged-material-library.cjs", sha256: "701eb048053454f2715e2c6be465e853ccdb367aad980a01a21692067ae043b3" },
  "scripts/fixtures/model-update-release-video-reference-20261224.cjs": { path: "scripts/fixtures/video-authorization-legacy-video-reference-release-20261220.cjs", sha256: "492abb2c4f545637dcb6438a3d7ff1d9c809f273c27d8c914a6357524f363e09" },
  "scripts/fixtures/model-update-release-model-compatibility-20261224.cjs": { path: "scripts/fixtures/video-authorization-legacy-model-compatibility-release-20261220.cjs", sha256: "58c02aea4519e6853eddf3c97dd696c19244b62378247be36726f5b0f2818554" },
  "scripts/fixtures/model-update-release-model-display-name-20261224.cjs": { path: "scripts/fixtures/video-authorization-legacy-model-display-name-release-20261220.cjs", sha256: "3e9e3918941e9457aae4044a7c6d9d3371de25ef722cf78cfb1c8c69a51b7453" },
  "scripts/fixtures/model-update-release-video-authorization-legacy-20261224.cjs": { path: "scripts/fixtures/video-authorization-legacy-release-20261220.cjs", sha256: "7882e292930b547dc212981bf1ec48e3819d594830f519bf4913e24223c0da95" },
});
export const expectedLegacyVideoChecks = Object.freeze([
  "packaged project/team parser ignores unconsumed display/template metadata, retains exact unique identities and explicit success codes",
  "packaged core creates one local early-authorization job for exact synthetic video bytes, not a generation or official review",
  "legacy metadata preflight failures are presented as unsent preflight, not official moderation rejection",
  "actual packaged SQLite closes and reopens; reads retain failure; fresh reference actions restore the same unsent job without a permanent retry ban",
  "unknown upload/registration, declared receipt, remote task IDs, cancellation and actual rejection never gain automatic retry permission",
  "packaged personal owner resolution requires explicit empty/null team and exact same-account project/group/workspace evidence",
  "packaged same-team aliases and missing owner evidence preserve the historical uncertain-write fence",
  "a fresh personal reference queues exactly one independent application without borrowing or changing the old team approval",
  "personal registration uses owner=user without team_id; personal query accepts only matching personal ownership and rejects a team receipt",
  "actual packaged SQLite reopens with personal and legacy jobs intact, without replaying or reviving write authority",
  "packaged fresh exact PRIVATE directory resolves a personal owner omitted by the deprecated team-only list, while the matching TEAM path remains exact",
  "packaged directory ownership requires raw PRIVATE or TEAM, explicit valid team identity and a nonempty group instead of inferring normalized missing fields",
  "packaged directory proof consumes complete contiguous pages with a server-clamped size and rejects partial, changed or excessive pagination",
  "packaged directory proof rejects duplicate project owners and context references within or across pages and never substitutes an unrelated project",
  "packaged PRIVATE and TEAM directory owners both require unique available same-account cached project, workspace, group, team and canonical URL anchors",
  "fresh directory helper failures expose bounded diagnostics and never mutate cached identities, legacy jobs, personal review state or generation authority",
  "packaged legacy metadata jobs without reference provenance survive actual SQLite reopen and status reads unchanged with no upload owner",
  "fresh exact same-byte reference guards adopt and resume the same legacy job and portrait, including a different file path without workbench references",
  "adoption preserves all frozen snapshot parameters and bytes and deduplicates queued reference actions without replacing the portrait or manufacturing approval",
  "revoking the new live guard stops adopted legacy authorization without a generation, official registration or inherited upload authority",
  "unknown writes, actual rejection, cancellation, missing consent and mismatched targets or model scopes cannot be adopted as fresh legacy reference authorization"
]);
export const portableModelChecks = Object.freeze([
  "actual-asar-exact-58-model-merge-and-read-only-compatibility-not-generation",
  "actual-asar-nano3-extreme-ratios-and-8k-prompt-parameters",
  "actual-asar-hd-processing-no-prompt-and-pure-metadata-8k-gates",
  "actual-asar-kling45-exact-1080p-only-draft-upgrade-and-proportional-prompt-budget",
  "actual-asar-protocol-selection-preserves-audit-and-controls-without-post-send-fallback",
  "actual-service-worker-one-active-acceptance-query-persists-all-original-images",
  "actual-asar-magi2-text-video-active-worker-persists-original-without-model-or-parameter-substitution",
  "actual-service-unknown-active-create-never-replays-or-falls-back",
  "actual-sqlite-reopen-retains-exact-active-receipt-and-all-original-results",
  "actual-asar-single-and-two-image-kling45-switch-retains-order-prompt-and-workbench",
  "actual-ai-model-preference-plan-atomic-noop-and-rollback-without-preauthorization",
  "actual-asar-mcp-reference-review-awaits-human-and-rereads-current-revision",
  "actual-asar-director-not-ready-reasons-are-bounded-and-redacted",
]);
export const portableModelPackagedModules = Object.freeze([
  "main/official-mcp/generation-catalog-source.js", "main/official-mcp/generation-model-adapter.js", "main/official-mcp/plan.js",
  "main/official-mcp/image-upscale.js", "main/official-mcp/generation-protocol.js", "main/official-mcp/draft-upgrade.js", "main/official-mcp/prompt-contract.js",
  "core/database.js", "core/service.js", "core/paths.js", "main/official-mcp/service.js", "main/job-worker.js",
  "shared/generation-model-switch.js", "main/ai/service.js", "main/ai/generation-plan.js", "main/ai/tool-server.js",
  "main/ai/generation-submission-error.js", "main/ai/store.js",
]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const hashFile = file => sha256(fs.readFileSync(file));
const hashLarge = async file => { const digest = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) digest.update(bytes); return digest.digest("hex"); };
const keys = value => Object.keys(value).sort();
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const compare = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file);
  assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Ordinary exact release path required");
  assert.equal(fs.realpathSync(file), path.resolve(file), "Release input path resolves elsewhere"); return info;
}
function inside(file, root) { const relative = path.relative(root, file); return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); }
function safeEntry(name) {
  assert(typeof name === "string" && name.length > 0 && !name.includes("\\") && !name.includes("\0") && !name.startsWith("/")
    && !name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)), "Unsafe packaged path"); return name;
}
export function portableReleaseProbeEnvironment(temporary, inherited = process.env) {
  assert(path.isAbsolute(temporary)); const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary };
  for (const key of ["SystemRoot", "WINDIR"]) if (inherited[key]) env[key] = inherited[key]; return env;
}
export function inheritPortableHistoricalFixture(source, name) {
  source = source.replaceAll("\r\n", "\n");
  const from = name.includes("material-library")
    ? 'assert.match(expectedVersion, /^\\d+\\.\\d+\\.\\d+$/, "Expected release version must be supplied by the fully audited current runner");'
    : 'assert.equal(expectedVersion, "1.0.14");';
  assert.equal(source.split(from).length, 2, "Exactly one old version assertion must be inherited");
  source = source.replace(from, 'assert.equal(expectedVersion, "1.0.15");');
  assert.equal(source.split("(async () => {").length, 2);
  source = source.replace("(async () => {", '(async () => {\n  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");');
  const marker = "electronVersion: process.versions.electron"; assert.equal(source.split(marker).length, 2);
  source = source.replace(marker, marker + ", nativePlatform: process.platform, nativeArch: process.arch");
  if (name.includes("model-display-name")) {
    assert.equal(source.split("assert.equal(persisted.adapterRevision, 5);").length, 2);
    source = source.replace("assert.equal(persisted.adapterRevision, 5);", "assert.equal(persisted.adapterRevision, 6);");
  }
  return source;
}
/** Re-execute each immutable historical suite against this successor package.
 * Only its literal expected application version changes; every assertion and
 * the original reviewed bytes remain independently verified above. */
export function inheritModelSwitchHistoricalFixture(source, name) {
  assert(Object.hasOwn(portableHistoricalFixtureParents, name), "Only the six pinned historical suites may be inherited");
  source = source.replaceAll("\r\n", "\n");
  const previous = 'assert.equal(expectedVersion, "1.0.15");';
  assert.equal(source.split(previous).length, 2, "Exactly one historical release-version assertion required");
  return source.replace(previous, 'assert.equal(expectedVersion, "1.0.16");');
}
export function assertPortableReleaseEvidence(root = repository, reviewed = reviewedPortableReleaseFixtureSha256) {
  assert.deepEqual(keys(reviewed), keys(reviewedPortableReleaseFixtureSha256));
  for (const [name, expected] of Object.entries(reviewed)) {
    assert(digest(expected), "Portable formal release fixture has not been independently reviewed and pinned");
    const file = path.join(root, name); ordinary(file); assert.equal(hashFile(file), expected, `Reviewed portable fixture changed: ${name}`);
  }
  for (const [name, parent] of Object.entries(portableHistoricalFixtureParents)) {
    const file = path.join(root, parent.path); ordinary(file); assert.equal(hashFile(file), parent.sha256, "Historical parent evidence changed");
    assert.equal(fs.readFileSync(path.join(root, name), "utf8").replaceAll("\r\n", "\n"), inheritPortableHistoricalFixture(fs.readFileSync(file, "utf8"), name), "Inherited assertion body changed beyond reviewed version/runtime/revision/report fields");
  }
  return { ...reviewed };
}
export function assertPortableReleaseApproval(release) {
  assert.equal(release.version, expectedReleaseVersion);
  for (const field of ["formalReleaseApproved", "publicationAuthorized", "versionChangeAuthorized", "fullActualLiveAuditRequired", "signingAndSecurityPolicyUnchanged", "nativePackageVerificationRequired"]) assert.equal(release[field], true, field);
  for (const field of ["localReplacementAuthorized", "sourceOnlyPublicationPermissionInherited", "historicalPublicationPermissionInherited"]) assert.equal(release[field], false, field);
  assert.equal(release.currentSourceFiles, expectedBusinessSourceFiles); assert.equal(release.currentSourceInventorySha256, expectedBusinessSourceSha256);
  assert.equal(release.adapterRevision, 6); assert.equal(release.electronVersion, expectedElectronVersion); return release;
}
export function assertPortablePackageIdentity(metadata) {
  assert.equal(metadata.version, expectedReleaseVersion); assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)), "Only production identity is accepted");
}
export function assertUniversalMachOHeader(bytes, totalBytes = bytes.length) {
  assert(Buffer.isBuffer(bytes) && bytes.length >= 8);
  const magic = bytes.readUInt32BE(0), little = magic === 0xbebafeca || magic === 0xbfbafeca;
  assert([0xcafebabe, 0xcafebabf, 0xbebafeca, 0xbfbafeca].includes(magic), "Universal Mach-O executable required");
  const read32 = offset => little ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset);
  const count = read32(4), size = magic === 0xcafebabf || magic === 0xbfbafeca ? 32 : 20;
  assert.equal(count, 2); assert(bytes.length >= 8 + count * size); assert(Number.isSafeInteger(totalBytes) && totalBytes >= bytes.length);
  const cpus = [];
  for (let index = 0; index < count; index++) {
    const offset = 8 + index * size; cpus.push(read32(offset));
    const fileOffset = size === 20 ? read32(offset + 8) : Number(little ? bytes.readBigUInt64LE(offset + 8) : bytes.readBigUInt64BE(offset + 8));
    const fileSize = size === 20 ? read32(offset + 12) : Number(little ? bytes.readBigUInt64LE(offset + 16) : bytes.readBigUInt64BE(offset + 16));
    assert(Number.isSafeInteger(fileOffset) && Number.isSafeInteger(fileSize) && fileSize > 0 && fileOffset >= 8 + count * size && fileOffset + fileSize <= totalBytes);
  }
  assert.deepEqual(cpus.sort((a, b) => a - b), [0x01000007, 0x0100000c]); return ["x64", "arm64"];
}
export function assertPortableProbeReport(report, platform, arch, versionField = "packagedVersion") {
  assert.equal(report.ok, true); assert.equal(report[versionField], expectedReleaseVersion); assert.equal(report.electronVersion, expectedElectronVersion);
  assert.equal(report.nativePlatform, platform); assert.equal(report.nativeArch, arch); assert.equal(report.actualPackagedAsarModules, true);
  assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);
  for (const field of ["networkRequests", "subprocesses", "uploads", "realGenerations"]) assert.equal(report[field], 0, field);
  if (Object.hasOwn(report, "portraitRegistrations")) assert.equal(report.portraitRegistrations, 0);
  if (Object.hasOwn(report, "workers")) assert.equal(report.workers, 0); return report;
}
export function assertPortableModelProbe(report, platform, arch) {
  assertPortableProbeReport(report, platform, arch, "version"); assert.equal(report.kind, "model-switch-release-native-probe");
  for (const field of ["sqliteOpenedAndReopened", "syntheticInputsOnly", "compatibilityIsNotGenerationVerification"]) assert.equal(report[field], true);
  assert.equal(report.credentialModulesLoaded, false); assert.equal(report.sourceFiles, expectedBusinessSourceFiles); assert.equal(report.sourceInventorySha256, expectedBusinessSourceSha256);
  assert.equal(report.catalogModelCount, 58); assert.equal(report.catalogCompatibleCount, 58); assert.equal(report.syntheticCreateCalls, 3);
  assert.equal(report.syntheticAcceptedCreateCalls, 2); assert.equal(report.syntheticUnknownCreateCalls, 1); assert.equal(report.syntheticLegacyCreateCalls, 0); assert.equal(report.syntheticTaskStatusQueries, 2);
  assert.equal(report.originalResultCount, 3); assert.equal(report.originalImageCount, 2); assert.equal(report.originalVideoCount, 1);
  assert.equal(report.dimensionChecks, "pure-metadata-no-image-decode"); assert.equal(report.embeddedDeclarationsSha256, embeddedDeclarationsSha256);
  assert.equal(report.portraitRegistrations, 0); assert.equal(report.workers, 0);
  for (const field of ["modelSwitchAdaptationVerified", "modelSwitchAtomicityVerified", "referenceReviewSafetyVerified", "submissionReasonRedactionVerified"]) assert.equal(report[field], true, field);
  assert.deepEqual(report.packagedModules, portableModelPackagedModules); assert.deepEqual(report.checks, portableModelChecks); return report;
}
export function verifyPortableCompiledFiles(archive, compiledRoot = repository) {
  ordinary(archive);
  const files = [];
  const walk = (directory, prefix) => { ordinary(directory, true); for (const name of fs.readdirSync(directory).sort()) {
    safeEntry(name); const file = path.join(directory, name), relative = `${prefix}/${name}`, info = fs.lstatSync(file); assert(!info.isSymbolicLink());
    if (info.isDirectory()) walk(file, relative); else { ordinary(file); files.push({ path: relative, bytes: info.size, sha256: hashFile(file) }); }
  } };
  for (const directory of ["dist", "dist-electron"]) walk(path.join(compiledRoot, directory), directory);
  files.sort(compare); assert(files.some(file => file.path === "dist/index.html") && files.some(file => file.path === "dist-electron/main/main.js"));
  const all = asar.listPackage(archive).map(raw => safeEntry(raw.replaceAll("\\", "/").replace(/^\/+/, "")));
  assert.equal(new Set(all.map(name => name.toLowerCase())).size, all.length, "Case-colliding ASAR paths rejected");
  const actual = [];
  for (const name of all.filter(name => name.startsWith("dist/") || name.startsWith("dist-electron/"))) {
    const info = asar.statFile(archive, path.normalize(name), false); assert(!info.link && !info.unpacked && !info.executable);
    if (!info.files) actual.push(name);
  }
  assert.deepEqual(actual.sort(), files.map(file => file.path));
  for (const file of files) { const bytes = asar.extractFile(archive, path.normalize(file.path)); assert.equal(bytes.length, file.bytes); assert.equal(sha256(bytes), file.sha256, `Stale compiled ASAR module: ${file.path}`); }
  return { completeCompiledFilesVerified: files.length, compiledInventorySha256: sha256(JSON.stringify(files)) };
}
async function packageInventory(root) {
  ordinary(root, true); const files = [];
  const visit = async (directory, prefix = "") => {
    for (const name of fs.readdirSync(directory).sort()) {
      safeEntry(name); const file = path.join(directory, name), relative = prefix ? `${prefix}/${name}` : name, info = fs.lstatSync(file);
      if (info.isSymbolicLink()) { const target = fs.readlinkSync(file); assert(inside(fs.realpathSync(file), root), "Bundle symlink escapes selected package"); files.push({ path: relative, type: "symlink", target }); }
      else if (info.isDirectory()) await visit(file, relative);
      else { assert(info.isFile()); files.push({ path: relative, type: "file", bytes: info.size, executable: Boolean(info.mode & 0o111), sha256: await hashLarge(file) }); }
    }
  };
  await visit(root); files.sort(compare); return { files: files.length, sha256: sha256(JSON.stringify(files)) };
}
async function temporary(prefix, action) {
  const parent = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(directory); }
  finally { ordinary(directory, true); const resolved = fs.realpathSync(directory); assert.equal(path.dirname(resolved), parent); assert(path.basename(resolved).startsWith(prefix)); await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); }
}
export async function verifyModelSwitchRelease(target) {
  assert(["win32", "darwin"].includes(process.platform)); assert(process.platform === "win32" ? process.arch === "x64" : ["x64", "arm64"].includes(process.arch));
  const evidence = assertPortableReleaseEvidence();
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-model-switch-version-transition-20261225.mjs");
  const release = assertPortableReleaseApproval(auditCurrentReleasePackageTransition(repository));
  target = path.resolve(target); ordinary(target, true);
  const resources = path.join(target, process.platform === "darwin" ? "Contents/Resources" : "resources"), archive = path.join(resources, "app.asar");
  const executable = path.join(target, process.platform === "darwin" ? "Contents/MacOS/心影Pro" : "心影Pro.exe");
  ordinary(resources, true); ordinary(archive); ordinary(executable);
  assertPortablePackageIdentity(JSON.parse(asar.extractFile(archive, "package.json").toString("utf8")));
  const runtime = JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version;
  assert.equal(runtime, expectedElectronVersion);
  const compiled = verifyPortableCompiledFiles(archive), beforePackage = await packageInventory(target);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  let universalSlices = [];
  if (process.platform === "darwin") {
    const file = fs.openSync(executable, "r"); try { const bytes = Buffer.alloc(72), length = fs.readSync(file, bytes, 0, bytes.length, 0); universalSlices = assertUniversalMachOHeader(bytes.subarray(0, length), fs.statSync(executable).size); } finally { fs.closeSync(file); }
  }
  const invoke = (name, prefix, extra = [], field = "packagedVersion") => temporary("xinying-model-switch-fixture-", async scratch => {
    // Do not alter the old fixture or write in the candidate package. The
    // runtime sandbox remains separately empty when each probe starts.
    const inherited = path.join(scratch, path.basename(name));
    fs.writeFileSync(inherited, inheritModelSwitchHistoricalFixture(fs.readFileSync(path.join(repository, name), "utf8"), name), { flag: "wx" });
    return temporary(prefix, async isolated => {
      const args = [inherited, archive, ...extra, isolated, expectedReleaseVersion];
      const result = await promisify(execFile)(executable, args, { cwd: isolated, env: portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
      return assertPortableProbeReport(JSON.parse(result.stdout.trim()), process.platform, process.arch, field);
    });
  });
  const materialDetail = await invoke("scripts/fixtures/model-update-release-material-detail-20261224.cjs", "xinying-material-detail-release-", [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")]);
  assert.equal(materialDetail.checks.length, 7); assert.equal(materialDetail.sqliteOpenedAndReopened, true); assert.equal(materialDetail.patchedUpdaterSemverVerified, true); assert.equal(materialDetail.updaterSemverVersion, "7.8.6");
  const materialLibrary = await invoke("scripts/fixtures/model-update-release-material-library-20261224.cjs", "xinying-packaged-material-library-", [path.join(repository, "tests/fixtures/official-material-list-20261216.json"), path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")]);
  for (const field of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded", "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(materialLibrary[field], true);
  assert.equal(materialLibrary.workerStarted, false);
  const videoReference = await invoke("scripts/fixtures/model-update-release-video-reference-20261224.cjs", "xinying-video-reference-release-");
  assert.equal(videoReference.checks.length, 6); assert.equal(videoReference.sqliteOpenedAndReopened, true); assert.equal(videoReference.syntheticReviewIntentCount, 1); assert.equal(videoReference.actualOfficialReviewApproved, false);
  const modelCompatibility = await invoke("scripts/fixtures/model-update-release-model-compatibility-20261224.cjs", "xinying-model-compatibility-release-", [path.join(repository, "tests/fixtures")]);
  assert.equal(modelCompatibility.checks.length, 7); for (const field of ["declaredModelCount", "plannedModelCount", "observedResultModelCount"]) assert.equal(modelCompatibility[field], 49);
  assert.equal(modelCompatibility.readyArtifactCount, 56); assert.equal(modelCompatibility.immutableFixtures, true); assert.equal(modelCompatibility.syntheticPlans, true); assert.equal(modelCompatibility.realOnlineGenerationTested, false);
  const modelDisplayName = await invoke("scripts/fixtures/model-update-release-model-display-name-20261224.cjs", "xinying-model-display-name-release-", [path.join(repository, "tests/fixtures")]);
  assert.equal(modelDisplayName.checks.length, 7); assert.equal(modelDisplayName.declaredModelCount, 49); assert.equal(modelDisplayName.compatibleModelCount, 49); assert.equal(modelDisplayName.adapterRevision, 6);
  for (const field of ["immutableFixtures", "invalidDisplayMetadataRejected", "unknownAuditRejected", "lastGoodDraftProfilesRetained", "latestPendingStateNotPromoted", "failureSurvivesRestart", "recoveryVerified", "unavailableProfileRemoved", "scopeIsolationVerified", "unrelatedModelDoesNotBlockCurrentPlan", "invalidCurrentModelRejected"]) assert.equal(modelDisplayName[field], true);
  const legacyVideoAuthorization = await invoke("scripts/fixtures/model-update-release-video-authorization-legacy-20261224.cjs", "xinying-video-legacy-local-", [], "version");
  assert.equal(legacyVideoAuthorization.sqliteOpenedAndReopened, true); assert.equal(legacyVideoAuthorization.syntheticMediaOnly, true); assert.equal(legacyVideoAuthorization.actualOfficialReviewApproved, false); assert.deepEqual(legacyVideoAuthorization.checks, expectedLegacyVideoChecks);
  const currentModels = await temporary("xinying-model-update-release-", async isolated => {
    const result = await promisify(execFile)(executable, [path.join(repository, "scripts/fixtures/model-switch-release-native-20261225.cjs"), archive, isolated, expectedReleaseVersion, process.platform, process.arch],
      { cwd: isolated, env: portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    return assertPortableModelProbe(JSON.parse(result.stdout.trim()), process.platform, process.arch);
  });
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256);
  assert.deepEqual(await packageInventory(target), beforePackage); assert.deepEqual(assertPortableReleaseEvidence(), evidence);
  assertPortableReleaseApproval(auditCurrentReleasePackageTransition(repository));
  return { ok: true, kind: "model-switch-release-native-package-acceptance", packagedVersion: expectedReleaseVersion, electronVersion: runtime,
    currentSourceFiles: expectedBusinessSourceFiles, currentSourceInventorySha256: expectedBusinessSourceSha256, actualPackagedElectron: true,
    selectedPackage: target, testedPlatform: process.platform, testedArch: process.arch, architecturesTested: [process.arch], universalSlices,
    sameUniversalPackageBothArchitecturesVerified: false, archiveSha256, executableSha256, completePackageInventorySha256: beforePackage.sha256,
    completePackageFiles: beforePackage.files, ...compiled, evidence, sourceReleaseProofVerified: true, completeSourceInventoryVerified: true,
    legacyAuthorizationCasesVerified: expectedLegacyVideoChecks.length, materialDetail, materialLibrary, videoReference, modelCompatibility, modelDisplayName, legacyVideoAuthorization, currentModels,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, realOnlineGenerationTested: false };
}
export function assertSameUniversalPackageNativeReports(reports) {
  assert(Array.isArray(reports) && reports.length === 2); const arches = reports.map(report => report.testedArch).sort(); assert.deepEqual(arches, ["arm64", "x64"]);
  for (const report of reports) {
    assert.equal(report.ok, true); assert.equal(report.kind, "model-switch-release-native-package-acceptance"); assert.equal(report.testedPlatform, "darwin");
    assert.equal(report.packagedVersion, expectedReleaseVersion); assert.equal(report.electronVersion, expectedElectronVersion);
    assert.equal(report.currentSourceFiles, expectedBusinessSourceFiles); assert.equal(report.currentSourceInventorySha256, expectedBusinessSourceSha256);
    assert.equal(report.actualPackagedElectron, true); assert.deepEqual(report.architecturesTested, [report.testedArch]); assert.deepEqual(report.universalSlices, ["x64", "arm64"]);
    assert.equal(report.sourceReleaseProofVerified, true); assert.equal(report.completeSourceInventoryVerified, true); assert.equal(report.legacyAuthorizationCasesVerified, 21);
    for (const field of ["originalProductionMainStarted", "productionProfileAccessed", "installedOrPublished", "realOnlineGenerationTested"]) assert.equal(report[field], false);
    for (const field of ["networkRequests", "subprocesses", "uploads", "realGenerations", "portraitRegistrations"]) assert.equal(report[field], 0);
    assert.equal(report.sameUniversalPackageBothArchitecturesVerified, false);
    assert.deepEqual(keys(report.evidence), keys(reviewedPortableReleaseFixtureSha256));
    for (const [name, hash] of Object.entries(report.evidence)) { assert(digest(hash)); if (reviewedPortableReleaseFixtureSha256[name]) assert.equal(hash, reviewedPortableReleaseFixtureSha256[name]); }
    assert(Number.isSafeInteger(report.completeCompiledFilesVerified) && report.completeCompiledFilesVerified > 500);
    assert(Number.isSafeInteger(report.completePackageFiles) && report.completePackageFiles > 1000);
    for (const field of ["materialDetail", "materialLibrary", "videoReference", "modelCompatibility", "modelDisplayName"]) assertPortableProbeReport(report[field], "darwin", report.testedArch);
    assertPortableProbeReport(report.legacyVideoAuthorization, "darwin", report.testedArch, "version");
    assert.equal(report.materialDetail.checks.length, 7); assert.equal(report.materialDetail.sqliteOpenedAndReopened, true); assert.equal(report.materialDetail.patchedUpdaterSemverVerified, true); assert.equal(report.materialDetail.updaterSemverVersion, "7.8.6");
    for (const field of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded", "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(report.materialLibrary[field], true);
    assert.equal(report.materialLibrary.workerStarted, false); assert.equal(report.videoReference.checks.length, 6); assert.equal(report.videoReference.sqliteOpenedAndReopened, true); assert.equal(report.videoReference.syntheticReviewIntentCount, 1); assert.equal(report.videoReference.actualOfficialReviewApproved, false);
    assert.equal(report.modelCompatibility.checks.length, 7); for (const field of ["declaredModelCount", "plannedModelCount", "observedResultModelCount"]) assert.equal(report.modelCompatibility[field], 49);
    assert.equal(report.modelCompatibility.readyArtifactCount, 56); assert.equal(report.modelCompatibility.immutableFixtures, true); assert.equal(report.modelCompatibility.syntheticPlans, true); assert.equal(report.modelCompatibility.realOnlineGenerationTested, false);
    assert.equal(report.modelDisplayName.checks.length, 7); assert.equal(report.modelDisplayName.declaredModelCount, 49); assert.equal(report.modelDisplayName.compatibleModelCount, 49); assert.equal(report.modelDisplayName.adapterRevision, 6);
    for (const field of ["immutableFixtures", "invalidDisplayMetadataRejected", "unknownAuditRejected", "lastGoodDraftProfilesRetained", "latestPendingStateNotPromoted", "failureSurvivesRestart", "recoveryVerified", "unavailableProfileRemoved", "scopeIsolationVerified", "unrelatedModelDoesNotBlockCurrentPlan", "invalidCurrentModelRejected"]) assert.equal(report.modelDisplayName[field], true);
    assert.equal(report.legacyVideoAuthorization.sqliteOpenedAndReopened, true); assert.equal(report.legacyVideoAuthorization.syntheticMediaOnly, true); assert.equal(report.legacyVideoAuthorization.actualOfficialReviewApproved, false);
    assert.deepEqual(report.legacyVideoAuthorization.checks, expectedLegacyVideoChecks); assertPortableModelProbe(report.currentModels, "darwin", report.testedArch);
    for (const field of ["archiveSha256", "executableSha256", "completePackageInventorySha256", "compiledInventorySha256"]) assert(digest(report[field]));
  }
  for (const field of ["archiveSha256", "executableSha256", "completePackageInventorySha256", "completePackageFiles", "compiledInventorySha256", "completeCompiledFilesVerified", "evidence"])
    assert.deepEqual(reports[0][field], reports[1][field], `Mac native reports must use the identical universal package: ${field}`);
  return { ok: true, kind: "model-switch-release-same-universal-native-acceptance", packagedVersion: expectedReleaseVersion, electronVersion: expectedElectronVersion,
    currentSourceFiles: expectedBusinessSourceFiles, currentSourceInventorySha256: expectedBusinessSourceSha256, architecturesTested: ["x64", "arm64"],
    sameUniversalPackageBothArchitecturesVerified: true, archiveSha256: reports[0].archiveSha256, executableSha256: reports[0].executableSha256,
    completePackageInventorySha256: reports[0].completePackageInventorySha256, compiledInventorySha256: reports[0].compiledInventorySha256,
    evidence: reports[0].evidence, originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, uploads: 0, realGenerations: 0, installedOrPublished: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === "--combine-mac") {
      assert.equal(process.argv.length, 5); assertPortableReleaseEvidence();
      const { auditCurrentReleasePackageTransition } = await import("./qa/release-model-switch-version-transition-20261225.mjs");
      assertPortableReleaseApproval(auditCurrentReleasePackageTransition(repository));
      console.log(JSON.stringify(assertSameUniversalPackageNativeReports(process.argv.slice(3).map(file => { ordinary(path.resolve(file)); return JSON.parse(fs.readFileSync(file, "utf8")); })), null, 2));
    } else { assert.equal(process.argv.length, 3); console.log(JSON.stringify(await verifyModelSwitchRelease(process.argv[2]), null, 2)); }
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
