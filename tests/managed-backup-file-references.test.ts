import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { createManagedDataBackup, inspectManagedDataBackup, previewManagedBackupFileReferences, type ManagedBackupControl } from "../src/main/managed-data-backup";

describe("file references from a completely verified explicitly selected snapshot", () => {
  let root: string, source: string, archive: string, destination: string, db: XinyingDatabase, control: ManagedBackupControl, abort: AbortController;
  const operations: Promise<unknown>[] = [];
  const inspect = (...args: Parameters<typeof previewManagedBackupFileReferences>) => { const operation = previewManagedBackupFileReferences(...args); operations.push(operation); return operation; };
  const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-reference-preview-")); source = path.join(root, "source"); archive = path.join(root, "archive"); destination = path.join(root, "held");
    db = new XinyingDatabase(createAppPaths(source).databasePath);
    new AiStore(db, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    abort = new AbortController(); control = { assertIdle() {}, signal: abort.signal };
  });
  afterEach(async context => {
    abort.abort(Error("synthetic fixture finished")); await Promise.allSettled(operations.splice(0)); if (db.db.open) db.close();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-reference-preview-/);
    if (context.task.result?.state === "fail") process.stderr.write(`Retained synthetic diagnostic directory: ${root}\n`);
    else fs.rmSync(root, { recursive: true, force: true });
  });
  async function fixture() {
    const file = path.join(source, "assets/reference.png"); fs.writeFileSync(file, "synthetic-original-bytes"); const now = new Date().toISOString();
    db.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)").run("reference", "private-name", file, "image/png", fs.statSync(file).size, hash(file), now, now);
    return createManagedDataBackup(source, archive, control);
  }
  it("verifies selected archive originals and database without reading changed live source files or creating a candidate", async () => {
    const backup = await fixture(), dbBefore = hash(path.join(archive, "payload/xinying.sqlite3"));
    fs.unlinkSync(path.join(source, "assets/reference.png"));
    const result = await inspect(archive, backup.token, destination, control);
    expect(result.references).toHaveLength(1); expect(result.references[0]).toMatchObject({ status: "verified-file", relativePath: "assets/reference.png", proposedPath: path.join(destination, "assets/reference.png") });
    expect(result.candidateVerified).toBe(false); expect(result.permitsActivation).toBe(false); expect(fs.existsSync(destination)).toBe(false);
    expect(hash(path.join(archive, "payload/xinying.sqlite3"))).toBe(dbBefore); expect(await inspectManagedDataBackup(archive, control)).toEqual(backup);
    expect(JSON.stringify(result)).not.toContain("private-name"); expect(JSON.stringify(result)).not.toContain("synthetic-original-bytes");
  });
  it.each(["stale-token", "changed-original", "extra-file", "cancel"])("rejects %s without creating or approving anything", async scenario => {
    const backup = await fixture();
    if (scenario === "changed-original") fs.appendFileSync(path.join(archive, "payload/assets/reference.png"), "changed");
    if (scenario === "extra-file") fs.writeFileSync(path.join(archive, "payload/extra.txt"), "unregistered");
    if (scenario === "cancel") abort.abort(Error("synthetic cancellation"));
    await expect(inspect(archive, scenario === "stale-token" ? "0".repeat(64) : backup.token, destination, control)).rejects.toThrow();
    expect(fs.existsSync(destination)).toBe(false);
  });
  it.each(["existing", "source", "archive"])("rejects a proposed %s destination", async scenario => {
    const backup = await fixture(); if (scenario === "existing") fs.mkdirSync(destination);
    const unsafe = scenario === "source" ? path.join(source, "nested") : scenario === "archive" ? path.join(archive, "nested") : destination;
    await expect(inspect(archive, backup.token, unsafe, control)).rejects.toThrow(/新目录/);
  });
  it("rechecks the entire archive after reference projection, not only the referenced file", async () => {
    const backup = await fixture(); let changed = false;
    await expect(inspect(archive, backup.token, destination, { ...control, assertIdle() {
      if (!changed && new Error().stack?.includes("previewManagedFileReferences")) { changed = true; fs.appendFileSync(path.join(archive, "payload/assets/reference.png"), "late-change"); }
    } })).rejects.toThrow(/变化/);
    expect(changed).toBe(true); expect(fs.existsSync(destination)).toBe(false);
  });
});
