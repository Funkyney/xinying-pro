import path from "node:path";
import { randomUUID } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { previewManagedFileReferences } from "../src/main/managed-file-references";
import { selectManagedFileRebindReferences } from "../src/main/managed-file-rebind";
import { managedDerivedFileReferences } from "../src/main/managed-derived-file-references";

describe("known attachment/workbench copies derived from stored identities", () => {
  let db: Sqlite.Database;
  const conversationId = randomUUID(), messageId = randomUUID(), attachmentId = randomUUID(), backupId = randomUUID(), projectId = randomUUID();
  const sha256 = "a".repeat(64), destination = path.resolve("synthetic-derived-destination");
  const archivedPath = `ai-chat-attachments/${messageId}/${attachmentId}.png`, workbenchPath = `ai-workbench-backups/${backupId}/${attachmentId}.png`;
  const entries = () => [archivedPath, workbenchPath].map(file => ({ path: file, directory: false as const, sha256, bytes: 12 }));
  const input = () => ({ backupId: "fixture", manifestToken: "b".repeat(64), sourceDataDir: "C:/private/Pro", destination, entries: entries() });
  const preview = () => previewManagedFileReferences(db, input(), () => {});
  const copies = () => preview().references.filter(item => item.location === "derived-copy");
  const attachment = () => ({ id: attachmentId, name: "private-payload.PNG", path: "D:/external/private-source.png", kind: "image", size: 12, sourceVersion: "private-version",
    archive: { messageId, sha256, createdAt: "2026-11-29T00:00:00Z" } });
  function archived() {
    const item = attachment();
    db.prepare("INSERT INTO ai_messages VALUES (?,?,?)").run(messageId, conversationId, JSON.stringify({ id: messageId, conversationId, text: "private-prompt", attachments: [item] }));
    db.prepare("INSERT INTO ai_attachment_archives VALUES (?,?,?,?)").run(messageId, attachmentId, conversationId, JSON.stringify({ conversationId, attachment: item }));
  }
  function workbench() {
    db.prepare("INSERT INTO ai_generation_plan_backups VALUES (?,?,?)").run(backupId, conversationId, JSON.stringify({ project: { id: projectId, prompt: "private-prompt" },
      references: [{ id: attachmentId, projectId, filePath: "D:/external/private-source.png", sha256, fileSize: 12 }],
      mediaCopies: [{ referenceId: attachmentId, fileName: `${attachmentId}.png` }] }));
  }
  function change(table: string, update: (value: any) => void) {
    const value = JSON.parse((db.prepare(`SELECT data_json FROM ${table}`).get() as { data_json: string }).data_json);
    update(value); db.prepare(`UPDATE ${table} SET data_json = ?`).run(JSON.stringify(value));
  }
  beforeEach(() => {
    db = new Sqlite(":memory:"); db.exec(`
      CREATE TABLE ai_messages (id TEXT, conversation_id TEXT, data_json TEXT);
      CREATE TABLE ai_attachment_archives (message_id TEXT, attachment_id TEXT, conversation_id TEXT, data_json TEXT);
      CREATE TABLE ai_attachment_recycling (message_id TEXT, conversation_id TEXT, snapshot_json TEXT);
      CREATE TABLE ai_generation_plan_backups (id TEXT, conversation_id TEXT, data_json TEXT);
    `);
  });
  afterEach(() => db.close());

  it("finds and content-verifies both implicit copies while retaining private external source references", () => {
    archived(); workbench(); const before = db.serialize(), report = preview();
    const derived = report.references.filter(item => item.location === "derived-copy");
    expect(derived).toHaveLength(2);
    expect(derived.map(item => item.relativePath).sort()).toEqual([archivedPath, workbenchPath].sort());
    expect(derived.every(item => item.status === "verified-file" && item.evidence === "database-content-and-manifest"
      && item.disposition === "preserve-history-use-separate-resolution")).toBe(true);
    expect(derived[0].proposedPath).toBe(path.join(destination, ...derived[0].relativePath!.split("/")));
    expect(report.counts["external-reference"]).toBe(3); expect(report.permitsActivation).toBe(false); expect(report.candidateVerified).toBe(false);
    expect(db.serialize()).toEqual(before);
    for (const secret of ["private-payload", "private-source", "private-prompt", "private-version", "D:/external"]) expect(JSON.stringify(report)).not.toContain(secret);
  });
  it.each(["/Users/synthetic/Pro", "D:\\synthetic\\Pro", "\\\\host\\share\\Pro"])("derives the same relative copies for %s without resolving original paths", sourceDataDir => {
    archived(); const report = previewManagedFileReferences(db, { ...input(), sourceDataDir }, () => {});
    expect(report.references.find(item => item.location === "derived-copy")).toMatchObject({ relativePath: archivedPath, status: "verified-file" });
  });
  it.each(["hash", "size", "missing", "directory", "case"])("does not accept a %s-mismatched attachment copy", scenario => {
    archived(); const data = input();
    if (scenario === "hash") data.entries[0].sha256 = "c".repeat(64);
    if (scenario === "size") data.entries[0].bytes = 13;
    if (scenario === "missing") data.entries.shift();
    if (scenario === "directory") (data.entries[0] as any).directory = true;
    if (scenario === "case") data.entries[0].path = data.entries[0].path.replace(".png", ".PNG");
    const item = previewManagedFileReferences(db, data, () => {}).references.find(item => item.location === "derived-copy")!;
    expect(item.status).toBe(({ hash: "content-mismatch", size: "content-mismatch", missing: "missing-original", directory: "type-mismatch", case: "portable-path-conflict" })[scenario]);
    expect(item.proposedPath).toBeUndefined();
  });
  it.each(["message-missing", "message-owner", "message-copy", "registry-owner", "registry-id", "duplicate-attachment"])("blocks %s even when copy bytes match", scenario => {
    archived();
    if (scenario === "message-missing") db.exec("DELETE FROM ai_messages");
    if (scenario === "message-owner") change("ai_messages", value => { value.conversationId = randomUUID(); });
    if (scenario === "message-copy") change("ai_messages", value => { value.attachments[0].name = "other.png"; });
    if (scenario === "registry-owner") change("ai_attachment_archives", value => { value.conversationId = randomUUID(); });
    if (scenario === "registry-id") db.prepare("UPDATE ai_attachment_archives SET attachment_id = ?").run(randomUUID());
    if (scenario === "duplicate-attachment") change("ai_messages", value => { value.attachments.push(value.attachments[0]); });
    const item = copies()[0]; expect(item.status).toBe("identity-mismatch"); expect(item.proposedPath).toBeUndefined(); expect(item.relativePath).toBeUndefined();
  });
  it.each(["recycled", "unknown"])("keeps %s messages unavailable even if the original directory was manually returned", state => {
    archived(); db.prepare("INSERT INTO ai_attachment_recycling VALUES (?,?,?)").run(messageId, conversationId, JSON.stringify({ state, messageId }));
    expect(copies()[0]).toMatchObject({ status: "recycled-or-unknown" }); expect(copies()[0].proposedPath).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM ai_attachment_recycling").get()).toEqual({ n: 1 });
  });
  it("does not let a disagreeing recycling journal identifier unblock either message", () => {
    archived(); db.prepare("INSERT INTO ai_attachment_recycling VALUES (?,?,?)").run(randomUUID(), conversationId, JSON.stringify({ messageId }));
    expect(copies()[0].status).toBe("recycled-or-unknown");
  });
  it("reports message-owned copies whose registration has disappeared instead of silently omitting them", () => {
    archived(); db.exec("DELETE FROM ai_attachment_archives");
    expect(copies()).toEqual([expect.objectContaining({ source: "ai_messages", field: "@derived/attachments/0", status: "identity-mismatch" })]);
  });
  it("refuses ambiguous repeated archive registrations even in a structurally ordinary damaged table", () => {
    archived(); db.exec("INSERT INTO ai_attachment_archives SELECT * FROM ai_attachment_archives");
    expect(copies()).toHaveLength(2); expect(copies().every(item => item.status === "identity-mismatch")).toBe(true);
  });
  it.each(["../unsafe.png", "bad.xxxxxxxxxxx", "bad.png:stream"])("rejects archive extension recipe %s without returning untrusted paths", name => {
    archived(); change("ai_messages", value => { value.attachments[0].name = name; }); change("ai_attachment_archives", value => { value.attachment.name = name; });
    const item = copies()[0];
    // A source display name never supplies a directory. A valid final extension
    // remains harmless, even when the display name contains separators.
    expect(item.status).toBe(name === "../unsafe.png" ? "verified-file" : "invalid-path");
    expect(JSON.stringify(item)).not.toContain(name);
  });
  it.each(["duplicate", "missing", "foreign-project", "foreign-reference", "traversal", "bad-backup-id"])("rejects %s workbench copy metadata", scenario => {
    workbench();
    if (scenario === "bad-backup-id") db.exec("UPDATE ai_generation_plan_backups SET id = '../unsafe'");
    else change("ai_generation_plan_backups", value => {
      if (scenario === "duplicate") { value.references.push(value.references[0]); value.mediaCopies.push(value.mediaCopies[0]); }
      if (scenario === "missing") value.mediaCopies = [];
      if (scenario === "foreign-project") value.references[0].projectId = randomUUID();
      if (scenario === "foreign-reference") value.mediaCopies[0].referenceId = randomUUID();
      if (scenario === "traversal") value.mediaCopies[0].fileName = `../${attachmentId}.png`;
    });
    const item = copies()[0]; expect(item.status).toBe(scenario === "traversal" ? "invalid-path" : "identity-mismatch"); expect(item.proposedPath).toBeUndefined();
  });
  it("never makes history copies selectable as mutable current-file paths", () => {
    archived(); workbench(); const report = preview();
    for (const item of report.references.filter(value => value.location === "derived-copy")) {
      expect(() => selectManagedFileRebindReferences(report, { previewToken: report.token, referenceTokens: [item.selectionToken] })).toThrow();
    }
  });
  it("binds source identity columns, copy order and destination into the preview", () => {
    archived(); const first = preview().token; expect(preview().token).toBe(first);
    db.prepare("UPDATE ai_attachment_archives SET conversation_id = ?").run(randomUUID()); expect(preview().token).not.toBe(first);
  });
  it("does not invent a copy for legacy records without copy metadata", () => {
    db.prepare("INSERT INTO ai_generation_plan_backups VALUES (?,?,?)").run(backupId, conversationId, JSON.stringify({ references: [] }));
    expect(copies()).toEqual([]); expect(preview().exclusions.join(" ")).toContain("legacy");
  });
  it("pins all ownership and journal reads to main rather than temporary shadow tables", () => {
    archived(); db.exec("CREATE TEMP TABLE ai_messages (id TEXT, conversation_id TEXT, data_json TEXT); CREATE TEMP TABLE ai_attachment_recycling (message_id TEXT, snapshot_json TEXT)");
    db.prepare("INSERT INTO temp.ai_attachment_recycling VALUES (?,?)").run(messageId, JSON.stringify({ messageId }));
    expect(copies()[0].status).toBe("verified-file");
  });
  it("fails rather than truncating excessive derived metadata, and checks cancellation", () => {
    const collect = managedDerivedFileReferences(0, () => {});
    expect(() => collect.observe({ source: "ai_attachment_archives", ordinal: "1", recordFingerprint: "a".repeat(64) }, {}, { attachment: attachment() })).toThrow(/上限/);
    expect(() => managedDerivedFileReferences(10, () => { throw Error("cancelled"); }).finish()).toThrow(/cancelled/);
    expect(() => managedDerivedFileReferences(10, () => { throw Error("cancelled"); }).observe({ source: "ai_messages", ordinal: "1", recordFingerprint: "a".repeat(64) }, {}, {})).toThrow(/cancelled/);
  });
});
