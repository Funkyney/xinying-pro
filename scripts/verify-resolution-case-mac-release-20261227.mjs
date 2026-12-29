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
import * as windows from "./verify-resolution-case-release-20261226.mjs";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const expectedReleaseVersion = "1.0.17", expectedElectronVersion = "43.9.2";
export const expectedBusinessSourceFiles = 556;
export const expectedBusinessSourceSha256 = "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc";
export const macNativeFixturePath = "scripts/fixtures/resolution-case-mac-release-native-20261227.cjs";
export const expectedUniversalZipName = "Xinying-Pro-1.0.17-mac-universal.zip";
// Independent Mac review is required; no Windows publication grant is reused.
export const reviewedMacNativeFixtureSha256 = "4d600516b85f99d35499d2bd189b22044855cce27fcbc8fb944e7e11ad469942";
export const macResolutionScaffoldReplacements = Object.freeze([
  Object.freeze({ windows: 'assert.equal(expectedPlatform, "win32");', mac: 'assert.equal(expectedPlatform, "darwin");' }),
  Object.freeze({ windows: 'assert.equal(expectedArch, "x64");', mac: 'assert(["x64", "arm64"].includes(expectedArch), "Only native Mac x64/arm64 may execute");' }),
  Object.freeze({ windows: "/^xinying-resolution-case-native-/", mac: "/^xinying-resolution-case-mac-native-/" }),
]);
const sha = value => createHash("sha256").update(value).digest("hex");
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const keys = value => Object.keys(value).sort();
const hashLarge = async file => { const hash = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest("hex"); };
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file); assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Ordinary Mac release input required");
  assert.equal(fs.realpathSync(file), path.resolve(file), "Mac release input resolves elsewhere"); return info;
}
function within(file, root) { const relative = path.relative(root, file); return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); }
function safeEntry(name) {
  assert(typeof name === "string" && name && !name.includes("\\") && !name.includes("\0") && !name.startsWith("/")
    && !name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)), "Unsafe Mac package entry"); return name;
}
/** Exact, reversible OS scaffolding only. The complete reviewed resolution
 * acceptance body, network/profile bans and all business assertions survive. */
export function inheritMacResolutionFixture(source) {
  assert.equal(sha(Buffer.from(source)), windows.reviewedResolutionNativeFixtureSha256, "Reviewed Windows resolution fixture changed");
  for (const change of macResolutionScaffoldReplacements) {
    assert.equal(source.split(change.windows).length, 2, "Exactly one reviewed OS scaffold token required");
    source = source.replace(change.windows, change.mac);
  }
  return source;
}
export function assertMacResolutionReleasePlatform(platform, arch) {
  assert.equal(platform, "darwin", "Mac native acceptance cannot use a Windows/Linux result");
  assert(["x64", "arm64"].includes(arch), "Only native Intel and Apple Silicon hosts are accepted");
}
export function assertMacReleaseEvidence(root = repository, fixturePin = reviewedMacNativeFixtureSha256) {
  const evidence = windows.assertResolutionCaseReleaseEvidence(root);
  assert(digest(fixturePin), "Mac resolution fixture must be independently reviewed and pinned");
  const file = path.join(root, macNativeFixturePath); ordinary(file);
  const actual = fs.readFileSync(file); assert.equal(sha(actual), fixturePin, "Independently reviewed Mac fixture changed");
  assert(actual.equals(Buffer.from(inheritMacResolutionFixture(fs.readFileSync(path.join(root, windows.resolutionNativeFixturePath), "utf8")))),
    "Mac resolution fixture changed beyond the three exact OS scaffold inverses");
  return { ...evidence, [macNativeFixturePath]: fixturePin };
}
export function assertMacReleaseApproval(report) {
  assert.equal(report.version, expectedReleaseVersion); assert.equal(report.currentSourceFiles, expectedBusinessSourceFiles);
  assert.equal(report.currentSourceInventorySha256, expectedBusinessSourceSha256);
  assert.deepEqual(report.releasePlatforms, ["darwin-universal"]);
  for (const field of ["macReleaseAuthorized", "macOnlyRelease", "windowsArtifactsFrozen", "sameUniversalPackageBothArchitecturesRequired", "formalReleaseApproved", "publicationAuthorized",
    "fullActualLiveAuditRequired", "nativePackageVerificationRequired", "signingAndSecurityPolicyUnchanged"]) assert.equal(report[field], true, field);
  for (const field of ["windowsReleaseAuthorized", "localReplacementAuthorized", "credentialsOrProfileAccessAuthorized", "generationOrUploadAuthorized", "versionChangeAuthorized", "sourceRepairApproved"]) assert.equal(report[field], false, field);
  assert.equal(report.adapterRevision, 6); assert.equal(report.electronVersion, expectedElectronVersion);
  windows.assertResolutionCaseReleaseApproval(report.baseWindowsProof);
  return report;
}
export function assertMacProbeReport(report, arch, versionField = "packagedVersion") {
  assertMacResolutionReleasePlatform(report.nativePlatform, report.nativeArch);
  assert.equal(report.nativeArch, arch); assert.equal(report[versionField], expectedReleaseVersion);
  historical.assertPortableProbeReport({ ...report, [versionField]: "1.0.16" }, "darwin", arch, versionField);
  return report;
}
export function assertMacModelProbe(report, arch) {
  assertMacProbeReport(report, arch, "version"); assert.equal(report.sourceFiles, expectedBusinessSourceFiles);
  assert.equal(report.sourceInventorySha256, expectedBusinessSourceSha256);
  historical.assertPortableModelProbe({ ...report, version: "1.0.16", sourceFiles: historical.expectedBusinessSourceFiles,
    sourceInventorySha256: historical.expectedBusinessSourceSha256 }, "darwin", arch);
  return report;
}
export function assertMacResolutionProbe(report, arch) {
  assertMacProbeReport(report, arch, "version"); assert.equal(report.kind, "resolution-case-release-native-probe");
  assert.equal(report.sourceBaselineVersion, "1.0.16"); assert.equal(report.sourceFiles, expectedBusinessSourceFiles);
  assert.equal(report.sourceInventorySha256, expectedBusinessSourceSha256); assert.equal(report.credentialModulesLoaded, false);
  for (const field of ["sqliteOpenedAndReopened", "syntheticInputsOnly", "resolutionCaseOnlyVerified", "retainedRejectionEvidenceVerified",
    "incompleteDetailsNeverAccepted", "tamperedProofNeverConsumed", "restartAndDiagnosticVerified", "boundedChatProjectionVerified"]) assert.equal(report[field], true, field);
  for (const [field, value] of Object.entries({ workers: 0, portraitRegistrations: 0, syntheticCreateCalls: 1, syntheticDetailQueries: 27,
    independentReverificationSuccesses: 1, resolutionNegativeCases: 11, negativeDetailCases: 20, negativeGuardCases: 7, tamperedProofCases: 8, originalResultCount: 2 })) assert.equal(report[field], value, field);
  assert.deepEqual(report.packagedModules, windows.resolutionPackagedModules); assert.deepEqual(report.checks, windows.resolutionNativeChecks); return report;
}
function assertHistoricalSuites(report, arch) {
  for (const field of ["materialDetail", "materialLibrary", "videoReference", "modelCompatibility", "modelDisplayName"]) assertMacProbeReport(report[field], arch);
  assertMacProbeReport(report.legacyVideoAuthorization, arch, "version"); assertMacModelProbe(report.currentModels, arch);
  assertMacResolutionProbe(report.resolutionReceipts, arch);
  assert.equal(report.materialDetail.checks.length, 7); assert.equal(report.materialDetail.sqliteOpenedAndReopened, true);
  assert.equal(report.materialDetail.patchedUpdaterSemverVerified, true); assert.equal(report.materialDetail.updaterSemverVersion, "7.8.6");
  for (const field of ["numberedProjectPagination", "exactSessionMaterialIds", "allSessionOutputsIncluded", "attachmentsAndOtherSessionAssetsExcluded",
    "projectMembershipLocatedOnSecondPage", "incompleteHistoryRejected", "immutableOfficialDeclarations"]) assert.equal(report.materialLibrary[field], true);
  assert.equal(report.materialLibrary.workerStarted, false); assert.equal(report.videoReference.checks.length, 6);
  assert.equal(report.videoReference.sqliteOpenedAndReopened, true); assert.equal(report.videoReference.syntheticReviewIntentCount, 1); assert.equal(report.videoReference.actualOfficialReviewApproved, false);
  assert.equal(report.modelCompatibility.checks.length, 7);
  for (const field of ["declaredModelCount", "plannedModelCount", "observedResultModelCount"]) assert.equal(report.modelCompatibility[field], 49);
  assert.equal(report.modelCompatibility.readyArtifactCount, 56); assert.equal(report.modelCompatibility.immutableFixtures, true);
  assert.equal(report.modelCompatibility.syntheticPlans, true); assert.equal(report.modelCompatibility.realOnlineGenerationTested, false);
  assert.equal(report.modelDisplayName.checks.length, 7); assert.equal(report.modelDisplayName.declaredModelCount, 49); assert.equal(report.modelDisplayName.compatibleModelCount, 49); assert.equal(report.modelDisplayName.adapterRevision, 6);
  for (const field of ["immutableFixtures", "invalidDisplayMetadataRejected", "unknownAuditRejected", "lastGoodDraftProfilesRetained", "latestPendingStateNotPromoted",
    "failureSurvivesRestart", "recoveryVerified", "unavailableProfileRemoved", "scopeIsolationVerified", "unrelatedModelDoesNotBlockCurrentPlan", "invalidCurrentModelRejected"]) assert.equal(report.modelDisplayName[field], true);
  assert.equal(report.legacyVideoAuthorization.sqliteOpenedAndReopened, true); assert.equal(report.legacyVideoAuthorization.syntheticMediaOnly, true);
  assert.equal(report.legacyVideoAuthorization.actualOfficialReviewApproved, false); assert.deepEqual(report.legacyVideoAuthorization.checks, historical.expectedLegacyVideoChecks);
}
export function assertSingleMacReport(report, evidence) {
  assert.equal(report.ok, true); assert.equal(report.kind, "resolution-case-mac-release-native-package-acceptance");
  assertMacResolutionReleasePlatform(report.testedPlatform, report.testedArch);
  assert.equal(report.packagedVersion, expectedReleaseVersion); assert.equal(report.electronVersion, expectedElectronVersion);
  assert.equal(report.currentSourceFiles, expectedBusinessSourceFiles); assert.equal(report.currentSourceInventorySha256, expectedBusinessSourceSha256);
  for (const field of ["actualPackagedElectron", "sourceReleaseProofVerified", "completeSourceInventoryVerified", "macOnlyRelease"]) assert.equal(report[field], true, field);
  for (const field of ["sameUniversalPackageBothArchitecturesVerified", "windowsTested", "originalProductionMainStarted", "productionProfileAccessed", "installedOrPublished", "realOnlineGenerationTested"]) assert.equal(report[field], false, field);
  for (const field of ["networkRequests", "subprocesses", "uploads", "realGenerations", "portraitRegistrations"]) assert.equal(report[field], 0, field);
  assert.deepEqual(report.architecturesTested, [report.testedArch]); assert.deepEqual(report.universalSlices, ["x64", "arm64"]);
  assert.equal(report.legacyAuthorizationCasesVerified, 21); assert.equal(report.universalZipName, expectedUniversalZipName);
  assert(Number.isSafeInteger(report.universalZipBytes) && report.universalZipBytes > 0);
  assert(Number.isSafeInteger(report.completeCompiledFilesVerified) && report.completeCompiledFilesVerified > 500);
  assert(Number.isSafeInteger(report.completePackageFiles) && report.completePackageFiles > 1000);
  for (const field of ["archiveSha256", "executableSha256", "completePackageInventorySha256", "compiledInventorySha256", "universalZipSha256"]) assert(digest(report[field]), field);
  assert.deepEqual(report.evidence, evidence, "Exact independently reviewed Mac and all historical fixture pins required");
  assertHistoricalSuites(report, report.testedArch); return report;
}
export function assertSameUniversalMacReports(reports, evidence = assertMacReleaseEvidence()) {
  assert(Array.isArray(reports) && reports.length === 2);
  assert.deepEqual(reports.map(report => report.testedArch).sort(), ["arm64", "x64"], "Both distinct native Mac hosts must execute the same app");
  for (const report of reports) assertSingleMacReport(report, evidence);
  for (const field of ["universalZipName", "universalZipBytes", "universalZipSha256", "archiveSha256", "executableSha256", "completePackageInventorySha256",
    "completePackageFiles", "compiledInventorySha256", "completeCompiledFilesVerified", "evidence"]) assert.deepEqual(reports[0][field], reports[1][field], `Mac native hosts must verify the identical universal ZIP/app: ${field}`);
  return { ok: true, kind: "resolution-case-mac-release-same-universal-native-acceptance", packagedVersion: expectedReleaseVersion,
    electronVersion: expectedElectronVersion, currentSourceFiles: expectedBusinessSourceFiles, currentSourceInventorySha256: expectedBusinessSourceSha256,
    architecturesTested: ["x64", "arm64"], sameUniversalPackageBothArchitecturesVerified: true, macOnlyRelease: true, windowsTested: false,
    universalZipName: reports[0].universalZipName, universalZipSha256: reports[0].universalZipSha256, universalZipBytes: reports[0].universalZipBytes,
    archiveSha256: reports[0].archiveSha256, executableSha256: reports[0].executableSha256,
    completePackageInventorySha256: reports[0].completePackageInventorySha256, compiledInventorySha256: reports[0].compiledInventorySha256,
    evidence, originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, uploads: 0, realGenerations: 0,
    installedOrPublished: false, realOnlineGenerationTested: false };
}
async function packageInventory(root) {
  ordinary(root, true); const files = [];
  const walk = async (directory, prefix = "") => {
    for (const name of fs.readdirSync(directory).sort()) {
      safeEntry(name); const file = path.join(directory, name), relative = prefix ? `${prefix}/${name}` : name, info = fs.lstatSync(file);
      if (info.isSymbolicLink()) { assert(within(fs.realpathSync(file), root), "Mac bundle symlink escapes selected app"); files.push({ path: relative, type: "symlink", target: fs.readlinkSync(file) }); }
      else if (info.isDirectory()) await walk(file, relative);
      else { assert(info.isFile()); files.push({ path: relative, type: "file", bytes: info.size, executable: Boolean(info.mode & 0o111), sha256: await hashLarge(file) }); }
    }
  };
  await walk(root); files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { files: files.length, sha256: sha(JSON.stringify(files)) };
}
async function temporary(prefix, action) {
  const parent = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(parent, prefix));
  try { return await action(directory); }
  finally { ordinary(directory, true); const real = fs.realpathSync(directory); assert.equal(path.dirname(real), parent); assert(path.basename(real).startsWith(prefix));
    await fs.promises.rm(real, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); }
}
export async function verifyMacResolutionRelease(target, universalZip) {
  assertMacResolutionReleasePlatform(process.platform, process.arch);
  const evidence = assertMacReleaseEvidence();
  const { auditCurrentReleasePackageTransition } = await import("./qa/release-resolution-case-mac-approval-20261227.mjs");
  assertMacReleaseApproval(auditCurrentReleasePackageTransition(repository));
  target = path.resolve(target); universalZip = path.resolve(universalZip); ordinary(target, true);
  assert.equal(path.basename(target), "心影Pro.app"); assert.equal(path.basename(universalZip), expectedUniversalZipName);
  const zipInfo = ordinary(universalZip); assert(zipInfo.size > 0); const universalZipSha256 = await hashLarge(universalZip);
  const resources = path.join(target, "Contents/Resources"), archive = path.join(resources, "app.asar"), executable = path.join(target, "Contents/MacOS/心影Pro");
  ordinary(resources, true); ordinary(archive); ordinary(executable);
  windows.assertResolutionCasePackageIdentity(JSON.parse(asar.extractFile(archive, "package.json").toString("utf8")));
  assert.equal(JSON.parse(fs.readFileSync(path.join(repository, "package-lock.json"), "utf8")).packages["node_modules/electron"].version, expectedElectronVersion);
  const compiled = historical.verifyPortableCompiledFiles(archive, repository), inventory = await packageInventory(target);
  const archiveSha256 = await hashLarge(archive), executableSha256 = await hashLarge(executable);
  const handle = fs.openSync(executable, "r"); let universalSlices;
  try { const bytes = Buffer.alloc(72), count = fs.readSync(handle, bytes, 0, bytes.length, 0); universalSlices = historical.assertUniversalMachOHeader(bytes.subarray(0, count), fs.statSync(executable).size); }
  finally { fs.closeSync(handle); }
  const invoke = (name, prefix, extra = [], field = "packagedVersion") => temporary("xinying-mac-resolution-fixture-", async scratch => {
    const inherited = path.join(scratch, path.basename(name)); fs.writeFileSync(inherited, windows.inheritResolutionCaseHistoricalFixture(fs.readFileSync(path.join(repository, name), "utf8"), name), { flag: "wx" });
    return temporary(prefix, async isolated => {
      const result = await promisify(execFile)(executable, [inherited, archive, ...extra, isolated, expectedReleaseVersion],
        { cwd: isolated, env: historical.portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
      return assertMacProbeReport(JSON.parse(result.stdout.trim()), process.arch, field);
    });
  });
  const materialDetail = await invoke("scripts/fixtures/model-update-release-material-detail-20261224.cjs", "xinying-material-detail-release-", [path.join(repository, "tests/fixtures/official-material-detail-20261217.json")]);
  const materialLibrary = await invoke("scripts/fixtures/model-update-release-material-library-20261224.cjs", "xinying-packaged-material-library-", [path.join(repository, "tests/fixtures/official-material-list-20261216.json"), path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json")]);
  const videoReference = await invoke("scripts/fixtures/model-update-release-video-reference-20261224.cjs", "xinying-video-reference-release-");
  const modelCompatibility = await invoke("scripts/fixtures/model-update-release-model-compatibility-20261224.cjs", "xinying-model-compatibility-release-", [path.join(repository, "tests/fixtures")]);
  const modelDisplayName = await invoke("scripts/fixtures/model-update-release-model-display-name-20261224.cjs", "xinying-model-display-name-release-", [path.join(repository, "tests/fixtures")]);
  const legacyVideoAuthorization = await invoke("scripts/fixtures/model-update-release-video-authorization-legacy-20261224.cjs", "xinying-video-legacy-local-", [], "version");
  const currentModels = await temporary("xinying-mac-model-fixture-", async scratch => {
    const fixture = path.join(scratch, "model-switch-inherited.cjs");
    fs.writeFileSync(fixture, windows.inheritResolutionCaseModelFixture(fs.readFileSync(path.join(repository, "scripts/fixtures/model-switch-release-native-20261225.cjs"), "utf8")), { flag: "wx" });
    return temporary("xinying-model-update-release-", async isolated => {
      const result = await promisify(execFile)(executable, [fixture, archive, isolated, expectedReleaseVersion, process.platform, process.arch],
        { cwd: isolated, env: historical.portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
      return assertMacModelProbe(JSON.parse(result.stdout.trim()), process.arch);
    });
  });
  const resolutionReceipts = await temporary("xinying-resolution-case-mac-native-", async isolated => {
    const result = await promisify(execFile)(executable, [path.join(repository, macNativeFixturePath), archive, isolated, expectedReleaseVersion, process.platform, process.arch],
      { cwd: isolated, env: historical.portableReleaseProbeEnvironment(isolated), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    return assertMacResolutionProbe(JSON.parse(result.stdout.trim()), process.arch);
  });
  assert.equal(await hashLarge(archive), archiveSha256); assert.equal(await hashLarge(executable), executableSha256);
  assert.deepEqual(await packageInventory(target), inventory); assert.equal(ordinary(universalZip).size, zipInfo.size); assert.equal(await hashLarge(universalZip), universalZipSha256);
  assert.deepEqual(assertMacReleaseEvidence(), evidence); assertMacReleaseApproval(auditCurrentReleasePackageTransition(repository));
  const report = { ok: true, kind: "resolution-case-mac-release-native-package-acceptance", packagedVersion: expectedReleaseVersion, electronVersion: expectedElectronVersion,
    testedPlatform: process.platform, testedArch: process.arch, architecturesTested: [process.arch], universalSlices, sameUniversalPackageBothArchitecturesVerified: false,
    macOnlyRelease: true, windowsTested: false, currentSourceFiles: expectedBusinessSourceFiles, currentSourceInventorySha256: expectedBusinessSourceSha256,
    actualPackagedElectron: true, selectedPackage: target, universalZipName: expectedUniversalZipName, universalZipBytes: zipInfo.size, universalZipSha256,
    archiveSha256, executableSha256, completePackageInventorySha256: inventory.sha256, completePackageFiles: inventory.files, ...compiled, evidence,
    sourceReleaseProofVerified: true, completeSourceInventoryVerified: true, legacyAuthorizationCasesVerified: historical.expectedLegacyVideoChecks.length,
    materialDetail, materialLibrary, videoReference, modelCompatibility, modelDisplayName, legacyVideoAuthorization, currentModels, resolutionReceipts,
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0,
    installedOrPublished: false, realOnlineGenerationTested: false };
  return assertSingleMacReport(report, evidence);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === "--combine-mac") {
      assert.equal(process.argv.length, 5); const evidence = assertMacReleaseEvidence();
      const { auditCurrentReleasePackageTransition } = await import("./qa/release-resolution-case-mac-approval-20261227.mjs");
      assertMacReleaseApproval(auditCurrentReleasePackageTransition(repository));
      const reports = process.argv.slice(3).map(file => { ordinary(path.resolve(file)); const bytes = fs.readFileSync(file); assert(bytes.length <= 8 * 1024 * 1024); return JSON.parse(bytes.toString("utf8")); });
      console.log(JSON.stringify(assertSameUniversalMacReports(reports, evidence), null, 2));
    } else {
      assert.equal(process.argv.length, 5); assert.equal(process.argv[3], "--universal-zip");
      console.log(JSON.stringify(await verifyMacResolutionRelease(process.argv[2], process.argv[4]), null, 2));
    }
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
