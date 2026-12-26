import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { assertPortableModelProbe, assertPortablePackageIdentity, assertPortableProbeReport, assertPortableReleaseApproval, assertPortableReleaseEvidence,
  assertSameUniversalPackageNativeReports, assertUniversalMachOHeader, embeddedDeclarationsSha256, expectedBusinessSourceFiles, expectedBusinessSourceSha256,
  expectedElectronVersion, expectedLegacyVideoChecks, expectedReleaseVersion, inheritPortableHistoricalFixture, inheritModelSwitchHistoricalFixture, portableHistoricalFixtureParents,
  portableModelChecks, portableModelPackagedModules, portableReleaseProbeEnvironment, reviewedPortableReleaseFixtureSha256,
} from "../scripts/verify-model-switch-release-20261225.mjs";

const repository = path.resolve(import.meta.dirname, ".."), sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const nativeFixture = path.join(repository, "scripts/fixtures/model-switch-release-native-20261225.cjs");
const release = () => ({ version: "1.0.16", formalReleaseApproved: true, publicationAuthorized: true, localReplacementAuthorized: false, versionChangeAuthorized: true,
  currentSourceFiles: 554, currentSourceInventorySha256: expectedBusinessSourceSha256, sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false,
  fullActualLiveAuditRequired: true, signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true, adapterRevision: 6, electronVersion: "43.9.2" });
const common = (arch = "x64", platform = "darwin") => ({ ok: true, packagedVersion: "1.0.16", electronVersion: "43.9.2", nativePlatform: platform, nativeArch: arch,
  actualPackagedAsarModules: true, originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });
const modelReport = (arch = "x64", platform = "darwin") => ({ ...common(arch, platform), version: "1.0.16", kind: "model-switch-release-native-probe",
  sourceFiles: 554, sourceInventorySha256: expectedBusinessSourceSha256, sqliteOpenedAndReopened: true, syntheticInputsOnly: true, compatibilityIsNotGenerationVerification: true,
  credentialModulesLoaded: false, catalogModelCount: 58, catalogCompatibleCount: 58, syntheticCreateCalls: 3, syntheticAcceptedCreateCalls: 2, syntheticUnknownCreateCalls: 1,
  syntheticLegacyCreateCalls: 0, syntheticTaskStatusQueries: 2, originalResultCount: 3, originalImageCount: 2, originalVideoCount: 1, dimensionChecks: "pure-metadata-no-image-decode",
  embeddedDeclarationsSha256, packagedModules: [...portableModelPackagedModules], checks: [...portableModelChecks],
  modelSwitchAdaptationVerified: true, modelSwitchAtomicityVerified: true, referenceReviewSafetyVerified: true, submissionReasonRedactionVerified: true });
const packageReport = (arch: string) => ({ ok: true, kind: "model-switch-release-native-package-acceptance", packagedVersion: "1.0.16", electronVersion: "43.9.2",
  testedPlatform: "darwin", testedArch: arch, architecturesTested: [arch], universalSlices: ["x64", "arm64"], sameUniversalPackageBothArchitecturesVerified: false,
  currentSourceFiles: 554, currentSourceInventorySha256: expectedBusinessSourceSha256, actualPackagedElectron: true,
  sourceReleaseProofVerified: true, completeSourceInventoryVerified: true, legacyAuthorizationCasesVerified: 21,
  archiveSha256: "1".repeat(64), executableSha256: "2".repeat(64), completePackageInventorySha256: "3".repeat(64), compiledInventorySha256: "4".repeat(64),
  completePackageFiles: 4000, completeCompiledFilesVerified: 1200,
  evidence: Object.fromEntries(Object.entries(reviewedPortableReleaseFixtureSha256).map(([name, value]) => [name, value || sha(fs.readFileSync(path.join(repository, name)))])),
  materialDetail: { ...common(arch), checks: Array(7).fill("synthetic"), sqliteOpenedAndReopened: true, patchedUpdaterSemverVerified: true, updaterSemverVersion: "7.8.6" },
  materialLibrary: { ...common(arch), numberedProjectPagination: true, exactSessionMaterialIds: true, allSessionOutputsIncluded: true, attachmentsAndOtherSessionAssetsExcluded: true,
    projectMembershipLocatedOnSecondPage: true, incompleteHistoryRejected: true, immutableOfficialDeclarations: true, workerStarted: false },
  videoReference: { ...common(arch), checks: Array(6).fill("synthetic"), sqliteOpenedAndReopened: true, syntheticReviewIntentCount: 1, actualOfficialReviewApproved: false },
  modelCompatibility: { ...common(arch), checks: Array(7).fill("synthetic"), declaredModelCount: 49, plannedModelCount: 49, observedResultModelCount: 49,
    readyArtifactCount: 56, immutableFixtures: true, syntheticPlans: true, realOnlineGenerationTested: false },
  modelDisplayName: { ...common(arch), checks: Array(7).fill("synthetic"), declaredModelCount: 49, compatibleModelCount: 49, adapterRevision: 6,
    immutableFixtures: true, invalidDisplayMetadataRejected: true, unknownAuditRejected: true, lastGoodDraftProfilesRetained: true, latestPendingStateNotPromoted: true,
    failureSurvivesRestart: true, recoveryVerified: true, unavailableProfileRemoved: true, scopeIsolationVerified: true, unrelatedModelDoesNotBlockCurrentPlan: true, invalidCurrentModelRejected: true },
  legacyVideoAuthorization: { ...common(arch), version: "1.0.16", checks: [...expectedLegacyVideoChecks], sqliteOpenedAndReopened: true, syntheticMediaOnly: true, actualOfficialReviewApproved: false },
  currentModels: modelReport(arch), originalProductionMainStarted: false, productionProfileAccessed: false, installedOrPublished: false, realOnlineGenerationTested: false,
  networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });

describe("portable 1.0.16 native proposal, no app/build/publish execution", () => {
  it("locks production16, exact runtime43.9.2 and the complete reviewed business inventory", () => {
    expect([expectedReleaseVersion, expectedElectronVersion, expectedBusinessSourceFiles, expectedBusinessSourceSha256]).toEqual([
      "1.0.16", "43.9.2", 554, "92d18eca8a1bfa78f2ac507776868fec637de9fec5cd71f1aa9b6b483ecb5dea"]);
    expect(assertPortableReleaseApproval(release())).toEqual(release());
    expect(() => assertPortablePackageIdentity({ version: "1.0.16", name: "xinying-director", main: "dist-electron/main/main.js" })).not.toThrow();
    for (const value of [{ version: "1.0.14" }, { xinyingLocalPreview: "pure-mcp-local-v1" }, { main: "fixture.js" }])
      expect(() => assertPortablePackageIdentity({ version: "1.0.16", name: "xinying-director", main: "dist-electron/main/main.js", ...value })).toThrow();
  });
  it.each(Object.keys(release()))("rejects a missing or altered current release grant: %s", field => {
    const value: any = release(); value[field] = typeof value[field] === "boolean" ? !value[field] : typeof value[field] === "number" ? value[field] + 1 : "unexpected";
    expect(() => assertPortableReleaseApproval(value)).toThrow(); delete value[field]; expect(() => assertPortableReleaseApproval(value)).toThrow();
  });
  it("constructs no inherited credential/profile/path or dynamic-loader environment", () => {
    const temporary = path.resolve(os.tmpdir(), "synthetic-portable-only");
    expect(portableReleaseProbeEnvironment(temporary, { HOME: "PRIVATE", APPDATA: "PRIVATE", USERPROFILE: "PRIVATE", OPENAI_API_KEY: "PRIVATE", PATH: "PRIVATE", NODE_OPTIONS: "PRIVATE", DYLD_INSERT_LIBRARIES: "PRIVATE", SystemRoot: "C:/Windows" }))
      .toEqual({ ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary, SystemRoot: "C:/Windows" });
    expect(() => portableReleaseProbeEnvironment("relative")).toThrow();
  });
  it("requires new independent fixture pins and preserves every inherited assertion beyond the explicit literal/report deltas", () => {
    const current = Object.fromEntries(Object.keys(reviewedPortableReleaseFixtureSha256).map(name => [name, sha(fs.readFileSync(path.join(repository, name)))]));
    expect(assertPortableReleaseEvidence(repository, current)).toEqual(current); // Pure byte/provenance comparator, not execution approval.
    expect(() => assertPortableReleaseEvidence(repository, Object.fromEntries(Object.keys(current).map(name => [name, ""])))).toThrow("independently reviewed");
    const wrong = { ...current, [Object.keys(current)[0]]: "f".repeat(64) }; expect(() => assertPortableReleaseEvidence(repository, wrong)).toThrow("changed");
    for (const [name, parent] of Object.entries(portableHistoricalFixtureParents)) {
      const original = fs.readFileSync(path.join(repository, parent.path), "utf8"); expect(sha(Buffer.from(original))).toBe(parent.sha256);
      expect(fs.readFileSync(path.join(repository, name), "utf8").replaceAll("\r\n", "\n")).toBe(inheritPortableHistoricalFixture(original, name));
    }
    expect(expectedLegacyVideoChecks).toHaveLength(21);
    const historical = fs.readFileSync(path.join(repository, "scripts/verify-video-authorization-legacy-release-20261220.mjs"), "utf8");
    const literal = historical.match(/export const expectedLegacyVideoChecks = Object\.freeze\((\[[\s\S]*?\])\);/)![1];
    expect(new Function(`return ${literal}`)()).toEqual(expectedLegacyVideoChecks);
  });
  it("embeds the exact same current58 declarations, with no production-data or workspace-module import", () => {
    const source = fs.readFileSync(nativeFixture, "utf8"), encoded = source.match(/const embeddedDeclarationsGzipBase64 = "([A-Za-z0-9+/=]+)";/)![1];
    const decoded = gunzipSync(Buffer.from(encoded, "base64"), { maxOutputLength: 2 * 1024 * 1024 }); expect(sha(decoded)).toBe(embeddedDeclarationsSha256);
    const value = JSON.parse(decoded.toString("utf8")); expect(value.models).toHaveLength(58); expect(value.catalog).toHaveLength(58); expect(value.submitDocument.api_code).toBe("generation_submit");
    expect(source).not.toMatch(/require\(["']\.\.?\//); expect(source).not.toContain("tests/fixtures/");
    for (const name of portableModelPackagedModules) expect(source).toContain(`load("${name}")`);
    for (const marker of ["sourceInventorySha256", "No inherited profile", "Filesystem access outside candidate/sandbox", "Only this selected formal package runtime may execute", "syntheticCreateCalls, 3", "syntheticTaskStatusQueries, 2"])
      expect(source).toContain(marker);
    expect(source.indexOf("Module._load =")).toBeLessThan(source.indexOf('load("main/official-mcp/generation-catalog-source.js")'));
    expect(source.indexOf("global.fetch = denyNetwork")).toBeLessThan(source.indexOf('load("main/official-mcp/generation-catalog-source.js")'));
  });
  it("executes historical suites from scratch with only the exact application-version assertion inherited", () => {
    for (const name of Object.keys(portableHistoricalFixtureParents)) {
      const original = fs.readFileSync(path.join(repository, name), "utf8").replaceAll("\r\n", "\n");
      const inherited = inheritModelSwitchHistoricalFixture(original, name);
      expect(original.split('assert.equal(expectedVersion, "1.0.15");')).toHaveLength(2);
      expect(inherited).toBe(original.replace('assert.equal(expectedVersion, "1.0.15");', 'assert.equal(expectedVersion, "1.0.16");'));
      expect(() => inheritModelSwitchHistoricalFixture(original, "unreviewed.cjs")).toThrow();
      expect(() => inheritModelSwitchHistoricalFixture(original + '\nassert.equal(expectedVersion, "1.0.15");', name)).toThrow();
      expect(() => inheritModelSwitchHistoricalFixture(inherited, name)).toThrow();
    }
    const driver = fs.readFileSync(path.join(repository, "scripts/verify-model-switch-release-20261225.mjs"), "utf8");
    expect(driver).toContain('temporary("xinying-model-switch-fixture-"');
    expect(driver).toContain('fs.writeFileSync(inherited, inheritModelSwitchHistoricalFixture(');
    expect(driver).toContain('return temporary(prefix, async isolated =>');
    expect(portableModelChecks).toHaveLength(13);
    expect(portableModelChecks.slice(-4)).toEqual([
      "actual-asar-single-and-two-image-kling45-switch-retains-order-prompt-and-workbench",
      "actual-ai-model-preference-plan-atomic-noop-and-rollback-without-preauthorization",
      "actual-asar-mcp-reference-review-awaits-human-and-rereads-current-revision",
      "actual-asar-director-not-ready-reasons-are-bounded-and-redacted",
    ]);
  });
  it.each(["modelSwitchAdaptationVerified", "modelSwitchAtomicityVerified", "referenceReviewSafetyVerified", "submissionReasonRedactionVerified"])(
    "rejects a package report missing the actual ASAR successor assertion: %s", field => {
      const report: any = modelReport();
      report[field] = false; expect(() => assertPortableModelProbe(report, "darwin", "x64")).toThrow();
      delete report[field]; expect(() => assertPortableModelProbe(report, "darwin", "x64")).toThrow();
    });
  it("accepts only actual matching platform and architecture reports and does not call header inspection native testing", () => {
    expect(assertPortableModelProbe(modelReport("x64", "win32"), "win32", "x64")).toMatchObject({ syntheticCreateCalls: 3, originalVideoCount: 1 });
    expect(() => assertPortableProbeReport(common("x64"), "darwin", "arm64")).toThrow();
    expect(() => assertPortableModelProbe({ ...modelReport(), realGenerations: 1 }, "darwin", "x64")).toThrow();
    expect(() => assertPortableModelProbe({ ...modelReport(), checks: portableModelChecks.slice(1) }, "darwin", "x64")).toThrow();
    expect(() => assertPortableModelProbe({ ...modelReport(), packagedModules: [] }, "darwin", "x64")).toThrow();
  });
  it("requires both x64 and ARM64 Mach-O slices with valid file bounds, not a thin executable or declared text", () => {
    const bytes = Buffer.alloc(128); bytes.writeUInt32BE(0xcafebabe, 0); bytes.writeUInt32BE(2, 4);
    bytes.writeUInt32BE(0x01000007, 8); bytes.writeUInt32BE(64, 16); bytes.writeUInt32BE(16, 20);
    bytes.writeUInt32BE(0x0100000c, 28); bytes.writeUInt32BE(80, 36); bytes.writeUInt32BE(16, 40);
    expect(assertUniversalMachOHeader(bytes.subarray(0, 72), bytes.length)).toEqual(["x64", "arm64"]);
    const thin = Buffer.from(bytes); thin.writeUInt32BE(0xfeedfacf, 0); expect(() => assertUniversalMachOHeader(thin)).toThrow();
    const duplicate = Buffer.from(bytes); duplicate.writeUInt32BE(0x01000007, 28); expect(() => assertUniversalMachOHeader(duplicate)).toThrow();
    const overflow = Buffer.from(bytes); overflow.writeUInt32BE(999, 40); expect(() => assertUniversalMachOHeader(overflow)).toThrow();
    expect(() => assertUniversalMachOHeader(bytes.subarray(0, 12), bytes.length)).toThrow();
  });
  it("combines only actual reports from the identical complete universal package, not two separately built bundles", () => {
    const combined = assertSameUniversalPackageNativeReports([packageReport("x64"), packageReport("arm64")]);
    expect(combined).toMatchObject({ sameUniversalPackageBothArchitecturesVerified: true, architecturesTested: ["x64", "arm64"] });
    expect(() => assertSameUniversalPackageNativeReports([packageReport("x64")])).toThrow();
    expect(() => assertSameUniversalPackageNativeReports([packageReport("x64"), packageReport("x64")])).toThrow();
  });
  it.each(["archiveSha256", "executableSha256", "completePackageInventorySha256", "compiledInventorySha256", "completePackageFiles", "completeCompiledFilesVerified", "evidence"])("rejects different same-package evidence: %s", field => {
    const reports: any[] = [packageReport("x64"), packageReport("arm64")];
    reports[1][field] = typeof reports[1][field] === "number" ? reports[1][field] + 1 : field === "evidence" ? {} : "a".repeat(64);
    expect(() => assertSameUniversalPackageNativeReports(reports)).toThrow();
  });
  it.each(["currentModels", "legacyVideoAuthorization", "materialDetail", "materialLibrary", "videoReference", "modelCompatibility", "modelDisplayName"])("requires every current actual-ASAR suite in each Mac architecture: %s", field => {
    const reports: any[] = [packageReport("x64"), packageReport("arm64")]; delete reports[1][field]; expect(() => assertSameUniversalPackageNativeReports(reports)).toThrow();
  });
  it("fails closed before package execution until the new independent gate and new fixture approval, without old builder grants", () => {
    const source = fs.readFileSync(path.join(repository, "scripts/verify-model-switch-release-20261225.mjs"), "utf8");
    expect(source).not.toContain("local-official-model-update-20261223.mjs"); expect(source).not.toContain("local-submission-receipt-diagnostic-20261223.mjs");
    expect(source).toContain('await import("./qa/release-model-switch-version-transition-20261225.mjs")');
    const entry = source.slice(source.indexOf("export async function verifyModelSwitchRelease(target)"), source.indexOf("export function assertSameUniversalPackageNativeReports"));
    expect(entry.indexOf("assertPortableReleaseEvidence()")).toBeLessThan(entry.indexOf("promisify(execFile)"));
    expect(entry.indexOf("assertPortableReleaseApproval(")).toBeLessThan(entry.indexOf("promisify(execFile)"));
    expect(entry).not.toMatch(/arch -|\/usr\/bin\/arch|Rosetta|Start-Process|--install|--publish/);
    expect(entry).toContain("sameUniversalPackageBothArchitecturesVerified: false");
  });
});
