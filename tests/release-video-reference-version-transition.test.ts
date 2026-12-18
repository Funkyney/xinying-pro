import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createReviewedVideoReferenceReleaseMirror } from "./helpers/project-entry-historical-snapshot";
import { auditCurrentReleasePackageTransition, authorizedVideoReferenceReleaseVersion,
  projectReviewedVideoReferenceReleasePackages, projectReviewedVideoReferenceReleaseSnapshot,
  projectVideoReferenceReleaseVersionPackages, readVideoReferenceReleaseSnapshot,
  releaseVideoReferenceVersionTransitionPath, reviewedReleaseVideoReferenceManifestSha256,
  verifyCurrentReviewedReleasePackageManifest, verifyReleaseVideoReferenceVersionTransition,
  verifyVideoReferenceReleaseRouting, verifyVideoReferenceReleaseSnapshot
} from "../scripts/qa/release-video-reference-version-transition-20261218.mjs";
import { auditVideoReferencePermissionBusinessTransition, verifyVideoReferencePermissionBusinessSnapshot,
  videoReferencePermissionTransitionPath, videoReferencePermissionBeforePath
} from "../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { auditCurrentReleasePackageTransition as auditHistoricalRelease,
  releaseMaterialDetailVersionTransitionPath, verifyReleaseMaterialDetailVersionTransition
} from "../scripts/qa/release-material-detail-version-transition-20261217.mjs";
import { releaseProjectEntryVersionTransitionPath } from "../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath } from "../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../scripts/qa/security-dependency-transition.mjs";
import { materialDetailSecurityTransitionPath, materialDetailSecurityBeforePath } from "../scripts/qa/material-detail-security-transition-20261217.mjs";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewedVideoReferenceReleaseMirror(currentRepository);
const repository = history.root;
afterAll(() => history.cleanup());
const original = readVideoReferenceReleaseSnapshot(repository);
const manifest = JSON.parse(original.manifestBytes.toString());
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const changed = (bytes: Uint8Array) => Buffer.concat([bytes, Buffer.from("\n")]);
const clone = () => ({ ...original, packageBytes: { ...original.packageBytes }, routingBytes: { ...original.routingBytes },
  repairSnapshot: { ...original.repairSnapshot, sourceBytes: { ...original.repairSnapshot.sourceBytes },
    evidenceBytes: { ...original.repairSnapshot.evidenceBytes } } });
const checkPackages = (bytes = original.packageBytes, review = original.manifestBytes) =>
  verifyReleaseVideoReferenceVersionTransition(bytes, review, original.repairSnapshot.evidenceBytes);
const routingPaths = Object.keys(original.routingBytes);
const priorEvidencePaths = [releaseMaterialDetailVersionTransitionPath, releaseProjectEntryVersionTransitionPath,
  releaseLibraryVersionTransitionPath, releasePatchVersionTransitionPath, securityDependencyTransitionPath,
  materialDetailSecurityTransitionPath, materialDetailSecurityBeforePath];

describe("independently authorized exact 1.0.11 video-reference publication", () => {
  it("keeps the exact old release approval historical rather than approving the current model-compatibility repair", () => {
    expect(() => auditCurrentReleasePackageTransition(currentRepository)).toThrow(/Release hook differs from the exact video-reference routing/);
  });
  it("pins a new permission without rewriting or inheriting old release and repair rights", () => {
    expect(authorizedVideoReferenceReleaseVersion).toBe("1.0.11");
    expect(sha(original.manifestBytes)).toBe(reviewedReleaseVideoReferenceManifestSha256);
    expect(manifest.current).toMatchObject({ publicationAuthorized: true, localReplacementAuthorized: false,
      dependencyOrBuildPolicyChangesAuthorized: false });
    const repair = JSON.parse(original.repairSnapshot.manifestBytes.toString());
    expect(repair.after.permissions).toEqual({ sourceRepairApproved: true, repairOnly: true,
      installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
    expect(() => auditVideoReferencePermissionBusinessTransition(repository)).toThrow(/Historical permission evidence bytes changed/);
    expect(() => auditHistoricalRelease(repository)).toThrow();
  });

  it("verifies every current source, immutable evidence, exact package and actual routing byte", () => {
    expect(verifyVideoReferenceReleaseSnapshot(original)).toMatchObject({ version: "1.0.11", fromVersion: "1.0.10",
      exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true,
      dependencyBytesUnchangedFromReviewedSecurityStage: true, toolchainUnchanged: true,
      semverSecurityPatchVerified: true, historicalAuditPolicyUnchanged: true, fullActualLiveAuditRequired: true,
      advisoryWaived: false, formalReleaseApproved: true, completeSourceInventoryVerified: true,
      currentSourceFiles: 542, videoReferenceSourceRepairVerified: true,
      videoReferenceSourceInventorySha256: "a3a5bc00337bc3bb4fa94ac08e27800edb10d0051b54f8edf5c512c1e62e03cd",
      historicalRepairStagePreserved: true, historicalRepairStagePublicationAuthorized: false,
      sourceRepairPublicationPermissionInherited: false, publicationPermissionInherited: false,
      historicalHookProjectionOnlyAfterCurrentRoutingVerified: true,
      releaseRoutingVerified: true, historicalGuardPreserved: true, guardOnlyProofImportChanged: true,
      hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false,
      generationOrUploadPerformed: false, userProfileRead: false, publicationAuthorized: true,
      localReplacementAuthorized: false, installationAndPublicationAuthorized: false });
  });

  it("returns fixed 1.0.10 metadata and historical hook evidence only after full current approval", () => {
    const projected = projectReviewedVideoReferenceReleaseSnapshot(original);
    expect(projected.report.formalReleaseApproved).toBe(true);
    for (const [name, hash] of Object.entries(manifest.previous.packages)) expect(sha(projected.packageBytes[name])).toBe(hash);
    expect(verifyVideoReferencePermissionBusinessSnapshot(projected.repairSnapshot)).toMatchObject({ repairOnly: true,
      publicationAuthorized: false, localReplacementAuthorized: false, completeSourceInventoryVerified: true });
    for (const [name, item] of Object.entries(manifest.releaseRouting.hooks) as [string, { beforeSha256: string }][]) {
      expect(sha(projected.repairSnapshot.evidenceBytes[name])).toBe(item.beforeSha256);
      expect(projected.repairSnapshot.evidenceBytes[name]).not.toEqual(original.repairSnapshot.evidenceBytes[name]);
    }
    expect(verifyReleaseMaterialDetailVersionTransition(projected.packageBytes,
      ...priorEvidencePaths.map(name => projected.repairSnapshot.evidenceBytes[name]))).toMatchObject({ version: "1.0.10" });
    expect(() => checkPackages(projected.packageBytes)).toThrow(/1.0.11 video-reference release version/);
    expect(() => projectReviewedVideoReferenceReleaseSnapshot({ ...original,
      packageBytes: { ...original.packageBytes, "package.json": changed(original.packageBytes["package.json"]) } })).toThrow();
  });

  it("does not claim source or formal release approval from metadata-only verification", () => {
    const report = checkPackages();
    expect(report.sourceRepairProofRequired).toBe(true);
    expect(report).not.toHaveProperty("formalReleaseApproved");
    expect(report).not.toHaveProperty("completeSourceInventoryVerified");
    const projected = projectReviewedVideoReferenceReleasePackages(original.packageBytes, original.manifestBytes, original.repairSnapshot.evidenceBytes);
    expect(projected.packageBytes).toEqual(projectVideoReferenceReleaseVersionPackages(original.packageBytes).packageBytes);
  });

  it("has a lossless root-token inverse that is not authorization for arbitrary package bytes", () => {
    const values = {
      "package.json": Buffer.from('{ "version" : "1.0.11", "extra": {"version":"1.0.11"}, "text":"1.0.11 中文" }\r\n'),
      "package-lock.json": Buffer.from('{ "version":"1.0.11", "packages":{"":{"version":"1.0.11"},"node_modules/example":{"version":"1.0.11"}} }\r\n'),
    };
    const projected = projectVideoReferenceReleaseVersionPackages(values);
    expect(projected.packageBytes["package.json"].toString()).toBe('{ "version" : "1.0.10", "extra": {"version":"1.0.11"}, "text":"1.0.11 中文" }\r\n');
    expect(projected.packageBytes["package-lock.json"].toString()).toBe('{ "version":"1.0.10", "packages":{"":{"version":"1.0.10"},"node_modules/example":{"version":"1.0.11"}} }\r\n');
    expect(() => checkPackages(values)).toThrow(/exact reviewed 1.0.11/);
  });

  it.each(["package-version", "lock-version", "lock-root-version", "duplicate", "nested-duplicate", "escaped-token", "invalid-utf8", "missing", "extra"])("rejects invalid root package identity: %s", mutation => {
    const bytes = { ...original.packageBytes };
    if (mutation === "package-version") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"version": "1.0.11"', '"version": "1.0.10"'));
    if (mutation === "lock-version") bytes["package-lock.json"] = Buffer.from(bytes["package-lock.json"].toString().replace('"version": "1.0.11"', '"version": "1.0.12"'));
    if (mutation === "lock-root-version") { const value = JSON.parse(bytes["package-lock.json"].toString()); value.packages[""].version = "1.0.10"; bytes["package-lock.json"] = Buffer.from(JSON.stringify(value)); }
    if (mutation === "duplicate") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"version": "1.0.11"', '"version": "1.0.11", "version": "1.0.11"'));
    if (mutation === "nested-duplicate") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"private": true', '"private": true, "test":{"x":1,"x":1}'));
    if (mutation === "escaped-token") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"1.0.11"', '"1.0.1\\u0031"'));
    if (mutation === "invalid-utf8") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from([0xff])]);
    if (mutation === "missing") delete bytes["package-lock.json"];
    if (mutation === "extra") bytes["extra.json"] = Buffer.from("{}");
    expect(() => checkPackages(bytes)).toThrow();
  });

  it.each(["dependency", "hook", "identity", "override", "electron", "semver-lock", "newline"])("rejects unrelated metadata or security drift: %s", mutation => {
    const bytes = { ...original.packageBytes };
    const edit = (name: string, before: string, after: string) => { expect(bytes[name].toString()).toContain(before); bytes[name] = Buffer.from(bytes[name].toString().replace(before, after)); };
    if (mutation === "dependency") edit("package.json", '"semver": "7.8.6"', '"semver": "7.8.7"');
    if (mutation === "hook") edit("package.json", '"beforePack": "scripts/packaging/before-pack.cjs"', '"beforePack": "scripts/packaging/other.cjs"');
    if (mutation === "identity") edit("package.json", '"appId": "com.liambao.xinyingdirector"', '"appId": "com.example.other"');
    if (mutation === "override") edit("package.json", '"semver@~7.7.3": "$semver"', '"semver": "$semver"');
    if (mutation === "electron") edit("package-lock.json", '"version": "43.9.2"', '"version": "43.4.1"');
    if (mutation === "semver-lock") edit("package-lock.json", '"version": "7.8.6"', '"version": "7.7.3"');
    if (mutation === "newline") bytes["package-lock.json"] = changed(bytes["package-lock.json"]);
    expect(() => checkPackages(bytes)).toThrow(/exact reviewed 1.0.11/);
    expect(() => projectReviewedVideoReferenceReleasePackages(bytes, original.manifestBytes, original.repairSnapshot.evidenceBytes)).toThrow();
  });

  it.each(["permission", "source", "prior-rights", "security", "packages", "routing", "whitespace"])("rejects unreviewed release declarations: %s", mutation => {
    const value = structuredClone(manifest);
    if (mutation === "permission") value.current.localReplacementAuthorized = true;
    if (mutation === "source") value.sourceRepair.sourceInventorySha256 = "0".repeat(64);
    if (mutation === "prior-rights") value.previous.publicationPermissionInherited = true;
    if (mutation === "security") value.security.fullActualLiveAuditRequired = false;
    if (mutation === "packages") value.current.packages["package.json"] = "0".repeat(64);
    if (mutation === "routing") value.releaseRouting.adapterGuard.sha256 = "0".repeat(64);
    const review = mutation === "whitespace" ? changed(original.manifestBytes) : Buffer.from(JSON.stringify(value, null, 2) + "\n");
    expect(() => checkPackages(original.packageBytes, review)).toThrow(/1.0.11 video-reference release manifest bytes changed/);
  });
});

describe("complete source and immutable historical chain remain mandatory", () => {
  it.each(["changed-source", "unchanged-source", "added", "deleted", "renamed"])("refuses unauthorized production inventory mutation: %s", mutation => {
    const snapshot = clone(), sources = snapshot.repairSnapshot.sourceBytes;
    const name = mutation === "unchanged-source" ? "src/core/service.ts" : "src/main/ai/full-access.ts";
    if (["changed-source", "unchanged-source"].includes(mutation)) sources[name] = changed(sources[name]);
    if (mutation === "added") sources["src/unauthorized.ts"] = Buffer.from("export {};\n");
    if (mutation === "deleted") delete sources[name];
    if (mutation === "renamed") { sources["src/main/ai/renamed.ts"] = sources[name]; delete sources[name]; }
    expect(() => verifyVideoReferenceReleaseSnapshot(snapshot)).toThrow(/Source differs|src inventory differs/);
    expect(() => projectReviewedVideoReferenceReleaseSnapshot(snapshot)).toThrow();
  });

  it.each(["repair-manifest", "before-fixture", "repair-verifier", "old-verifier", "old-release", "old-security", "official-contract"])("refuses historical evidence mutation: %s", mutation => {
    const snapshot = clone();
    if (mutation === "repair-manifest") snapshot.repairSnapshot.manifestBytes = changed(snapshot.repairSnapshot.manifestBytes);
    if (mutation === "before-fixture") snapshot.repairSnapshot.beforeBytes = changed(snapshot.repairSnapshot.beforeBytes);
    if (mutation === "repair-verifier") snapshot.repairVerifierBytes = changed(snapshot.repairVerifierBytes);
    const evidence = snapshot.repairSnapshot.evidenceBytes;
    const name = mutation === "old-verifier" ? "scripts/qa/release-material-detail-version-transition-20261217.mjs"
      : mutation === "old-release" ? releaseMaterialDetailVersionTransitionPath
      : mutation === "old-security" ? materialDetailSecurityTransitionPath
      : mutation === "official-contract" ? "tests/fixtures/official-material-detail-20261217.json" : null;
    if (name) evidence[name] = changed(evidence[name]);
    expect(() => verifyVideoReferenceReleaseSnapshot(snapshot)).toThrow();
  });

  it.each(["missing", "extra"])("refuses incomplete top-level release snapshot: %s", mutation => {
    const snapshot: Record<string, unknown> = clone();
    if (mutation === "missing") delete snapshot.repairVerifierBytes; else snapshot.unreviewed = {};
    expect(() => verifyVideoReferenceReleaseSnapshot(snapshot)).toThrow(/Exact video-reference release snapshot inventory/);
  });

  it("keeps metadata verification pure when all fixed historical manifest bytes are supplied", () => {
    const bytes = original.packageBytes["package.json"], spy = vi.spyOn(fs, "readFileSync");
    try {
      expect(verifyCurrentReviewedReleasePackageManifest(bytes, original.manifestBytes, original.repairSnapshot.evidenceBytes))
        .toMatchObject({ packageSha256: sha(bytes), package: { version: "1.0.11" }, build: JSON.parse(bytes.toString()).build });
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  it("runs the complete portable release audit without filesystem writes", () => {
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release audit must remain read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(repository).formalReleaseApproved).toBe(true);
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
});

describe("exact security adapter and two-hook routing only", () => {
  it("checks byte-exact inverse with unchanged risk rules and historical guards", () => {
    expect(verifyVideoReferenceReleaseRouting(original.routingBytes, original.manifestBytes)).toEqual({ releaseRoutingVerified: true,
      historicalGuardPreserved: true, guardOnlyProofImportChanged: true, hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false });
  });

  it.each(routingPaths)("rejects drift in guard or hook: %s", name => {
    const snapshot = clone(); snapshot.routingBytes[name] = changed(snapshot.routingBytes[name]);
    expect(() => verifyVideoReferenceReleaseSnapshot(snapshot)).toThrow();
  });

  it.each(["missing", "extra"])("requires the exact current routing inventory: %s", mutation => {
    const files = { ...original.routingBytes };
    if (mutation === "missing") delete files[routingPaths[0]]; else files["scripts/qa/extra.mjs"] = Buffer.from("{}");
    expect(() => verifyVideoReferenceReleaseRouting(files, original.manifestBytes)).toThrow(/Exact video-reference release routing inventory/);
  });

  it.each(Object.keys(manifest.releaseRouting.hooks))("does not overwrite a disagreeing actual repair hook before validating it: %s", name => {
    const snapshot = clone(); snapshot.repairSnapshot.evidenceBytes[name] = changed(snapshot.repairSnapshot.evidenceBytes[name]);
    expect(() => verifyVideoReferenceReleaseSnapshot(snapshot)).toThrow(/disagree before historical projection/);
  });

  it("leaves all historical repair declarations unchanged", () => {
    expect(JSON.parse(original.repairSnapshot.manifestBytes.toString()).before.fixturePath).toBe(videoReferencePermissionBeforePath);
    expect(original.repairSnapshot.manifestBytes).toEqual(fs.readFileSync(path.join(repository, videoReferencePermissionTransitionPath)));
    expect(original.manifestBytes).toEqual(fs.readFileSync(path.join(repository, releaseVideoReferenceVersionTransitionPath)));
  });
});
