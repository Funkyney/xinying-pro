import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditMaterialLibraryBusinessTransition, materialLibraryBeforePath, materialLibraryTransitionPath,
  projectMaterialLibraryToReleasedSource, readMaterialLibraryBusinessSnapshot, reviewedMaterialLibraryBeforeCommit,
  reviewedMaterialLibraryBeforeInventorySha256, reviewedMaterialLibraryBeforeSha256, reviewedMaterialLibraryManifestSha256,
  verifyMaterialLibraryBusinessSnapshot } from "../scripts/qa/material-library-transition-20261216.mjs";
import { modelPatchSourceInventory, modelPatchTransitionPath, verifyModelPatchBusinessSnapshot } from "../scripts/qa/model-patch-business-transition.mjs";
import { createReviewedMaterialMirror } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
// Exact predecessor bytes, but only after the complete successor has passed
// its independent transition. The historical verifier remains unchanged.
const history = createReviewedMaterialMirror(currentRepository);
const repository = history.root;
afterAll(history.cleanup);
const snapshot = readMaterialLibraryBusinessSnapshot(repository);
const manifest = JSON.parse(snapshot.manifestBytes.toString("utf8"));
const fixture = JSON.parse(snapshot.beforeBytes.toString("utf8"));
const prior = JSON.parse(snapshot.evidenceBytes[modelPatchTransitionPath].toString("utf8"));
const evidenceNames = Object.keys(snapshot.evidenceBytes);
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const make = () => ({ manifestBytes: snapshot.manifestBytes, beforeBytes: snapshot.beforeBytes,
  sourceBytes: { ...snapshot.sourceBytes } as Record<string, Buffer>, evidenceBytes: { ...snapshot.evidenceBytes } as Record<string, Buffer> });
const verify = (value = make()) => verifyMaterialLibraryBusinessSnapshot(value);

describe("independent declared-material read repair proof", () => {
  it("still rejects the actual successor checkout when presented directly as the old repair", () => {
    expect(() => auditMaterialLibraryBusinessTransition(currentRepository)).toThrow(/Complete material-library src inventory differs|Source differs from the exact authorized material-library repair/);
  });

  it("pins the exact released 1.0.7 boundary and the enumerated read-only repair", () => {
    expect(sha(snapshot.manifestBytes)).toBe(reviewedMaterialLibraryManifestSha256);
    expect(sha(snapshot.beforeBytes)).toBe(reviewedMaterialLibraryBeforeSha256);
    expect(manifest.before).toMatchObject({ commit: reviewedMaterialLibraryBeforeCommit, version: "1.0.7",
      sourceFileCount: 538, sourceInventorySha256: reviewedMaterialLibraryBeforeInventorySha256 });
    expect(Object.keys(manifest.changed)).toEqual(["src/main/official-mcp/material-library.ts", "src/main/official-mcp/project-material-membership.ts",
      "src/main/official-mcp/rejection.ts", "src/main/official-mcp/service.ts", "src/renderer/components/ResultLibrarySync.tsx", "src/shared/contracts.ts"]);
    expect(Object.keys(manifest.added)).toEqual(["src/main/official-mcp/material-list-protocol.ts", "src/main/official-mcp/session-material-membership.ts"]);
    expect(manifest.removed).toEqual([]);
    expect(verify()).toMatchObject({ beforeVersion: "1.0.7", packageVersion: "1.0.7", beforeSourceFiles: 538, currentSourceFiles: 540,
      completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, historicalModelPatchVerified: true,
      immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true, historicalGatesRewritten: false,
      unchangedBusinessClaim: false, artifactBaselinesRead: false, userProfileRead: false, generationOrUploadPerformed: false,
      installationOrPublicationApproved: false });
    expect(manifest.after.releaseApproved).toBe(false);
  });

  it("retains exact official declarations and the complete unchanged prior evidence chain", () => {
    expect(Object.keys(manifest.officialDeclarations)).toEqual(["tests/fixtures/official-material-list-20261216.json", "tests/fixtures/official-session-material-membership-20261216.json"]);
    expect(Object.keys(manifest.preservedEvidence)).toHaveLength(15);
    for (const [name, digest] of Object.entries({ ...prior.preservedEvidence, ...prior.officialDeclarations }))
      expect(manifest.preservedEvidence[name]).toBe(digest);
    expect(manifest.preservedEvidence).toHaveProperty("scripts/qa/model-patch-business-transition.mjs");
    expect(manifest.preservedEvidence).toHaveProperty(modelPatchTransitionPath);
  });

  it("restores only fixed released source bytes after verifying ALL current source", () => {
    const projected = projectMaterialLibraryToReleasedSource(make());
    const inventory = modelPatchSourceInventory(projected.sourceBytes);
    expect(Object.keys(inventory)).toHaveLength(538);
    expect(sha(JSON.stringify(inventory))).toBe(reviewedMaterialLibraryBeforeInventorySha256);
    expect(Object.keys(fixture.files)).toEqual(Object.keys(manifest.changed));
    expect(fixture.commit).toBe(reviewedMaterialLibraryBeforeCommit);
    for (const [name, entry] of Object.entries(fixture.files) as [string, any][]) {
      const released = gunzipSync(Buffer.from(entry.bytes, "base64"), { maxOutputLength: 1024 * 1024 });
      expect(sha(released)).toBe(entry.sha256);
      expect(projected.sourceBytes[name]).toEqual(released);
      expect(inventory[name]).toBe(manifest.changed[name].beforeSha256);
    }
    expect(projected.sourceBytes["src/main/main.ts"]).toBe(snapshot.sourceBytes["src/main/main.ts"]);
    for (const name of Object.keys(manifest.added)) expect(projected.sourceBytes).not.toHaveProperty(name);
  });

  it("keeps the unchanged old verifier strict: current repair is NOT an unmodified 1.0.7 snapshot", () => {
    const evidenceBytes = Object.fromEntries([...Object.keys(prior.preservedEvidence), ...Object.keys(prior.officialDeclarations)]
      .map(name => [name, snapshot.evidenceBytes[name]]));
    const historical = { manifestBytes: snapshot.evidenceBytes[modelPatchTransitionPath], sourceBytes: snapshot.sourceBytes, evidenceBytes };
    expect(() => verifyModelPatchBusinessSnapshot(historical)).toThrow(/Complete src inventory differs/);
    const projected = projectMaterialLibraryToReleasedSource(make());
    expect(verifyModelPatchBusinessSnapshot({ ...historical, sourceBytes: projected.sourceBytes })).toMatchObject({ currentSourceFiles: 538, onlyEnumeratedAuthorizedChanges: true });
  });

  it.each(["unchanged", "changed", "new-helper", "binary", "extra", "unknown-extension", "missing-old", "missing-new", "renamed"])("rejects full source drift without laundering through inverse projection: %s", mutation => {
    const value = make();
    if (mutation === "unchanged") value.sourceBytes["src/main/main.ts"] = Buffer.concat([value.sourceBytes["src/main/main.ts"], Buffer.from("\n ")]);
    if (mutation === "changed") value.sourceBytes["src/main/official-mcp/material-library.ts"] = Buffer.concat([value.sourceBytes["src/main/official-mcp/material-library.ts"], Buffer.from("\n ")]);
    if (mutation === "new-helper") value.sourceBytes["src/main/official-mcp/material-list-protocol.ts"] = Buffer.from("unreviewed protocol\n");
    if (mutation === "binary") {
      const name = Object.keys(value.sourceBytes).find(name => name.endsWith(".png"))!;
      expect(name).toBeTruthy(); value.sourceBytes[name] = Buffer.concat([value.sourceBytes[name], Buffer.from([0])]);
    }
    if (mutation === "extra") value.sourceBytes["src/main/unreviewed-read.ts"] = Buffer.from("not authorized\n");
    if (mutation === "unknown-extension") value.sourceBytes["src/main/unreviewed.data"] = Buffer.from("not authorized\n");
    if (mutation === "missing-old") delete value.sourceBytes["src/main/main.ts"];
    if (mutation === "missing-new") delete value.sourceBytes["src/main/official-mcp/material-list-protocol.ts"];
    if (mutation === "renamed") {
      value.sourceBytes["src/main/official-mcp/renamed-material-protocol.ts"] = value.sourceBytes["src/main/official-mcp/material-list-protocol.ts"];
      delete value.sourceBytes["src/main/official-mcp/material-list-protocol.ts"];
    }
    expect(() => verify(value)).toThrow(/Complete material-library src inventory differs|Source differs from the exact authorized material-library repair/);
    expect(() => projectMaterialLibraryToReleasedSource(value)).toThrow();
  });

  it.each(["authorization", "before-commit", "before-hash", "after-hash", "add-helper", "remove-file", "release", "upload", "evidence", "whitespace"])("rejects even self-consistent manifest edits: %s", mutation => {
    const value = make(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization += " Allow unrelated changes.";
    if (mutation === "before-commit") edited.before.commit = "0".repeat(40);
    if (mutation === "before-hash") edited.changed["src/main/official-mcp/service.ts"].beforeSha256 = "0".repeat(64);
    if (mutation === "after-hash") {
      value.sourceBytes["src/main/official-mcp/service.ts"] = Buffer.from("unreviewed service\n");
      edited.changed["src/main/official-mcp/service.ts"].afterSha256 = sha(value.sourceBytes["src/main/official-mcp/service.ts"]);
    }
    if (mutation === "add-helper") edited.added["src/main/unrelated.ts"] = { afterSha256: "0".repeat(64), category: "atomic-material-sync", reason: "An unrelated file must never become authorized by merely naming it." };
    if (mutation === "remove-file") edited.removed.push("src/main/main.ts");
    if (mutation === "release") edited.after.releaseApproved = true;
    if (mutation === "upload") edited.boundaries.generationOrUploadPerformed = true;
    if (mutation === "evidence") delete edited.preservedEvidence[modelPatchTransitionPath];
    value.manifestBytes = mutation === "whitespace" ? Buffer.concat([value.manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verify(value)).toThrow(/manifest differs from the exact reviewed bytes/);
  });

  it.each(evidenceNames)("rejects exact historical or official evidence drift: %s", name => {
    const value = make(); value.evidenceBytes[name] = Buffer.concat([value.evidenceBytes[name], Buffer.from("\n")]);
    expect(() => verify(value)).toThrow(/Historical gate or official declaration bytes changed/);
  });

  it("refuses changed released bytes, missing evidence and extra evidence", () => {
    const changed = make(); changed.beforeBytes = Buffer.concat([changed.beforeBytes, Buffer.from("\n")]);
    expect(() => verify(changed)).toThrow(/Fixed released source fixture bytes changed/);
    const missing = make(); delete missing.evidenceBytes[evidenceNames[0]];
    expect(() => verify(missing)).toThrow(/Exact material-library declaration\/evidence inventory required/);
    const extra = make(); extra.evidenceBytes["tests/fixtures/unreviewed.json"] = Buffer.from("{}");
    expect(() => verify(extra)).toThrow(/Exact material-library declaration\/evidence inventory required/);
  });

  it("accepts only existing source CRLF/LF equivalence without relaxing raw fixture anchors", () => {
    const value = make(), name = "src/main/official-mcp/material-library.ts";
    value.sourceBytes[name] = Buffer.from(value.sourceBytes[name].toString("utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
    expect(verify(value).completeSourceInventoryVerified).toBe(true);
    const raw = make(); raw.beforeBytes = Buffer.from(raw.beforeBytes.toString("utf8").replace(/\n/g, "\r\n"));
    expect(() => verify(raw)).toThrow(/Fixed released source fixture bytes changed/);
  });

  it("audits only declared fixed files and current src without writes or user configuration", () => {
    const allowed = new Set([materialLibraryTransitionPath, materialLibraryBeforePath, ...evidenceNames, ...Object.keys(snapshot.sourceBytes)]);
    const originalRead = fs.readFileSync;
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(((file: any, options: any) => {
      const name = path.relative(repository, String(file)).split(path.sep).join("/");
      expect(allowed.has(name), `Out-of-scope read: ${name}`).toBe(true); return originalRead(file, options);
    }) as typeof fs.readFileSync);
    const writes = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Read proof must not write"); }));
    try {
      expect(auditMaterialLibraryBusinessTransition(repository).onlyEnumeratedAuthorizedChanges).toBe(true);
      for (const write of writes) expect(write).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(2 + evidenceNames.length + Object.keys(snapshot.sourceBytes).length);
    } finally { read.mockRestore(); for (const write of writes) write.mockRestore(); }
  });
});

describe("portable material repair proof without Git, artifacts or account data", () => {
  let temporaryRoot: string;
  beforeAll(() => {
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-material-library-source-audit-"));
    const files = { [materialLibraryTransitionPath]: snapshot.manifestBytes, [materialLibraryBeforePath]: snapshot.beforeBytes,
      ...snapshot.evidenceBytes, ...snapshot.sourceBytes };
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array);
    }
  }, 30_000);
  afterAll(() => {
    if (!temporaryRoot) return;
    if (path.dirname(temporaryRoot) !== os.tmpdir() || !path.basename(temporaryRoot).startsWith("xinying-material-library-source-audit-")) throw Error("Unexpected proof cleanup target");
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });
  it("validates exact fixed released bytes without reconstructing missing private acceptance evidence", () => {
    for (const absent of [".git", "artifacts", "package.json", "AppData", "config"]) expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditMaterialLibraryBusinessTransition(temporaryRoot)).toMatchObject({ currentSourceFiles: 540, historicalModelPatchVerified: true, artifactBaselinesRead: false, userProfileRead: false });
  });
  it("rejects an unlisted on-disk source and a missing new helper", () => {
    const extra = path.join(temporaryRoot, "src/main/unreviewed-read.ts"), helper = path.join(temporaryRoot, "src/main/official-mcp/material-list-protocol.ts");
    try {
      fs.writeFileSync(extra, "not authorized\n");
      expect(() => auditMaterialLibraryBusinessTransition(temporaryRoot)).toThrow(/Complete material-library src inventory differs/);
      fs.unlinkSync(extra); fs.unlinkSync(helper);
      expect(() => auditMaterialLibraryBusinessTransition(temporaryRoot)).toThrow(/Complete material-library src inventory differs/);
    } finally { if (fs.existsSync(extra)) fs.unlinkSync(extra); fs.writeFileSync(helper, snapshot.sourceBytes["src/main/official-mcp/material-list-protocol.ts"]); }
  });
  it("rejects a linked directory instead of reading beyond the source tree", () => {
    const link = path.join(temporaryRoot, "src/linked-material-source");
    try {
      fs.symlinkSync(path.join(temporaryRoot, "src/shared"), link, "junction");
      expect(() => auditMaterialLibraryBusinessTransition(temporaryRoot)).toThrow(/rejects links or nonordinary targets/);
    } finally { if (fs.existsSync(link)) fs.unlinkSync(link); }
  });
});
