import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { modelPatchSourceInventory } from "../scripts/qa/model-patch-business-transition.mjs";
import { verifyModelSwitchReleaseSnapshot } from "../scripts/qa/release-model-switch-version-transition-20261225.mjs";
import {
  captureResolutionCaseReleaseBefore, expectedCurrentSourceFiles, inspectResolutionCaseReleaseSnapshot,
  resolutionCaseAddedSourcePaths, resolutionCaseChangedSourcePaths, resolutionCaseReleaseBeforePath, resolutionCaseReleaseCurrentPaths,
  resolutionCaseReleaseGuardPath, resolutionCaseReleaseNativePaths, resolutionCaseReleasePredecessor, resolutionCaseReleaseProjectionMaps,
  resolutionCaseReleaseReviewPath, resolutionCaseReleaseRouteInverses, projectResolutionCaseReleaseRoute, proposeResolutionCaseRelease,
  readResolutionCaseReleaseBefore, readResolutionCaseReleaseSnapshot, reviewedResolutionCaseReleaseBeforeSha256,
  reviewedResolutionCaseReleaseManifestSha256, rewriteResolutionCaseReleaseRootVersion, verifyResolutionCaseReleaseSnapshot,
} from "../scripts/qa/release-resolution-case-version-transition-20261226.mjs";

const repository = path.resolve(import.meta.dirname, ".."), sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const root = repository;
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const sourcePath = ["predecessorSnapshot", "sourceSnapshot", "predecessorSnapshot", "releaseSnapshot", "historicalSnapshot", "historicalSnapshot", "compatibilitySnapshot", "releaseSnapshot", "repairSnapshot", "sourceBytes"];
const sources = (snapshot: any) => sourcePath.reduce((value, name) => value[name], snapshot.predecessorSnapshot);
const at = (snapshot: any, location: string) => location.split(".").reduce((value, name) => value[name], snapshot);
const append = (value: Uint8Array) => Buffer.concat([value, Buffer.from("\n ")]);
let proposal: any, snapshot: any, before: any, checked: any;
beforeAll(() => {
  // The original proposer still reads and verifies the actual owned old tree.
  proposal = proposeResolutionCaseRelease(root);
  snapshot = readResolutionCaseReleaseSnapshot(root, bytes(proposal.review));
  before = readResolutionCaseReleaseBefore(snapshot.beforeBytes); checked = inspectResolutionCaseReleaseSnapshot(snapshot);
}, 30_000);
const editReview = (value: any, edit: (review: any) => void) => { const review = JSON.parse(Buffer.from(value.manifestBytes).toString("utf8")); edit(review); value.manifestBytes = bytes(review); };

describe("independent fixed-Git 1.0.17 successor proof, never an old-pin rewrite", () => {
  it("captures the released 9a4a8ee Git objects rather than the current feature HEAD or moving main", () => {
    const captured = captureResolutionCaseReleaseBefore(root);
    const decoded = readResolutionCaseReleaseBefore(bytes(captured));
    expect(captured.baseline.commit).toBe("9a4a8eead1b99e796f0eae79217d5a97a3542628");
    expect(captured.sourceInventory).toEqual(before.fixture.sourceInventory); expect(captured.sourceRawInventory).toEqual(before.fixture.sourceRawInventory);
    expect(decoded.files).toEqual(before.files); expect(Object.keys(decoded.files)).toHaveLength(20);
    expect(captured.provenance).toContain("never current HEAD/main");
  });

  it("proves the exact 10 changed / 2 added / no deleted source delta and invokes the unchanged approved old pure full chain", () => {
    expect(expectedCurrentSourceFiles).toBe(556); expect(resolutionCaseChangedSourcePaths).toHaveLength(10); expect(resolutionCaseAddedSourcePaths).toHaveLength(2);
    expect(checked.report).toMatchObject({ version: "1.0.17", currentSourceFiles: 556, predecessorReleaseVerified: true, historicalReleaseChainVerified: true,
      currentSourceInventorySha256: "51ec8e84109cb26fc53bb877027bc5a257757e14560eab23de00aa92a65937bc", exactRemovedSourcePaths: [],
      publicationAuthorized: false, formalReleaseApproved: false, localReplacementAuthorized: false, versionChangeAuthorized: false,
      sourceRepairApproved: false, resolutionReceiptRepairAuthorized: false, proposalOnly: true, uploads: 0, generations: 0 });
    expect(verifyModelSwitchReleaseSnapshot(checked.predecessorSnapshot)).toMatchObject({ version: "1.0.16", currentSourceFiles: 554,
      currentSourceInventorySha256: "92d18eca8a1bfa78f2ac507776868fec637de9fec5cd71f1aa9b6b483ecb5dea", formalReleaseApproved: true });
    expect(() => verifyModelSwitchReleaseSnapshot(snapshot.predecessorSnapshot)).toThrow();
    for (const item of [resolutionCaseReleasePredecessor.gate, resolutionCaseReleasePredecessor.manifest, resolutionCaseReleasePredecessor.guard]) {
      expect(sha(fs.readFileSync(path.join(root, item.path)))).toBe(item.sha256);
    }
  });

  it("keeps the proposal distinct from independent approval and never inherits local replacement permission", () => {
    expect(proposal).toMatchObject({ proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false });
    if (reviewedResolutionCaseReleaseManifestSha256 && reviewedResolutionCaseReleaseBeforeSha256) {
      expect(sha(snapshot.manifestBytes)).toBe(reviewedResolutionCaseReleaseManifestSha256); expect(sha(snapshot.beforeBytes)).toBe(reviewedResolutionCaseReleaseBeforeSha256);
      expect(verifyResolutionCaseReleaseSnapshot(snapshot)).toMatchObject({ formalReleaseApproved: true, publicationAuthorized: true, versionChangeAuthorized: true, localReplacementAuthorized: false });
    } else expect(() => verifyResolutionCaseReleaseSnapshot(snapshot)).toThrow("not pinned");
  });

  it.each(["package.json", "package-lock.json"])("projects only the lexical root version tokens of %s and leaves all other bytes exact", name => {
    const current = snapshot.predecessorSnapshot.predecessorSnapshot.currentBytes[name];
    expect(rewriteResolutionCaseReleaseRootVersion(current, name, "1.0.17", "1.0.16")).toEqual(before.files[name]);
    expect(rewriteResolutionCaseReleaseRootVersion(before.files[name], name, "1.0.16", "1.0.17")).toEqual(current);
  });

  it.each(["duplicate-root", "escaped-root", "wrong-root", "duplicate-nested", "old-helper-range"])("does not weaken lexical version validation for %s", issue => {
    let current = Buffer.from(snapshot.predecessorSnapshot.predecessorSnapshot.currentBytes["package.json"]).toString("utf8");
    if (issue === "duplicate-root") current = current.replace('"version": "1.0.17"', '"version": "1.0.17", "version": "1.0.17"');
    if (issue === "escaped-root") current = current.replace('"version": "1.0.17"', '"version": "1.0.1\\u0037"');
    if (issue === "wrong-root") current = current.replace('"version": "1.0.17"', '"version": "1.0.18"');
    if (issue === "duplicate-nested") current = current.replace('"dependencies": {', '"dependencies": { "synthetic": "1", "synthetic": "2",');
    expect(() => rewriteResolutionCaseReleaseRootVersion(Buffer.from(current), "package.json", issue === "old-helper-range" ? "1.0.14" : "1.0.17", "1.0.16")).toThrow();
  });

  it.each(Object.keys(resolutionCaseReleaseRouteInverses))("allows only the explicit workflow/hook route inverse for %s", name => {
    const current = snapshot.predecessorSnapshot.predecessorSnapshot.currentBytes[name];
    expect(projectResolutionCaseReleaseRoute(current, resolutionCaseReleaseRouteInverses[name], before.files[name])).toEqual(before.files[name]);
    expect(() => projectResolutionCaseReleaseRoute(append(current), resolutionCaseReleaseRouteInverses[name], before.files[name])).toThrow();
  });

  it.each(["changed-source", "added-source", "extra-source", "deleted-source", "unlisted-source", "removed-allowance"])("rejects an unreviewed source or allowlist mutation: %s", issue => {
    const value: any = structuredClone(snapshot), current = sources(value);
    if (issue === "changed-source") current[resolutionCaseChangedSourcePaths[0]] = append(current[resolutionCaseChangedSourcePaths[0]]);
    if (issue === "added-source") current[resolutionCaseAddedSourcePaths[0]] = append(current[resolutionCaseAddedSourcePaths[0]]);
    if (issue === "extra-source") current["src/unreviewed.ts"] = Buffer.from("extra");
    if (issue === "deleted-source") delete current["src/core/service.ts"];
    if (issue === "unlisted-source") { current["src/core/service.ts"] = append(current["src/core/service.ts"]); editReview(value, review => { review.after.sourceInventorySha256 = sha(JSON.stringify(modelPatchSourceInventory(current))); }); }
    if (issue === "removed-allowance") editReview(value, review => { review.removed = ["src/core/service.ts"]; });
    expect(() => inspectResolutionCaseReleaseSnapshot(value)).toThrow();
  });

  it.each(["dependency", "build-signing", "lock-node", "lock-whitespace", "workflow-extra", "hook-extra", "attributes-extra"])("rejects configuration drift even with a self-consistent proposal hash: %s", issue => {
    const value: any = structuredClone(snapshot), current = value.predecessorSnapshot.predecessorSnapshot.currentBytes;
    const name = issue === "dependency" || issue === "build-signing" ? "package.json"
      : issue.startsWith("lock") ? "package-lock.json" : issue === "workflow-extra" ? ".github/workflows/release.yml"
        : issue === "hook-extra" ? "scripts/packaging/before-pack.cjs" : ".gitattributes";
    let text = Buffer.from(current[name]).toString("utf8");
    if (issue === "dependency") text = text.replace('"dependencies": {', '"dependencies": { "unreviewed": "*",');
    else if (issue === "build-signing") text = text.replace('"asar": true', '"asar": false');
    else if (issue === "lock-node") text = text.replace('"packages": {', '"packages": { "node_modules/unreviewed": {"version":"1"},');
    else text += "\n ";
    current[name] = Buffer.from(text);
    editReview(value, review => { review.current.files[name] = sha(name === ".gitattributes" ? text.replaceAll("\r\n", "\n") : text); });
    expect(() => inspectResolutionCaseReleaseSnapshot(value)).toThrow();
  });

  it.each(["old-verifier", "old-manifest", "old-guard", "new-guard", "new-driver", "new-native", "before-digest", "inherited-grant"])("retains fixed historical/security/native evidence boundaries for %s", issue => {
    const value: any = structuredClone(snapshot);
    if (issue === "old-verifier") value.predecessorVerifierBytes = append(value.predecessorVerifierBytes);
    if (issue === "old-manifest") value.predecessorSnapshot.manifestBytes = append(value.predecessorSnapshot.manifestBytes);
    if (issue === "old-guard") value.predecessorSnapshot.newEvidenceBytes[resolutionCaseReleasePredecessor.guard.path] = append(value.predecessorSnapshot.newEvidenceBytes[resolutionCaseReleasePredecessor.guard.path]);
    if (issue === "new-guard") {
      value.newEvidenceBytes[resolutionCaseReleaseGuardPath] = append(value.newEvidenceBytes[resolutionCaseReleaseGuardPath]);
      editReview(value, review => { review.current.guard.sha256 = sha(value.newEvidenceBytes[resolutionCaseReleaseGuardPath]); });
    }
    if (issue === "new-driver" || issue === "new-native") { const name = resolutionCaseReleaseNativePaths.find(name => name.endsWith(issue === "new-driver" ? ".mjs" : ".cjs"))!; value.newEvidenceBytes[name] = append(value.newEvidenceBytes[name]); }
    if (issue === "before-digest") editReview(value, review => { review.beforeFixture.sha256 = "f".repeat(64); });
    if (issue === "inherited-grant") editReview(value, review => { review.authorization.priorPermissionGrantsInherited = true; });
    expect(() => inspectResolutionCaseReleaseSnapshot(value)).toThrow();
  });

  it.each(Object.keys(resolutionCaseReleaseProjectionMaps))("rejects mismatched repeated metadata in %s rather than silently replacing it", location => {
    const value: any = structuredClone(snapshot), map = at(value.predecessorSnapshot, location), name = resolutionCaseReleaseProjectionMaps[location][0];
    map[name] = append(map[name]); expect(() => inspectResolutionCaseReleaseSnapshot(value)).toThrow();
  });

  it("does the complete current-to-predecessor inspection purely in memory without Git, disk, network or user data", () => {
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(() => { throw Error("Unexpected disk read"); });
    const fetch = vi.fn(() => { throw Error("Unexpected network"); }); vi.stubGlobal("fetch", fetch);
    try {
      expect(inspectResolutionCaseReleaseSnapshot(snapshot).report).toMatchObject({ version: "1.0.17", userProfileRead: false, uploads: 0, generations: 0 });
      expect(read).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    } finally { read.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("keeps the on-disk review/before paths within existing byte-preserving attribute rules", () => {
    expect(resolutionCaseReleaseReviewPath).toMatch(/^scripts\/qa\//); expect(resolutionCaseReleaseBeforePath).toMatch(/^tests\/fixtures\/official-generation-.*\.json$/);
    expect(resolutionCaseReleaseCurrentPaths).toEqual(Object.keys(proposal.review.current.files).sort());
    expect(sha(fs.readFileSync(path.join(root, resolutionCaseReleaseBeforePath)))).toBe(proposal.beforeFixtureSha256);
  });
});
