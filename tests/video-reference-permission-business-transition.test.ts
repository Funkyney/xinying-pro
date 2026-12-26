import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditVideoReferencePermissionBusinessTransition, projectVideoReferencePermissionToMaterialDetailSnapshot,
  readVideoReferencePermissionBusinessSnapshot, reviewedVideoReferencePermissionBeforeCommit,
  reviewedVideoReferencePermissionBeforeInventorySha256, reviewedVideoReferencePermissionBeforeSha256,
  reviewedVideoReferencePermissionManifestSha256, verifyVideoReferencePermissionBusinessSnapshot,
  videoReferencePermissionBeforePath, videoReferencePermissionTransitionPath } from "../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { auditMaterialDetailBusinessTransition, verifyMaterialDetailBusinessSnapshot } from "../scripts/qa/material-detail-transition-20261217.mjs";
import { auditCurrentReleasePackageTransition } from "../scripts/qa/release-material-detail-version-transition-20261217.mjs";
import { modelPatchSourceInventory } from "../scripts/qa/model-patch-business-transition.mjs";
import { createReviewedVideoReferencePermissionMirror } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewedVideoReferencePermissionMirror(currentRepository);
const repository = history.root;
afterAll(() => history.cleanup());
const snapshot = readVideoReferencePermissionBusinessSnapshot(repository);
const manifest = JSON.parse(snapshot.manifestBytes.toString("utf8"));
const fixture = JSON.parse(snapshot.beforeBytes.toString("utf8"));
const evidenceNames = Object.keys(snapshot.evidenceBytes);
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const make = () => ({ manifestBytes: snapshot.manifestBytes, beforeBytes: snapshot.beforeBytes,
  sourceBytes: { ...snapshot.sourceBytes } as Record<string, Buffer>, evidenceBytes: { ...snapshot.evidenceBytes } as Record<string, Buffer> });

describe("independent permission repair proof is not installation or publication approval", () => {
  it("does not lend the old repair gate the separately authorized successor's new routing", () => {
    expect(() => auditVideoReferencePermissionBusinessTransition(currentRepository))
      .toThrow(/Historical permission evidence bytes changed: scripts\/packaging\/(?:after|before)-pack\.cjs/);
  });
  it("pins released 1.0.10 and permits only six scoped source changes", () => {
    expect(reviewedVideoReferencePermissionBeforeCommit).toBe("8c2e1bbf2db7e0d2b88a2a93e4aa0fc4cf0c4acf");
    expect(sha(snapshot.manifestBytes)).toBe(reviewedVideoReferencePermissionManifestSha256);
    expect(sha(snapshot.beforeBytes)).toBe(reviewedVideoReferencePermissionBeforeSha256);
    expect(manifest.before).toMatchObject({ version: "1.0.10", sourceFileCount: 542,
      sourceInventorySha256: reviewedVideoReferencePermissionBeforeInventorySha256 });
    expect(Object.keys(manifest.before.sourceInventory)).toHaveLength(542);
    expect(sha(JSON.stringify(manifest.before.sourceInventory))).toBe(reviewedVideoReferencePermissionBeforeInventorySha256);
    expect(Object.keys(manifest.changed)).toEqual(["src/main/ai/full-access.ts", "src/main/ai/generation-plan.ts", "src/main/ai/ipc.ts",
      "src/renderer/AiFullAccessSwitch.tsx", "src/renderer/components/VideoAuthorizationStatus.tsx", "src/shared/ai-access.ts"]);
    expect(manifest.added).toEqual({}); expect(manifest.removed).toEqual([]);
    expect(verifyVideoReferencePermissionBusinessSnapshot(make())).toMatchObject({ beforeVersion: "1.0.10", currentSourceFiles: 542,
      completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalMaterialDetailVerified: true,
      immutableHistoricalEvidencePreserved: true, historicalGatesRewritten: false, unchangedBusinessClaim: false,
      sourceRepairApproved: true, repairOnly: true, packageBytesRead: false, artifactBaselinesRead: false,
      userProfileRead: false, generationOrUploadPerformed: false, historicalPermissionGrantsUpgraded: false,
      publicationPermissionInherited: false, installationOrPublicationApproved: false,
      localReplacementAuthorized: false, publicationAuthorized: false });
    expect(manifest.authorization).toContain("does not inherit the historical 1.0.10 publication permission");
  });

  it("checks all current source before an exact in-memory Git inverse and leaves old gates strict", () => {
    const value = make(), before = { ...value.sourceBytes };
    const historical = projectVideoReferencePermissionToMaterialDetailSnapshot(value);
    expect(sha(JSON.stringify(modelPatchSourceInventory(historical.sourceBytes)))).toBe(reviewedVideoReferencePermissionBeforeInventorySha256);
    expect(verifyMaterialDetailBusinessSnapshot(historical)).toMatchObject({ currentSourceFiles: 542,
      completeSourceInventoryVerified: true, installationOrPublicationApproved: false });
    expect(Object.keys(fixture.files)).toEqual(Object.keys(manifest.changed));
    expect(fixture.commit).toBe(reviewedVideoReferencePermissionBeforeCommit);
    for (const [name, item] of Object.entries(fixture.files) as [string, any][]) {
      const bytes = gunzipSync(Buffer.from(item.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
      expect(bytes.length).toBe(item.size); expect(sha(bytes)).toBe(item.sha256);
      expect(historical.sourceBytes[name]).toEqual(bytes);
      expect(historical.sourceBytes[name]).not.toEqual(snapshot.sourceBytes[name]);
    }
    for (const [name, bytes] of Object.entries(before)) expect(value.sourceBytes[name]).toBe(bytes);
    expect(() => verifyMaterialDetailBusinessSnapshot({ ...historical, sourceBytes: snapshot.sourceBytes }))
      .toThrow(/Source differs from the exact authorized material-detail repair/);
    expect(() => auditMaterialDetailBusinessTransition(repository)).toThrow(/Source differs from the exact authorized material-detail repair/);
    expect(() => auditCurrentReleasePackageTransition(repository)).toThrow(/Source differs from the exact authorized material-detail repair/);
  });

  it.each(["unchanged", "changed", "binary", "extra", "unknown-extension", "missing", "missing-changed", "renamed"])("rejects complete-source drift before projecting: %s", mutation => {
    const value = make();
    if (mutation === "unchanged") value.sourceBytes["src/main/main.ts"] = Buffer.concat([value.sourceBytes["src/main/main.ts"], Buffer.from("\n ")]);
    if (mutation === "changed") value.sourceBytes["src/main/ai/ipc.ts"] = Buffer.concat([value.sourceBytes["src/main/ai/ipc.ts"], Buffer.from("\n ")]);
    if (mutation === "binary") { const name = Object.keys(value.sourceBytes).find(name => name.endsWith(".png"))!; expect(name).toBeTruthy(); value.sourceBytes[name] = Buffer.concat([value.sourceBytes[name], Buffer.from([0])]); }
    if (mutation === "extra") value.sourceBytes["src/main/unreviewed.ts"] = Buffer.from("not authorized\n");
    if (mutation === "unknown-extension") value.sourceBytes["src/main/unreviewed.data"] = Buffer.from("not authorized\n");
    if (mutation === "missing") delete value.sourceBytes["src/main/main.ts"];
    if (mutation === "missing-changed") delete value.sourceBytes["src/main/ai/full-access.ts"];
    if (mutation === "renamed") { value.sourceBytes["src/main/ai/renamed.ts"] = value.sourceBytes["src/main/ai/full-access.ts"]; delete value.sourceBytes["src/main/ai/full-access.ts"]; }
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(value)).toThrow(/Complete video-reference permission src inventory differs|Source differs from the exact authorized video-reference permission repair/);
    expect(() => projectVideoReferencePermissionToMaterialDetailSnapshot(value)).toThrow();
  });

  it.each(["authorization", "before-commit", "before-hash", "after-hash", "new-source", "deletion", "publication", "replacement", "old-grants", "evidence", "whitespace"])("rejects manifest drift, including a self-consistent forged hash: %s", mutation => {
    const value = make(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization += " Allow unrelated actions.";
    if (mutation === "before-commit") edited.before.commit = "0".repeat(40);
    if (mutation === "before-hash") edited.changed["src/main/ai/full-access.ts"].beforeSha256 = "0".repeat(64);
    if (mutation === "after-hash") { value.sourceBytes["src/main/ai/full-access.ts"] = Buffer.from("unreviewed change\n"); edited.changed["src/main/ai/full-access.ts"].afterSha256 = sha(value.sourceBytes["src/main/ai/full-access.ts"]); }
    if (mutation === "new-source") edited.added["src/main/unrelated.ts"] = { afterSha256: "0".repeat(64) };
    if (mutation === "deletion") edited.removed.push("src/main/main.ts");
    if (mutation === "publication") edited.after.permissions.publicationAuthorized = true;
    if (mutation === "replacement") edited.boundaries.localReplacementAuthorized = true;
    if (mutation === "old-grants") edited.boundaries.historicalPermissionGrantsUpgradedByVerifier = true;
    if (mutation === "evidence") delete edited.preservedEvidence[Object.keys(edited.preservedEvidence)[0]];
    value.manifestBytes = mutation === "whitespace" ? Buffer.concat([value.manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(value)).toThrow(/Video-reference permission manifest differs from the exact reviewed bytes/);
  });

  it.each(evidenceNames)("rejects immutable historical evidence changes: %s", name => {
    const value = make(); value.evidenceBytes[name] = Buffer.concat([value.evidenceBytes[name], Buffer.from("\n")]);
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(value)).toThrow(/Historical permission evidence bytes changed/);
  });

  it("rejects changed fixed Git bytes and missing or additional evidence", () => {
    const before = make(); before.beforeBytes = Buffer.concat([before.beforeBytes, Buffer.from("\n")]);
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(before)).toThrow(/Fixed 1.0.10 video-reference permission source fixture bytes changed/);
    const missing = make(); delete missing.evidenceBytes[evidenceNames[0]];
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(missing)).toThrow(/Exact video-reference permission historical evidence inventory required/);
    const extra = make(); extra.evidenceBytes["tests/fixtures/unreviewed.json"] = Buffer.from("{}");
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(extra)).toThrow(/Exact video-reference permission historical evidence inventory required/);
  });

  it("normalizes only existing CRLF source pairs, never evidence or fixed fixture bytes", () => {
    const value = make(), name = "src/main/ai/full-access.ts";
    value.sourceBytes[name] = Buffer.from(value.sourceBytes[name].toString("utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
    expect(verifyVideoReferencePermissionBusinessSnapshot(value).completeSourceInventoryVerified).toBe(true);
    const raw = make(); raw.beforeBytes = Buffer.from(raw.beforeBytes.toString("utf8").replace(/\n/g, "\r\n"));
    expect(() => verifyVideoReferencePermissionBusinessSnapshot(raw)).toThrow(/Fixed 1.0.10 video-reference permission source fixture bytes changed/);
  });

  it("reads only current source and fixed evidence, with no packages, user data or writes", () => {
    const allowed = new Set([videoReferencePermissionTransitionPath, videoReferencePermissionBeforePath, ...evidenceNames, ...Object.keys(snapshot.sourceBytes)]);
    const originalRead = fs.readFileSync;
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(((file: any, options: any) => {
      const name = path.relative(repository, String(file)).split(path.sep).join("/");
      expect(allowed.has(name), `Unexpected source-only proof read: ${name}`).toBe(true); return originalRead(file, options);
    }) as typeof fs.readFileSync);
    const writes = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Source repair audit must remain read-only"); }));
    try {
      expect(auditVideoReferencePermissionBusinessTransition(repository).repairOnly).toBe(true);
      expect(read).toHaveBeenCalledTimes(2 + evidenceNames.length + 542);
      for (const write of writes) expect(write).not.toHaveBeenCalled();
    } finally { read.mockRestore(); for (const write of writes) write.mockRestore(); }
  });
});

describe("portable video-reference permission source proof", () => {
  const temporaryParent = fs.realpathSync(os.tmpdir());
  let temporaryRoot: string;
  beforeAll(() => {
    temporaryRoot = fs.mkdtempSync(path.join(temporaryParent, "xinying-video-permission-source-audit-"));
    const files = { [videoReferencePermissionTransitionPath]: snapshot.manifestBytes,
      [videoReferencePermissionBeforePath]: snapshot.beforeBytes, ...snapshot.sourceBytes, ...snapshot.evidenceBytes };
    for (const [name, bytes] of Object.entries(files)) { const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array); }
  }, 30_000);
  afterAll(() => {
    if (!temporaryRoot) return;
    if (path.dirname(temporaryRoot) !== temporaryParent || !path.basename(temporaryRoot).startsWith("xinying-video-permission-source-audit-")) throw Error("Unexpected permission source audit cleanup target");
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });
  it("checks all 542 current sources without Git, package metadata, artifacts or user data", () => {
    for (const absent of [".git", "artifacts", "package.json", "package-lock.json", "AppData", "config", "node_modules"])
      expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditVideoReferencePermissionBusinessTransition(temporaryRoot)).toMatchObject({ currentSourceFiles: 542,
      historicalMaterialDetailVerified: true, installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
  });
  it("rejects an unlisted source and a missing fixed source in a portable tree", () => {
    const extra = path.join(temporaryRoot, "src/unreviewed.ts"), fixed = path.join(temporaryRoot, "src/main/ai/full-access.ts");
    try {
      fs.writeFileSync(extra, "not authorized\n"); expect(() => auditVideoReferencePermissionBusinessTransition(temporaryRoot)).toThrow(/Complete video-reference permission src inventory differs/);
      fs.unlinkSync(extra); fs.unlinkSync(fixed); expect(() => auditVideoReferencePermissionBusinessTransition(temporaryRoot)).toThrow(/Complete video-reference permission src inventory differs/);
    } finally { if (fs.existsSync(extra)) fs.unlinkSync(extra); fs.writeFileSync(fixed, snapshot.sourceBytes["src/main/ai/full-access.ts"]); }
  });
  it("rejects source links instead of following them beyond the proof boundary", () => {
    const link = path.join(temporaryRoot, "src/linked-permission-source");
    try { fs.symlinkSync(path.join(temporaryRoot, "src/shared"), link, "junction"); expect(() => auditVideoReferencePermissionBusinessTransition(temporaryRoot)).toThrow(/rejects links or nonordinary targets/); }
    finally { if (fs.existsSync(link)) fs.unlinkSync(link); }
  });
});
