import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditCurrentReleasePackageTransition, authorizedMaterialDetailReleaseVersion,
  projectMaterialDetailReleaseVersionPackages, projectReviewedMaterialDetailReleasePackages,
  releaseMaterialDetailVersionTransitionPath, reviewedReleaseMaterialDetailManifestSha256,
  verifyCurrentReviewedReleasePackageManifest, verifyMaterialDetailReleaseRouting,
  verifyReleaseMaterialDetailVersionTransition } from "../scripts/qa/release-material-detail-version-transition-20261217.mjs";
import { materialDetailSecurityBeforePath, materialDetailSecurityTransitionPath,
  reviewedMaterialDetailSecurityManifestSha256, verifyMaterialDetailSecurityTransition } from "../scripts/qa/material-detail-security-transition-20261217.mjs";
import { auditMaterialDetailBusinessTransition, materialDetailTransitionPath } from "../scripts/qa/material-detail-transition-20261217.mjs";
import { auditCurrentReleasePackageTransition as auditHistoricalRelease, releaseProjectEntryVersionTransitionPath,
  verifyReleaseProjectEntryVersionTransition } from "../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath } from "../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../scripts/qa/security-dependency-transition.mjs";
import { verifyVideoReferencePermissionBusinessSnapshot } from "../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { createReviewed110ReleaseMirror, readReviewedVideoReferencePermissionSnapshot } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewed110ReleaseMirror(currentRepository);
const repository = history.root;
afterAll(() => history.cleanup());
const read = (name: string) => fs.readFileSync(path.join(repository, name));
const packages = (): Record<string, Buffer> => Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, read(name)]));
const manifestBytes = read(releaseMaterialDetailVersionTransitionPath), manifest = JSON.parse(manifestBytes.toString());
const previousBytes = read(releaseProjectEntryVersionTransitionPath), libraryBytes = read(releaseLibraryVersionTransitionPath);
const patchBytes = read(releasePatchVersionTransitionPath), securityBytes = read(securityDependencyTransitionPath);
const semverBytes = read(materialDetailSecurityTransitionPath), beforeBytes = read(materialDetailSecurityBeforePath);
const securityManifest = JSON.parse(semverBytes.toString()), fixture = JSON.parse(beforeBytes.toString());
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const check = (bytes = packages(), review = manifestBytes) => verifyReleaseMaterialDetailVersionTransition(bytes, review,
  previousBytes, libraryBytes, patchBytes, securityBytes, semverBytes, beforeBytes);
const routingPaths = [manifest.releaseRouting.previousGuard.path, manifest.releaseRouting.adapterGuard.path, ...Object.keys(manifest.releaseRouting.hooks)];
const routing = (): Record<string, Buffer> => Object.fromEntries(routingPaths.map(name => [name, read(name)]));
// Full successor verification prepares immutable historical test input once;
// the actual predecessor-policy and live-disk assertions remain in the case.
let successorSnapshot: ReturnType<typeof readReviewedVideoReferencePermissionSnapshot>;
// The complete pinned successor-to-history chain is bounded shared setup,
// not a relaxation of the historical assertions or native process budgets.
beforeAll(() => { successorSnapshot = readReviewedVideoReferencePermissionSnapshot(currentRepository); }, 30_000);

describe("separately authorized exact 1.0.10 material-detail publication", () => {
  it("does not lend its historical publication rights to the model-compatibility successor", () => {
    expect(verifyVideoReferencePermissionBusinessSnapshot(successorSnapshot)).toMatchObject({ repairOnly: true,
      installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
    expect(() => auditCurrentReleasePackageTransition(currentRepository)).toThrow(/Complete material-detail src inventory differs/);
  });
  it("pins both new stages without rewriting any source-only or historical approval", () => {
    expect(sha(manifestBytes)).toBe(reviewedReleaseMaterialDetailManifestSha256);
    expect(sha(semverBytes)).toBe(reviewedMaterialDetailSecurityManifestSha256);
    expect(check()).toMatchObject({ version: "1.0.10", fromVersion: "1.0.9", exactCurrentPackageBytesVerified: true,
      packageVersionApproved: true, sourceRepairProofRequired: true, semverSecurityPatchVerified: true,
      versionStageOnlyThreeRootTokensChanged: true, onlyThreeRootVersionTokensChanged: false,
      dependencyBytesUnchangedFromReviewedSecurityStage: false, historicalAuditPolicyUnchanged: true,
      advisoryWaived: false, publicationAuthorized: true, localReplacementAuthorized: false });
    expect(auditMaterialDetailBusinessTransition(repository)).toMatchObject({ repairOnly: true,
      installationOrPublicationApproved: false, publicationAuthorized: false, localReplacementAuthorized: false });
    expect(() => auditHistoricalRelease(repository)).toThrow(/Source differs from the exact authorized project-entry repair/);
    const source = JSON.parse(read(materialDetailTransitionPath).toString());
    expect(source.after.permissions.publicationAuthorized).toBe(false);
    expect(source.after.permissions.localReplacementAuthorized).toBe(false);
  });

  it("verifies the complete current source, package, routing and immutable chain before publication", () => {
    expect(auditCurrentReleasePackageTransition(repository)).toMatchObject({ version: "1.0.10", currentSourceFiles: 542,
      formalReleaseApproved: true, materialDetailSourceRepairVerified: true, projectEntrySourceRepairVerified: true,
      materialDetailSourceInventorySha256: "1866b196b95b76698cb5464f0795e16dfe57047d30c5752683e04d01d7875a6f",
      historicalRepairStageReleaseApproval: false, sourceRepairPublicationPermissionInherited: false,
      releaseRoutingVerified: true, historicalGuardPreserved: true, guardOnlyProofImportChanged: true,
      hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false, publicationAuthorized: true,
      localReplacementAuthorized: false, fullActualLiveAuditRequired: true, advisoryWaived: false });
  });

  it("returns fixed released 1.0.9 bytes only after exact current version and security approval", () => {
    const current = packages();
    const projected = projectReviewedMaterialDetailReleasePackages(current, manifestBytes, previousBytes, libraryBytes, patchBytes, securityBytes, semverBytes, beforeBytes);
    expect(projected.report.version).toBe("1.0.10");
    for (const name of Object.keys(current)) {
      const old = gunzipSync(Buffer.from(fixture.files[name].bytes, "base64"));
      expect(projected.packageBytes[name]).toEqual(old);
      expect(sha(projected.packageBytes[name])).toBe(manifest.previous.packages[name]);
      expect(sha(current[name])).toBe(manifest.current.packages[name]);
    }
    expect(verifyReleaseProjectEntryVersionTransition(projected.packageBytes, previousBytes, libraryBytes, patchBytes, securityBytes)).toMatchObject({ version: "1.0.9" });
    expect(() => check(projected.packageBytes)).toThrow(/1.0.10 material-detail release version/);
  });

  it("has a formatting-preserving version-only inverse that is not package approval", () => {
    const values = {
      "package.json": Buffer.from('{ "version" : "1.0.10", "extra": {"version":"1.0.10"}, "text":"1.0.10 中文" }\r\n'),
      "package-lock.json": Buffer.from('{ "version":"1.0.10", "packages":{"":{"version":"1.0.10"},"node_modules/example":{"version":"1.0.10"}} }\r\n'),
    };
    const projected = projectMaterialDetailReleaseVersionPackages(values);
    expect(projected.packageBytes["package.json"].toString()).toBe('{ "version" : "1.0.9", "extra": {"version":"1.0.10"}, "text":"1.0.10 中文" }\r\n');
    expect(projected.packageBytes["package-lock.json"].toString()).toBe('{ "version":"1.0.9", "packages":{"":{"version":"1.0.9"},"node_modules/example":{"version":"1.0.10"}} }\r\n');
    expect(() => check(values)).toThrow(/exact reviewed 1.0.10/);
  });

  it.each(["package-version", "lock-version", "lock-root-version", "duplicate", "missing", "extra-package"])("rejects invalid root-version identity: %s", mutation => {
    const bytes = packages();
    if (mutation === "package-version") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"version": "1.0.10"', '"version": "1.0.9"'));
    if (mutation === "lock-version") bytes["package-lock.json"] = Buffer.from(bytes["package-lock.json"].toString().replace('"version": "1.0.10"', '"version": "1.0.11"'));
    if (mutation === "lock-root-version") { const obj = JSON.parse(bytes["package-lock.json"].toString()); obj.packages[""].version = "1.0.9"; bytes["package-lock.json"] = Buffer.from(JSON.stringify(obj)); }
    if (mutation === "duplicate") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"version": "1.0.10"', '"version": "1.0.10", "version": "1.0.10"'));
    if (mutation === "missing") delete bytes["package-lock.json"];
    if (mutation === "extra-package") bytes["other.json"] = Buffer.from("{}");
    expect(() => check(bytes)).toThrow();
  });

  it.each(["dependency", "build-hook", "identity", "signing", "override", "lock-node", "newline"])("does not hide unrelated package drift behind the inverse: %s", mutation => {
    const bytes = packages();
    const edit = (name: string, before: string, after: string) => { expect(bytes[name].toString()).toContain(before); bytes[name] = Buffer.from(bytes[name].toString().replace(before, after)); };
    if (mutation === "dependency") edit("package.json", '"semver": "7.8.6"', '"semver": "7.8.7"');
    if (mutation === "build-hook") edit("package.json", '"beforePack": "scripts/packaging/before-pack.cjs"', '"beforePack": "scripts/packaging/other.cjs"');
    if (mutation === "identity") edit("package.json", '"appId": "com.liambao.xinyingdirector"', '"appId": "com.example.other"');
    if (mutation === "signing") edit("package.json", '"hardenedRuntime": true', '"hardenedRuntime": false');
    if (mutation === "override") edit("package.json", '"semver@~7.7.3": "$semver"', '"semver": "$semver"');
    if (mutation === "lock-node") edit("package-lock.json", '"version": "43.9.2"', '"version": "43.4.1"');
    if (mutation === "newline") bytes["package-lock.json"] = Buffer.concat([bytes["package-lock.json"], Buffer.from("\n")]);
    expect(() => check(bytes)).toThrow(/exact reviewed 1.0.10/);
    expect(() => projectReviewedMaterialDetailReleasePackages(bytes)).toThrow();
  });

  it.each(["permission", "source-hash", "security-policy", "package-hash", "routing-hash", "whitespace"])("rejects self-consistent but unreviewed release authorization: %s", mutation => {
    const value = structuredClone(manifest);
    if (mutation === "permission") value.current.localReplacementAuthorized = true;
    if (mutation === "source-hash") value.sourceRepair.sourceInventorySha256 = "0".repeat(64);
    if (mutation === "security-policy") value.securityRepair.historicalRiskPolicyUnchanged = false;
    if (mutation === "package-hash") value.current.packages["package.json"] = "0".repeat(64);
    if (mutation === "routing-hash") value.releaseRouting.adapterGuard.sha256 = "0".repeat(64);
    const bytes = mutation === "whitespace" ? Buffer.concat([manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(value, null, 2) + "\n");
    expect(() => check(packages(), bytes)).toThrow(/1.0.10 material-detail version manifest bytes changed/);
  });

  it("provides exact build metadata with no filesystem reads when every fixed manifest is supplied", () => {
    const values = packages(), readSpy = vi.spyOn(fs, "readFileSync");
    try {
      expect(verifyCurrentReviewedReleasePackageManifest(values["package.json"], manifestBytes, previousBytes, libraryBytes, patchBytes, securityBytes, semverBytes, beforeBytes))
        .toMatchObject({ packageSha256: sha(values["package.json"]), package: { version: "1.0.10" }, build: JSON.parse(values["package.json"].toString()).build });
      expect(readSpy).not.toHaveBeenCalled();
    } finally { readSpy.mockRestore(); }
  });

  it("has a read-only complete release audit", () => {
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release audit must be read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(repository).formalReleaseApproved).toBe(true);
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
});

describe("minimal semver patch does not waive the fresh live audit", () => {
  const projected = () => projectMaterialDetailReleaseVersionPackages(packages()).packageBytes;
  it("changes only two scoped overrides and removes only two old nested nodes", () => {
    const result = verifyMaterialDetailSecurityTransition(projected(), semverBytes, beforeBytes);
    expect(result.report).toMatchObject({ semverSecurityPatchVerified: true, exactSecurityBytesVerified: true,
      scopedSemverOnly: true, retainedRootSemver: "7.8.6", fullActualLiveAuditRequired: true,
      historicalAuditPolicyUnchanged: true, advisoryWaived: false, publicationAuthorized: false });
    const before = JSON.parse(result.packageBytes["package-lock.json"].toString());
    const after = JSON.parse(projected()["package-lock.json"].toString());
    expect(Object.keys(before.packages).filter(name => !after.packages[name])).toEqual(securityManifest.removedLockNodes);
    for (const name of securityManifest.retainedOlderMajorNodes) expect(after.packages[name]).toEqual(before.packages[name]);
    expect(after.packages["node_modules/semver"].version).toBe("7.8.6");
  });

  it.each(["manifest", "fixture", "override", "lock", "prior-packages"])("rejects unreviewed security projection: %s", mutation => {
    const values = projected(); let review = semverBytes, predecessor = beforeBytes;
    if (mutation === "manifest") review = Buffer.concat([review, Buffer.from("\n")]);
    if (mutation === "fixture") predecessor = Buffer.concat([predecessor, Buffer.from("\n")]);
    if (mutation === "override") values["package.json"] = Buffer.from(values["package.json"].toString().replace('"semver@~7.7.3": "$semver"', '"semver": "$semver"'));
    if (mutation === "lock") values["package-lock.json"] = Buffer.concat([values["package-lock.json"], Buffer.from("\n")]);
    if (mutation === "prior-packages") for (const name of Object.keys(values)) values[name] = gunzipSync(Buffer.from(fixture.files[name].bytes, "base64"));
    expect(() => verifyMaterialDetailSecurityTransition(values, review, predecessor)).toThrow();
  });
});

describe("release routing preserves every existing security rule", () => {
  it("has precisely one new proof import and hook-target changes, with byte-exact inverse", () => {
    expect(verifyMaterialDetailReleaseRouting(routing(), manifestBytes)).toEqual({ releaseRoutingVerified: true,
      historicalGuardPreserved: true, guardOnlyProofImportChanged: true, hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false });
  });
  it.each(routingPaths)("rejects altered guard or hook: %s", name => {
    const files = routing(); files[name] = Buffer.concat([files[name], Buffer.from("\n")]);
    expect(() => verifyMaterialDetailReleaseRouting(files, manifestBytes)).toThrow();
  });
  it.each(["missing", "extra"])("rejects incomplete routing inventory: %s", mutation => {
    const files = routing();
    if (mutation === "missing") delete files[routingPaths[0]]; else files["scripts/qa/unreviewed.mjs"] = Buffer.from("{}");
    expect(() => verifyMaterialDetailReleaseRouting(files, manifestBytes)).toThrow(/Exact material-detail release routing inventory required/);
  });
});
