import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createReviewedModelCompatibilityReleaseMirror } from "./helpers/project-entry-historical-snapshot";
import { auditCurrentReleasePackageTransition, authorizedModelCompatibilityReleaseVersion,
  modelCompatibilityReleaseVerificationPaths, modelCompatibilityReleaseWorkflowPaths, projectModelCompatibilityReleaseVersionPackages,
  projectReviewedModelCompatibilityReleaseSnapshot, readModelCompatibilityReleaseSnapshot, releaseModelCompatibilityVersionTransitionPath,
  reviewedReleaseModelCompatibilityManifestSha256, verifyCurrentReviewedReleasePackageManifest,
  verifyReleaseModelCompatibilityVersionTransition, verifyModelCompatibilityReleaseRouting, verifyModelCompatibilityReleaseSnapshot,
  verifyModelCompatibilityReleaseWorkflows, projectModelCompatibilityReleaseWorkflowBytes
} from "../scripts/qa/release-model-compatibility-version-transition-20261218.mjs";
import { verifyModelCompatibilityBusinessSnapshot } from "../scripts/qa/model-compatibility-transition-20261218.mjs";
import { verifyReleaseVideoReferenceVersionTransition, releaseVideoReferenceVersionTransitionPath } from "../scripts/qa/release-video-reference-version-transition-20261218.mjs";
import { buildModelCompatibilityReleaseReview } from "../scripts/qa/create-release-model-compatibility-transition-20261218.mjs";

const history = createReviewedModelCompatibilityReleaseMirror(path.resolve(import.meta.dirname, ".."));
const repository = history.root;
afterAll(() => history.cleanup());
const original = readModelCompatibilityReleaseSnapshot(repository), manifest = JSON.parse(original.manifestBytes.toString("utf8"));
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const changed = (bytes: Uint8Array) => Buffer.concat([bytes, Buffer.from("\n ")]);
const evidence = { ...original.compatibilitySnapshot.releaseSnapshot.repairSnapshot.evidenceBytes,
  [releaseVideoReferenceVersionTransitionPath]: original.compatibilitySnapshot.releaseSnapshot.manifestBytes };
const packages = (bytes = original.packageBytes, review = original.manifestBytes) => verifyReleaseModelCompatibilityVersionTransition(bytes, review, evidence);
const clone = () => ({ ...original, packageBytes: { ...original.packageBytes }, routingBytes: { ...original.routingBytes },
  workflowBytes: { ...original.workflowBytes }, verificationBytes: { ...original.verificationBytes },
  compatibilitySnapshot: { ...original.compatibilitySnapshot, declarationBytes: { ...original.compatibilitySnapshot.declarationBytes },
    releaseSnapshot: { ...original.compatibilitySnapshot.releaseSnapshot,
      packageBytes: { ...original.compatibilitySnapshot.releaseSnapshot.packageBytes }, routingBytes: { ...original.compatibilitySnapshot.releaseSnapshot.routingBytes },
      repairSnapshot: { ...original.compatibilitySnapshot.releaseSnapshot.repairSnapshot,
        sourceBytes: { ...original.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes },
        evidenceBytes: { ...original.compatibilitySnapshot.releaseSnapshot.repairSnapshot.evidenceBytes } } } } });

describe("explicit 1.0.12 publication and local-replacement authorization, never inherited historical rights", () => {
  it("pins a new separate release while the frozen model repair remains repair-only", () => {
    expect(authorizedModelCompatibilityReleaseVersion).toBe("1.0.12");
    expect(sha(original.manifestBytes)).toBe(reviewedReleaseModelCompatibilityManifestSha256);
    expect(manifest.current).toMatchObject({ publicationAuthorized: true, localReplacementAuthorized: true, dependencyOrBuildPolicyChangesAuthorized: false });
    expect(JSON.parse(original.compatibilitySnapshot.manifestBytes.toString()).after.permissions).toMatchObject({
      repairOnly: true, publicationAuthorized: false, localReplacementAuthorized: false, publicationPermissionInherited: false });
    expect(manifest.authorization).toContain("explicitly requested local replacement and publication");
    expect(manifest.previous.publicationPermissionInherited).toBe(false);
  });
  it("checks all 544 sources, immutable evidence, exact packages, real hooks, workflows and native-probe bytes", () => {
    expect(verifyModelCompatibilityReleaseSnapshot(original)).toMatchObject({ version: "1.0.12", fromVersion: "1.0.11",
      formalReleaseApproved: true, modelCompatibilitySourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544,
      modelCompatibilitySourceInventorySha256: "b27c776ad2c9d7e8c7a14943cf9d415182c861663a2013a49ed6645a55565339",
      exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true, dependencyBytesUnchangedFromReviewedSecurityStage: true,
      historicalAuditPolicyUnchanged: true, fullActualLiveAuditRequired: true, advisoryWaived: false, sourceRepairPublicationPermissionInherited: false,
      currentRoutingAndPackagesVerifiedBeforeHistoricalProjection: true, nativePackageVerificationRequired: true, releaseRoutingVerified: true,
      workflowRoutingVerified: true, nativeWindowsAndBothMacArchitecturesRetained: true, signingAndSecurityPolicyUnchanged: true,
      generationOrUploadPerformed: false, userProfileRead: false, publicationAuthorized: true, localReplacementAuthorized: true, installationAndPublicationAuthorized: true });
  });
  it("returns exact repair-only metadata and historical hooks only after full new release approval", () => {
    const current = clone(), frozen = projectReviewedModelCompatibilityReleaseSnapshot(current);
    expect(frozen.report.formalReleaseApproved).toBe(true);
    expect(verifyModelCompatibilityBusinessSnapshot(frozen.compatibilitySnapshot)).toMatchObject({ currentSourceFiles: 544, repairOnly: true,
      publicationAuthorized: false, localReplacementAuthorized: false, publicationPermissionInherited: false });
    for (const [name, hash] of Object.entries(manifest.previous.packages)) expect(sha(frozen.compatibilitySnapshot.releaseSnapshot.packageBytes[name])).toBe(hash);
    for (const [name, item] of Object.entries(manifest.releaseRouting.hooks) as [string, any][]) {
      expect(sha(frozen.compatibilitySnapshot.releaseSnapshot.repairSnapshot.evidenceBytes[name])).toBe(item.beforeSha256);
      expect(current.routingBytes[name]).toBe(original.routingBytes[name]);
    }
    expect(() => verifyModelCompatibilityBusinessSnapshot(current.compatibilitySnapshot)).toThrow(/Historical evidence differs/);
    expect(() => packages(frozen.compatibilitySnapshot.releaseSnapshot.packageBytes)).toThrow(/authorized 1.0.12/);
  });
  it("does not grant complete source/release approval from root-version metadata alone", () => {
    const report = packages(); expect(report.sourceRepairProofRequired).toBe(true); expect(report.installationAndPublicationAuthorized).toBe(false);
    expect(report).not.toHaveProperty("formalReleaseApproved"); expect(report).not.toHaveProperty("completeSourceInventoryVerified");
    const projected = projectModelCompatibilityReleaseVersionPackages(original.packageBytes);
    expect(verifyReleaseVideoReferenceVersionTransition(projected.packageBytes, evidence[releaseVideoReferenceVersionTransitionPath], evidence)).toMatchObject({ version: "1.0.11" });
  });
  it("changes only three root version tokens, not nested dependency versions or arbitrary text", () => {
    const bytes = { "package.json": Buffer.from('{ "version" : "1.0.12", "nested":{"version":"1.0.12"}, "text":"1.0.12 中文" }\r\n'),
      "package-lock.json": Buffer.from('{"version":"1.0.12","packages":{"":{"version":"1.0.12"},"node_modules/example":{"version":"1.0.12"}}}\r\n') };
    const projected = projectModelCompatibilityReleaseVersionPackages(bytes);
    expect(projected.packageBytes["package.json"].toString()).toBe('{ "version" : "1.0.11", "nested":{"version":"1.0.12"}, "text":"1.0.12 中文" }\r\n');
    expect(projected.packageBytes["package-lock.json"].toString()).toBe('{"version":"1.0.11","packages":{"":{"version":"1.0.11"},"node_modules/example":{"version":"1.0.12"}}}\r\n');
    expect(() => packages(bytes)).toThrow(/exact reviewed 1.0.12/);
  });
  it.each(["package-version", "lock-version", "lock-root-version", "duplicate", "nested-duplicate", "escaped-token", "invalid-utf8", "missing", "extra"])("rejects invalid root metadata: %s", mutation => {
    const bytes = { ...original.packageBytes };
    if (mutation === "package-version") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"version": "1.0.12"', '"version": "1.0.11"'));
    if (mutation === "lock-version") bytes["package-lock.json"] = Buffer.from(bytes["package-lock.json"].toString().replace('"version": "1.0.12"', '"version": "1.0.13"'));
    if (mutation === "lock-root-version") { const value = JSON.parse(bytes["package-lock.json"].toString()); value.packages[""].version = "1.0.11"; bytes["package-lock.json"] = Buffer.from(JSON.stringify(value)); }
    if (mutation === "duplicate") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"version": "1.0.12"', '"version": "1.0.12", "version": "1.0.12"'));
    if (mutation === "nested-duplicate") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"private": true', '"private": true, "test":{"x":1,"x":1}'));
    if (mutation === "escaped-token") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"1.0.12"', '"1.0.1\\u0032"'));
    if (mutation === "invalid-utf8") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from([0xff])]);
    if (mutation === "missing") delete bytes["package-lock.json"];
    if (mutation === "extra") bytes["extra.json"] = Buffer.from("{}");
    expect(() => packages(bytes)).toThrow();
  });
  it.each(["dependencies", "identity", "hook", "security-override", "electron", "whitespace"])("rejects every unrelated package or dependency byte: %s", mutation => {
    const bytes = { ...original.packageBytes };
    if (mutation === "dependencies") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"semver": "7.8.6"', '"semver": "7.8.7"'));
    if (mutation === "identity") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"appId": "com.liambao.xinyingdirector"', '"appId": "com.example.other"'));
    if (mutation === "hook") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"beforePack": "scripts/packaging/before-pack.cjs"', '"beforePack": "scripts/packaging/other.cjs"'));
    if (mutation === "security-override") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"semver@~7.7.3": "$semver"', '"semver": "$semver"'));
    if (mutation === "electron") bytes["package-lock.json"] = Buffer.from(bytes["package-lock.json"].toString().replace('"version": "43.9.2"', '"version": "43.4.1"'));
    if (mutation === "whitespace") bytes["package-lock.json"] = changed(bytes["package-lock.json"]);
    expect(() => packages(bytes)).toThrow(/exact reviewed 1.0.12/);
  });
  it.each(["authorization", "source", "publication", "replacement", "security", "packages", "native", "workflows", "whitespace"])("rejects unreviewed release-manifest declarations: %s", mutation => {
    const value = clone(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization += " Extra authority.";
    if (mutation === "source") edited.sourceRepair.sourceInventorySha256 = "0".repeat(64);
    if (mutation === "publication") edited.previous.publicationPermissionInherited = true;
    if (mutation === "replacement") edited.current.localReplacementAuthorized = false;
    if (mutation === "security") edited.security.fullActualLiveAuditRequired = false;
    if (mutation === "packages") edited.current.packages["package.json"] = "0".repeat(64);
    if (mutation === "native") edited.nativePackageVerification[modelCompatibilityReleaseVerificationPaths[0]] = "0".repeat(64);
    if (mutation === "workflows") edited.workflows[modelCompatibilityReleaseWorkflowPaths[0]].afterSha256 = "0".repeat(64);
    value.manifestBytes = mutation === "whitespace" ? changed(original.manifestBytes) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow(/1.0.12 model-compatibility release manifest bytes changed/);
  });
});

describe("new release cannot overwrite disagreeing actual inputs before projection", () => {
  it.each(["changed", "unchanged", "added", "missing", "renamed"])("rejects unreviewed production source: %s", mutation => {
    const value = clone(), sources = value.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes, name = mutation === "unchanged" ? "src/main/main.ts" : "src/core/service.ts";
    if (["changed", "unchanged"].includes(mutation)) sources[name] = changed(sources[name]);
    if (mutation === "added") sources["src/unreviewed.ts"] = Buffer.from("export {};\n");
    if (mutation === "missing") delete sources[name];
    if (mutation === "renamed") { sources["src/unreviewed.ts"] = sources[name]; delete sources[name]; }
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow(/Source differs|src inventory differs/);
    expect(() => projectReviewedModelCompatibilityReleaseSnapshot(value)).toThrow();
  });
  it.each(["source-manifest", "source-before", "source-verifier", "old-release-verifier", "official-declaration", "old-proof"])("rejects fixed source and historical evidence drift: %s", mutation => {
    const value = clone();
    if (mutation === "source-manifest") value.compatibilitySnapshot.manifestBytes = changed(value.compatibilitySnapshot.manifestBytes);
    if (mutation === "source-before") value.compatibilitySnapshot.beforeBytes = changed(value.compatibilitySnapshot.beforeBytes);
    if (mutation === "source-verifier") value.compatibilityVerifierBytes = changed(value.compatibilityVerifierBytes);
    if (mutation === "old-release-verifier") value.previousVerifierBytes = changed(value.previousVerifierBytes);
    if (mutation === "official-declaration") { const name = Object.keys(value.compatibilitySnapshot.declarationBytes)[0]; value.compatibilitySnapshot.declarationBytes[name] = changed(value.compatibilitySnapshot.declarationBytes[name]); }
    if (mutation === "old-proof") { const bytes = value.compatibilitySnapshot.releaseSnapshot.repairSnapshot.evidenceBytes, name = Object.keys(bytes)[0]; bytes[name] = changed(bytes[name]); }
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow();
    expect(() => projectReviewedModelCompatibilityReleaseSnapshot(value)).toThrow();
  });
  it.each(["hooks-in-routing", "hooks-in-evidence", "package-in-repair"])("does not conceal disagreeing actual %s with old projected bytes", mutation => {
    const value = clone(), release = value.compatibilitySnapshot.releaseSnapshot;
    if (mutation === "hooks-in-routing") release.routingBytes["scripts/packaging/before-pack.cjs"] = changed(release.routingBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "hooks-in-evidence") release.repairSnapshot.evidenceBytes["scripts/packaging/before-pack.cjs"] = changed(release.repairSnapshot.evidenceBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "package-in-repair") release.packageBytes["package.json"] = changed(release.packageBytes["package.json"]);
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow(/disagree/);
  });
  it.each(Object.keys(original.routingBytes))("rejects actual security hook/adapter drift: %s", name => {
    const value = clone(); value.routingBytes[name] = changed(value.routingBytes[name]);
    expect(() => verifyModelCompatibilityReleaseRouting(value.routingBytes, value.manifestBytes)).toThrow();
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow();
  });
  it.each(modelCompatibilityReleaseWorkflowPaths)("requires exact workflow routing with byte-identical native/signing policy: %s", name => {
    expect(verifyModelCompatibilityReleaseWorkflows(original.workflowBytes, original.manifestBytes)).toMatchObject({ signingAndSecurityPolicyUnchanged: true });
    const value = clone(); value.workflowBytes[name] = changed(value.workflowBytes[name]);
    expect(() => verifyModelCompatibilityReleaseWorkflows(value.workflowBytes, value.manifestBytes)).toThrow();
    expect(() => projectModelCompatibilityReleaseWorkflowBytes(value.workflowBytes)).toThrow();
  });
  it.each(modelCompatibilityReleaseWorkflowPaths)("requires full fixed-before Git history in the exact verify job: %s", name => {
    for (const history of ["", "        with:\n          fetch-depth: 1\n"]) {
      const value = clone(); value.workflowBytes[name] = Buffer.from(value.workflowBytes[name].toString().replace("        with:\n          fetch-depth: 0\n", history));
      expect(() => projectModelCompatibilityReleaseWorkflowBytes(value.workflowBytes)).toThrow(/Only the verify job must receive complete fixed Git history/);
    }
  });
  it.each(["prepare", "windows", "macos", "macos-apple-silicon", "release"])("does not allow the verify-only history exception to move to %s", job => {
    const value = clone(), name = ".github/workflows/release.yml", checkout = "      - uses: actions/checkout@v6";
    const text = value.workflowBytes[name].toString().replace("        with:\n          fetch-depth: 0\n", "");
    const jobStart = text.indexOf(`  ${job}:\n`), checkoutStart = text.indexOf(checkout, jobStart);
    expect(jobStart).toBeGreaterThan(0); expect(checkoutStart).toBeGreaterThan(jobStart);
    const end = checkoutStart + checkout.length;
    value.workflowBytes[name] = Buffer.from(text.slice(0, end) + "\n        with:\n          fetch-depth: 0" + text.slice(end));
    expect(() => projectModelCompatibilityReleaseWorkflowBytes(value.workflowBytes)).toThrow(/Only the verify job must receive complete fixed Git history/);
  });
  it.each(modelCompatibilityReleaseVerificationPaths)("pins each current actual-package native verifier: %s", name => {
    const value = clone(); value.verificationBytes[name] = changed(value.verificationBytes[name]);
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow(/Native package verifier changed/);
  });
  it.each(["missing", "extra"])("requires the exact snapshot property inventory: %s", mutation => {
    const value: any = clone(); if (mutation === "missing") delete value.workflowBytes; else value.extra = {};
    expect(() => verifyModelCompatibilityReleaseSnapshot(value)).toThrow(/Exact model-compatibility release snapshot inventory/);
  });
  it("has pure package/snapshot verification and a read-only portable audit", () => {
    const read = vi.spyOn(fs, "readFileSync");
    try {
      expect(packages().packageVersionApproved).toBe(true);
      expect(verifyCurrentReviewedReleasePackageManifest(original.packageBytes["package.json"], original.manifestBytes, evidence).package.version).toBe("1.0.12");
      expect(verifyModelCompatibilityReleaseSnapshot(original).formalReleaseApproved).toBe(true); expect(read).not.toHaveBeenCalled();
    } finally { read.mockRestore(); }
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release source audit must remain read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(repository)).toMatchObject({ version: "1.0.12", formalReleaseApproved: true });
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
  it("produces an identical separate review proposal without changing the release pin or files", () => {
    const write = vi.spyOn(fs, "writeFileSync");
    try { expect(buildModelCompatibilityReleaseReview(repository).manifestSha256).toBe(reviewedReleaseModelCompatibilityManifestSha256); expect(write).not.toHaveBeenCalled(); }
    finally { write.mockRestore(); }
  });
});
