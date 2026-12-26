import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditCurrentReleasePackageTransition, projectReviewedVideoAuthorizationLegacyReleaseSnapshot,
  projectVideoAuthorizationLegacyPackages, proposeVideoAuthorizationLegacyRelease,
  readReviewedVideoAuthorizationLegacyHistoricalSnapshot, readVideoAuthorizationLegacyReleaseSnapshot,
  reviewedReleaseVideoAuthorizationLegacyManifestSha256, verifyCurrentReviewedReleasePackageManifest,
  verifyVideoAuthorizationLegacyReleaseSnapshot, videoAuthorizationLegacyChangedPaths,
  videoAuthorizationLegacyNativeVerificationPaths, videoAuthorizationLegacyOfficialDeclarationPaths,
  videoAuthorizationLegacySourceInventorySha256,
} from "../scripts/qa/release-video-authorization-legacy-version-transition-20261220.mjs";
import { verifyModelDisplayNameReleaseSnapshot } from "../scripts/qa/release-model-display-name-version-transition-20261220.mjs";
import { createReviewedVideoAuthorizationLegacyReleaseMirror } from "./helpers/submission-receipt-ui-historical-snapshot";

const root = path.resolve(import.meta.dirname, "..");
const changed = (bytes: Uint8Array) => Buffer.concat([Buffer.from(bytes), Buffer.from("\n ")]);
const sources = (snapshot: any) => snapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
const packages = (snapshot: any) => snapshot.historicalSnapshot.historicalSnapshot.packageBytes;
let original: any, approval: any, history: { root: string; cleanup(): void };
beforeAll(() => { history = createReviewedVideoAuthorizationLegacyReleaseMirror(root); original = readVideoAuthorizationLegacyReleaseSnapshot(history.root); approval = verifyVideoAuthorizationLegacyReleaseSnapshot(original); }, 30_000);
afterAll(() => { history?.cleanup(); });
const clone = () => structuredClone(original);

describe("separately authorized portable 1.0.14 video authorization legacy release", () => {
  it("verifies all 544 sources and exactly fifteen repairs before granting this publication only", () => {
    expect(approval).toMatchObject({ version: "1.0.14", fromVersion: "1.0.13", formalReleaseApproved: true,
      videoAuthorizationLegacySourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544,
      videoAuthorizationLegacySourceInventorySha256, changedSourceFiles: videoAuthorizationLegacyChangedPaths,
      historicalProofUnchanged: true, onlyThreeRootVersionTokensChanged: true, exactCurrentPackageBytesVerified: true,
      dependencyBytesUnchangedFromReviewedSecurityStage: true, fullActualLiveAuditRequired: true, advisoryWaived: false,
      signingAndSecurityPolicyUnchanged: true, nativePackageVerificationRequired: true,
      publicationAuthorized: true, localReplacementAuthorized: false, installationAndPublicationAuthorized: false,
      sourceRepairPublicationPermissionInherited: false, publicationPermissionInherited: false,
      userProfileRead: false, generationOrUploadPerformed: false });
    expect(videoAuthorizationLegacyChangedPaths).toHaveLength(15);
    expect(videoAuthorizationLegacyNativeVerificationPaths).toHaveLength(7);
    expect(videoAuthorizationLegacyOfficialDeclarationPaths).toEqual(["tests/fixtures/official-portrait-owner-declaration-20261220.json"]);
  });
  it("returns the fixed 1.0.13 snapshot only after the complete in-memory 1.0.14 approval", () => {
    const projected = projectReviewedVideoAuthorizationLegacyReleaseSnapshot(original);
    expect(projected.report.version).toBe("1.0.14");
    expect(verifyModelDisplayNameReleaseSnapshot(projected.historicalSnapshot)).toMatchObject({ version: "1.0.13", currentSourceFiles: 544,
      modelDisplayNameSourceInventorySha256: "af24c34820e35979bc6d69fb7ad4d9d4069e3729baa0462781f0e06c26c4d7bf" });
  });
  it("still rejects the predecessor's unrestored source in the immutable 1.0.13 gate", () => {
    expect(() => verifyModelDisplayNameReleaseSnapshot(original.historicalSnapshot)).toThrow();
  });
  it("reads the owned exact 1.0.14 history before validating its fixed 1.0.13 projection", () => {
    expect(verifyModelDisplayNameReleaseSnapshot(readReviewedVideoAuthorizationLegacyHistoricalSnapshot(history.root)).version).toBe("1.0.13");
  });
  it.each(["allowed-source", "unlisted-source", "missing-source", "added-source", "old-verifier", "old-manifest", "old-guard", "new-guard",
    "hook", "deep-hook", "hook-evidence", "workflow", "native", "declaration", "before-fixture", "attributes", "attribute-whitespace",
    "attribute-other-rule", "permission", "new-version-permission", "generation-permission", "extra-field"])("rejects %s before exposing a historical view", mutation => {
    const current = clone(), prior = current.historicalSnapshot.historicalSnapshot;
    if (mutation === "allowed-source") sources(current)[videoAuthorizationLegacyChangedPaths[0]] = changed(sources(current)[videoAuthorizationLegacyChangedPaths[0]]);
    if (mutation === "unlisted-source") sources(current)["src/core/database.ts"] = changed(sources(current)["src/core/database.ts"]);
    if (mutation === "missing-source") delete sources(current)["src/core/database.ts"];
    if (mutation === "added-source") sources(current)["src/unreviewed.ts"] = Buffer.from("export {};\n");
    if (mutation === "old-verifier") current.previousVerifierBytes = changed(current.previousVerifierBytes);
    if (mutation === "old-manifest") current.historicalSnapshot.manifestBytes = changed(current.historicalSnapshot.manifestBytes);
    if (mutation === "old-guard") current.historicalSnapshot.guardBytes = changed(current.historicalSnapshot.guardBytes);
    if (mutation === "new-guard") current.guardBytes = changed(current.guardBytes);
    if (mutation === "hook") prior.routingBytes["scripts/packaging/before-pack.cjs"] = changed(prior.routingBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "deep-hook") prior.compatibilitySnapshot.releaseSnapshot.routingBytes["scripts/packaging/before-pack.cjs"] = changed(prior.compatibilitySnapshot.releaseSnapshot.routingBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "hook-evidence") prior.compatibilitySnapshot.releaseSnapshot.repairSnapshot.evidenceBytes["scripts/packaging/before-pack.cjs"] = changed(prior.compatibilitySnapshot.releaseSnapshot.repairSnapshot.evidenceBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "workflow") prior.workflowBytes[".github/workflows/release.yml"] = changed(prior.workflowBytes[".github/workflows/release.yml"]);
    if (mutation === "native") current.nativeBytes[videoAuthorizationLegacyNativeVerificationPaths[0]] = changed(current.nativeBytes[videoAuthorizationLegacyNativeVerificationPaths[0]]);
    if (mutation === "declaration") current.officialBytes[videoAuthorizationLegacyOfficialDeclarationPaths[0]] = changed(current.officialBytes[videoAuthorizationLegacyOfficialDeclarationPaths[0]]);
    if (mutation === "before-fixture") current.beforeBytes = changed(current.beforeBytes);
    if (mutation === "attributes") current.historicalSnapshot.attributesBytes = Buffer.from(Buffer.from(current.historicalSnapshot.attributesBytes).toString("utf8").replace("/tests/fixtures/video-authorization-legacy-before-20261220.json -text", ""));
    if (mutation === "attribute-whitespace") current.historicalSnapshot.attributesBytes = changed(current.historicalSnapshot.attributesBytes);
    if (mutation === "attribute-other-rule") current.historicalSnapshot.attributesBytes = Buffer.from(Buffer.from(current.historicalSnapshot.attributesBytes).toString("utf8").replace("/package.json -text", "/package.json text"));
    if (["permission", "new-version-permission", "generation-permission"].includes(mutation)) {
      const review = JSON.parse(Buffer.from(current.manifestBytes).toString("utf8"));
      if (mutation === "permission") review.authorization.localReplacementAuthorized = true;
      if (mutation === "new-version-permission") review.authorization.versionChangeAuthorized = false;
      if (mutation === "generation-permission") review.authorization.generationOrUploadAuthorized = true;
      current.manifestBytes = Buffer.from(JSON.stringify(review));
    }
    if (mutation === "extra-field") current.skipHistoricalProof = true;
    expect(() => verifyVideoAuthorizationLegacyReleaseSnapshot(current)).toThrow();
    expect(() => projectReviewedVideoAuthorizationLegacyReleaseSnapshot(current)).toThrow();
  });
  it.each(["LF", "CRLF"])("allows only equivalent %s attribute checkout endings", ending => {
    const current = clone(), lf = Buffer.from(current.historicalSnapshot.attributesBytes).toString("utf8").replaceAll("\r\n", "\n");
    current.historicalSnapshot.attributesBytes = Buffer.from(ending === "CRLF" ? lf.replaceAll("\n", "\r\n") : lf);
    expect(verifyVideoAuthorizationLegacyReleaseSnapshot(current)).toMatchObject({ publicationAuthorized: true, localReplacementAuthorized: false });
  });
  it.each(["dependency", "whitespace", "wrong-version", "duplicate-root", "duplicate-nested", "escaped-version", "escaped-key", "missing-package", "extra-package"])("rejects %s in the exact three-token package inverse", mutation => {
    const bytes = { ...packages(original) };
    if (mutation === "dependency") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"react": "^19.2.8"', '"react": "^19.2.9"'));
    if (mutation === "whitespace") bytes["package.json"] = changed(bytes["package.json"]);
    if (mutation === "wrong-version") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"1.0.14"', '"1.0.13"'));
    if (mutation === "duplicate-root") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"version": "1.0.14"', '"version": "1.0.14", "version": "1.0.14"'));
    if (mutation === "duplicate-nested") bytes["package-lock.json"] = Buffer.from(Buffer.from(bytes["package-lock.json"]).toString("utf8").replace('"": {', '"": { "version": "1.0.14",'));
    if (mutation === "escaped-version") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"1.0.14"', '"1.0.1\\u0034"'));
    if (mutation === "escaped-key") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"version":', '"versi\\u006fn":'));
    if (mutation === "missing-package") delete bytes["package-lock.json"];
    if (mutation === "extra-package") bytes["unknown.json"] = Buffer.from("{}");
    expect(() => projectVideoAuthorizationLegacyPackages(bytes)).toThrow();
  });
  it("does not overwrite or hide disagreement in repeated live package/hook snapshots", () => {
    const current = clone();
    current.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.packageBytes["package.json"] = changed(packages(current)["package.json"]);
    expect(() => verifyVideoAuthorizationLegacyReleaseSnapshot(current)).toThrow();
  });
  it("validates snapshots without filesystem reads and audits without writes", () => {
    const reader = vi.spyOn(fs, "readFileSync");
    try { expect(verifyVideoAuthorizationLegacyReleaseSnapshot(original).publicationAuthorized).toBe(true); expect(reader).not.toHaveBeenCalled(); }
    finally { reader.mockRestore(); }
    const writers = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release proof must be read-only"); }));
    try { expect(auditCurrentReleasePackageTransition(history.root)).toMatchObject({ version: "1.0.14", publicationAuthorized: true, localReplacementAuthorized: false }); for (const writer of writers) expect(writer).not.toHaveBeenCalled(); }
    finally { for (const writer of writers) writer.mockRestore(); }
  });
  it("reproduces a proposal without writing the manifest, pin or any other file", () => {
    const writer = vi.spyOn(fs, "writeFileSync");
    try { expect(proposeVideoAuthorizationLegacyRelease(history.root)).toMatchObject({ manifestSha256: reviewedReleaseVideoAuthorizationLegacyManifestSha256, publicationAuthorized: false, proposalOnly: true }); expect(writer).not.toHaveBeenCalled(); }
    finally { writer.mockRestore(); }
  });
  it("returns current package metadata only after its version-only predecessor comparison", () => {
    expect(verifyCurrentReviewedReleasePackageManifest(packages(original)["package.json"]).package.version).toBe("1.0.14");
  });
});
