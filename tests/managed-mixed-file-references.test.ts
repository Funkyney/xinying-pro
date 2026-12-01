import path from "node:path";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { previewManagedMixedFileReferences } from "../src/main/managed-mixed-file-references";
import { selectManagedFileRebindReferences } from "../src/main/managed-file-rebind";

describe("mixed snapshot file-reference alternatives", () => {
  let database: Sqlite.Database;
  const oldHash = "a".repeat(64), newHash = "b".repeat(64), destination = path.resolve("mixed-reference-destination");
  const snapshot = (current = false) => ({ backupId: current ? "new-backup" : "old-backup", manifestToken: (current ? "c" : "d").repeat(64), sourceDataDir: "C:/synthetic/Pro",
    entries: [{ path: "assets", directory: true as const }, { path: "assets/image.png", directory: false as const, bytes: 12, sha256: current ? newHash : oldHash }] });
  const input = () => ({ backup: snapshot(), current: snapshot(true), currentMappings: [{ sourcePath: "assets/image.png", destinationPath: "assets/recovered-current/image.png" }],
    destination, candidateToken: "e".repeat(64) });
  beforeEach(() => {
    database = new Sqlite(":memory:"); database.exec("CREATE TABLE shared_media_assets (file_path TEXT, sha256 TEXT, file_size INTEGER); CREATE TABLE portrait_assets (file_path TEXT)");
    database.prepare("INSERT INTO shared_media_assets VALUES (?,?,?)").run("C:/synthetic/Pro/assets/image.png", oldHash, 12);
    database.prepare("INSERT INTO portrait_assets VALUES (?)").run("C:/synthetic/Pro/assets/image.png");
  });
  afterEach(() => { if (database.open) database.close(); });
  it("offers provenance separately and never treats the same path as proof of equal bytes", () => {
    const before = database.serialize(), preview = previewManagedMixedFileReferences(database, input(), () => {});
    expect(preview).toMatchObject({ candidateVerified: false, permitsActivation: false, uniqueReferences: 2 });
    expect(preview.references).toHaveLength(4);
    const shared = preview.references.filter(item => item.source === "shared_media_assets");
    expect(shared[0]).toMatchObject({ origin: { kind: "backup" }, status: "verified-file", relativePath: "assets/image.png" });
    expect(shared[1]).toMatchObject({ origin: { kind: "current" }, status: "content-mismatch", relativePath: "assets/recovered-current/image.png" });
    expect(shared[1].proposedPath).toBeUndefined();
    const portrait = preview.references.find(item => item.source === "portrait_assets" && item.origin.kind === "current")!;
    expect(portrait).toMatchObject({ evidence: "manifest-only", origin: { sourceRelativePath: "assets/image.png" }, proposedPath: path.join(destination, "assets/recovered-current/image.png") });
    expect(database.serialize()).toEqual(before); expect(JSON.stringify(preview)).not.toContain("C:/synthetic");
  });
  it("rejects selecting both versions for one stored field before any writer runs", () => {
    const preview = previewManagedMixedFileReferences(database, input(), () => {}), choices = preview.references.filter(item => item.source === "portrait_assets");
    expect(() => selectManagedFileRebindReferences(preview, { previewToken: preview.token, referenceTokens: choices.map(item => item.selectionToken) })).toThrow();
    expect(selectManagedFileRebindReferences(preview, { previewToken: preview.token, referenceTokens: [choices[1].selectionToken] })).toEqual([choices[1]]);
  });
  it("does not make a hash-mismatched version selectable", () => {
    const preview = previewManagedMixedFileReferences(database, input(), () => {});
    const wrong = preview.references.find(item => item.source === "shared_media_assets" && item.origin.kind === "current")!;
    expect(() => selectManagedFileRebindReferences(preview, { previewToken: preview.token, referenceTokens: [wrong.selectionToken] })).toThrow();
  });
  it("handles different source roots without reading either source path", () => {
    const data = input(); data.current.sourceDataDir = "D:/another/Pro";
    database.prepare("UPDATE shared_media_assets SET file_path = ?, sha256 = ?").run("D:/another/Pro/assets/image.png", newHash);
    const preview = previewManagedMixedFileReferences(database, data, () => {}), shared = preview.references.filter(item => item.source === "shared_media_assets");
    expect(shared.map(item => item.status)).toEqual(["external-reference", "verified-file"]);
    expect(shared[1].proposedPath).toBe(path.join(destination, "assets/recovered-current/image.png"));
    expect(JSON.stringify(preview)).not.toContain("D:/another");
  });
  it("keeps historical paths unselectable even when both archive versions exist", () => {
    database.exec("CREATE TABLE jobs (output_path TEXT, references_json TEXT)");
    database.prepare("INSERT INTO jobs VALUES (?,?)").run("C:/synthetic/Pro/assets/image.png", "[]");
    const preview = previewManagedMixedFileReferences(database, input(), () => {});
    const historical = preview.references.find(item => item.source === "jobs")!;
    expect(() => selectManagedFileRebindReferences(preview, { previewToken: preview.token, referenceTokens: [historical.selectionToken] })).toThrow();
  });
  it.each(["destination", "candidate", "mapping"])("binds the %s to each new review", changed => {
    const data = input(), initial = previewManagedMixedFileReferences(database, data, () => {});
    if (changed === "destination") data.destination = path.resolve("another-new-destination");
    if (changed === "candidate") data.candidateToken = "f".repeat(64);
    if (changed === "mapping") data.currentMappings[0].destinationPath = "assets/another-copy/image.png";
    expect(previewManagedMixedFileReferences(database, data, () => {}).token).not.toBe(initial.token);
  });
  it.each(["traversal", "cross-root", "unknown-source", "duplicate-source", "absolute-target"])("refuses %s mappings without returning a path choice", kind => {
    const data = input();
    if (kind === "traversal") data.currentMappings[0].destinationPath = "assets/../outside.png";
    if (kind === "cross-root") data.currentMappings[0].destinationPath = "outputs/image.png";
    if (kind === "unknown-source") data.currentMappings[0].sourcePath = "assets/not-in-snapshot.png";
    if (kind === "duplicate-source") data.currentMappings.push({ ...data.currentMappings[0] });
    if (kind === "absolute-target") data.currentMappings[0].destinationPath = "C:/outside/image.png";
    expect(() => previewManagedMixedFileReferences(database, data, () => {})).toThrow(/映射/);
  });
});
