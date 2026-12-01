import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import Module, { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

// Actual compiled services, controlled MCP, SQLite and vendored media tools.
// Only speech responses and native approval are synthetic. Keep every attempt
// and fixture; never load production main, installed profiles or credentials.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-archive-audio-proof-"));
const attempt = path.join(root, "test-results", `ai-archive-audio-${attemptId}`); fs.mkdirSync(attempt, { recursive: true });
const record = (status, extra = {}) => fs.writeFileSync(path.join(attempt, "attempt.json"), JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2));
record("running");
const compiled = path.join(root, "dist-electron"), productionMain = path.join(compiled, "main/main.js"), originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  assert.notEqual(Module._resolveFilename(request, parent, isMain), productionMain, "Production main is out of scope");
  return originalLoad.call(this, request, parent, isMain);
};
globalThis.fetch = async () => { throw Error("No network is permitted in archived audio verification"); };
const children = []; let database, store, workspace, archive, transcription, server, id, sequence = 0;
async function close() { server?.close(); await transcription?.drain(); await workspace?.drainPending(); database?.close(); database = undefined; }
function start(executable, args, options) {
  const child = spawn(executable, args, options), entry = { child, name: path.basename(executable), args, closed: false };
  entry.completion = new Promise(resolve => child.once("close", (code, signal) => { entry.closed = true; entry.code = code; entry.signal = signal; resolve(); }));
  children.push(entry); return child;
}
function wav(pcm) {
  const header = Buffer.alloc(44); header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40); return Buffer.concat([header, pcm]);
}

try {
  const bindings = ["scripts/verify-ai-archive-audio.mjs", "tests/ai-archive-audio.test.ts", "tests/ai-engine.integration.test.ts", "tests/ai-audio-transcription.test.ts",
    "tests/ai-audio-transcription-ipc.test.ts", "tests/ai-audio-transcription-ui.test.ts", "tests/ai-text-approval.test.ts", "tests/fixtures/ai-media.json", "package.json", "package-lock.json", "src/renderer/AiAudioTranscription.tsx",
    ...["attachment-archive", "attachments", "workspace", "tool-server", "service", "audio-transcription", "audio-preparation", "media", "media-binaries", "ipc", "text-approval", "store"].flatMap(name => [`src/main/ai/${name}.ts`, `dist-electron/main/ai/${name}.js`]),
    "src/shared/audio-transcription.ts", "dist-electron/shared/audio-transcription.js", "src/shared/media-toolchain.json", "src/core/database.ts", "dist-electron/core/database.js"];
  const buildHashes = Object.fromEntries(bindings.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
  const load = name => require(path.join(compiled, name));
  const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
  const { AiWorkspaceService } = load("main/ai/workspace.js"), { AiAttachmentService } = load("main/ai/attachments.js");
  const { AiAttachmentArchive } = load("main/ai/attachment-archive.js"), { AiAudioTranscription } = load("main/ai/audio-transcription.js");
  const { AiSkillManager } = load("main/ai/skills.js"), { AiToolServer, AI_FILE_TOOLS, AI_ATTACHMENT_TOOLS, AI_AUDIO_TOOLS } = load("main/ai/tool-server.js");
  const { AiMediaProcessor, resolveAiMediaBinary } = load("main/ai/media.js");
  const mediaBinaries = Object.fromEntries(["ffmpeg", "ffprobe"].map(name => { const file = resolveAiMediaBinary(name); return [name, { path: file, sha256: hash(fs.readFileSync(file)) }]; }));
  const content = path.join(temporary, "content"); fs.mkdirSync(content);
  const processor = new AiMediaProcessor({ spawnProcess: start }), uploads = [], approvals = []; let approval = true, loseResponse = false;
  const transcribe = async (url, options) => {
    assert.equal(url, "https://fixture.invalid/v1/audio/transcriptions"); assert.equal(options.method, "POST"); assert.equal(options.redirect, "error");
    assert.deepEqual([...options.body.keys()].sort(), ["file", "model"]); assert.equal(options.body.get("model"), "gpt-transcribe");
    const row = database.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE json_extract(data_json, '$.receipt.status') = 'transcribing'").get();
    assert.ok(row, "Paid intent must exist before fetch"); const receipt = JSON.parse(row.data_json).receipt;
    const segment = receipt.segments.find(part => part.status === "sending"); assert.ok(segment);
    const file = options.body.get("file"), bytes = Buffer.from(await file.arrayBuffer());
    assert.equal(file.name, `audio-${String(segment.index + 1).padStart(3, "0")}.wav`); assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(bytes.length, bytes.readUInt32LE(40) + 44); assert.equal(hash(bytes), segment.sha256); assert.ok(bytes.length < 25_000_000);
    uploads.push({ requestId: receipt.requestId, index: segment.index, bytes });
    if (loseResponse) throw Error("isolated lost response, never a real provider");
    return Response.json({ text: `fixture segment ${segment.index + 1}; not real speech recognition`, languages: [{ code: "zh" }] });
  };
  function open() {
    database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3")); store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    id ??= store.create().conversation.id; workspace = new AiWorkspaceService(store, database, undefined, processor);
    archive = new AiAttachmentArchive(store, workspace, undefined, processor); transcription = new AiAudioTranscription(store, workspace, transcribe, undefined, archive);
    transcription.setConfirmation(async input => { assert.ok(input.archive); approvals.push(input); return approval; });
    server = new AiToolServer(workspace, new AiSkillManager(path.join(temporary, "private-ai")), () => ({ conversationId: id, turnToken: "archive-audio-proof" }), undefined, undefined, archive, undefined, undefined, transcription);
  }
  const rpc = async (method, params) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }) }));
    assert.equal(response.status, 200); return (await response.json()).result;
  };
  const call = (name, args) => rpc("tools/call", { name, arguments: args });
  const successful = async (name, args) => {
    const result = await call(name, args); assert.notEqual(result.isError, true, result.content[0]?.text);
    assert.ok(!JSON.stringify(result).includes("ai-chat-attachments")); assert.ok(!JSON.stringify(result).includes("fixture-only-not-a-user-key")); return JSON.parse(result.content[0].text);
  };
  const save = async (file, expected) => {
    new AiAttachmentService(store, workspace).add(id, [file]); const messageId = randomUUID();
    const stage = await archive.stage(id, messageId, store.getConversation(id).draftAttachments, new AbortController().signal, () => {});
    const message = { id: messageId, conversationId: id, role: "user", text: "isolated synthetic audio/video", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); store.update(id, { draftAttachments: [] });
    const copy = path.join(temporary, "ai-chat-attachments", messageId, `${stage.attachments[0].id}${path.extname(file)}`);
    assert.equal(hash(fs.readFileSync(copy)), hash(expected)); assert.equal(hash(fs.readFileSync(file)), hash(expected));
    assert.equal(path.dirname(file), content); fs.unlinkSync(file);
    return { message, copy, original: file, expected, attachment: { messageId, attachmentId: stage.attachments[0].id } };
  };
  open(); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key"); const grant = { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }; workspace.grant(id, grant); transcription.configure(true);
  const names = (await rpc("tools/list", {})).tools.map(tool => tool.name).sort(); assert.deepEqual(names, [...AI_FILE_TOOLS, ...AI_ATTACHMENT_TOOLS, ...AI_AUDIO_TOOLS].sort());
  const pcm = Buffer.alloc(300.125 * 32000);
  for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE(offset / 2 * 131 % 60000 - 30000, offset);
  const audioPath = path.join(content, "audio.wav"), audioBytes = wav(pcm); fs.writeFileSync(audioPath, audioBytes);
  const videoPath = path.join(content, "video.mp4"), videoBytes = Buffer.from(require("../tests/fixtures/ai-media.json").portraitAudio1, "base64");
  // The shipped analysis build intentionally has no lavfi or video muxer.
  // Use the existing synthetic video and an independent local audio baseline.
  fs.writeFileSync(videoPath, videoBytes); let videoPcm, videoDuration;
  await processor.withAudio(videoPath, {}, async audio => {
    videoPcm = Buffer.concat(await Promise.all(audio.chunks.map(async chunk => (await audio.readChunk(chunk.index)).subarray(44))));
    videoDuration = audio.durationSeconds; assert.ok(videoPcm.length > 0); assert.equal(hash(videoPcm), audio.audioSha256);
  });
  const video = await save(videoPath, videoBytes), audio = await save(audioPath, audioBytes);
  const tamperPath = path.join(content, "tamper.wav"), shortAudio = wav(videoPcm); fs.writeFileSync(tamperPath, shortAudio); const tamper = await save(tamperPath, shortAudio);
  const beforeInvalid = children.length;
  for (const invalid of [{ requestId: randomUUID() }, { requestId: randomUUID(), path: audio.original, attachment: audio.attachment }, { requestId: randomUUID(), attachment: { ...audio.attachment, approved: true } }]) assert.equal((await call("transcribe_audio", invalid)).isError, true);
  workspace.grant(id, { ...grant, cloudAnalysis: false }); assert.equal((await call("transcribe_audio", { requestId: randomUUID(), attachment: audio.attachment })).isError, true); workspace.grant(id, grant);
  assert.equal(children.length, beforeInvalid); assert.equal(uploads.length, 0); assert.equal(approvals.length, 0);
  const audioInput = { requestId: randomUUID(), attachment: audio.attachment }, result = await successful("transcribe_audio", audioInput);
  assert.equal(result.status, "completed"); assert.equal(result.durationSeconds, 300.125); assert.equal(result.completeSource, true); assert.equal(result.sourceSha256, hash(audioBytes)); assert.equal(result.audioSha256, hash(pcm));
  assert.deepEqual(Buffer.concat(uploads.filter(item => item.requestId === audioInput.requestId).map(item => item.bytes.subarray(44))), pcm); assert.equal(result.segments.length, 2);
  assert.equal(approvals[0].archive.messageId, audio.message.id); assert.equal(approvals[0].archive.attachmentId, audio.attachment.attachmentId); assert.equal(approvals[0].sourceSha256, hash(audioBytes));
  const videoInput = { requestId: randomUUID(), attachment: video.attachment }, videoResult = await successful("transcribe_audio", videoInput);
  assert.equal(videoResult.status, "completed"); assert.equal(videoResult.durationSeconds, videoDuration); assert.deepEqual(uploads.at(-1).bytes.subarray(44), videoPcm);
  approval = false; const beforeCancel = uploads.length; assert.equal((await successful("transcribe_audio", { requestId: randomUUID(), attachment: video.attachment })).status, "cancelled"); assert.equal(uploads.length, beforeCancel); approval = true;
  loseResponse = true; const unknownInput = { requestId: randomUUID(), attachment: video.attachment };
  assert.equal((await successful("transcribe_audio", unknownInput)).status, "unknown"); loseResponse = false;
  const uploadsBeforeDuplicate = uploads.length, approvalsBeforeDuplicate = approvals.length;
  assert.match((await successful("transcribe_audio", { requestId: randomUUID(), attachment: tamper.attachment })).error, /未换编号重复上传/);
  assert.equal(uploads.length, uploadsBeforeDuplicate); assert.equal(approvals.length, approvalsBeforeDuplicate);
  const beforeTamper = children.length; fs.writeFileSync(tamper.copy, Buffer.alloc(tamper.expected.length, 65));
  assert.equal((await successful("transcribe_audio", { requestId: randomUUID(), attachment: tamper.attachment })).status, "failed"); assert.equal(children.length, beforeTamper);
  const inspection = transcription.inspectStorage(audioInput.requestId); assert.equal((await transcription.clearStorageText(audioInput.requestId, inspection.token, async () => true)).cleared, true);
  const savedMessages = store.get(id).messages; await close(); open(); transcription.configure(false); store.clearKey();
  const beforeReopenRead = children.length;
  const resumed = await successful("transcribe_audio", audioInput); assert.equal(resumed.status, "completed"); assert.equal(resumed.text, ""); assert.ok(resumed.textClearedAt); assert.deepEqual(resumed.archive, result.archive);
  assert.equal((await successful("transcribe_audio", unknownInput)).status, "unknown");
  assert.equal((await successful("audio_transcriptions", { requestId: videoInput.requestId })).text, videoResult.text); assert.equal(children.length, beforeReopenRead); assert.equal(uploads.length, uploadsBeforeDuplicate);
  assert.deepEqual(store.get(id).messages, savedMessages); assert.deepEqual(store.getConversation(id).workspace, grant);
  for (const saved of [audio, video]) { assert.equal(fs.existsSync(saved.original), false); assert.equal(hash(fs.readFileSync(saved.copy)), hash(saved.expected)); }
  const jobs = database.db.prepare("SELECT count(*) AS count FROM jobs").get().count; assert.equal(jobs, 0); await close();
  await Promise.all(children.map(entry => entry.completion)); assert.ok(children.every(entry => entry.closed && entry.code === 0));
  for (const [file, expected] of Object.entries(buildHashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected, `Source/build changed: ${file}`);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), runtime: process.version, temporary, buildHashes, mediaBinaries,
    actualCompiledMcp: true, sqliteReopened: true, sourceOriginalsAbsent: true, archivedWavAndVideoDecoded: true, sampleIdenticalWavPcm: true, videoPcmMatchesIndependentLocalDecode: true,
    full300125msCoverage: true, twoSequentialSegments: true, archiveProvenanceInConsentAndReceipt: true, cancelSendsNothing: true,
    unknownRetainedAndNewIdDuplicateBlocked: true, clearedTextDoesNotResend: true, retryWithDisabledServiceAndNoKey: true,
    currentCloudPermissionRequired: true, malformedSourcesRejected: true, corruptionRejectedBeforeDecoder: true, privateArchivePathsNotReturned: true,
    validArchiveBytesPreserved: true, messagesPreserved: true, platformUpload: false, generationJobs: jobs, mcpCalls: sequence, toolCount: names.length,
    approvalCallbacks: approvals.length, syntheticTranscriptionRequests: uploads.length,
    mediaProcesses: children.map(({ name, code, signal }) => ({ name, code, signal })), activeMediaProcesses: 0,
    realModelOrTranscriptionOrPlatformRequests: 0, productionMainStarted: false, installedProfilesRead: false, macVerified: false };
  const bytes = JSON.stringify(report, null, 2); fs.writeFileSync(path.join(attempt, "report.json"), bytes); fs.writeFileSync(path.join(root, "test-results/ai-archive-audio.json"), bytes);
  record("passed", { reportSha256: hash(bytes) }); console.log(bytes);
} catch (error) {
  for (const entry of children) if (!entry.closed) entry.child.kill(); await Promise.all(children.map(entry => entry.completion));
  await close().catch(() => undefined); record("failed", { error: String(error.stack ?? error), mediaProcesses: children.map(({ name, closed, code }) => ({ name, closed, code })) }); throw error;
}
