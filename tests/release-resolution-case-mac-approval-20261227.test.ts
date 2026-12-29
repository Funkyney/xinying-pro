import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as windows from "../scripts/qa/release-resolution-case-version-transition-20261226.mjs";
import { macReleaseBaseline, publishedWindowsBaseline, macReleasePermissions, macReleaseSecurityPolicy, macReleaseEvidencePaths, macReleaseAttributeFiles,
  macReleaseBuildOverrides, macReleaseGuardPath, macReleaseReviewPath, reviewedMacReleaseManifestSha256,
  readResolutionCaseMacReleaseSnapshot, inspectResolutionCaseMacReleaseSnapshot, verifyResolutionCaseMacReleaseSnapshot,
  proposeResolutionCaseMacRelease, reviewedMacBuild, inverseMacRuntimeHook, inverseMacSecurityGuard,
  verifyCurrentReviewedReleasePackageManifest } from "../scripts/qa/release-resolution-case-mac-approval-20261227.mjs";

const root = path.resolve(import.meta.dirname, ".."), sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const append = (value: Uint8Array) => Buffer.concat([value, Buffer.from("\n ")]);
const currentBytes = (value: any) => value.baseWindowsSnapshot.predecessorSnapshot.predecessorSnapshot.currentBytes;
const sourcePath = ["predecessorSnapshot", "sourceSnapshot", "predecessorSnapshot", "releaseSnapshot", "historicalSnapshot", "historicalSnapshot", "compatibilitySnapshot", "releaseSnapshot", "repairSnapshot", "sourceBytes"];
const sources = (value: any) => sourcePath.reduce((current, key) => current[key], value.baseWindowsSnapshot.predecessorSnapshot);
const editReview = (value: any, edit: (review: any) => void) => { const review = JSON.parse(Buffer.from(value.manifestBytes).toString("utf8")); edit(review); value.manifestBytes = bytes(review); };
let proposal: any, snapshot: any, checked: any;
beforeAll(() => {
  proposal = proposeResolutionCaseMacRelease(root);
  snapshot = readResolutionCaseMacReleaseSnapshot(root, bytes(proposal.review)); checked = inspectResolutionCaseMacReleaseSnapshot(snapshot);
}, 30_000);

describe("independent same-version Mac publication grant preserves the published Windows proof", () => {
  it("executes the unchanged complete Windows17 proof and does not turn its Mac=false into permission", () => {
    expect(windows.verifyResolutionCaseReleaseSnapshot(snapshot.baseWindowsSnapshot)).toMatchObject({ version: "1.0.17", formalReleaseApproved: true,
      windowsOnlyRelease: true, macReleaseAuthorized: false, currentSourceFiles: 556, currentSourceInventorySha256: macReleaseBaseline.sourceInventorySha256 });
    expect(checked.report).toMatchObject({ kind: "independent-macos-resolution-case-release-approval", version: "1.0.17", releasePlatforms: ["darwin-universal"],
      macOnlyRelease: true, macReleaseAuthorized: false, windowsReleaseAuthorized: false, publicationAuthorized: false, formalReleaseApproved: false,
      proposalOnly: true, versionChangeAuthorized: false, sourceRepairApproved: false, localReplacementAuthorized: false, windowsArtifactsFrozen: true,
      baseWindowsProof: { macReleaseAuthorized: false, windowsOnlyRelease: true, formalReleaseApproved: true } });
    expect(checked.report.baseWindowsProof).toEqual(windows.verifyResolutionCaseReleaseSnapshot(snapshot.baseWindowsSnapshot));
    expect(proposal).toMatchObject({ proposalOnly: true, publicationAuthorized: false, macReleaseAuthorized: false, localReplacementAuthorized: false });
  });
  it("requires a distinct independently pinned Mac manifest, not the original Windows version grant", () => {
    if (reviewedMacReleaseManifestSha256) {
      expect(sha(snapshot.manifestBytes)).toBe(reviewedMacReleaseManifestSha256);
      expect(verifyResolutionCaseMacReleaseSnapshot(snapshot)).toMatchObject({ formalReleaseApproved: true, publicationAuthorized: true,
        macReleaseAuthorized: true, windowsReleaseAuthorized: false, versionChangeAuthorized: false, sourceRepairApproved: false,
        bodyMacSupplementOnlyAuthorized: true, unrestrictedReleaseBodyMutationAuthorized: false, baseWindowsProof: { macReleaseAuthorized: false } });
    } else expect(() => verifyResolutionCaseMacReleaseSnapshot(snapshot)).toThrow("Windows approval is not Mac approval");
    expect(macReleaseReviewPath).not.toBe(windows.resolutionCaseReleaseReviewPath);
  });
  it("pins the fixed existing tag, Windows assets, old Mac installers and exact unmodified Windows grant bytes", () => {
    expect(macReleaseBaseline.commit).toBe("ff17be474014e96ecf9b837d7be9f3e7cac0f44f");
    expect(macReleaseBaseline.tag).toBe("v1.0.17"); expect(macReleaseEvidencePaths).toHaveLength(11);
    expect(sha(snapshot.baseWindowsVerifierBytes)).toBe(macReleaseBaseline.gate.sha256);
    expect(sha(snapshot.baseWindowsSnapshot.manifestBytes)).toBe(macReleaseBaseline.manifest.sha256);
    expect(sha(snapshot.baseWindowsGuardBytes)).toBe(macReleaseBaseline.guard.sha256);
    expect(sha(snapshot.newEvidenceBytes[publishedWindowsBaseline.path])).toBe(publishedWindowsBaseline.sha256);
    const published = JSON.parse(Buffer.from(snapshot.newEvidenceBytes[publishedWindowsBaseline.path]).toString("utf8"));
    expect(published).toMatchObject({ releaseId: 498948848, tag: "v1.0.17", tagCommit: macReleaseBaseline.commit, businessSourceFiles: 556 });
    expect(published.windowsAssets.map((row: any) => row.name)).toEqual(["latest.yml", "Xinying-Pro-1.0.17-win-x64.exe", "Xinying-Pro-1.0.17-win-x64.exe.blockmap"]);
    expect(published.preservedMacAssets).toHaveLength(4);
  });
  it("derives only the two reviewed CLI hooks without mutating package metadata or any other build field", () => {
    const pkg = JSON.parse(Buffer.from(currentBytes(snapshot)["package.json"]).toString("utf8")), before = structuredClone(pkg);
    const build = reviewedMacBuild(pkg.build), { beforePack, afterPack, ...rest } = build;
    const { beforePack: _before, afterPack: _after, ...oldRest } = pkg.build;
    expect({ beforePack, afterPack }).toEqual(macReleaseBuildOverrides); expect(rest).toEqual(oldRest); expect(pkg).toEqual(before);
    expect(inverseMacSecurityGuard(snapshot.newEvidenceBytes[macReleaseGuardPath], snapshot.baseWindowsGuardBytes)).toEqual(snapshot.baseWindowsGuardBytes);
    for (const phase of ["before", "after"] as const) expect(inverseMacRuntimeHook(snapshot.newEvidenceBytes[macReleaseBuildOverrides[`${phase}Pack`]], currentBytes(snapshot)[`scripts/packaging/${phase}-pack.cjs`]))
      .toEqual(currentBytes(snapshot)[`scripts/packaging/${phase}-pack.cjs`]);
    expect(() => reviewedMacBuild({ ...pkg.build, beforePack: "unreviewed.cjs" })).toThrow();
    if (reviewedMacReleaseManifestSha256) {
      const source = verifyCurrentReviewedReleasePackageManifest(currentBytes(snapshot)["package.json"]);
      expect(source.package).toEqual(pkg); expect(source.build).toEqual(build);
      expect(() => verifyCurrentReviewedReleasePackageManifest(append(currentBytes(snapshot)["package.json"]))).toThrow();
    }
  });
  it.each(macReleaseEvidencePaths)("rejects modified or missing separately reviewed Mac evidence %s", name => {
    const value: any = structuredClone(snapshot); value.newEvidenceBytes[name] = append(value.newEvidenceBytes[name]);
    expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow(); delete value.newEvidenceBytes[name];
    expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow();
  });
  it.each(Object.entries(macReleaseAttributeFiles))("preserves exact cross-platform bytes only for its new Mac text file: %s", (name, exact) => {
    expect(Buffer.from(snapshot.newEvidenceBytes[name]).toString("utf8")).toBe(exact);
    for (const addition of ["* -text\n", "/release.yml text\n", "/v1.0.17.md -text\n"]) {
      const value: any = structuredClone(snapshot); value.newEvidenceBytes[name] = Buffer.from(exact + addition);
      editReview(value, review => { review.evidence[name] = sha(value.newEvidenceBytes[name]); });
      expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow("exact new Mac workflow/notes selectors");
    }
  }, 20_000); // Each case deliberately executes the complete immutable proof three times.
  it.each(Object.keys(macReleasePermissions))("never inherits or broadens Mac authorization %s", field => {
    const value: any = structuredClone(snapshot); editReview(value, review => { review.authorization[field] = !review.authorization[field]; });
    expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow();
  });
  it.each(Object.keys(macReleaseSecurityPolicy))("preserves the original security and same-universal-both-architectures requirement %s", field => {
    const value: any = structuredClone(snapshot); editReview(value, review => { review.securityPolicy[field] = !review.securityPolicy[field]; });
    expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow();
  });
  it.each(["base-gate", "base-manifest", "base-guard", "package", "lock", "source", "extra-source", "removed-source", "tag", "extra-evidence", "baseline-assets"])("rejects Windows/source/tag drift without a version transition: %s", issue => {
    const value: any = structuredClone(snapshot);
    if (issue === "base-gate") value.baseWindowsVerifierBytes = append(value.baseWindowsVerifierBytes);
    if (issue === "base-manifest") value.baseWindowsSnapshot.manifestBytes = append(value.baseWindowsSnapshot.manifestBytes);
    if (issue === "base-guard") value.baseWindowsGuardBytes = append(value.baseWindowsGuardBytes);
    if (issue === "package" || issue === "lock") currentBytes(value)[issue === "package" ? "package.json" : "package-lock.json"] = append(currentBytes(value)[issue === "package" ? "package.json" : "package-lock.json"]);
    if (issue === "source") sources(value)["src/shared/official-resolution.ts"] = append(sources(value)["src/shared/official-resolution.ts"]);
    if (issue === "extra-source") sources(value)["src/unreviewed.ts"] = Buffer.from("unreviewed");
    if (issue === "removed-source") delete sources(value)["src/core/service.ts"];
    if (issue === "tag") editReview(value, review => { review.base.commit = "0".repeat(40); });
    if (issue === "extra-evidence") value.newEvidenceBytes["scripts/unreviewed.mjs"] = Buffer.from("extra");
    if (issue === "baseline-assets") {
      const baseline = JSON.parse(Buffer.from(value.newEvidenceBytes[publishedWindowsBaseline.path]).toString("utf8")); baseline.windowsAssets[0].size++;
      value.newEvidenceBytes[publishedWindowsBaseline.path] = bytes(baseline); editReview(value, review => { review.evidence[publishedWindowsBaseline.path] = sha(bytes(baseline)); });
    }
    expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow();
  });
  it.each([macReleaseGuardPath, ...Object.values(macReleaseBuildOverrides)])("does not permit self-rehashed guard/hook edits outside the exact inverse: %s", name => {
    const value: any = structuredClone(snapshot); value.newEvidenceBytes[name] = append(value.newEvidenceBytes[name]);
    editReview(value, review => { review.evidence[name] = sha(value.newEvidenceBytes[name]); });
    expect(() => inspectResolutionCaseMacReleaseSnapshot(value)).toThrow();
  });
  it("keeps complete proof inspection pure, offline and separate from native testing/publication", () => {
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(() => { throw Error("Unexpected file read"); });
    const fetch = vi.fn(() => { throw Error("Unexpected network"); }); vi.stubGlobal("fetch", fetch);
    try { expect(inspectResolutionCaseMacReleaseSnapshot(snapshot).report).toMatchObject({ userProfileRead: false, uploads: 0, generations: 0, publicationAuthorized: false });
      expect(read).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled(); }
    finally { read.mockRestore(); vi.unstubAllGlobals(); }
  });
});
