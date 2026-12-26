import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as previous from "../scripts/verify-model-switch-release-20261225.mjs";
import { assertWindowsResolutionReleasePlatform, assertResolutionCaseReleaseEvidence, assertResolutionCaseReleaseApproval,
  assertResolutionCasePackageIdentity, assertResolutionHistoricalProbe, assertResolutionModelProbe, assertResolutionNativeProbe,
  inheritResolutionCaseHistoricalFixture, inheritResolutionCaseModelFixture, expectedReleaseVersion, expectedElectronVersion,
  expectedBusinessSourceFiles, expectedBusinessSourceSha256, resolutionNativeFixturePath, reviewedResolutionNativeFixtureSha256,
  resolutionNativeChecks, resolutionPackagedModules } from "../scripts/verify-resolution-case-release-20261226.mjs";

const root = path.resolve(import.meta.dirname, ".."), sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const common = () => ({ ok: true, version: "1.0.17", packagedVersion: "1.0.17", electronVersion: "43.9.2", nativePlatform: "win32", nativeArch: "x64",
  actualPackagedAsarModules: true, originalProductionMainStarted: false, productionProfileAccessed: false,
  networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });
const release = () => ({ version: "1.0.17", currentSourceFiles: 556, currentSourceInventorySha256: expectedBusinessSourceSha256,
  releasePlatforms: ["win32-x64"], windowsOnlyRelease: true, macReleaseAuthorized: false, resolutionReceiptRepairAuthorized: true,
  formalReleaseApproved: true, publicationAuthorized: true, versionChangeAuthorized: true, fullActualLiveAuditRequired: true,
  signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true, localReplacementAuthorized: false,
  sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false, adapterRevision: 6, electronVersion: "43.9.2" });
const native = () => ({ ...common(), kind: "resolution-case-release-native-probe", sourceBaselineVersion: "1.0.16", sourceFiles: 556,
  sourceInventorySha256: expectedBusinessSourceSha256, credentialModulesLoaded: false, sqliteOpenedAndReopened: true, syntheticInputsOnly: true,
  syntheticCreateCalls: 1, syntheticDetailQueries: 27, independentReverificationSuccesses: 1, resolutionNegativeCases: 11,
  negativeDetailCases: 20, negativeGuardCases: 7, tamperedProofCases: 8, originalResultCount: 2,
  resolutionCaseOnlyVerified: true, retainedRejectionEvidenceVerified: true, incompleteDetailsNeverAccepted: true,
  tamperedProofNeverConsumed: true, restartAndDiagnosticVerified: true, boundedChatProjectionVerified: true,
  packagedModules: [...resolutionPackagedModules], checks: [...resolutionNativeChecks] });
const model = () => ({ ...common(), kind: "model-switch-release-native-probe", sourceFiles: 556, sourceInventorySha256: expectedBusinessSourceSha256,
  sqliteOpenedAndReopened: true, syntheticInputsOnly: true, compatibilityIsNotGenerationVerification: true, credentialModulesLoaded: false,
  catalogModelCount: 58, catalogCompatibleCount: 58, syntheticCreateCalls: 3, syntheticAcceptedCreateCalls: 2, syntheticUnknownCreateCalls: 1,
  syntheticLegacyCreateCalls: 0, syntheticTaskStatusQueries: 2, originalResultCount: 3, originalImageCount: 2, originalVideoCount: 1,
  dimensionChecks: "pure-metadata-no-image-decode", embeddedDeclarationsSha256: previous.embeddedDeclarationsSha256,
  packagedModules: [...previous.portableModelPackagedModules], checks: [...previous.portableModelChecks],
  modelSwitchAdaptationVerified: true, modelSwitchAtomicityVerified: true, referenceReviewSafetyVerified: true, submissionReasonRedactionVerified: true });

describe("independent Windows-only 1.0.17 packaged acceptance, no process execution", () => {
  it("locks new production identity without altering the old v16 verifier pins", () => {
    expect([expectedReleaseVersion, expectedElectronVersion, expectedBusinessSourceFiles, expectedBusinessSourceSha256]).toEqual([
      "1.0.17", "43.9.2", 556, "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc"]);
    expect(previous.expectedReleaseVersion).toBe("1.0.16"); expect(previous.expectedBusinessSourceFiles).toBe(554);
    expect(previous.reviewedPortableReleaseFixtureSha256["scripts/fixtures/model-switch-release-native-20261225.cjs"])
      .toBe("ca53eb3f957e0017a849331fc948b88b9681ec27c07af0b2ab1666c8c56d0855");
    expect(() => assertResolutionCasePackageIdentity({ name: "xinying-director", version: "1.0.17", main: "dist-electron/main/main.js" })).not.toThrow();
    for (const extra of [{ version: "1.0.16" }, { main: "fixture.js" }, { preview: true }, { xinyingLocalPreview: "synthetic" }])
      expect(() => assertResolutionCasePackageIdentity({ name: "xinying-director", version: "1.0.17", main: "dist-electron/main/main.js", ...extra })).toThrow();
  });
  it.each([["darwin", "x64"], ["darwin", "arm64"], ["win32", "arm64"], ["linux", "x64"]])("never calls %s/%s a Windows native release", (platform, arch) => {
    expect(() => assertWindowsResolutionReleasePlatform(platform, arch)).toThrow();
  });
  it("requires every new grant and preserves the full old release-policy comparator", () => {
    expect(assertResolutionCaseReleaseApproval(release())).toEqual(release());
    for (const field of Object.keys(release())) {
      const value: any = release(); delete value[field]; expect(() => assertResolutionCaseReleaseApproval(value)).toThrow();
    }
    expect(() => assertResolutionCaseReleaseApproval({ ...release(), macReleaseAuthorized: true })).toThrow();
    expect(() => assertResolutionCaseReleaseApproval({ ...release(), releasePlatforms: ["win32-x64", "darwin"] })).toThrow();
  });
  it("checks old eight independently reviewed fixture pins plus a separate new fixture pin", () => {
    const pin = sha(fs.readFileSync(path.join(root, resolutionNativeFixturePath))), evidence = assertResolutionCaseReleaseEvidence(root, pin);
    expect(evidence).toEqual({ ...previous.reviewedPortableReleaseFixtureSha256, [resolutionNativeFixturePath]: pin });
    expect(() => assertResolutionCaseReleaseEvidence(root, "")).toThrow("independent review");
    expect(() => assertResolutionCaseReleaseEvidence(root, "0".repeat(64))).toThrow("changed");
    if (reviewedResolutionNativeFixtureSha256) expect(pin).toBe(reviewedResolutionNativeFixtureSha256);
  });
  it("inherits only one version literal in each immutable historical suite", () => {
    for (const name of Object.keys(previous.portableHistoricalFixtureParents)) {
      const source = fs.readFileSync(path.join(root, name), "utf8"), sixteen = previous.inheritModelSwitchHistoricalFixture(source, name);
      const seventeen = inheritResolutionCaseHistoricalFixture(source, name);
      expect(seventeen).toBe(sixteen.replace('assert.equal(expectedVersion, "1.0.16");', 'assert.equal(expectedVersion, "1.0.17");'));
      expect(() => inheritResolutionCaseHistoricalFixture(source + "\n ", name)).toThrow("bytes changed");
    }
    expect(() => inheritResolutionCaseHistoricalFixture("", "unreviewed.cjs")).toThrow();
  });
  it("reexecutes every old v16 model assertion with only version and audited source-report metadata replaced", () => {
    const name = "scripts/fixtures/model-switch-release-native-20261225.cjs", source = fs.readFileSync(path.join(root, name), "utf8");
    const inherited = inheritResolutionCaseModelFixture(source);
    const inverse = inherited.replace('assert.equal(expectedVersion, "1.0.17");', 'assert.equal(expectedVersion, "1.0.16");')
      .replace(`sourceInventorySha256 = "${expectedBusinessSourceSha256}"`, `sourceInventorySha256 = "${previous.expectedBusinessSourceSha256}"`)
      .replace("sourceFiles: 556", "sourceFiles: 554");
    expect(inverse).toBe(source.replaceAll("\r\n", "\n"));
    expect(() => inheritResolutionCaseModelFixture(source + "\n ")).toThrow("changed");
  });
  it("supplies each immutable historical suite its actual required sandbox prefix, including the old v16 model prefix", () => {
    const driver = fs.readFileSync(path.join(root, "scripts/verify-resolution-case-release-20261226.mjs"), "utf8");
    const prefixes: Record<string, string> = {
      "scripts/fixtures/model-update-release-material-detail-20261224.cjs": "xinying-material-detail-release-",
      "scripts/fixtures/model-update-release-material-library-20261224.cjs": "xinying-packaged-material-library-",
      "scripts/fixtures/model-update-release-video-reference-20261224.cjs": "xinying-video-reference-release-",
      "scripts/fixtures/model-update-release-model-compatibility-20261224.cjs": "xinying-model-compatibility-release-",
      "scripts/fixtures/model-update-release-model-display-name-20261224.cjs": "xinying-model-display-name-release-",
      "scripts/fixtures/model-update-release-video-authorization-legacy-20261224.cjs": "xinying-video-legacy-local-",
    };
    for (const [name, prefix] of Object.entries(prefixes)) {
      const source = fs.readFileSync(path.join(root, name), "utf8"), required = source.match(/startsWith\("(xinying-[^"]+)"\)/)![1];
      expect(required).toBe(prefix); expect(`${prefix}synthetic`.startsWith(required)).toBe(true);
      expect(driver).toContain(`invoke("${name}", "${prefix}"`);
    }
    const modelSource = fs.readFileSync(path.join(root, "scripts/fixtures/model-switch-release-native-20261225.cjs"), "utf8");
    const nativeSource = fs.readFileSync(path.join(root, resolutionNativeFixturePath), "utf8");
    const modelPattern = modelSource.match(/\^xinying-[a-z0-9-]+/)![0], currentPattern = nativeSource.match(/\^xinying-[a-z0-9-]+/)![0];
    expect(new RegExp(modelPattern).test("xinying-model-update-release-synthetic")).toBe(true);
    expect(new RegExp(modelPattern).test("xinying-resolution-model-native-synthetic")).toBe(false);
    expect(driver).toContain('temporary("xinying-model-update-release-", async isolated =>');
    expect(new RegExp(currentPattern).test("xinying-resolution-case-native-synthetic")).toBe(true);
    expect(driver).toContain('temporary("xinying-resolution-case-native-", async isolated =>');
  });
  it("retains all old model/native safety assertions while checking the new independent proof", () => {
    expect(assertResolutionModelProbe(model())).toEqual(model()); expect(assertResolutionNativeProbe(native())).toEqual(native());
    expect(assertResolutionHistoricalProbe(common())).toMatchObject({ packagedVersion: "1.0.17" });
    for (const field of ["modelSwitchAdaptationVerified", "referenceReviewSafetyVerified", "submissionReasonRedactionVerified", "modelSwitchAtomicityVerified"])
      expect(() => assertResolutionModelProbe({ ...model(), [field]: false })).toThrow();
    expect(() => assertResolutionModelProbe({ ...model(), checks: previous.portableModelChecks.slice(1) })).toThrow();
  });
  it.each(["sourceFiles", "sourceInventorySha256", "credentialModulesLoaded", "sqliteOpenedAndReopened", "syntheticInputsOnly", "syntheticCreateCalls",
    "syntheticDetailQueries", "independentReverificationSuccesses", "resolutionNegativeCases", "negativeDetailCases", "negativeGuardCases", "tamperedProofCases", "originalResultCount",
    "resolutionCaseOnlyVerified", "retainedRejectionEvidenceVerified", "incompleteDetailsNeverAccepted", "tamperedProofNeverConsumed", "restartAndDiagnosticVerified", "boundedChatProjectionVerified",
    "workers", "portraitRegistrations", "networkRequests", "uploads", "realGenerations", "nativePlatform", "nativeArch", "checks", "packagedModules"])("fails closed for a changed/missing native report field %s", field => {
    const changed: any = native(); changed[field] = typeof changed[field] === "boolean" ? !changed[field] : typeof changed[field] === "number" ? changed[field] + 1 : [];
    expect(() => assertResolutionNativeProbe(changed)).toThrow(); delete changed[field]; expect(() => assertResolutionNativeProbe(changed)).toThrow();
  });
  it("checks source approval, old fixture integrity and complete compiled/package bytes around actual isolated executable probes", () => {
    const source = fs.readFileSync(path.join(root, "scripts/verify-resolution-case-release-20261226.mjs"), "utf8");
    const entry = source.slice(source.indexOf("export async function verifyResolutionCaseRelease(target)"));
    expect(entry.indexOf("assertResolutionCaseReleaseEvidence()")).toBeLessThan(entry.indexOf("promisify(execFile)"));
    expect(entry.indexOf("assertResolutionCaseReleaseApproval(")).toBeLessThan(entry.indexOf("promisify(execFile)"));
    expect(entry).toContain("historical.verifyPortableCompiledFiles(archive, repository)");
    expect(entry).toContain("assert.deepEqual(await packageInventory(target), inventory)");
    expect(entry).toContain("assert.equal(await hashLarge(archive), archiveSha256)");
    expect(entry).toContain("assert.equal(await hashLarge(executable), executableSha256)");
    expect(entry).toContain("historical.portableReleaseProbeEnvironment(isolated)");
    expect(entry).not.toMatch(/--combine-mac|Rosetta|Start-Process|--publish|--install/);
    for (const name of Object.keys(previous.portableHistoricalFixtureParents)) expect(entry).toContain(name);
    expect(entry).toContain("inheritResolutionCaseModelFixture("); expect(entry).toContain("resolutionNativeFixturePath");
  });
});
