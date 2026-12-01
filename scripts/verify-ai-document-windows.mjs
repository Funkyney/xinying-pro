import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import ts from "typescript";

// Offline compiled workers, controlled MCP and isolated SQLite. No production
// main, installed profile, model provider or platform adapter.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const { AiDocumentParser } = require(path.join(root, "dist-electron/main/ai/documents.js"));
const { resolveAiDocumentWindow } = require(path.join(root, "dist-electron/main/ai/document-window.js"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const bindings = ["scripts/verify-ai-document-windows.mjs", "src/shared/ai-contracts.ts", "tests/fixtures/ai-documents.ts",
  "tests/ai-document-windows.test.ts", "tests/ai-document-snapshot.test.ts", "tests/ai-documents.test.ts", "tests/ai-tool-server.test.ts", "tests/ai-engine.integration.test.ts",
  "tests/ai-archive-document-windows.test.ts", "tests/ai-attachment-archive.test.ts", "tests/ai-attachment-tools.test.ts", "package.json", "package-lock.json",
  ...["document-worker", "document-window", "document-snapshot", "documents", "workspace", "tool-server", "service", "attachment-archive", "attachments", "store"].flatMap(name => [`src/main/ai/${name}.ts`, `dist-electron/main/ai/${name}.js`]),
  "src/core/database.ts", "dist-electron/core/database.js"];
const buildHashes = Object.fromEntries(bindings.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
const attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-document-archives-"));
const evidence = path.join(root, "test-results"), attempt = path.join(evidence, `ai-document-windows-${attemptId}`); fs.mkdirSync(attempt, { recursive: true });
const record = (status, extra = {}) => fs.writeFileSync(path.join(attempt, "attempt.json"), JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2));
record("running");
const workers = [], exits = [];
function verifySnapshotContentGuard() {
  const { readAiDocumentSnapshot } = require(path.join(root, "dist-electron/main/ai/document-snapshot.js"));
  const file = path.join(temporary, "same-size-timestamp-fixture.docx"); fs.writeFileSync(file, "first");
  const lstat = fs.lstatSync, fstat = fs.fstatSync;
  // Model coarse/restored filesystem timestamps explicitly. Actual bytes,
  // descriptors and inode identity remain real; this is not a timing claim.
  const fixed = stat => Object.assign(stat, { mtimeMs: 123456000, ctimeMs: 456789000 });
  try {
    fs.lstatSync = (...args) => fixed(lstat(...args)); fs.fstatSync = (...args) => fixed(fstat(...args));
    const original = readAiDocumentSnapshot(file); original.assertCurrent(file);
    fs.writeFileSync(file, "other"); assert.throws(() => original.assertCurrent(file), /解析期间发生变化/);
    assert.equal(original.bytes.toString(), "first"); assert.notEqual(readAiDocumentSnapshot(file).sourceVersion, original.sourceVersion);
    return { unchangedAccepted: true, sameSizeRewriteRejected: true, sourceVersionChanged: true, actualFileBytes: true, timestampMetadata: "explicit frozen fixture, not OS timing proof" };
  } finally { fs.lstatSync = lstat; fs.fstatSync = fstat; }
}
async function verifyWorkspaceSourceRecheck() {
  const load = name => require(path.join(root, "dist-electron", name));
  const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js"), { AiWorkspaceService } = load("main/ai/workspace.js");
  const content = path.join(temporary, "mutable-workspace"); fs.mkdirSync(content);
  const database = new XinyingDatabase(path.join(temporary, "mutable-workspace.sqlite3")); let workspace;
  const observed = [];
  try {
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }), id = store.create().conversation.id;
    for (const kind of ["legacy", "window"]) {
      let finish; const parse = () => new Promise(resolve => { finish = resolve; });
      workspace = new AiWorkspaceService(store, database, { parse, read: parse });
      workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
      const file = path.join(content, `${kind}.docx`); fs.writeFileSync(file, "first"); const before = fs.statSync(file);
      const pending = kind === "legacy" ? workspace.readContent(id, file, true) : workspace.readDocument(id, file, {}, true);
      assert.equal(typeof finish, "function"); fs.writeFileSync(file, "other"); fs.utimesSync(file, before.atime, before.mtime);
      finish({ format: "docx", text: "must-not-return-old-text", truncated: false, warnings: [], selection: { kind: "docx" }, offset: 0, nextOffset: null, nextSelection: null });
      await assert.rejects(pending, /解析期间发生变化/); assert.equal(workspace.audit(id)[0].allowed, false);
      await workspace.drainPending(); observed.push(kind);
    }
    assert.equal(database.db.pragma("integrity_check", { simple: true }), "ok");
    return { actualCompiledWorkspace: true, syntheticDeferredParser: true, staleTextRejected: observed, originalMtimeRestored: true, generationJobs: database.db.prepare("SELECT count(*) AS count FROM jobs").get().count };
  } finally { await workspace?.drainPending(); database.close(); }
}
async function verifyArchivedDocuments(parser, fixture) {
  const load = name => require(path.join(root, "dist-electron", name));
  const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
  const { AiWorkspaceService } = load("main/ai/workspace.js"), { AiAttachmentService } = load("main/ai/attachments.js");
  const { AiAttachmentArchive } = load("main/ai/attachment-archive.js"), { AiToolServer } = load("main/ai/tool-server.js"), { AiSkillManager } = load("main/ai/skills.js");
  const content = path.join(temporary, "content"); fs.mkdirSync(content);
  const databasePath = path.join(temporary, "fixture.sqlite3"), codec = { available: () => false, encrypt: value => value, decrypt: value => value };
  let database, store, workspace, archive, server, id, active, sequence = 0;
  const open = () => {
    database = new XinyingDatabase(databasePath); store = new AiStore(database, codec); id ??= store.create().conversation.id;
    workspace = new AiWorkspaceService(store, database, parser); archive = new AiAttachmentArchive(store, workspace, parser);
    active = { conversationId: id, turnToken: "compiled-archive-document-turn" };
    server = new AiToolServer(workspace, new AiSkillManager(path.join(temporary, "private-ai")), () => active, undefined, undefined, archive);
  };
  const raw = async args => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name: "read_chat_attachment", arguments: args } }) }));
    assert.equal(response.status, 200); return (await response.json()).result;
  };
  const read = async args => { const result = await raw(args); assert.notEqual(result.isError, true, result.content[0].text); return JSON.parse(result.content[0].text); };
  const ids = message => ({ messageId: message.id, attachmentId: message.attachments[0].id });
  try {
    open(); const grant = { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }; workspace.grant(id, grant);
    const sources = { "brief.docx": fixture.wordFixture("镜".repeat(120_000) + "ARCHIVE_COMPILED_TAIL"), "story.pdf": fixture.pdfFixture(105), "budget.xlsx": fixture.workbookFixture(false, "长".repeat(120_010)) };
    const messages = [];
    for (const [name, bytes] of Object.entries(sources)) {
      const original = path.join(content, name); fs.writeFileSync(original, bytes); store.update(id, { draftAttachments: [] });
      new AiAttachmentService(store, workspace).add(id, [original]); const messageId = randomUUID();
      const stage = await archive.stage(id, messageId, store.getConversation(id).draftAttachments, new AbortController().signal, () => {});
      const message = { id: messageId, conversationId: id, role: "user", text: "isolated document fixture", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() };
      stage.commit(() => store.saveMessage(message)); store.update(id, { draftAttachments: [] }); messages.push(message);
      assert.equal(path.dirname(original), content); assert.equal(hash(fs.readFileSync(original)), hash(bytes)); fs.unlinkSync(original);
    }
    const [word, pdf, book] = messages;
    const first = await read({ ...ids(word), document: { maxCharacters: 5 } });
    const tail = await read({ ...ids(word), document: { selection: first.selection, offset: 120_000, sourceVersion: first.sourceVersion } });
    assert.ok(tail.text.includes("ARCHIVE_COMPILED_TAIL")); assert.equal(tail.sourceVersion, first.sourceVersion);
    const pages = await read({ ...ids(pdf), document: { selection: { kind: "pdf", startPage: 101, pageCount: 5 } } });
    assert.ok(pages.text.includes("Director script page 105"));
    const sheet = await read({ ...ids(book), document: { selection: { kind: "xlsx", startSheet: 2, sheetCount: 1 } } });
    assert.deepEqual(sheet.sheets, ["预算"]); assert.ok(sheet.text.includes("500 [公式：=SUM(B1:B4)；未执行]"));
    for (const result of [first, tail, pages, sheet]) { assert.equal(result.readyForEdit, false); assert.equal(result.version, undefined); assert.ok(!JSON.stringify(result).includes("ai-chat-attachments")); }
    const saved = store.get(id); server.close(); await workspace.drainPending(); database.close(); database = undefined;
    open(); assert.deepEqual(store.get(id), saved);
    const resumed = await read({ ...ids(word), document: { selection: first.selection, offset: 120_000, sourceVersion: first.sourceVersion } });
    assert.equal(resumed.sourceVersion, first.sourceVersion); assert.equal(resumed.text, tail.text);
    workspace.grant(id, { ...grant, cloudAnalysis: false });
    assert.equal((await raw({ ...ids(word), document: {} })).isError, true); workspace.grant(id, grant);
    assert.deepEqual(store.get(id).messages, saved.messages); assert.deepEqual(store.getConversation(id).workspace, grant);
    for (const name of Object.keys(sources)) assert.equal(fs.existsSync(path.join(content, name)), false);
    assert.equal(database.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0);
    return { actualCompiledMcp: true, sqliteReopened: true, originalsAbsent: true, archivedWordTail: true, archivedPdf101To105: true,
      archivedHiddenSheet: true, sameArchiveVersion: true, cachedReadStillNeedsCloudPermission: true, messagesPreserved: true,
      sourcePathsPrivateArchiveNotExposed: true, platformUpload: false, generationJobs: 0, mcpCalls: sequence };
  } finally { server?.close(); await workspace?.drainPending(); database?.close(); }
}
try {
  const sourceSnapshotGuard = verifySnapshotContentGuard(), workspaceSourceRecheck = await verifyWorkspaceSourceRecheck();
  // Reuse the genuine synthetic fixture format used by the unit tests, without
  // writing generated source or documents into any user directory.
  const fixture = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(root, "tests/fixtures/ai-documents.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("require", "exports", code)(require, fixture);
  const parser = new AiDocumentParser({ createWorker: options => {
    const worker = new Worker(path.join(root, "dist-electron/main/ai/document-worker.js"), options); workers.push(worker);
    worker.once("exit", code => exits.push(code)); return worker;
  } });
  const word = fixture.wordFixture("镜".repeat(120_000) + "COMPILED_WORD_TAIL");
  const prefix = await parser.parse(word, ".docx"); assert.equal(prefix.text.length, 120_000); assert.equal(prefix.truncated, true);
  const tail = await parser.read(word, ".docx", { offset: 120_000 }); assert.ok(tail.text.includes("COMPILED_WORD_TAIL")); assert.equal(tail.nextOffset, null);
  const pdf = await parser.read(fixture.pdfFixture(105), ".pdf", { selection: { kind: "pdf", startPage: 101, pageCount: 5 } });
  assert.ok(pdf.text.includes("Director script page 101")); assert.ok(pdf.text.includes("Director script page 105"));
  assert.ok(!pdf.text.includes("Director script page 100")); assert.equal(pdf.nextOffset, null); assert.equal(pdf.nextSelection, null);
  const book = fixture.workbookFixture(false, "长".repeat(120_010));
  const oldBook = await parser.parse(book, ".xlsx"); assert.deepEqual(oldBook.sheets, ["分镜"]); assert.equal(oldBook.truncated, true);
  const sheet = await parser.read(book, ".xlsx", { selection: { kind: "xlsx", startSheet: 2, sheetCount: 1 } });
  assert.deepEqual(sheet.sheets, ["预算"]); assert.equal(sheet.totalSheets, 2); assert.ok(sheet.text.includes("500 [公式：=SUM(B1:B4)；未执行]"));
  await assert.rejects(parser.read(word, ".docx", { offset: 1_000_000 }), /偏移超出/);
  assert.deepEqual(resolveAiDocumentWindow(".pdf", {}).selection, { kind: "pdf", startPage: 1, pageCount: 10 });
  const archiveWorkflow = await verifyArchivedDocuments(parser, fixture);
  assert.equal(workers.length, 11); assert.equal(exits.length, workers.length); assert.ok(workers.every(worker => worker.threadId === -1));
  for (const [file, expected] of Object.entries(buildHashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected, `Source/build changed: ${file}`);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), runtime: process.version,
    workerPath: "dist-electron/main/ai/document-worker.js", workersStarted: workers.length, actualWorkerExits: exits, activeWorkers: 0,
    docxTail: true, pdfPages101To105: true, lateHiddenSheet: true, oldPrefixLimitsPreserved: true, outOfRangeRejected: true,
    archiveWorkflow, sourceSnapshotGuard, workspaceSourceRecheck, temporary, buildHashes, realModelOrPlatformRequests: 0, productionMainStarted: false, installedProfilesRead: false, macVerified: false };
  const bytes = JSON.stringify(report, null, 2); fs.writeFileSync(path.join(attempt, "report.json"), bytes);
  fs.writeFileSync(path.join(evidence, "ai-document-windows.json"), bytes); record("passed", { reportSha256: hash(bytes) });
  console.log(bytes);
} catch (error) {
  await Promise.all(workers.filter(worker => worker.threadId !== -1).map(worker => worker.terminate()));
  record("failed", { error: String(error.stack ?? error), actualWorkerExits: exits }); throw error;
}
