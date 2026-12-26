import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditCurrentReleasePackageTransition, modelDisplayNameChangedPaths, modelDisplayNameNativeVerificationPaths,
  modelDisplayNameSourceInventorySha256, projectModelDisplayNamePackages, projectReviewedModelDisplayNameReleaseSnapshot,
  proposeModelDisplayNameRelease, readModelDisplayNameReleaseSnapshot, reviewedReleaseModelDisplayNameManifestSha256,
  verifyCurrentReviewedReleasePackageManifest, verifyModelDisplayNameReleaseSnapshot,
} from "../scripts/qa/release-model-display-name-version-transition-20261220.mjs";
import { verifyModelCompatibilityReleaseSnapshot } from "../scripts/qa/release-model-compatibility-version-transition-20261218.mjs";
import { createReviewedModelDisplayNameReleaseMirror } from "./helpers/project-entry-historical-snapshot";

const root = path.resolve(import.meta.dirname, "..");
const changed = (bytes: Uint8Array) => Buffer.concat([Buffer.from(bytes), Buffer.from("\n ")]);
let original: any, approval: any;
let history: ReturnType<typeof createReviewedModelDisplayNameReleaseMirror>;
beforeAll(() => { history = createReviewedModelDisplayNameReleaseMirror(root); original = readModelDisplayNameReleaseSnapshot(history.root); approval = verifyModelDisplayNameReleaseSnapshot(original); }, 30_000);
afterAll(() => history?.cleanup());
const clone = () => {
  const previous = original.historicalSnapshot, release = previous.compatibilitySnapshot.releaseSnapshot;
  return { ...original, nativeBytes: { ...original.nativeBytes }, officialBytes: { ...original.officialBytes }, historicalSnapshot: {
    ...previous, packageBytes: { ...previous.packageBytes }, routingBytes: { ...previous.routingBytes }, workflowBytes: { ...previous.workflowBytes },
    compatibilitySnapshot: { ...previous.compatibilitySnapshot, releaseSnapshot: { ...release,
      packageBytes: { ...release.packageBytes }, routingBytes: { ...release.routingBytes }, repairSnapshot: { ...release.repairSnapshot,
        sourceBytes: { ...release.repairSnapshot.sourceBytes }, evidenceBytes: { ...release.repairSnapshot.evidenceBytes } } } } } };
};

describe("independently authorized portable 1.0.13 publication, never inheritance of the local Windows grant", () => {
  it("does not let historical 1.0.13 approval authorize the current 1.0.14 checkout", () => {
    expect(() => auditCurrentReleasePackageTransition(root)).toThrow();
  });
  it("checks the actual complete source, immutable proof chain, exact root versions, routes and native probes", () => {
    expect(approval).toMatchObject({ version: "1.0.13", fromVersion: "1.0.12", formalReleaseApproved: true,
      modelDisplayNameSourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544,
      modelDisplayNameSourceInventorySha256, changedSourceFiles: modelDisplayNameChangedPaths, historicalProofUnchanged: true,
      onlyThreeRootVersionTokensChanged: true, dependencyBytesUnchangedFromReviewedSecurityStage: true,
      fullActualLiveAuditRequired: true, advisoryWaived: false, signingAndSecurityPolicyUnchanged: true,
      publicationAuthorized: true, localReplacementAuthorized: false, publicationPermissionInherited: false,
      installationAndPublicationAuthorized: false, userProfileRead: false, generationOrUploadPerformed: false });
    expect(modelDisplayNameNativeVerificationPaths).toHaveLength(5);
  });
  it("provides old historical tests only the fixed released 544-source/1.0.12 snapshot AFTER current approval", () => {
    const projected = projectReviewedModelDisplayNameReleaseSnapshot(original);
    expect(projected.report.version).toBe("1.0.13");
    expect(verifyModelCompatibilityReleaseSnapshot(projected.historicalSnapshot)).toMatchObject({ version: "1.0.12", currentSourceFiles: 544,
      modelCompatibilitySourceInventorySha256: "b27c776ad2c9d7e8c7a14943cf9d415182c861663a2013a49ed6645a55565339" });
    expect(() => verifyModelCompatibilityReleaseSnapshot(original.historicalSnapshot)).toThrow();
  });
  it.each(["allowed-source", "unlisted-source", "missing-source", "added-source", "old-proof", "old-guard", "new-guard", "hook", "workflow", "native", "declaration", "before-fixture", "attributes", "attribute-whitespace", "attribute-other-rule", "permission", "extra-field"])("rejects %s before granting publication or returning a historical view", mutation => {
    const current = clone(), previous = current.historicalSnapshot, sources = previous.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    if (mutation === "allowed-source") sources[modelDisplayNameChangedPaths[0]] = changed(sources[modelDisplayNameChangedPaths[0]]);
    if (mutation === "unlisted-source") sources["src/core/service.ts"] = changed(sources["src/core/service.ts"]);
    if (mutation === "missing-source") delete sources["src/core/service.ts"];
    if (mutation === "added-source") sources["src/unreviewed.ts"] = Buffer.from("export {};\n");
    if (mutation === "old-proof") current.previousVerifierBytes = changed(current.previousVerifierBytes);
    if (mutation === "old-guard") previous.routingBytes["scripts/qa/release-model-compatibility-security-guard-20261218.mjs"] = Buffer.from("export const skip = true;\n");
    if (mutation === "new-guard") current.guardBytes = changed(current.guardBytes);
    if (mutation === "hook") previous.routingBytes["scripts/packaging/before-pack.cjs"] = changed(previous.routingBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "workflow") previous.workflowBytes[".github/workflows/release.yml"] = changed(previous.workflowBytes[".github/workflows/release.yml"]);
    if (mutation === "native") current.nativeBytes[modelDisplayNameNativeVerificationPaths[0]] = changed(current.nativeBytes[modelDisplayNameNativeVerificationPaths[0]]);
    if (mutation === "declaration") current.officialBytes["tests/fixtures/official-model-display-name-20261219.json"] = changed(current.officialBytes["tests/fixtures/official-model-display-name-20261219.json"]);
    if (mutation === "before-fixture") current.beforeBytes = changed(current.beforeBytes);
    if (mutation === "attributes") current.attributesBytes = Buffer.from(Buffer.from(current.attributesBytes).toString("utf8").replace("/tests/fixtures/official-model-display-name-20261219.json -text", ""));
    if (mutation === "attribute-whitespace") current.attributesBytes = Buffer.from(" " + Buffer.from(current.attributesBytes).toString("utf8"));
    if (mutation === "attribute-other-rule") current.attributesBytes = Buffer.from(Buffer.from(current.attributesBytes).toString("utf8").replace("/package.json -text", "/package.json text"));
    if (mutation === "permission") { const review = JSON.parse(Buffer.from(current.manifestBytes).toString("utf8")); review.authorization.localReplacementAuthorized = true; current.manifestBytes = Buffer.from(JSON.stringify(review)); }
    if (mutation === "extra-field") current.skipHistoricalProof = true;
    expect(() => verifyModelDisplayNameReleaseSnapshot(current)).toThrow();
  });
  it.each(["LF", "CRLF"])("accepts only equivalent %s checkout line endings for the unchanged attributes rules", ending => {
    const current = clone(), lf = Buffer.from(current.attributesBytes).toString("utf8").replaceAll("\r\n", "\n");
    current.attributesBytes = Buffer.from(ending === "CRLF" ? lf.replaceAll("\n", "\r\n") : lf);
    expect(verifyModelDisplayNameReleaseSnapshot(current)).toMatchObject({ publicationAuthorized: true, localReplacementAuthorized: false });
  });
  it.each(["dependency", "whitespace", "wrong-version", "duplicate-root", "duplicate-nested", "escaped-version", "missing-package", "extra-package"])("rejects %s rather than broadening the three-token version inverse", mutation => {
    const bytes = { ...original.historicalSnapshot.packageBytes };
    if (mutation === "dependency") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"react": "^19.2.8"', '"react": "^19.2.9"'));
    if (mutation === "whitespace") bytes["package.json"] = changed(bytes["package.json"]);
    if (mutation === "wrong-version") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"1.0.13"', '"1.0.14"'));
    if (mutation === "duplicate-root") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"version": "1.0.13"', '"version": "1.0.13", "version": "1.0.13"'));
    if (mutation === "duplicate-nested") bytes["package-lock.json"] = Buffer.from(Buffer.from(bytes["package-lock.json"]).toString("utf8").replace('"": {', '"": { "version": "1.0.13",'));
    if (mutation === "escaped-version") bytes["package.json"] = Buffer.from(Buffer.from(bytes["package.json"]).toString("utf8").replace('"1.0.13"', '"1.0.1\\u0033"'));
    if (mutation === "missing-package") delete bytes["package-lock.json"];
    if (mutation === "extra-package") bytes["unknown.json"] = Buffer.from("{}");
    expect(() => projectModelDisplayNamePackages(bytes)).toThrow();
  });
  it("keeps snapshot validation pure and the real audit read-only without network/profile or package execution", () => {
    const reader = vi.spyOn(fs, "readFileSync");
    try { expect(verifyModelDisplayNameReleaseSnapshot(original).publicationAuthorized).toBe(true); expect(reader).not.toHaveBeenCalled(); }
    finally { reader.mockRestore(); }
    const writes = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release proof must be read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(history.root)).toMatchObject({ version: "1.0.13", publicationAuthorized: true, localReplacementAuthorized: false });
      for (const writer of writes) expect(writer).not.toHaveBeenCalled();
    } finally { for (const writer of writes) writer.mockRestore(); }
  });
  it("reproduces the separately reviewed manifest as a proposal without changing the pin or any file", () => {
    const writer = vi.spyOn(fs, "writeFileSync");
    try { expect(proposeModelDisplayNameRelease(history.root)).toMatchObject({ manifestSha256: reviewedReleaseModelDisplayNameManifestSha256, publicationAuthorized: false, proposalOnly: true }); expect(writer).not.toHaveBeenCalled(); }
    finally { writer.mockRestore(); }
  });
  it("returns exact current package metadata only after its version-only predecessor comparison", () => {
    expect(verifyCurrentReviewedReleasePackageManifest(original.historicalSnapshot.packageBytes["package.json"]).package.version).toBe("1.0.13");
  });
});
