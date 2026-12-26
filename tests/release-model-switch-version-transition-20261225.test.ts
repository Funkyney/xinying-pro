import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { modelPatchSourceInventory } from "../scripts/qa/model-patch-business-transition.mjs";
import { verifyOfficialModelUpdateReleaseSnapshot } from "../scripts/qa/release-official-model-update-version-transition-20261224.mjs";
import {
  captureModelSwitchReleaseBefore, expectedCurrentSourceFiles, inspectModelSwitchReleaseSnapshot,
  modelSwitchAddedSourcePaths, modelSwitchChangedSourcePaths, modelSwitchReleaseBeforePath, modelSwitchReleaseCurrentPaths,
  modelSwitchReleaseGuardPath, modelSwitchReleaseNativePaths, modelSwitchReleasePredecessor, modelSwitchReleaseProjectionMaps,
  modelSwitchReleaseReviewPath, modelSwitchReleaseRouteInverses, projectModelSwitchReleaseRoute, proposeModelSwitchRelease,
  readModelSwitchReleaseBefore, readModelSwitchReleaseSnapshot, reviewedModelSwitchReleaseBeforeSha256,
  reviewedModelSwitchReleaseManifestSha256, rewriteModelSwitchReleaseRootVersion, verifyModelSwitchReleaseSnapshot,
} from "../scripts/qa/release-model-switch-version-transition-20261225.mjs";
import { createReviewedModelSwitchReleaseMirror } from "./helpers/submission-receipt-ui-historical-snapshot";

const repository = path.resolve(import.meta.dirname, ".."), sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
let root = repository, owned: ReturnType<typeof createReviewedModelSwitchReleaseMirror> | undefined;
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const sourcePath = ["sourceSnapshot", "predecessorSnapshot", "releaseSnapshot", "historicalSnapshot", "historicalSnapshot", "compatibilitySnapshot", "releaseSnapshot", "repairSnapshot", "sourceBytes"];
const sources = (snapshot: any) => sourcePath.reduce((value, name) => value[name], snapshot.predecessorSnapshot);
const at = (snapshot: any, location: string) => location.split(".").reduce((value, name) => value[name], snapshot);
const append = (value: Uint8Array) => Buffer.concat([value, Buffer.from("\n ")]);
let proposal: any, snapshot: any, before: any, checked: any;
beforeAll(() => {
  if (JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version === "1.0.17") {
    owned = createReviewedModelSwitchReleaseMirror(repository); root = owned.root;
  }
  // The original proposer still reads and verifies the actual owned old tree.
  proposal = proposeModelSwitchRelease(root);
  snapshot = owned ? { ...owned.snapshot, manifestBytes: bytes(proposal.review) } : readModelSwitchReleaseSnapshot(root, bytes(proposal.review));
  before = readModelSwitchReleaseBefore(snapshot.beforeBytes); checked = inspectModelSwitchReleaseSnapshot(snapshot);
}, 30_000);
afterAll(() => { owned?.cleanup(); });
const editReview = (value: any, edit: (review: any) => void) => { const review = JSON.parse(Buffer.from(value.manifestBytes).toString("utf8")); edit(review); value.manifestBytes = bytes(review); };

describe("independent fixed-Git 1.0.16 successor proof, never an old-pin rewrite", () => {
  it("captures the released 16cf2 Git objects rather than the current feature HEAD or moving main", () => {
    // This non-concurrent case reads only fixed objects from the original Git
    // database while the unchanged capture validates the owned 1.0.16 files.
    // No .git directory, user configuration or credentials enter the mirror.
    const keys = ["GIT_DIR", "GIT_WORK_TREE", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_TERMINAL_PROMPT"] as const;
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    let captured: ReturnType<typeof captureModelSwitchReleaseBefore>;
    try {
      if (owned) {
        const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
          GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_TERMINAL_PROMPT: "0" };
        const directory = execFileSync("git", ["-C", repository, "rev-parse", "--absolute-git-dir"], { env, encoding: "utf8" }).trim();
        Object.assign(process.env, { GIT_DIR: directory, GIT_WORK_TREE: root, GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_TERMINAL_PROMPT: "0" });
      }
      captured = captureModelSwitchReleaseBefore(root);
    } finally {
      for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    }
    for (const key of keys) expect(process.env[key]).toBe(previous[key]);
    const decoded = readModelSwitchReleaseBefore(bytes(captured));
    expect(captured.baseline.commit).toBe("16cfb2eb4f7c05f8e6fb0a768c24949b28b85bef");
    expect(captured.sourceInventory).toEqual(before.fixture.sourceInventory); expect(captured.sourceRawInventory).toEqual(before.fixture.sourceRawInventory);
    expect(decoded.files).toEqual(before.files); expect(Object.keys(decoded.files)).toHaveLength(28);
    expect(captured.provenance).toContain("never current HEAD/main");
  });

  it("proves the exact 18 changed / 3 added / no deleted source delta and invokes the unchanged approved old pure full chain", () => {
    expect(expectedCurrentSourceFiles).toBe(554); expect(modelSwitchChangedSourcePaths).toHaveLength(18); expect(modelSwitchAddedSourcePaths).toHaveLength(3);
    expect(checked.report).toMatchObject({ version: "1.0.16", currentSourceFiles: 554, predecessorReleaseVerified: true, historicalReleaseChainVerified: true,
      currentSourceInventorySha256: "92d18eca8a1bfa78f2ac507776868fec637de9fec5cd71f1aa9b6b483ecb5dea", exactRemovedSourcePaths: [],
      publicationAuthorized: false, formalReleaseApproved: false, localReplacementAuthorized: false, versionChangeAuthorized: false,
      sourceRepairApproved: false, modelSwitchAdaptationAuthorized: false, proposalOnly: true, uploads: 0, generations: 0 });
    expect(verifyOfficialModelUpdateReleaseSnapshot(checked.predecessorSnapshot)).toMatchObject({ version: "1.0.15", currentSourceFiles: 551,
      currentSourceInventorySha256: "c27c2b1106d9ccc395827178c0e73ef1fc09a11e9db11041bf1ee4300d3ae3a7", formalReleaseApproved: true });
    expect(() => verifyOfficialModelUpdateReleaseSnapshot(snapshot.predecessorSnapshot)).toThrow();
    for (const item of [modelSwitchReleasePredecessor.gate, modelSwitchReleasePredecessor.manifest, modelSwitchReleasePredecessor.guard]) {
      expect(sha(fs.readFileSync(path.join(root, item.path)))).toBe(item.sha256);
    }
  });

  it("keeps the proposal distinct from independent approval and never inherits local replacement permission", () => {
    expect(proposal).toMatchObject({ proposalOnly: true, publicationAuthorized: false, localReplacementAuthorized: false });
    if (reviewedModelSwitchReleaseManifestSha256 && reviewedModelSwitchReleaseBeforeSha256) {
      expect(sha(snapshot.manifestBytes)).toBe(reviewedModelSwitchReleaseManifestSha256); expect(sha(snapshot.beforeBytes)).toBe(reviewedModelSwitchReleaseBeforeSha256);
      expect(verifyModelSwitchReleaseSnapshot(snapshot)).toMatchObject({ formalReleaseApproved: true, publicationAuthorized: true, versionChangeAuthorized: true, localReplacementAuthorized: false });
    } else expect(() => verifyModelSwitchReleaseSnapshot(snapshot)).toThrow("not pinned");
  });

  it.each(["package.json", "package-lock.json"])("projects only the lexical root version tokens of %s and leaves all other bytes exact", name => {
    const current = snapshot.predecessorSnapshot.currentBytes[name];
    expect(rewriteModelSwitchReleaseRootVersion(current, name, "1.0.16", "1.0.15")).toEqual(before.files[name]);
    expect(rewriteModelSwitchReleaseRootVersion(before.files[name], name, "1.0.15", "1.0.16")).toEqual(current);
  });

  it.each(["duplicate-root", "escaped-root", "wrong-root", "duplicate-nested", "old-helper-range"])("does not weaken lexical version validation for %s", issue => {
    let current = Buffer.from(snapshot.predecessorSnapshot.currentBytes["package.json"]).toString("utf8");
    if (issue === "duplicate-root") current = current.replace('"version": "1.0.16"', '"version": "1.0.16", "version": "1.0.16"');
    if (issue === "escaped-root") current = current.replace('"version": "1.0.16"', '"version": "1.0.1\\u0036"');
    if (issue === "wrong-root") current = current.replace('"version": "1.0.16"', '"version": "1.0.17"');
    if (issue === "duplicate-nested") current = current.replace('"dependencies": {', '"dependencies": { "synthetic": "1", "synthetic": "2",');
    expect(() => rewriteModelSwitchReleaseRootVersion(Buffer.from(current), "package.json", issue === "old-helper-range" ? "1.0.14" : "1.0.16", "1.0.15")).toThrow();
  });

  it.each(Object.keys(modelSwitchReleaseRouteInverses))("allows only the explicit workflow/hook route inverse for %s", name => {
    const current = snapshot.predecessorSnapshot.currentBytes[name];
    expect(projectModelSwitchReleaseRoute(current, modelSwitchReleaseRouteInverses[name], before.files[name])).toEqual(before.files[name]);
    expect(() => projectModelSwitchReleaseRoute(append(current), modelSwitchReleaseRouteInverses[name], before.files[name])).toThrow();
  });

  it.each(["changed-source", "added-source", "extra-source", "deleted-source", "unlisted-source", "removed-allowance"])("rejects an unreviewed source or allowlist mutation: %s", issue => {
    const value: any = structuredClone(snapshot), current = sources(value);
    if (issue === "changed-source") current[modelSwitchChangedSourcePaths[0]] = append(current[modelSwitchChangedSourcePaths[0]]);
    if (issue === "added-source") current[modelSwitchAddedSourcePaths[0]] = append(current[modelSwitchAddedSourcePaths[0]]);
    if (issue === "extra-source") current["src/unreviewed.ts"] = Buffer.from("extra");
    if (issue === "deleted-source") delete current["src/core/service.ts"];
    if (issue === "unlisted-source") { current["src/core/service.ts"] = append(current["src/core/service.ts"]); editReview(value, review => { review.after.sourceInventorySha256 = sha(JSON.stringify(modelPatchSourceInventory(current))); }); }
    if (issue === "removed-allowance") editReview(value, review => { review.removed = ["src/core/service.ts"]; });
    expect(() => inspectModelSwitchReleaseSnapshot(value)).toThrow();
  });

  it.each(["dependency", "build-signing", "lock-node", "lock-whitespace", "workflow-extra", "hook-extra", "attributes-extra"])("rejects configuration drift even with a self-consistent proposal hash: %s", issue => {
    const value: any = structuredClone(snapshot), current = value.predecessorSnapshot.currentBytes;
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
    expect(() => inspectModelSwitchReleaseSnapshot(value)).toThrow();
  });

  it.each(["old-verifier", "old-manifest", "old-guard", "new-guard", "new-driver", "new-native", "before-digest", "inherited-grant"])("retains fixed historical/security/native evidence boundaries for %s", issue => {
    const value: any = structuredClone(snapshot);
    if (issue === "old-verifier") value.predecessorVerifierBytes = append(value.predecessorVerifierBytes);
    if (issue === "old-manifest") value.predecessorSnapshot.manifestBytes = append(value.predecessorSnapshot.manifestBytes);
    if (issue === "old-guard") value.predecessorSnapshot.guardBytes = append(value.predecessorSnapshot.guardBytes);
    if (issue === "new-guard") {
      value.newEvidenceBytes[modelSwitchReleaseGuardPath] = append(value.newEvidenceBytes[modelSwitchReleaseGuardPath]);
      editReview(value, review => { review.current.guard.sha256 = sha(value.newEvidenceBytes[modelSwitchReleaseGuardPath]); });
    }
    if (issue === "new-driver" || issue === "new-native") { const name = modelSwitchReleaseNativePaths.find(name => name.endsWith(issue === "new-driver" ? ".mjs" : ".cjs"))!; value.newEvidenceBytes[name] = append(value.newEvidenceBytes[name]); }
    if (issue === "before-digest") editReview(value, review => { review.beforeFixture.sha256 = "f".repeat(64); });
    if (issue === "inherited-grant") editReview(value, review => { review.authorization.priorPermissionGrantsInherited = true; });
    expect(() => inspectModelSwitchReleaseSnapshot(value)).toThrow();
  });

  it.each(Object.keys(modelSwitchReleaseProjectionMaps))("rejects mismatched repeated metadata in %s rather than silently replacing it", location => {
    const value: any = structuredClone(snapshot), map = at(value.predecessorSnapshot, location), name = modelSwitchReleaseProjectionMaps[location][0];
    map[name] = append(map[name]); expect(() => inspectModelSwitchReleaseSnapshot(value)).toThrow();
  });

  it("does the complete current-to-predecessor inspection purely in memory without Git, disk, network or user data", () => {
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(() => { throw Error("Unexpected disk read"); });
    const fetch = vi.fn(() => { throw Error("Unexpected network"); }); vi.stubGlobal("fetch", fetch);
    try {
      expect(inspectModelSwitchReleaseSnapshot(snapshot).report).toMatchObject({ version: "1.0.16", userProfileRead: false, uploads: 0, generations: 0 });
      expect(read).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    } finally { read.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("keeps the on-disk review/before paths within existing byte-preserving attribute rules", () => {
    expect(modelSwitchReleaseReviewPath).toMatch(/^scripts\/qa\//); expect(modelSwitchReleaseBeforePath).toMatch(/^tests\/fixtures\/official-generation-.*\.json$/);
    expect(modelSwitchReleaseCurrentPaths).toEqual(Object.keys(proposal.review.current.files).sort());
    expect(sha(fs.readFileSync(path.join(root, modelSwitchReleaseBeforePath)))).toBe(proposal.beforeFixtureSha256);
  });
});
