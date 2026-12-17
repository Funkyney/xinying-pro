import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditProjectEntryWorkspaceBusinessTransition, projectEntryWorkspaceBeforePath, projectEntryWorkspaceTransitionPath,
  projectProjectEntryWorkspaceToMaterialSnapshot, projectProjectEntryWorkspaceToReleasedSource, readProjectEntryWorkspaceBusinessSnapshot,
  reviewedProjectEntryWorkspaceBeforeCommit, reviewedProjectEntryWorkspaceBeforeInventorySha256, reviewedProjectEntryWorkspaceBeforeSha256,
  reviewedProjectEntryWorkspaceManifestSha256, verifyProjectEntryWorkspaceBusinessSnapshot } from "../scripts/qa/project-entry-workspace-transition-20261216.mjs";
import { modelPatchSourceInventory } from "../scripts/qa/model-patch-business-transition.mjs";
import { materialLibraryBeforePath, materialLibraryTransitionPath, verifyMaterialLibraryBusinessSnapshot } from "../scripts/qa/material-library-transition-20261216.mjs";
import { createReviewedProjectEntryMirror } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewedProjectEntryMirror(currentRepository);
const repository = history.root;
afterAll(() => history.cleanup());
const snapshot = readProjectEntryWorkspaceBusinessSnapshot(repository);
const manifest = JSON.parse(snapshot.manifestBytes.toString("utf8"));
const fixture = JSON.parse(snapshot.beforeBytes.toString("utf8"));
const evidenceNames = Object.keys(snapshot.evidenceBytes);
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const make = () => ({ manifestBytes: snapshot.manifestBytes, beforeBytes: snapshot.beforeBytes,
  sourceBytes: { ...snapshot.sourceBytes } as Record<string, Buffer>, evidenceBytes: { ...snapshot.evidenceBytes } as Record<string, Buffer> });
const verify = (value = make()) => verifyProjectEntryWorkspaceBusinessSnapshot(value);

describe("independent project-entry and colleague workspace-upgrade source repair proof", () => {
  it("still refuses to treat the new material-detail repair as the exact old source", () => {
    expect(() => auditProjectEntryWorkspaceBusinessTransition(currentRepository)).toThrow(/Source differs from the exact authorized project-entry repair/);
  });
  it("pins the released 1.0.8 source and exactly nine changed plus two added files", () => {
    expect(reviewedProjectEntryWorkspaceBeforeCommit).toBe("fb8d5001af209d894f69d8b1ca9c0f02fb54a9ae");
    expect(sha(snapshot.manifestBytes)).toBe(reviewedProjectEntryWorkspaceManifestSha256);
    expect(sha(snapshot.beforeBytes)).toBe(reviewedProjectEntryWorkspaceBeforeSha256);
    expect(manifest.before).toMatchObject({ commit: reviewedProjectEntryWorkspaceBeforeCommit, version: "1.0.8", sourceFileCount: 540,
      sourceInventorySha256: reviewedProjectEntryWorkspaceBeforeInventorySha256 });
    expect(Object.keys(manifest.before.sourceInventory)).toHaveLength(540);
    expect(sha(JSON.stringify(manifest.before.sourceInventory))).toBe(reviewedProjectEntryWorkspaceBeforeInventorySha256);
    expect(Object.keys(manifest.changed)).toEqual(["src/core/service.ts", "src/main/ai/generation-target.ts", "src/main/main.ts",
      "src/main/official-mcp/project-directory.ts", "src/main/official-mcp/service.ts", "src/renderer/App.tsx",
      "src/renderer/components/ProjectTargetPicker.tsx", "src/shared/contracts.ts", "src/shared/platform-workspace-groups.ts"]);
    expect(Object.keys(manifest.added)).toEqual(["src/renderer/workspace-selection.ts", "src/shared/platform-project-groups.ts"]);
    expect(manifest.removed).toEqual([]);
    expect(verify()).toMatchObject({ beforeVersion: "1.0.8", sourceStagePackageVersion: "1.0.8", beforeSourceFiles: 540, currentSourceFiles: 542,
      completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalMaterialLibraryVerified: true,
      immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true, historicalGatesRewritten: false,
      unchangedBusinessClaim: false, sourceRepairApproved: true, repairOnly: true, packageBytesRead: false, artifactBaselinesRead: false,
      userProfileRead: false, generationOrUploadPerformed: false, publicationPermissionInherited: false, installationOrPublicationApproved: false });
    expect(manifest.after.installationOrPublicationApproved).toBe(false);
    expect(manifest.authorization).toContain("publication and version 1.0.9 approval are separate");
  });

  it("validates all 542 current sources before an exact memory-only projection to the original material proof", () => {
    const value = make(), before = { ...value.sourceBytes }, projected = projectProjectEntryWorkspaceToReleasedSource(value);
    expect(Object.keys(projected.sourceBytes)).toHaveLength(540);
    expect(sha(JSON.stringify(modelPatchSourceInventory(projected.sourceBytes)))).toBe(reviewedProjectEntryWorkspaceBeforeInventorySha256);
    expect(Object.keys(fixture.files)).toEqual(Object.keys(manifest.changed));
    expect(fixture.commit).toBe(reviewedProjectEntryWorkspaceBeforeCommit);
    for (const [name, entry] of Object.entries(fixture.files) as [string, any][]) {
      const released = gunzipSync(Buffer.from(entry.bytes, "base64"), { maxOutputLength: 4 * 1024 * 1024 });
      expect(sha(released)).toBe(entry.sha256); expect(Buffer.from(projected.sourceBytes[name]).equals(released)).toBe(true);
    }
    for (const name of Object.keys(manifest.added)) expect(projected.sourceBytes).not.toHaveProperty(name);
    expect(Object.keys(value.sourceBytes)).toEqual(Object.keys(before));
    for (const [name, bytes] of Object.entries(before)) expect(value.sourceBytes[name]).toBe(bytes);
    const material = projectProjectEntryWorkspaceToMaterialSnapshot(value);
    expect(material.manifestBytes).toBe(snapshot.evidenceBytes[materialLibraryTransitionPath]);
    expect(material.beforeBytes).toBe(snapshot.evidenceBytes[materialLibraryBeforePath]);
    expect(verifyMaterialLibraryBusinessSnapshot(material)).toMatchObject({ currentSourceFiles: 540, historicalModelPatchVerified: true,
      completeSourceInventoryVerified: true, historicalGatesRewritten: false, installationOrPublicationApproved: false });
    expect(() => verifyMaterialLibraryBusinessSnapshot({ ...material, sourceBytes: snapshot.sourceBytes }))
      .toThrow(/Complete material-library src inventory differs/);
  });

  it("preserves the complete old material source, model, official declaration and release-evidence bytes", () => {
    expect(evidenceNames).toHaveLength(26);
    const material = JSON.parse(snapshot.evidenceBytes[materialLibraryTransitionPath].toString("utf8"));
    for (const [name, digest] of Object.entries({ ...material.preservedEvidence, ...material.officialDeclarations }))
      expect(manifest.preservedEvidence[name]).toBe(digest);
    expect(manifest.preservedEvidence[materialLibraryBeforePath]).toBe(material.before.fixtureSha256);
    expect(manifest.preservedEvidence).toHaveProperty("scripts/qa/release-library-version-transition-20261216.mjs");
    expect(manifest.preservedEvidence).toHaveProperty("scripts/qa/release-library-version-transition-20261216.json");
    expect(material.after.releaseApproved).toBe(false);
  });

  it.each(["unchanged", "changed", "new-helper", "binary", "extra", "unknown-extension", "missing-old", "missing-new", "renamed"])("rejects unapproved full-source drift before any inverse: %s", mutation => {
    const value = make();
    if (mutation === "unchanged") value.sourceBytes["src/main/official-mcp/material-library.ts"] = Buffer.concat([value.sourceBytes["src/main/official-mcp/material-library.ts"], Buffer.from("\n ")]);
    if (mutation === "changed") value.sourceBytes["src/main/official-mcp/service.ts"] = Buffer.concat([value.sourceBytes["src/main/official-mcp/service.ts"], Buffer.from("\n ")]);
    if (mutation === "new-helper") value.sourceBytes["src/shared/platform-project-groups.ts"] = Buffer.from("unreviewed alias grouping\n");
    if (mutation === "binary") {
      const name = Object.keys(value.sourceBytes).find(name => name.endsWith(".png"))!;
      expect(name).toBeTruthy(); value.sourceBytes[name] = Buffer.concat([value.sourceBytes[name], Buffer.from([0])]);
    }
    if (mutation === "extra") value.sourceBytes["src/main/unreviewed-entry.ts"] = Buffer.from("not authorized\n");
    if (mutation === "unknown-extension") value.sourceBytes["src/main/unreviewed.data"] = Buffer.from("not authorized\n");
    if (mutation === "missing-old") delete value.sourceBytes["src/main/main.ts"];
    if (mutation === "missing-new") delete value.sourceBytes["src/shared/platform-project-groups.ts"];
    if (mutation === "renamed") {
      value.sourceBytes["src/shared/renamed-groups.ts"] = value.sourceBytes["src/shared/platform-project-groups.ts"];
      delete value.sourceBytes["src/shared/platform-project-groups.ts"];
    }
    expect(() => verify(value)).toThrow(/Complete project-entry src inventory differs|Source differs from the exact authorized project-entry repair/);
    expect(() => projectProjectEntryWorkspaceToReleasedSource(value)).toThrow();
    expect(() => projectProjectEntryWorkspaceToMaterialSnapshot(value)).toThrow();
  });

  it.each(["authorization", "before-commit", "before-hash", "after-hash", "add-helper", "remove-file", "publication", "upload", "evidence", "whitespace"])("rejects even self-consistent manifest edits: %s", mutation => {
    const value = make(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization += " Allow unrelated changes.";
    if (mutation === "before-commit") edited.before.commit = "0".repeat(40);
    if (mutation === "before-hash") edited.changed["src/main/official-mcp/service.ts"].beforeSha256 = "0".repeat(64);
    if (mutation === "after-hash") {
      value.sourceBytes["src/main/official-mcp/service.ts"] = Buffer.from("unreviewed service\n");
      edited.changed["src/main/official-mcp/service.ts"].afterSha256 = sha(value.sourceBytes["src/main/official-mcp/service.ts"]);
    }
    if (mutation === "add-helper") edited.added["src/main/unrelated.ts"] = { afterSha256: "0".repeat(64), category: "project-alias-preservation", reason: "Merely adding this unrelated name must not authorize new business behavior." };
    if (mutation === "remove-file") edited.removed.push("src/main/main.ts");
    if (mutation === "publication") edited.after.installationOrPublicationApproved = true;
    if (mutation === "upload") edited.boundaries.generationOrUploadPerformed = true;
    if (mutation === "evidence") delete edited.preservedEvidence[materialLibraryTransitionPath];
    value.manifestBytes = mutation === "whitespace" ? Buffer.concat([value.manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verify(value)).toThrow(/manifest differs from the exact reviewed bytes/);
  });

  it.each(evidenceNames)("rejects exact historical source, release or official evidence drift: %s", name => {
    const value = make(); value.evidenceBytes[name] = Buffer.concat([value.evidenceBytes[name], Buffer.from("\n")]);
    expect(() => verify(value)).toThrow(/Historical evidence bytes changed/);
  });

  it("refuses a changed fixed 1.0.8 fixture and missing or extra historical evidence", () => {
    const changed = make(); changed.beforeBytes = Buffer.concat([changed.beforeBytes, Buffer.from("\n")]);
    expect(() => verify(changed)).toThrow(/Fixed 1.0.8 source fixture bytes changed/);
    const missing = make(); delete missing.evidenceBytes[evidenceNames[0]];
    expect(() => verify(missing)).toThrow(/Exact project-entry historical evidence inventory required/);
    const extra = make(); extra.evidenceBytes["tests/fixtures/unreviewed.json"] = Buffer.from("{}");
    expect(() => verify(extra)).toThrow(/Exact project-entry historical evidence inventory required/);
  });

  it("normalizes only existing source CRLF pairs, never fixed evidence bytes", () => {
    const value = make(), name = "src/main/official-mcp/service.ts";
    value.sourceBytes[name] = Buffer.from(value.sourceBytes[name].toString("utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
    expect(verify(value).completeSourceInventoryVerified).toBe(true);
    const raw = make(); raw.beforeBytes = Buffer.from(raw.beforeBytes.toString("utf8").replace(/\n/g, "\r\n"));
    expect(() => verify(raw)).toThrow(/Fixed 1.0.8 source fixture bytes changed/);
  });

  it("reads only fixed evidence and current src, performs no writes and never restores files on disk", () => {
    const allowed = new Set([projectEntryWorkspaceTransitionPath, projectEntryWorkspaceBeforePath, ...evidenceNames, ...Object.keys(snapshot.sourceBytes)]);
    const originalRead = fs.readFileSync;
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(((file: any, options: any) => {
      const name = path.relative(repository, String(file)).split(path.sep).join("/");
      expect(allowed.has(name), `Out-of-scope proof read: ${name}`).toBe(true); return originalRead(file, options);
    }) as typeof fs.readFileSync);
    const writes = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Read proof must not write"); }));
    try {
      expect(auditProjectEntryWorkspaceBusinessTransition(repository).repairOnly).toBe(true);
      for (const write of writes) expect(write).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(2 + evidenceNames.length + Object.keys(snapshot.sourceBytes).length);
    } finally { read.mockRestore(); for (const write of writes) write.mockRestore(); }
  });
});

describe("portable project-entry repair proof without Git, artifacts, package files or account data", () => {
  let temporaryRoot: string;
  beforeAll(() => {
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-project-entry-source-audit-"));
    const files = { [projectEntryWorkspaceTransitionPath]: snapshot.manifestBytes, [projectEntryWorkspaceBeforePath]: snapshot.beforeBytes,
      ...snapshot.evidenceBytes, ...snapshot.sourceBytes };
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array);
    }
  });
  afterAll(() => {
    if (!temporaryRoot) return;
    if (path.dirname(temporaryRoot) !== os.tmpdir() || !path.basename(temporaryRoot).startsWith("xinying-project-entry-source-audit-")) throw Error("Unexpected proof cleanup target");
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });
  it("verifies the full fixed source chain without consulting Git or reconstructing private acceptance evidence", () => {
    for (const absent of [".git", "artifacts", "package.json", "package-lock.json", "AppData", "config"]) expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditProjectEntryWorkspaceBusinessTransition(temporaryRoot)).toMatchObject({ currentSourceFiles: 542,
      historicalMaterialLibraryVerified: true, artifactBaselinesRead: false, userProfileRead: false, packageBytesRead: false, installationOrPublicationApproved: false });
  });
  it("rejects unlisted source and missing new helpers in an ordinary portable tree", () => {
    const extra = path.join(temporaryRoot, "src/main/unreviewed-entry.ts"), helper = path.join(temporaryRoot, "src/shared/platform-project-groups.ts");
    try {
      fs.writeFileSync(extra, "not authorized\n");
      expect(() => auditProjectEntryWorkspaceBusinessTransition(temporaryRoot)).toThrow(/Complete project-entry src inventory differs/);
      fs.unlinkSync(extra); fs.unlinkSync(helper);
      expect(() => auditProjectEntryWorkspaceBusinessTransition(temporaryRoot)).toThrow(/Complete project-entry src inventory differs/);
    } finally { if (fs.existsSync(extra)) fs.unlinkSync(extra); fs.writeFileSync(helper, snapshot.sourceBytes["src/shared/platform-project-groups.ts"]); }
  });
  it("rejects links rather than following them out of the fixed source boundary", () => {
    const link = path.join(temporaryRoot, "src/linked-project-entry-source");
    try {
      fs.symlinkSync(path.join(temporaryRoot, "src/shared"), link, "junction");
      expect(() => auditProjectEntryWorkspaceBusinessTransition(temporaryRoot)).toThrow(/rejects links or nonordinary targets/);
    } finally { if (fs.existsSync(link)) fs.unlinkSync(link); }
  });
});
