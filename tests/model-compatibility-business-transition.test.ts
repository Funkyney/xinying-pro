import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { attachHistoricalGitObjects, createReviewedModelCompatibilityMirror, createReviewedModelCompatibilityReleaseMirror } from "./helpers/project-entry-historical-snapshot";
import { auditModelCompatibilityBusinessTransition, readModelCompatibilityBusinessSnapshot, verifyModelCompatibilityBusinessSnapshot,
  projectModelCompatibilityToVideoReferenceReleaseSnapshot, modelCompatibilityAddedPaths, modelCompatibilityChangedPaths,
  modelCompatibilityDeclarationPaths, modelCompatibilityPermissions, reviewedModelCompatibilityBeforeCommit,
  reviewedModelCompatibilityBeforeInventorySha256, reviewedModelCompatibilityManifestSha256,
  reviewedModelCompatibilityBeforeSha256, readModelCompatibilityOrdinary } from "../scripts/qa/model-compatibility-transition-20261218.mjs";
import { verifyVideoReferenceReleaseSnapshot } from "../scripts/qa/release-video-reference-version-transition-20261218.mjs";
import { modelPatchSourceInventory } from "../scripts/qa/model-patch-business-transition.mjs";
import { buildModelCompatibilityReview } from "../scripts/qa/create-model-compatibility-transition-20261218.mjs";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewedModelCompatibilityMirror(currentRepository);
const releaseHistory = createReviewedModelCompatibilityReleaseMirror(currentRepository);
attachHistoricalGitObjects(history.root, currentRepository);
const repository = history.root;
afterAll(() => { history.cleanup(); releaseHistory.cleanup(); });
const original = readModelCompatibilityBusinessSnapshot(repository);
const manifest = JSON.parse(original.manifestBytes.toString("utf8"));
const fixture = JSON.parse(original.beforeBytes.toString("utf8"));
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const changed = (bytes: Uint8Array) => Buffer.concat([bytes, Buffer.from("\n ")]);
const clone = () => ({ ...original, declarationBytes: { ...original.declarationBytes }, releaseSnapshot: { ...original.releaseSnapshot,
  packageBytes: { ...original.releaseSnapshot.packageBytes }, routingBytes: { ...original.releaseSnapshot.routingBytes },
  repairSnapshot: { ...original.releaseSnapshot.repairSnapshot, sourceBytes: { ...original.releaseSnapshot.repairSnapshot.sourceBytes },
    evidenceBytes: { ...original.releaseSnapshot.repairSnapshot.evidenceBytes } } } });

describe("separate exact model-compatibility successor proof, never historical gate relaxation", () => {
  it("does not lend the repair-only gate the separately authorized release's new hooks or package version", () => {
    expect(() => auditModelCompatibilityBusinessTransition(releaseHistory.root)).toThrow(/Historical evidence differs/);
  });
  it("pins complete 542-before and 544-after inventories and only the exact reviewed two additions", () => {
    expect(sha(original.manifestBytes)).toBe(reviewedModelCompatibilityManifestSha256);
    expect(sha(original.beforeBytes)).toBe(reviewedModelCompatibilityBeforeSha256);
    expect(manifest.before.commit).toBe(reviewedModelCompatibilityBeforeCommit);
    expect(Object.keys(manifest.before.sourceInventory)).toHaveLength(542);
    expect(sha(JSON.stringify(manifest.before.sourceInventory))).toBe(reviewedModelCompatibilityBeforeInventorySha256);
    expect(Object.keys(manifest.after.sourceInventory)).toHaveLength(544);
    expect(Object.keys(manifest.changed)).toEqual(modelCompatibilityChangedPaths);
    expect(Object.keys(manifest.added)).toEqual(modelCompatibilityAddedPaths);
    expect(manifest.removed).toEqual([]);
    expect(verifyModelCompatibilityBusinessSnapshot(original)).toMatchObject({ beforeSourceFiles: 542, currentSourceFiles: 544,
      completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalReleaseVerified: true,
      immutableHistoricalEvidencePreserved: true, historicalGatesRewritten: false, officialDeclarationBytesPreserved: true,
      generationOrUploadPerformed: false, userProfileRead: false, securityPolicyChanged: false, ...modelCompatibilityPermissions });
  });
  it("projects only exact fixed Git-before bytes in memory, preserving the checkout and all old proof bytes", () => {
    const current = clone(), sources = { ...current.releaseSnapshot.repairSnapshot.sourceBytes };
    const old = projectModelCompatibilityToVideoReferenceReleaseSnapshot(current);
    expect(verifyVideoReferenceReleaseSnapshot(old)).toMatchObject({ currentSourceFiles: 542, formalReleaseApproved: true });
    expect(sha(JSON.stringify(modelPatchSourceInventory(old.repairSnapshot.sourceBytes)))).toBe(reviewedModelCompatibilityBeforeInventorySha256);
    expect(Object.keys(fixture.files)).toEqual(modelCompatibilityChangedPaths);
    for (const name of modelCompatibilityChangedPaths) {
      const item = fixture.files[name], bytes = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
      expect(bytes.length).toBe(item.size); expect(sha(bytes)).toBe(item.sha256); expect(old.repairSnapshot.sourceBytes[name]).toEqual(bytes);
    }
    for (const name of modelCompatibilityAddedPaths) expect(old.repairSnapshot.sourceBytes).not.toHaveProperty(name);
    for (const [name, bytes] of Object.entries(sources)) expect(current.releaseSnapshot.repairSnapshot.sourceBytes[name]).toBe(bytes);
    expect(old.manifestBytes).toBe(original.releaseSnapshot.manifestBytes);
    expect(old.repairSnapshot.evidenceBytes).toBe(current.releaseSnapshot.repairSnapshot.evidenceBytes);
    expect(() => verifyVideoReferenceReleaseSnapshot(current.releaseSnapshot)).toThrow(/src inventory differs|Source differs/);
  });
  it.each(["changed", "unchanged", "added-helper", "extra", "unknown-extension", "deleted", "renamed", "binary"])("rejects source drift before projecting: %s", mutation => {
    const value = clone(), sources = value.releaseSnapshot.repairSnapshot.sourceBytes;
    const name = mutation === "unchanged" ? "src/main/main.ts" : mutation === "added-helper" ? modelCompatibilityAddedPaths[0] : modelCompatibilityChangedPaths[0];
    if (["changed", "unchanged", "added-helper"].includes(mutation)) sources[name] = changed(sources[name]);
    if (mutation === "extra") sources["src/unreviewed.ts"] = Buffer.from("export {};\n");
    if (mutation === "unknown-extension") sources["src/unreviewed.data"] = Buffer.from("not approved\n");
    if (mutation === "deleted") delete sources[name];
    if (mutation === "renamed") { sources["src/unreviewed.ts"] = sources[name]; delete sources[name]; }
    if (mutation === "binary") { const binary = Object.keys(sources).find(name => name.endsWith(".png"))!; expect(binary).toBeTruthy(); sources[binary] = Buffer.concat([sources[binary], Buffer.from([0])]); }
    expect(() => verifyModelCompatibilityBusinessSnapshot(value)).toThrow(/src inventory differs|Source differs/);
    expect(() => projectModelCompatibilityToVideoReferenceReleaseSnapshot(value)).toThrow();
  });
  it.each(["authorization", "before", "after", "self-consistent-source", "extra-source", "permission", "whitespace"])("rejects unreviewed manifest changes, even a self-consistent forged digest: %s", mutation => {
    const value = clone(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization += " Unrelated expansion.";
    if (mutation === "before") edited.before.commit = "0".repeat(40);
    if (mutation === "after") edited.after.sourceInventorySha256 = "0".repeat(64);
    if (mutation === "self-consistent-source") {
      const name = modelCompatibilityChangedPaths[0]; value.releaseSnapshot.repairSnapshot.sourceBytes[name] = Buffer.from("unreviewed\n");
      edited.after.sourceInventory = modelPatchSourceInventory(value.releaseSnapshot.repairSnapshot.sourceBytes);
      edited.after.sourceInventorySha256 = sha(JSON.stringify(edited.after.sourceInventory)); edited.changed[name].afterSha256 = edited.after.sourceInventory[name];
    }
    if (mutation === "extra-source") edited.added["src/unreviewed.ts"] = { afterSha256: "0".repeat(64) };
    if (mutation === "permission") edited.after.permissions.publicationAuthorized = true;
    value.manifestBytes = mutation === "whitespace" ? changed(original.manifestBytes) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verifyModelCompatibilityBusinessSnapshot(value)).toThrow(/manifest differs from exact reviewed bytes/);
  });
  it.each(["before", "release-manifest", "old-repair-manifest", "old-before", "old-verifier", "hook", "package", "evidence-missing"])("rejects any historical proof or package drift: %s", mutation => {
    const value = clone(), old = value.releaseSnapshot;
    if (mutation === "before") value.beforeBytes = changed(value.beforeBytes);
    if (mutation === "release-manifest") old.manifestBytes = changed(old.manifestBytes);
    if (mutation === "old-repair-manifest") old.repairSnapshot.manifestBytes = changed(old.repairSnapshot.manifestBytes);
    if (mutation === "old-before") old.repairSnapshot.beforeBytes = changed(old.repairSnapshot.beforeBytes);
    if (mutation === "old-verifier") old.repairVerifierBytes = changed(old.repairVerifierBytes);
    if (mutation === "hook") old.routingBytes["scripts/packaging/before-pack.cjs"] = changed(old.routingBytes["scripts/packaging/before-pack.cjs"]);
    if (mutation === "package") old.packageBytes["package-lock.json"] = changed(old.packageBytes["package-lock.json"]);
    if (mutation === "evidence-missing") delete old.repairSnapshot.evidenceBytes[Object.keys(old.repairSnapshot.evidenceBytes)[0]];
    expect(() => verifyModelCompatibilityBusinessSnapshot(value)).toThrow();
    expect(() => projectModelCompatibilityToVideoReferenceReleaseSnapshot(value)).toThrow();
  });
  it.each(modelCompatibilityDeclarationPaths)("pins exact official declaration bytes: %s", name => {
    const value = clone(); value.declarationBytes[name] = changed(value.declarationBytes[name]);
    expect(() => verifyModelCompatibilityBusinessSnapshot(value)).toThrow(/Official declaration differs/);
  });
  it.each(["missing", "extra"])("requires the exact declaration inventory: %s", mutation => {
    const value = clone();
    if (mutation === "missing") delete value.declarationBytes[modelCompatibilityDeclarationPaths[0]];
    else value.declarationBytes["tests/fixtures/unreviewed.json"] = Buffer.from("{}");
    expect(() => verifyModelCompatibilityBusinessSnapshot(value)).toThrow(/Exact official model declaration inventory/);
  });
  it.each(["../package.json", "src/../package.json", "src//main.ts", "src/./main.ts", "src\\..\\package.json", path.resolve(repository, "package.json")])("rejects nonordinary proof paths before filesystem access: %s", name => {
    const read = vi.spyOn(fs, "readFileSync"), stat = vi.spyOn(fs, "lstatSync");
    try {
      expect(() => readModelCompatibilityOrdinary(repository, name)).toThrow(/Ordinary relative proof path required/);
      expect(read).not.toHaveBeenCalled(); expect(stat).not.toHaveBeenCalled();
    } finally { read.mockRestore(); stat.mockRestore(); }
  });
  it("has a pure snapshot verifier and a read-only portable on-disk audit", () => {
    const read = vi.spyOn(fs, "readFileSync");
    try { expect(verifyModelCompatibilityBusinessSnapshot(original).repairOnly).toBe(true); expect(read).not.toHaveBeenCalled(); }
    finally { read.mockRestore(); }
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Model compatibility proof must remain read-only"); }));
    try {
      expect(auditModelCompatibilityBusinessTransition(repository)).toMatchObject({ currentSourceFiles: 544, publicationAuthorized: false });
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
  it("generates only a review proposal from fixed Git-before bytes, without changing pins or proof files", () => {
    const writes = vi.spyOn(fs, "writeFileSync");
    try {
      const proposal = buildModelCompatibilityReview(repository, original.releaseSnapshot), value = JSON.parse(proposal.manifestBytes.toString("utf8"));
      expect(value.before.sourceInventory).toEqual(manifest.before.sourceInventory);
      expect(value.after.sourceInventory).toEqual(manifest.after.sourceInventory);
      expect(proposal.sourceInventorySha256).toBe(manifest.after.sourceInventorySha256);
      expect(value.after.permissions).toEqual(modelCompatibilityPermissions);
      const proposedBefore = JSON.parse(proposal.beforeBytes.toString("utf8"));
      for (const name of modelCompatibilityChangedPaths) expect(proposedBefore.files[name].sha256).toBe(fixture.files[name].sha256);
      expect(writes).not.toHaveBeenCalled();
    } finally { writes.mockRestore(); }
  }, 60_000);
});
