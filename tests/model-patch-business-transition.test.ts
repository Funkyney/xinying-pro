import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditModelPatchBusinessTransition, modelPatchSourceInventory, modelPatchTransitionPath, normalizeModelPatchSourceBytes,
  reviewedModelPatchBeforeCommit, reviewedModelPatchBeforeInventorySha256, reviewedModelPatchManifestSha256,
  verifyModelPatchBusinessSnapshot } from "../scripts/qa/model-patch-business-transition.mjs";
import { projectMaterialLibraryToReleasedSource } from "../scripts/qa/material-library-transition-20261216.mjs";
import { readReviewedMaterialSnapshot } from "./helpers/project-entry-historical-snapshot";

// This suite remains the immutable 1.0.7 stage, not a claim that subsequent
// authorized repairs are byte-identical to that release. The new independent
// gate validates ALL current files before reversing only its enumerated delta.
// The unchanged old verifier then checks every reconstructed historical byte.
const currentRepository = path.resolve(import.meta.dirname, "..");
const currentSnapshot = readReviewedMaterialSnapshot(currentRepository);
const released = projectMaterialLibraryToReleasedSource(currentSnapshot);
const repository = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-model-patch-released-mirror-"));
const historicalManifestBytes = currentSnapshot.evidenceBytes[modelPatchTransitionPath];
const historicalManifest = JSON.parse(historicalManifestBytes.toString("utf8"));
const historicalEvidenceNames = [...Object.keys(historicalManifest.preservedEvidence), ...Object.keys(historicalManifest.officialDeclarations)];
const historicalFiles = { [modelPatchTransitionPath]: historicalManifestBytes,
  ...Object.fromEntries(historicalEvidenceNames.map(name => [name, currentSnapshot.evidenceBytes[name]])), ...released.sourceBytes };
for (const [name, bytes] of Object.entries(historicalFiles)) {
  const file = path.join(repository, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array);
}
afterAll(() => {
  if (path.dirname(repository) !== os.tmpdir() || !path.basename(repository).startsWith("xinying-model-patch-released-mirror-")) throw Error("Unexpected historical mirror cleanup target");
  fs.rmSync(repository, { recursive: true, force: true });
});
const manifestBytes = fs.readFileSync(path.join(repository, modelPatchTransitionPath));
const manifest = JSON.parse(manifestBytes.toString("utf8"));
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const walk = (directory: string): string[] => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name); return entry.isDirectory() ? walk(file) : [file];
});
const sourceBytes: Record<string, Buffer> = Object.fromEntries(walk(path.join(repository, "src")).map(file => [path.relative(repository, file).split(path.sep).join("/"), fs.readFileSync(file)]));
const evidenceNames = [...Object.keys(manifest.preservedEvidence), ...Object.keys(manifest.officialDeclarations)];
const evidenceBytes: Record<string, Buffer> = Object.fromEntries(evidenceNames.map(name => [name, fs.readFileSync(path.join(repository, name))]));
const make = () => ({ manifestBytes, sourceBytes: { ...sourceBytes }, evidenceBytes: { ...evidenceBytes } });
const verify = (snapshot = make()) => verifyModelPatchBusinessSnapshot(snapshot);

describe("independent 20261215 exact authorized source patch", () => {
  it("pins the complete released 1.0.6 inventory and all 32 authorized source changes", () => {
    expect(sha(manifestBytes)).toBe(reviewedModelPatchManifestSha256);
    expect(manifest.before).toMatchObject({ version: "1.0.6", commit: reviewedModelPatchBeforeCommit,
      sourceTree: "e832d124f16fedb6f6bfb2ea1dc8422a1abfd84f", sourceFileCount: 535 });
    expect(manifest.before.provenance).toBe(`git show ${reviewedModelPatchBeforeCommit}:<path>; read-only, never recaptured from the working tree`);
    expect(Object.keys(manifest.before.sourceInventory)).toHaveLength(535);
    expect(sha(JSON.stringify(manifest.before.sourceInventory))).toBe(reviewedModelPatchBeforeInventorySha256);
    expect(Object.keys(manifest.changed)).toHaveLength(29);
    expect(Object.keys(manifest.added)).toEqual(["src/renderer/components/ImageOutputFormatControl.tsx", "src/shared/image-output-format.ts", "src/shared/image-result-reference.ts"]);
    for (const [name, item] of Object.entries(manifest.changed) as [string, any][]) {
      expect(item.beforeSha256).toBe(manifest.before.sourceInventory[name]);
      expect(item.afterSha256).not.toBe(item.beforeSha256);
      expect(manifest.authorizationCategories).toHaveProperty(item.category);
      expect(item.reason.length).toBeGreaterThanOrEqual(40);
    }
    expect(verify()).toMatchObject({ beforeVersion: "1.0.6", afterVersion: "1.0.7", beforeSourceFiles: 535, currentSourceFiles: 538,
      completeSourceInventoryVerified: true, onlyEnumeratedAuthorizedChanges: true, immutableHistoricalEvidencePreserved: true,
      officialDeclarationBytesPreserved: true, unchangedBusinessClaim: false, historicalGatesRewritten: false,
      artifactBaselinesRead: false, userProfileRead: false, generationOrUploadPerformed: false,
      installation: "ordinary versioned NSIS update; not the historical same-version two-file replacement" });
  });

  it("retains exact old fixtures, both old transition stages and the four old gates", () => {
    expect(Object.keys(manifest.preservedEvidence)).toHaveLength(11);
    expect(manifest.preservedEvidence).toMatchObject({
      "scripts/qa/model-adaptation-business-transition.mjs": "c81e6591245bcefe9e7bf0116a7c2606c9e4ea600da496f50283a9439e11b15a",
      "scripts/qa/model-adaptation-transition-20261214.json": "76415d7fbc7602a8e62550c81cfe0baf4358c7bab7897df4d507f8aa65c52a28",
      "scripts/qa/ui-authorized-business-transition.mjs": "0438b037147286e91894aa5c1edfe5e2b2dd90a77ff5f96fe21af5acb8694af4",
      "scripts/qa/ui-models-covers-transition-20261214.json": "79374be077960458dd12da527a46556e6c34bf5c31a8508abc562f1b5156f784",
      "tests/fixtures/official-generation-models-20261214.json": "744e235340ed0dba10cef7c804d0c3670408fc3ec8b078ba7462d4e0a94ae74b",
      "tests/fixtures/official-generation-create-20261214.json": "be7eea2c37d3cc06522d946fa5a62f5d2f6c35d4fc97edee0b7d666025709dc3",
      "tests/fixtures/official-generation-upload-20261214.json": "9061a7999ca4d8d70d7abd0a9c7827e07b942d0e829c34c9746377f4d098b79e",
    });
    expect(Object.keys(manifest.officialDeclarations)).toEqual(["tests/fixtures/official-generation-create-20261215.json", "tests/fixtures/official-generation-models-20261215.json"]);
  });

  it.each(["unchanged", "changed", "added", "binary", "extra", "missing-before", "missing-helper", "renamed", "unknown-extension"])("rejects source drift: %s", mutation => {
    const value = make();
    const unchanged = "src/main/main.ts", changed = "src/core/service.ts", added = "src/shared/image-output-format.ts";
    if (mutation === "unchanged") value.sourceBytes[unchanged] = Buffer.concat([sourceBytes[unchanged], Buffer.from("\n ")]);
    if (mutation === "changed") value.sourceBytes[changed] = Buffer.concat([sourceBytes[changed], Buffer.from("\n ")]);
    if (mutation === "added") value.sourceBytes[added] = Buffer.concat([sourceBytes[added], Buffer.from("\n ")]);
    if (mutation === "binary") {
      const name = Object.keys(sourceBytes).find(item => item.endsWith(".png"))!;
      expect(name).toBeTruthy(); value.sourceBytes[name] = Buffer.concat([sourceBytes[name], Buffer.from([13, 10])]);
    }
    if (mutation === "extra") value.sourceBytes["src/shared/not-authorized.ts"] = Buffer.from("export const bypass = true;\n");
    if (mutation === "unknown-extension") value.sourceBytes["src/shared/not-authorized.secret"] = Buffer.from("must still be inventoried\n");
    if (mutation === "missing-before") delete value.sourceBytes[unchanged];
    if (mutation === "missing-helper") delete value.sourceBytes[added];
    if (mutation === "renamed") { value.sourceBytes["src/shared/renamed-helper.ts"] = value.sourceBytes[added]; delete value.sourceBytes[added]; }
    expect(() => verify(value)).toThrow(/Complete src inventory differs|Source differs from the exact authorized model patch/);
  });

  it.each(["authorization", "before-inventory", "after-hash", "new-helper", "allow-extra", "evidence-hash", "whitespace"])("rejects even self-consistent manifest edits: %s", mutation => {
    const value = make(), edited = structuredClone(manifest);
    if (mutation === "authorization") edited.authorization = "Pretend this patch is still UI-only";
    if (mutation === "before-inventory") { edited.before.sourceInventory["src/main/main.ts"] = "0".repeat(64); edited.before.sourceInventorySha256 = sha(JSON.stringify(edited.before.sourceInventory)); }
    if (mutation === "after-hash") { value.sourceBytes["src/core/service.ts"] = Buffer.from("unreviewed\n"); edited.changed["src/core/service.ts"].afterSha256 = sha(value.sourceBytes["src/core/service.ts"]); }
    if (mutation === "new-helper") delete edited.added["src/shared/image-output-format.ts"];
    if (mutation === "allow-extra") { edited.before.sourceInventory["src/extra.ts"] = "0".repeat(64); value.sourceBytes["src/extra.ts"] = Buffer.from("unexpected"); }
    if (mutation === "evidence-hash") edited.preservedEvidence["scripts/qa/model-adaptation-business-transition.mjs"] = "0".repeat(64);
    value.manifestBytes = mutation === "whitespace" ? Buffer.concat([manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(edited, null, 2) + "\n");
    expect(() => verify(value)).toThrow(/manifest differs from the exact independently reviewed bytes/);
  });

  it.each(evidenceNames)("rejects original-byte evidence drift: %s", name => {
    const value = make(); value.evidenceBytes[name] = Buffer.concat([value.evidenceBytes[name], Buffer.from("\n")]);
    expect(() => verify(value)).toThrow(/Historical gate or official declaration bytes changed/);
  });

  it("rejects removed and unlisted declaration evidence", () => {
    const missing = make(); delete missing.evidenceBytes[evidenceNames[0]];
    expect(() => verify(missing)).toThrow(/Exact old and new declaration\/evidence inventory required/);
    const extra = make(); extra.evidenceBytes["tests/fixtures/unreviewed.json"] = Buffer.from("{}");
    expect(() => verify(extra)).toThrow(/Exact old and new declaration\/evidence inventory required/);
  });

  it("accepts only source CRLF/LF equivalence, not other whitespace or invalid UTF-8", () => {
    const name = "src/shared/image-output-format.ts", value = make();
    const lf = normalizeModelPatchSourceBytes(name, sourceBytes[name]);
    value.sourceBytes[name] = Buffer.from(lf.toString("utf8").replace(/\n/g, "\r\n"));
    expect(verify(value).currentSourceFiles).toBe(538);
    expect(normalizeModelPatchSourceBytes("src/test.ts", Buffer.from([0xef, 0xbb, 0xbf, 65, 13, 10, 66, 13]))).toEqual(Buffer.from([0xef, 0xbb, 0xbf, 65, 10, 66, 13]));
    expect(normalizeModelPatchSourceBytes("src/test.png", Buffer.from([65, 13, 10, 66]))).toEqual(Buffer.from([65, 13, 10, 66]));
    expect(() => normalizeModelPatchSourceBytes("src/test.ts", Buffer.from([0xc0, 0xaf]))).toThrow(/not valid UTF-8/);
    expect(modelPatchSourceInventory({ "src/test.ts": Buffer.from("a \n") })).not.toEqual(modelPatchSourceInventory({ "src/test.ts": Buffer.from("a\n") }));
  });

  it.each([".mts", ".cts"])("normalizes TypeScript module %s line endings without dropping other bytes", extension => {
    const name = `src/test${extension}`;
    expect(manifest.normalization.textExtensions).toContain(extension);
    expect(modelPatchSourceInventory({ [name]: Buffer.from("export {};\r\n") })).toEqual(modelPatchSourceInventory({ [name]: Buffer.from("export {};\n") }));
    expect(normalizeModelPatchSourceBytes(name, Buffer.from([0xef, 0xbb, 0xbf, 65, 13, 10, 66, 13]))).toEqual(Buffer.from([0xef, 0xbb, 0xbf, 65, 10, 66, 13]));
    expect(modelPatchSourceInventory({ [name]: Buffer.from("export {}; \n") })).not.toEqual(modelPatchSourceInventory({ [name]: Buffer.from("export {};\n") }));
    expect(() => normalizeModelPatchSourceBytes(name, Buffer.from([0xc0, 0xaf]))).toThrow(/not valid UTF-8/);
  });

  it("accepts a Windows checkout of the actual MCP .mts source", () => {
    const value = make(), name = "src/mcp/server.mts";
    expect(sourceBytes[name]).toBeDefined();
    value.sourceBytes[name] = Buffer.from(normalizeModelPatchSourceBytes(name, sourceBytes[name]).toString("utf8").replace(/\n/g, "\r\n"));
    expect(verify(value)).toMatchObject({ completeSourceInventoryVerified: true, currentSourceFiles: 538 });
  });

  it.each(["../src/outside.ts", "src/../outside.ts", "src/a/./b.ts", "src\\hidden.ts", "/src/absolute.ts", "src/*.ts"])("rejects ambiguous or broad inventory paths: %s", name => {
    expect(() => modelPatchSourceInventory({ [name]: Buffer.from("test") })).toThrow(/Invalid source inventory path/);
  });

  it("audits the exact independently reconstructed 1.0.7 mirror without writes or out-of-scope reads", () => {
    const allowed = new Set([modelPatchTransitionPath, ...evidenceNames, ...Object.keys(sourceBytes)]);
    const originalRead = fs.readFileSync;
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(((file: any, options: any) => {
      const name = path.relative(repository, String(file)).split(path.sep).join("/");
      expect(allowed.has(name), `Out-of-scope read: ${name}`).toBe(true);
      return originalRead(file, options);
    }) as typeof fs.readFileSync);
    const writes = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Source audit must remain read-only"); }));
    try {
      expect(auditModelPatchBusinessTransition(repository).onlyEnumeratedAuthorizedChanges).toBe(true);
      for (const write of writes) expect(write).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1 + evidenceNames.length + Object.keys(sourceBytes).length);
    } finally { read.mockRestore(); for (const write of writes) write.mockRestore(); }
  });
});

describe("portable source wrapper without Git, artifacts or user profile", () => {
  let temporaryRoot: string;
  beforeAll(() => {
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-model-patch-source-audit-"));
    const files = { [modelPatchTransitionPath]: manifestBytes, ...evidenceBytes, ...sourceBytes };
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
    }
  }, 30_000);
  afterAll(() => { if (temporaryRoot) fs.rmSync(temporaryRoot, { recursive: true, force: true }); });

  it("uses the pinned released inventory instead of recapturing any missing historical artifacts", () => {
    for (const absent of [".git", "artifacts", "package.json", "AppData", "config"]) expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditModelPatchBusinessTransition(temporaryRoot)).toMatchObject({ currentSourceFiles: 538, artifactBaselinesRead: false, userProfileRead: false });
  });

  it("detects an on-disk unlisted file and a deleted helper", () => {
    const extra = path.join(temporaryRoot, "src/shared/not-authorized.ts"), helper = path.join(temporaryRoot, "src/shared/image-output-format.ts");
    try {
      fs.writeFileSync(extra, "unreviewed\n");
      expect(() => auditModelPatchBusinessTransition(temporaryRoot)).toThrow(/Complete src inventory differs/);
      fs.unlinkSync(extra); fs.unlinkSync(helper);
      expect(() => auditModelPatchBusinessTransition(temporaryRoot)).toThrow(/Complete src inventory differs/);
    } finally { if (fs.existsSync(extra)) fs.unlinkSync(extra); fs.writeFileSync(helper, sourceBytes["src/shared/image-output-format.ts"]); }
  });

  it("rejects a linked source directory instead of traversing it", () => {
    const link = path.join(temporaryRoot, "src/linked-source");
    try {
      fs.symlinkSync(path.join(temporaryRoot, "src/shared"), link, "junction");
      expect(() => auditModelPatchBusinessTransition(temporaryRoot)).toThrow(/rejects links or nonordinary targets/);
    } finally { if (fs.existsSync(link)) fs.unlinkSync(link); }
  });
});
