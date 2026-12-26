import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditMaterialDetailBusinessTransition, materialDetailBeforePath, materialDetailTransitionPath,
  projectMaterialDetailToProjectEntrySnapshot, readMaterialDetailBusinessSnapshot, reviewedMaterialDetailBeforeCommit,
  reviewedMaterialDetailBeforeInventorySha256, reviewedMaterialDetailBeforeSha256, reviewedMaterialDetailManifestSha256,
  verifyMaterialDetailBusinessSnapshot } from "../scripts/qa/material-detail-transition-20261217.mjs";
import { modelPatchSourceInventory } from "../scripts/qa/model-patch-business-transition.mjs";
import { auditProjectEntryWorkspaceBusinessTransition, verifyProjectEntryWorkspaceBusinessSnapshot } from "../scripts/qa/project-entry-workspace-transition-20261216.mjs";
import { auditCurrentReleasePackageTransition } from "../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { verifyVideoReferencePermissionBusinessSnapshot } from "../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { createReviewedMaterialDetailMirror, readReviewedVideoReferencePermissionSnapshot } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewedMaterialDetailMirror(currentRepository);
const repository = history.root;
afterAll(() => history.cleanup());
const snapshot = readMaterialDetailBusinessSnapshot(repository);
const manifest = JSON.parse(snapshot.manifestBytes.toString("utf8")), fixture = JSON.parse(snapshot.beforeBytes.toString("utf8"));
const evidenceNames = Object.keys(snapshot.evidenceBytes);
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const make = () => ({ manifestBytes: snapshot.manifestBytes, beforeBytes: snapshot.beforeBytes,
  sourceBytes: { ...snapshot.sourceBytes } as Record<string, Buffer>, evidenceBytes: { ...snapshot.evidenceBytes } as Record<string, Buffer> });
// Preparing the fully verified successor is shared fixture work. Keep the
// historical gate assertion (including its separate live-disk rejection) timed.
let successorSnapshot: ReturnType<typeof readReviewedVideoReferencePermissionSnapshot>;
// The complete pinned successor-to-history chain is bounded shared setup,
// not a relaxation of the historical assertions or native process budgets.
beforeAll(() => { successorSnapshot = readReviewedVideoReferencePermissionSnapshot(currentRepository); }, 30_000);

describe("independent historical material-detail repair source proof, not successor publication approval", () => {
  it("does not accept the model-compatibility successor as the frozen material-detail source", () => {
    expect(verifyVideoReferencePermissionBusinessSnapshot(successorSnapshot)).toMatchObject({ repairOnly: true,
      installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
    expect(() => auditMaterialDetailBusinessTransition(currentRepository)).toThrow(/Complete material-detail src inventory differs/);
  });
  it("pins released 1.0.9 and allows precisely five authorized source changes with no added or removed production files", () => {
    expect(reviewedMaterialDetailBeforeCommit).toBe("9182ddcef8dc7c5d1733cdc27edc62bae9397a74");
    expect(sha(snapshot.manifestBytes)).toBe(reviewedMaterialDetailManifestSha256);
    expect(sha(snapshot.beforeBytes)).toBe(reviewedMaterialDetailBeforeSha256);
    expect(manifest.before).toMatchObject({ version: "1.0.9", sourceFileCount: 542,
      sourceInventorySha256: reviewedMaterialDetailBeforeInventorySha256 });
    expect(Object.keys(manifest.before.sourceInventory)).toHaveLength(542);
    expect(sha(JSON.stringify(manifest.before.sourceInventory))).toBe(reviewedMaterialDetailBeforeInventorySha256);
    expect(Object.keys(manifest.changed)).toEqual(["src/main/official-mcp/native-material-constraints.ts", "src/main/official-mcp/request-contract.ts",
      "src/main/official-mcp/service.ts", "src/main/official-mcp/uploaded-material.ts", "src/renderer/AiChatGeneration.tsx"]);
    expect(manifest.added).toEqual({}); expect(manifest.removed).toEqual([]);
    expect(verifyMaterialDetailBusinessSnapshot(make())).toMatchObject({ beforeVersion: "1.0.9", beforeSourceFiles: 542, currentSourceFiles: 542,
      completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalProjectEntryVerified: true,
      immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true, historicalGatesRewritten: false,
      unchangedBusinessClaim: false, sourceRepairApproved: true, repairOnly: true, packageBytesRead: false, artifactBaselinesRead: false,
      userProfileRead: false, generationOrUploadPerformed: false, publicationPermissionInherited: false,
      installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
    expect(manifest.authorization).toContain("does not inherit the historical 1.0.9 publication permission");
  });

  it("validates all current bytes before projecting fixed Git source only in memory, leaving the old strict proof unchanged", () => {
    const value = make(), before = { ...value.sourceBytes }, historical = projectMaterialDetailToProjectEntrySnapshot(value);
    expect(sha(JSON.stringify(modelPatchSourceInventory(historical.sourceBytes)))).toBe(reviewedMaterialDetailBeforeInventorySha256);
    expect(verifyProjectEntryWorkspaceBusinessSnapshot(historical)).toMatchObject({ currentSourceFiles: 542,
      completeSourceInventoryVerified: true, installationOrPublicationApproved: false });
    expect(Object.keys(fixture.files)).toEqual(Object.keys(manifest.changed));
    expect(fixture.commit).toBe(reviewedMaterialDetailBeforeCommit);
    for (const [name, item] of Object.entries(fixture.files) as [string, any][]) {
      const bytes = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
      expect(bytes.length).toBe(item.size); expect(sha(bytes)).toBe(item.sha256); expect(historical.sourceBytes[name]).toEqual(bytes);
      expect(historical.sourceBytes[name]).not.toEqual(snapshot.sourceBytes[name]);
    }
    for (const [name, bytes] of Object.entries(before)) expect(value.sourceBytes[name]).toBe(bytes);
    expect(() => verifyProjectEntryWorkspaceBusinessSnapshot({ ...historical, sourceBytes: snapshot.sourceBytes }))
      .toThrow(/Source differs from the exact authorized project-entry repair/);
    expect(() => auditProjectEntryWorkspaceBusinessTransition(repository)).toThrow(/Source differs from the exact authorized project-entry repair/);
    expect(() => auditCurrentReleasePackageTransition(repository)).toThrow(/Source differs from the exact authorized project-entry repair/);
  });

  it.each(["unchanged", "changed", "binary", "extra", "unknown-extension", "missing", "missing-changed", "renamed"])("rejects unapproved complete-source drift before an inverse: %s", mutation => {
    const value = make();
    if (mutation === "unchanged") value.sourceBytes["src/main/main.ts"] = Buffer.concat([value.sourceBytes["src/main/main.ts"], Buffer.from("\n ")]);
    if (mutation === "changed") value.sourceBytes["src/main/official-mcp/service.ts"] = Buffer.concat([value.sourceBytes["src/main/official-mcp/service.ts"], Buffer.from("\n ")]);
    if (mutation === "binary") { const name = Object.keys(value.sourceBytes).find(name => name.endsWith(".png"))!; expect(name).toBeTruthy(); value.sourceBytes[name] = Buffer.concat([value.sourceBytes[name], Buffer.from([0])]); }
    if (mutation === "extra") value.sourceBytes["src/main/unreviewed.ts"] = Buffer.from("not authorized\n");
    if (mutation === "unknown-extension") value.sourceBytes["src/main/unreviewed.data"] = Buffer.from("not authorized\n");
    if (mutation === "missing") delete value.sourceBytes["src/main/main.ts"];
    if (mutation === "missing-changed") delete value.sourceBytes["src/main/official-mcp/uploaded-material.ts"];
    if (mutation === "renamed") { value.sourceBytes["src/main/official-mcp/renamed.ts"] = value.sourceBytes["src/main/official-mcp/uploaded-material.ts"]; delete value.sourceBytes["src/main/official-mcp/uploaded-material.ts"]; }
    expect(() => verifyMaterialDetailBusinessSnapshot(value)).toThrow(/Complete material-detail src inventory differs|Source differs from the exact authorized material-detail repair/);
    expect(() => projectMaterialDetailToProjectEntrySnapshot(value)).toThrow();
  });

  it.each(["authorization", "before-commit", "before-hash", "after-hash", "new-source", "deletion", "publication", "replacement", "evidence", "whitespace"])("rejects manifest edits, even when their source hashes are self-consistent: %s", mutation => {
    const value = make(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization += " Allow unrelated actions.";
    if (mutation === "before-commit") edited.before.commit = "0".repeat(40);
    if (mutation === "before-hash") edited.changed["src/main/official-mcp/service.ts"].beforeSha256 = "0".repeat(64);
    if (mutation === "after-hash") { value.sourceBytes["src/main/official-mcp/service.ts"] = Buffer.from("unreviewed change\n"); edited.changed["src/main/official-mcp/service.ts"].afterSha256 = sha(value.sourceBytes["src/main/official-mcp/service.ts"]); }
    if (mutation === "new-source") edited.added["src/main/unrelated.ts"] = { afterSha256: "0".repeat(64) };
    if (mutation === "deletion") edited.removed.push("src/main/main.ts");
    if (mutation === "publication") edited.after.permissions.publicationAuthorized = true;
    if (mutation === "replacement") edited.boundaries.localReplacementAuthorized = true;
    if (mutation === "evidence") delete edited.preservedEvidence[Object.keys(edited.preservedEvidence)[0]];
    value.manifestBytes = mutation === "whitespace" ? Buffer.concat([value.manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verifyMaterialDetailBusinessSnapshot(value)).toThrow(/Material-detail manifest differs from the exact reviewed bytes/);
  });

  it.each(evidenceNames)("rejects immutable historical or official evidence drift: %s", name => {
    const value = make(); value.evidenceBytes[name] = Buffer.concat([value.evidenceBytes[name], Buffer.from("\n")]);
    expect(() => verifyMaterialDetailBusinessSnapshot(value)).toThrow(/Historical or official evidence bytes changed/);
  });

  it("rejects changed fixed Git bytes and missing or extra evidence", () => {
    const before = make(); before.beforeBytes = Buffer.concat([before.beforeBytes, Buffer.from("\n")]);
    expect(() => verifyMaterialDetailBusinessSnapshot(before)).toThrow(/Fixed 1.0.9 material-detail source fixture bytes changed/);
    const missing = make(); delete missing.evidenceBytes[evidenceNames[0]];
    expect(() => verifyMaterialDetailBusinessSnapshot(missing)).toThrow(/Exact material-detail historical and official evidence inventory required/);
    const extra = make(); extra.evidenceBytes["tests/fixtures/unreviewed.json"] = Buffer.from("{}");
    expect(() => verifyMaterialDetailBusinessSnapshot(extra)).toThrow(/Exact material-detail historical and official evidence inventory required/);
  });

  it("normalizes only the existing permitted CRLF source pairs, never evidence", () => {
    const value = make(), name = "src/main/official-mcp/service.ts";
    value.sourceBytes[name] = Buffer.from(value.sourceBytes[name].toString("utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
    expect(verifyMaterialDetailBusinessSnapshot(value).completeSourceInventoryVerified).toBe(true);
    const raw = make(); raw.beforeBytes = Buffer.from(raw.beforeBytes.toString("utf8").replace(/\n/g, "\r\n"));
    expect(() => verifyMaterialDetailBusinessSnapshot(raw)).toThrow(/Fixed 1.0.9 material-detail source fixture bytes changed/);
  });

  it("reads only fixed evidence and all current src without package, profile, artifact reads or writes", () => {
    const allowed = new Set([materialDetailTransitionPath, materialDetailBeforePath, ...evidenceNames, ...Object.keys(snapshot.sourceBytes)]);
    const originalRead = fs.readFileSync;
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(((file: any, options: any) => {
      const name = path.relative(repository, String(file)).split(path.sep).join("/");
      expect(allowed.has(name), `Unexpected source-only proof read: ${name}`).toBe(true); return originalRead(file, options);
    }) as typeof fs.readFileSync);
    const writes = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Source audit must remain read-only"); }));
    try {
      expect(auditMaterialDetailBusinessTransition(repository).repairOnly).toBe(true);
      expect(read).toHaveBeenCalledTimes(2 + evidenceNames.length + 542);
      for (const write of writes) expect(write).not.toHaveBeenCalled();
    } finally { read.mockRestore(); for (const write of writes) write.mockRestore(); }
  });
});

describe("portable material-detail source proof without Git, package metadata or user data", () => {
  let temporaryRoot: string;
  beforeAll(() => {
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-material-detail-source-audit-"));
    const files = { [materialDetailTransitionPath]: snapshot.manifestBytes, [materialDetailBeforePath]: snapshot.beforeBytes, ...snapshot.sourceBytes, ...snapshot.evidenceBytes };
    for (const [name, bytes] of Object.entries(files)) { const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array); }
  }, 30_000);
  afterAll(() => {
    if (!temporaryRoot) return;
    if (path.dirname(temporaryRoot) !== os.tmpdir() || !path.basename(temporaryRoot).startsWith("xinying-material-detail-source-audit-")) throw Error("Unexpected source audit cleanup target");
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });
  it("verifies all 542 sources and the whole fixed chain with no publication rights", () => {
    for (const absent of [".git", "artifacts", "package.json", "package-lock.json", "AppData", "config", "node_modules"]) expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditMaterialDetailBusinessTransition(temporaryRoot)).toMatchObject({ currentSourceFiles: 542,
      historicalProjectEntryVerified: true, installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
  });
  it("rejects an unlisted source and a missing fixed source in a portable tree", () => {
    const extra = path.join(temporaryRoot, "src/unreviewed.ts"), fixed = path.join(temporaryRoot, "src/main/official-mcp/uploaded-material.ts");
    try {
      fs.writeFileSync(extra, "not authorized\n"); expect(() => auditMaterialDetailBusinessTransition(temporaryRoot)).toThrow(/Complete material-detail src inventory differs/);
      fs.unlinkSync(extra); fs.unlinkSync(fixed); expect(() => auditMaterialDetailBusinessTransition(temporaryRoot)).toThrow(/Complete material-detail src inventory differs/);
    } finally { if (fs.existsSync(extra)) fs.unlinkSync(extra); fs.writeFileSync(fixed, snapshot.sourceBytes["src/main/official-mcp/uploaded-material.ts"]); }
  });
  it("rejects source links rather than following them outside the proof boundary", () => {
    const link = path.join(temporaryRoot, "src/linked-detail-source");
    try { fs.symlinkSync(path.join(temporaryRoot, "src/shared"), link, "junction"); expect(() => auditMaterialDetailBusinessTransition(temporaryRoot)).toThrow(/rejects links or nonordinary targets/); }
    finally { if (fs.existsSync(link)) fs.unlinkSync(link); }
  });
});
