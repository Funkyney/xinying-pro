import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";
import * as historical from "./verify-model-switch-release-20261225.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.17", expectedElectronVersion = "43.9.2";
export const expectedBusinessSourceFiles = 556;
export const expectedBusinessSourceSha256 = "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc";
export const resolutionNativeFixturePath = "scripts/fixtures/resolution-case-release-native-20261226.cjs";
// Filled only after independent review. Old 1.0.16 fixtures/pins never change.
export const reviewedResolutionNativeFixtureSha256 = "ec60ac902f78785210048ae43d6e160f759a17037f8561ece4613fb198878e25";
export const resolutionPackagedModules = Object.freeze([
  "shared/official-resolution.js", "main/official-mcp/create-receipt.js", "main/official-mcp/generation-protocol.js",
  "core/database.js", "core/service.js", "core/paths.js", "main/official-mcp/service.js", "main/job-worker.js",
  "shared/official-resolution-reverification.js", "core/official-accepted-recovery.js", "cli/director-run.js",
  "core/job-diagnostics.js", "main/ai/store.js", "main/ai/chat-generation-results.js",
]);
export const resolutionNativeChecks = Object.freeze([
  "actual-asar-resolution-unit-case-only-with-strict-negative-aliases",
  "actual-legacy-one-create-retains-exact-body-and-active-parser-case",
  "actual-complete-task-detail-reverification-retains-original-rejection-and-worker-original",
  "actual-incomplete-conflicting-target-model-material-option-detail-never-accepted-or-replayed",
  "actual-pending-identity-digest-late-guard-and-tampered-proof-never-recovered",
  "actual-sqlite-reopen-cli-and-diagnostics-share-bound-proof-without-replay",
  "actual-chat-bounded-reverification-projection-retains-historical-inspection",
]);
const sha = value => createHash("sha256").update(value).digest("hex");
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const keys = value => Object.keys(value).sort();
const hashLarge = async file => { const value = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) value.update(bytes); return value.digest("hex"); };
function ordinary(file, directory = false) {
  const value = fs.lstatSync(file); assert(!value.isSymbolicLink() && (directory ? value.isDirectory() : value.isFile()));
  assert.equal(fs.realpathSync(file), path.resolve(file), "Release input resolves elsewhere"); return value;
}
function safeEntry(name) {
  assert(typeof name === "string" && name && !name.includes("\\") && !name.includes("\0") && !name.startsWith("/")
    && !name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)), "Unsafe package entry"); return name;
}
function within(file, root) { const relative = path.relative(root, file); return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); }
export function assertWindowsResolutionReleasePlatform(platform, arch) {
  assert.equal(platform, "win32", "This separately authorized release is Windows-only; no Mac acceptance is implied");
  assert.equal(arch, "x64", "Only native Windows x64 acceptance is authorized");
}
export function assertResolutionCaseReleaseEvidence(root = repository, currentPin = reviewedResolutionNativeFixtureSha256) {
  const previous = historical.assertPortableReleaseEvidence(root);
  assert(digest(currentPin), "New resolution fixture requires independent review and a pinned hash");
  const file = path.join(root, resolutionNativeFixturePath); ordinary(file);
  assert.equal(sha(fs.readFileSync(file)), currentPin, "Independently reviewed resolution fixture changed");
  return { ...previous, [resolutionNativeFixturePath]: currentPin };
}
export function assertResolutionCaseReleaseApproval(release) {
  assert.equal(release.version, expectedReleaseVersion); assert.equal(release.currentSourceFiles, expectedBusinessSourceFiles);
  assert.equal(release.currentSourceInventorySha256, expectedBusinessSourceSha256);
  assert.deepEqual(release.releasePlatforms, ["win32-x64"]); assert.equal(release.windowsOnlyRelease, true);
  assert.equal(release.macReleaseAuthorized, false); assert.equal(release.resolutionReceiptRepairAuthorized, true);
  // This is only a pure comparison with all historical release requirements;
  // new publication authority must first come from the separately pinned gate.
  historical.assertPortableReleaseApproval({ ...release, version: "1.0.16", currentSourceFiles: historical.expectedBusinessSourceFiles,
    currentSourceInventorySha256: historical.expectedBusinessSourceSha256 });
  return release;
}
export function assertResolutionCasePackageIdentity(metadata) {
  assert.equal(metadata.version, expectedReleaseVersion);
  historical.assertPortablePackageIdentity({ ...metadata, version: "1.0.16" });
}
export function inheritResolutionCaseHistoricalFixture(source, name) {
  assert(Object.hasOwn(historical.portableHistoricalFixtureParents, name));
  assert.equal(sha(Buffer.from(source)), historical.reviewedPortableReleaseFixtureSha256[name], "Historical fixture bytes changed");
  source = historical.inheritModelSwitchHistoricalFixture(source, name);
  const previous = 'assert.equal(expectedVersion, "1.0.16");'; assert.equal(source.split(previous).length, 2);
  return source.replace(previous, 'assert.equal(expectedVersion, "1.0.17");');
}
/** Re-execute the exact reviewed v16 model assertions against v17. Only the
 * application-version literal and reported, separately audited source identity
 * are inherited. No test/assertion/model/native-module body is replaced. */
export function inheritResolutionCaseModelFixture(source) {
  const name = "scripts/fixtures/model-switch-release-native-20261225.cjs";
  assert.equal(sha(Buffer.from(source)), historical.reviewedPortableReleaseFixtureSha256[name], "Reviewed v16 native fixture changed");
  source = source.replaceAll("\r\n", "\n");
  for (const [before, after] of [
    ['assert.equal(expectedVersion, "1.0.16");', 'assert.equal(expectedVersion, "1.0.17");'],
    [`sourceInventorySha256 = "${historical.expectedBusinessSourceSha256}"`, `sourceInventorySha256 = "${expectedBusinessSourceSha256}"`],
    ["sourceFiles: 554", "sourceFiles: 556"],
  ]) { assert.equal(source.split(before).length, 2, "Exactly one reviewed metadata token required"); source = source.replace(before, after); }
  return source;
}
export function assertResolutionHistoricalProbe(report, versionField = "packagedVersion") {
  assert.equal(report[versionField], expectedReleaseVersion);
  historical.assertPortableProbeReport({ ...report, [versionField]: "1.0.16" }, "win32", "x64", versionField);
  return report;
}
export function assertResolutionModelProbe(report) {
  assert.equal(report.version, expectedReleaseVersion); assert.equal(report.sourceFiles, expectedBusinessSourceFiles);
  assert.equal(report.sourceInventorySha256, expectedBusinessSourceSha256);
  historical.assertPortableModelProbe({ ...report, version: "1.0.16", sourceFiles: historical.expectedBusinessSourceFiles,
    sourceInventorySha256: historical.expectedBusinessSourceSha256 }, "win32", "x64");
  return report;
}
export function assertResolutionNativeProbe(report) {
  assertResolutionHistoricalProbe(report, "version"); assert.equal(report.kind, "resolution-case-release-native-probe");
  assert.equal(report.sourceBaselineVersion, "1.0.16"); assert.equal(report.sourceFiles, expectedBusinessSourceFiles);
  assert.equal(report.sourceInventorySha256, expectedBusinessSourceSha256); assert.equal(report.credentialModulesLoaded, false);
  for (const field of ["sqliteOpenedAndReopened", "syntheticInputsOnly"]) assert.equal(report[field], true);
  for (const field of ["workers", "portraitRegistrations"]) assert.equal(report[field], 0);
  for (const [field, value] of Object.entries({ syntheticCreateCalls: 1, syntheticDetailQueries: 27, independentReverificationSuccesses: 1,
    resolutionNegativeCases: 11, negativeDetailCases: 20, negativeGuardCases: 7, tamperedProofCases: 8, originalResultCount: 2 })) assert.equal(report[field], value, field);
  for (const field of ["resolutionCaseOnlyVerified", "retainedRejectionEvidenceVerified", "incompleteDetailsNeverAccepted",
    "tamperedProofNeverConsumed", "restartAndDiagnosticVerified", "boundedChatProjectionVerified"]) assert.equal(report[field], true, field);
  assert.deepEqual(report.packagedModules, resolutionPackagedModules);
  assert.deepEqual(report.checks, resolutionNativeChecks); return report;
}
async function packageInventory(root) {
  ordinary(root, true); const files = [];
  const visit = async (directory, prefix = "") => {
    for (const name of fs.readdirSync(directory).sort()) {
      safeEntry(name); const file = path.join(directory, name), relative = prefix ? `${prefix}/${name}` : name, info = fs.lstatSync(file);
      if (info.isSymbolicLink()) { assert(within(fs.realpathSync(file), root), "Package symlink escapes selected bundle"); files.push({ path: relative, type: "symlink", target: fs.readlinkSync(file) }); }
      else if (info.isDirectory()) await visit(file, relative);
      else { assert(info.isFile()); files.push({ path: relative, type: "file", bytes: info.size, executable: Boolean(info.mode & 0o111), sha256: await hashLarge(file) }); }
    }
  };
  await visit(root); files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { files: files.length, sha256: sha(JSON.stringify(files)) };
}
async function temporary(prefix, action) {
  const parent = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(directory); }
  finally { ordinary(directory, true); const resolved = fs.realpathSync(directory); assert.equal(path.dirname(resolved), parent);
    assert(path.basename(resolved).startsWith(prefix)); await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); }
}
export async function verifyResolutionCaseRelease(target) {
  assertWindowsResolutionReleasePlatform(process.platform, process.arch);
  const evidence = assertResolutionCaseReleaseEvidence();
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-resolution-case-version-transition-20261226.mjs");
  assertResolutionCaseReleaseApproval(auditCurrentReleasePackageTransition(repository));
  target = path.resolve(target); ordinary(target, true);
  const resources = path.join(target, "resources"), archive = path.join(resources, "app.asar"), executable = path.join(target, "心影Pro.exe");
  ordinary(resources, true); ordinary(archive); ordinary(executable);
  assertResolutionCasePackageIdentity(JSON.parse(asar.extractFile(archive, "package.json").toString("utf8")));
  assert.equal(JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version, expectedElectronVersion);
  const compiled = historical.verifyPortableCompiledFiles(archive, repository), inventory = await packageInventory(target);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  const invoke = (name, prefix, extra = [], field = "packagedVersion", transform = inheritResolutionCaseHistoricalFixture) => temporary("xinying-resolution-case-fixture-", async scratch => {
    const inherited = path.join(scratch, path.basename(name));
    fs.writeFileSync(inherited, transform(fs.readFileSync(path.join(repository, name), "utf8"), name), { flag: "wx" });
    return temporary(prefix, async isolated => {
      const result = await promisify(execFile)(executable, [inherited, archive, ...extra, isolated, expectedReleaseVersion],
        { cwd: isolated, env: historical.portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
      return assertResolutionHistoricalProbe(JSON.parse(result.stdout.trim()), field);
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
  assert.equal(legacyVideoAuthorization.sqliteOpenedAndReopened, true); assert.equal(legacyVideoAuthorization.syntheticMediaOnly, true); assert.equal(legacyVideoAuthorization.actualOfficialReviewApproved, false);
  assert.deepEqual(legacyVideoAuthorization.checks, historical.expectedLegacyVideoChecks);
  const currentModels = await temporary("xinying-resolution-model-fixture-", async scratch => {
    const fixture = path.join(scratch, "model-switch-inherited.cjs");
    fs.writeFileSync(fixture, inheritResolutionCaseModelFixture(fs.readFileSync(path.join(repository, "scripts/fixtures/model-switch-release-native-20261225.cjs"), "utf8")), { flag: "wx" });
    return temporary("xinying-model-update-release-", async isolated => {
      const result = await promisify(execFile)(executable, [fixture, archive, isolated, expectedReleaseVersion, process.platform, process.arch],
        { cwd: isolated, env: historical.portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
      return assertResolutionModelProbe(JSON.parse(result.stdout.trim()));
    });
  });
  const resolutionReceipts = await temporary("xinying-resolution-case-native-", async isolated => {
    const result = await promisify(execFile)(executable, [path.join(repository, resolutionNativeFixturePath), archive, isolated, expectedReleaseVersion, process.platform, process.arch],
      { cwd: isolated, env: historical.portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    return assertResolutionNativeProbe(JSON.parse(result.stdout.trim()));
  });
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256);
  assert.deepEqual(await packageInventory(target), inventory); assert.deepEqual(assertResolutionCaseReleaseEvidence(), evidence);
  assertResolutionCaseReleaseApproval(auditCurrentReleasePackageTransition(repository));
  return { ok: true, kind: "resolution-case-release-native-package-acceptance", packagedVersion: expectedReleaseVersion, electronVersion: expectedElectronVersion,
    testedPlatform: "win32", testedArch: "x64", architecturesTested: ["x64"], windowsOnlyRelease: true, macTested: false,
    currentSourceFiles: expectedBusinessSourceFiles, currentSourceInventorySha256: expectedBusinessSourceSha256, actualPackagedElectron: true,
    selectedPackage: target, archiveSha256, executableSha256, completePackageInventorySha256: inventory.sha256, completePackageFiles: inventory.files,
    ...compiled, evidence, sourceReleaseProofVerified: true, completeSourceInventoryVerified: true, legacyAuthorizationCasesVerified: historical.expectedLegacyVideoChecks.length,
    materialDetail, materialLibrary, videoReference, modelCompatibility, modelDisplayName, legacyVideoAuthorization, currentModels, resolutionReceipts,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, realOnlineGenerationTested: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.equal(process.argv.length, 3); console.log(JSON.stringify(await verifyResolutionCaseRelease(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
