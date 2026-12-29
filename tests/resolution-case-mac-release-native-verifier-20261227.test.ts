import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as historical from "../scripts/verify-model-switch-release-20261225.mjs";
import * as windows from "../scripts/verify-resolution-case-release-20261226.mjs";
import { assertMacResolutionReleasePlatform, assertMacReleaseEvidence, assertMacReleaseApproval, assertMacProbeReport,
  assertMacModelProbe, assertMacResolutionProbe, assertSingleMacReport, assertSameUniversalMacReports, inheritMacResolutionFixture,
  macResolutionScaffoldReplacements, macNativeFixturePath, reviewedMacNativeFixtureSha256, expectedUniversalZipName,
  expectedBusinessSourceFiles, expectedBusinessSourceSha256 } from "../scripts/verify-resolution-case-mac-release-20261227.mjs";

const root = path.resolve(import.meta.dirname, ".."), sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const common = (arch: string) => ({ ok: true, version: "1.0.17", packagedVersion: "1.0.17", electronVersion: "43.9.2",
  nativePlatform: "darwin", nativeArch: arch, actualPackagedAsarModules: true, originalProductionMainStarted: false,
  productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });
const resolution = (arch: string) => ({ ...common(arch), kind: "resolution-case-release-native-probe", sourceBaselineVersion: "1.0.16",
  sourceFiles: 556, sourceInventorySha256: expectedBusinessSourceSha256, credentialModulesLoaded: false,
  sqliteOpenedAndReopened: true, syntheticInputsOnly: true, syntheticCreateCalls: 1, syntheticDetailQueries: 27,
  independentReverificationSuccesses: 1, resolutionNegativeCases: 11, negativeDetailCases: 20, negativeGuardCases: 7,
  tamperedProofCases: 8, originalResultCount: 2, resolutionCaseOnlyVerified: true, retainedRejectionEvidenceVerified: true,
  incompleteDetailsNeverAccepted: true, tamperedProofNeverConsumed: true, restartAndDiagnosticVerified: true,
  boundedChatProjectionVerified: true, packagedModules: [...windows.resolutionPackagedModules], checks: [...windows.resolutionNativeChecks] });
const models = (arch: string) => ({ ...common(arch), kind: "model-switch-release-native-probe", sourceFiles: 556,
  sourceInventorySha256: expectedBusinessSourceSha256, sqliteOpenedAndReopened: true, syntheticInputsOnly: true,
  compatibilityIsNotGenerationVerification: true, credentialModulesLoaded: false, catalogModelCount: 58, catalogCompatibleCount: 58,
  syntheticCreateCalls: 3, syntheticAcceptedCreateCalls: 2, syntheticUnknownCreateCalls: 1, syntheticLegacyCreateCalls: 0,
  syntheticTaskStatusQueries: 2, originalResultCount: 3, originalImageCount: 2, originalVideoCount: 1,
  dimensionChecks: "pure-metadata-no-image-decode", embeddedDeclarationsSha256: historical.embeddedDeclarationsSha256,
  modelSwitchAdaptationVerified: true, modelSwitchAtomicityVerified: true, referenceReviewSafetyVerified: true,
  submissionReasonRedactionVerified: true, packagedModules: [...historical.portableModelPackagedModules], checks: [...historical.portableModelChecks] });
const nativeFile = fs.readFileSync(path.join(root, macNativeFixturePath)), candidatePin = sha(nativeFile);
const evidence = assertMacReleaseEvidence(root, candidatePin);
function single(arch: string): any {
  const base = common(arch);
  return { ok: true, kind: "resolution-case-mac-release-native-package-acceptance", packagedVersion: "1.0.17", electronVersion: "43.9.2",
    testedPlatform: "darwin", testedArch: arch, architecturesTested: [arch], universalSlices: ["x64", "arm64"],
    sameUniversalPackageBothArchitecturesVerified: false, macOnlyRelease: true, windowsTested: false,
    currentSourceFiles: 556, currentSourceInventorySha256: expectedBusinessSourceSha256, actualPackagedElectron: true,
    universalZipName: expectedUniversalZipName, universalZipBytes: 2_000_000, universalZipSha256: "a".repeat(64),
    archiveSha256: "b".repeat(64), executableSha256: "c".repeat(64), completePackageInventorySha256: "d".repeat(64),
    completePackageFiles: 2000, compiledInventorySha256: "e".repeat(64), completeCompiledFilesVerified: 600, evidence,
    sourceReleaseProofVerified: true, completeSourceInventoryVerified: true, legacyAuthorizationCasesVerified: 21,
    materialDetail: { ...base, checks: Array(7).fill("unchanged-check"), sqliteOpenedAndReopened: true, patchedUpdaterSemverVerified: true, updaterSemverVersion: "7.8.6" },
    materialLibrary: { ...base, numberedProjectPagination: true, exactSessionMaterialIds: true, allSessionOutputsIncluded: true,
      attachmentsAndOtherSessionAssetsExcluded: true, projectMembershipLocatedOnSecondPage: true, incompleteHistoryRejected: true,
      immutableOfficialDeclarations: true, workerStarted: false },
    videoReference: { ...base, checks: Array(6).fill("unchanged-check"), sqliteOpenedAndReopened: true, syntheticReviewIntentCount: 1, actualOfficialReviewApproved: false },
    modelCompatibility: { ...base, checks: Array(7).fill("unchanged-check"), declaredModelCount: 49, plannedModelCount: 49,
      observedResultModelCount: 49, readyArtifactCount: 56, immutableFixtures: true, syntheticPlans: true, realOnlineGenerationTested: false },
    modelDisplayName: { ...base, checks: Array(7).fill("unchanged-check"), declaredModelCount: 49, compatibleModelCount: 49, adapterRevision: 6,
      immutableFixtures: true, invalidDisplayMetadataRejected: true, unknownAuditRejected: true, lastGoodDraftProfilesRetained: true,
      latestPendingStateNotPromoted: true, failureSurvivesRestart: true, recoveryVerified: true, unavailableProfileRemoved: true,
      scopeIsolationVerified: true, unrelatedModelDoesNotBlockCurrentPlan: true, invalidCurrentModelRejected: true },
    legacyVideoAuthorization: { ...base, checks: [...historical.expectedLegacyVideoChecks], sqliteOpenedAndReopened: true,
      syntheticMediaOnly: true, actualOfficialReviewApproved: false }, currentModels: models(arch), resolutionReceipts: resolution(arch),
    originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0,
    realGenerations: 0, portraitRegistrations: 0, installedOrPublished: false, realOnlineGenerationTested: false };
}
function approval(): any {
  const baseWindowsProof = { version: "1.0.17", currentSourceFiles: 556, currentSourceInventorySha256: expectedBusinessSourceSha256,
    releasePlatforms: ["win32-x64"], windowsOnlyRelease: true, macReleaseAuthorized: false, resolutionReceiptRepairAuthorized: true,
    formalReleaseApproved: true, publicationAuthorized: true, versionChangeAuthorized: true, fullActualLiveAuditRequired: true,
    signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true, localReplacementAuthorized: false,
    sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false, adapterRevision: 6, electronVersion: "43.9.2" };
  return { version: "1.0.17", currentSourceFiles: 556, currentSourceInventorySha256: expectedBusinessSourceSha256,
    releasePlatforms: ["darwin-universal"], macReleaseAuthorized: true, macOnlyRelease: true, windowsArtifactsFrozen: true,
    sameUniversalPackageBothArchitecturesRequired: true, formalReleaseApproved: true, publicationAuthorized: true,
    fullActualLiveAuditRequired: true, nativePackageVerificationRequired: true, signingAndSecurityPolicyUnchanged: true,
    windowsReleaseAuthorized: false, localReplacementAuthorized: false, credentialsOrProfileAccessAuthorized: false,
    generationOrUploadAuthorized: false, versionChangeAuthorized: false, sourceRepairApproved: false, adapterRevision: 6, electronVersion: "43.9.2", baseWindowsProof };
}

describe("separately authorized Mac 1.0.17 actual-package verification, pure tests only", () => {
  it("inherits the exact latest Windows fixture with only three reversible OS scaffold substitutions", () => {
    const source = fs.readFileSync(path.join(root, windows.resolutionNativeFixturePath), "utf8");
    expect(sha(source)).toBe("ec60ac902f78785210048ae43d6e160f759a17037f8561ece4613fb198878e25");
    expect(macResolutionScaffoldReplacements).toHaveLength(3);
    expect(nativeFile.toString("utf8")).toBe(inheritMacResolutionFixture(source));
    let inverse = nativeFile.toString("utf8");
    for (const change of [...macResolutionScaffoldReplacements].reverse()) {
      expect(inverse.split(change.mac)).toHaveLength(2); inverse = inverse.replace(change.mac, change.windows);
    }
    expect(inverse).toBe(source); expect(() => inheritMacResolutionFixture(source + "\n")).toThrow();
    expect(windows.reviewedResolutionNativeFixtureSha256).toBe("ec60ac902f78785210048ae43d6e160f759a17037f8561ece4613fb198878e25");
    expect(historical.reviewedPortableReleaseFixtureSha256["scripts/fixtures/model-switch-release-native-20261225.cjs"])
      .toBe("ca53eb3f957e0017a849331fc948b88b9681ec27c07af0b2ab1666c8c56d0855");
  });
  it("preserves all historical fixture pins and needs a distinct independently reviewed Mac pin", () => {
    expect(evidence).toEqual({ ...windows.assertResolutionCaseReleaseEvidence(root), [macNativeFixturePath]: candidatePin });
    expect(() => assertMacReleaseEvidence(root, "")).toThrow("independently reviewed");
    expect(() => assertMacReleaseEvidence(root, "0".repeat(64))).toThrow("changed");
    if (reviewedMacNativeFixtureSha256) expect(candidatePin).toBe(reviewedMacNativeFixtureSha256);
  });
  it.each([["win32", "x64"], ["linux", "x64"], ["darwin", "ia32"], ["darwin", "universal"]])("never accepts %s/%s instead of a native Mac host", (platform, arch) => {
    expect(() => assertMacResolutionReleasePlatform(platform, arch)).toThrow();
  });
  it("requires a new Mac-only grant and retains the original unchanged Windows proof separately", () => {
    const value = approval(); expect(assertMacReleaseApproval(value)).toBe(value);
    expect(value.baseWindowsProof.macReleaseAuthorized).toBe(false); expect(value.baseWindowsProof.releasePlatforms).toEqual(["win32-x64"]);
    for (const field of Object.keys(value)) {
      const changed = approval(); delete changed[field]; expect(() => assertMacReleaseApproval(changed)).toThrow();
    }
    expect(() => assertMacReleaseApproval({ ...value, macReleaseAuthorized: false })).toThrow();
    expect(() => assertMacReleaseApproval({ ...value, windowsReleaseAuthorized: true })).toThrow();
    expect(() => assertMacReleaseApproval({ ...value, releasePlatforms: ["darwin-universal", "win32-x64"] })).toThrow();
  });
  it.each(["x64", "arm64"])("checks actual %s native probe reports without converting a Windows result", arch => {
    const report = common(arch); expect(assertMacProbeReport(report, arch)).toBe(report);
    expect(assertMacModelProbe(models(arch), arch).nativeArch).toBe(arch);
    expect(assertMacResolutionProbe(resolution(arch), arch).nativePlatform).toBe("darwin");
    expect(assertSingleMacReport(single(arch), evidence).testedArch).toBe(arch);
    expect(() => assertMacProbeReport({ ...report, nativePlatform: "win32" }, arch)).toThrow();
    expect(() => assertMacProbeReport({ ...report, nativeArch: arch === "x64" ? "arm64" : "x64" }, arch)).toThrow();
    expect(() => assertMacProbeReport({ ...report, packagedVersion: "1.0.16" }, arch)).toThrow();
  });
  it("accepts only two distinct native hosts using the identical universal zip and app", () => {
    const reports = [single("x64"), single("arm64")];
    expect(assertSameUniversalMacReports(reports, evidence)).toMatchObject({ architecturesTested: ["x64", "arm64"],
      sameUniversalPackageBothArchitecturesVerified: true, currentSourceFiles: 556, universalZipName: expectedUniversalZipName,
      universalZipSha256: reports[0].universalZipSha256, universalZipBytes: reports[0].universalZipBytes });
    expect(() => assertSameUniversalMacReports([reports[0]], evidence)).toThrow();
    expect(() => assertSameUniversalMacReports([reports[0], reports[0]], evidence)).toThrow();
    expect(() => assertSameUniversalMacReports([{ ...reports[0], testedPlatform: "win32" }, reports[1]], evidence)).toThrow();
  });
  it.each(["universalZipName", "universalZipBytes", "universalZipSha256", "archiveSha256", "executableSha256",
    "completePackageInventorySha256", "completePackageFiles", "compiledInventorySha256", "completeCompiledFilesVerified", "evidence"])(
    "rejects mismatched same-universal evidence %s", field => {
      const reports = [single("x64"), single("arm64")];
      reports[1][field] = typeof reports[1][field] === "number" ? reports[1][field] + 1 : field === "evidence" ? {} : "f".repeat(64);
      expect(() => assertSameUniversalMacReports(reports, evidence)).toThrow();
    });
  it.each(["sourceFiles", "sourceInventorySha256", "credentialModulesLoaded", "sqliteOpenedAndReopened", "syntheticDetailQueries",
    "negativeDetailCases", "negativeGuardCases", "tamperedProofCases", "boundedChatProjectionVerified", "checks", "packagedModules", "networkRequests", "uploads"])(
    "does not drop the latest resolution receipt proof field %s", field => {
      const report: any = resolution("arm64"); delete report[field]; expect(() => assertMacResolutionProbe(report, "arm64")).toThrow();
    });
  it("retains every old suite assertion and rejects missing or forged nested results", () => {
    for (const field of ["materialDetail", "materialLibrary", "videoReference", "modelCompatibility", "modelDisplayName", "legacyVideoAuthorization", "currentModels", "resolutionReceipts"]) {
      const report = single("x64"); delete report[field]; expect(() => assertSingleMacReport(report, evidence)).toThrow();
    }
    for (const [suite, field] of [["currentModels", "referenceReviewSafetyVerified"], ["resolutionReceipts", "retainedRejectionEvidenceVerified"],
      ["materialLibrary", "incompleteHistoryRejected"], ["modelDisplayName", "unknownAuditRejected"], ["materialDetail", "patchedUpdaterSemverVerified"]]) {
      const report = single("arm64"); report[suite][field] = false; expect(() => assertSingleMacReport(report, evidence)).toThrow();
    }
  });
  it("supplies the original sandbox prefix and argv layout to every historical and new native fixture", () => {
    const driver = fs.readFileSync(path.join(root, "scripts/verify-resolution-case-mac-release-20261227.mjs"), "utf8");
    for (const name of Object.keys(historical.portableHistoricalFixtureParents)) {
      const source = fs.readFileSync(path.join(root, name), "utf8"), prefix = source.match(/startsWith\("(xinying-[^"]+)"\)/)![1];
      expect(driver).toContain(`invoke("${name}", "${prefix}"`);
    }
    const oldModel = fs.readFileSync(path.join(root, "scripts/fixtures/model-switch-release-native-20261225.cjs"), "utf8");
    const oldPattern = oldModel.match(/assert\.match\(path\.basename\(isolatedRoot\), \/([^/]+)\/\)/)![1];
    const macPattern = nativeFile.toString("utf8").match(/assert\.match\(path\.basename\(isolatedRoot\), \/([^/]+)\/\)/)![1];
    expect(new RegExp(oldPattern).test("xinying-model-update-release-synthetic")).toBe(true);
    expect(driver).toContain('temporary("xinying-model-update-release-", async isolated =>');
    expect(new RegExp(macPattern).test("xinying-resolution-case-mac-native-synthetic")).toBe(true);
    expect(driver).toContain('temporary("xinying-resolution-case-mac-native-", async isolated =>');
    expect(nativeFile.toString("utf8")).toContain("assert.equal(process.argv.slice(2).length, 5)");
    expect(driver).toContain("archive, isolated, expectedReleaseVersion, process.platform, process.arch");
  });
  it("checks complete app bytes and the original zip before/after actual selected Electron probes", () => {
    const driver = fs.readFileSync(path.join(root, "scripts/verify-resolution-case-mac-release-20261227.mjs"), "utf8");
    const entry = driver.slice(driver.indexOf("export async function verifyMacResolutionRelease"));
    expect(entry.indexOf("assertMacReleaseEvidence()")).toBeLessThan(entry.indexOf("promisify(execFile)"));
    expect(entry.indexOf("assertMacReleaseApproval(")).toBeLessThan(entry.indexOf("promisify(execFile)"));
    for (const required of ["historical.verifyPortableCompiledFiles(archive, repository)", "historical.assertUniversalMachOHeader(",
      "assert.deepEqual(await packageInventory(target), inventory)", "assert.equal(await hashLarge(universalZip), universalZipSha256)",
      "historical.portableReleaseProbeEnvironment(isolated)", '"--combine-mac"', '"--universal-zip"']) expect(entry).toContain(required);
    expect(entry).not.toMatch(/--publish|--install|Rosetta|Start-Process/);
    expect(expectedBusinessSourceFiles).toBe(556); expect(expectedBusinessSourceSha256).toBe(windows.expectedBusinessSourceSha256);
  });
});
