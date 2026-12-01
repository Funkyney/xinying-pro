import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import sharp from "sharp";

// Compiled controlled MCP/archive/SQLite and real offline media binaries. Never
// start the production main, load an installed profile, or contact a provider.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const attemptId = randomUUID(), startedAt = new Date().toISOString();
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-archive-video-proof-"));
const attempt = path.join(root, "test-results", `ai-archive-video-${attemptId}`); fs.mkdirSync(attempt, { recursive: true });
const record = (status, extra = {}) => fs.writeFileSync(path.join(attempt, "attempt.json"), JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2));
record("running");
const workers = [], workerExits = [], children = [];
let database, store, workspace, archive, server, id, sequence = 0;
async function close() { server?.close(); await workspace?.drainPending(); database?.close(); database = undefined; }

try {
  const bindings = ["scripts/verify-ai-archive-video.mjs", "tests/ai-archive-video.test.ts", "tests/ai-engine.integration.test.ts", "tests/fixtures/ai-media.json",
    "tests/ai-attachment-archive.test.ts", "tests/ai-attachment-tools.test.ts", "tests/ai-tool-server.test.ts", "tests/ai-video-storyboard.test.ts", "tests/ai-video-endpoint.test.ts",
    "src/shared/ai-contracts.ts", "package.json", "package-lock.json",
    ...["attachment-archive", "attachments", "workspace", "tool-server", "service", "media", "media-binaries", "media-schema", "image-worker", "store"].flatMap(name => [`src/main/ai/${name}.ts`, `dist-electron/main/ai/${name}.js`]),
    "src/core/database.ts", "dist-electron/core/database.js"];
  const buildHashes = Object.fromEntries(bindings.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
  const load = name => require(path.join(root, "dist-electron", name));
  const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
  const { AiWorkspaceService } = load("main/ai/workspace.js"), { AiAttachmentService } = load("main/ai/attachments.js");
  const { AiAttachmentArchive } = load("main/ai/attachment-archive.js"), { AiSkillManager } = load("main/ai/skills.js");
  const { AiToolServer, AI_FILE_TOOLS, AI_ATTACHMENT_TOOLS } = load("main/ai/tool-server.js");
  const { AiMediaProcessor, resolveAiMediaBinary } = load("main/ai/media.js");
  const mediaBinaries = Object.fromEntries(["ffmpeg", "ffprobe"].map(name => { const file = resolveAiMediaBinary(name); return [name, { path: file, sha256: hash(fs.readFileSync(file)) }]; }));
  const processor = new AiMediaProcessor({ createWorker: options => {
    const worker = new Worker(path.join(root, "dist-electron/main/ai/image-worker.js"), options); workers.push(worker); worker.once("exit", code => workerExits.push(code)); return worker;
  }, spawnProcess: (file, args, options) => {
    const child = spawn(file, args, options), entry = { name: path.basename(file), args: [...args], closed: false, exitCode: null, signal: null, child };
    entry.completion = new Promise(resolve => child.once("close", (code, signal) => { entry.closed = true; entry.exitCode = code; entry.signal = signal; resolve(); })); children.push(entry); return child;
  } });
  const databasePath = path.join(temporary, "fixture.sqlite3"), content = path.join(temporary, "content"); fs.mkdirSync(content);
  const codec = { available: () => false, encrypt: value => value, decrypt: value => value };
  const open = () => {
    database = new XinyingDatabase(databasePath); store = new AiStore(database, codec); id ??= store.create().conversation.id;
    workspace = new AiWorkspaceService(store, database, undefined, processor); archive = new AiAttachmentArchive(store, workspace, undefined, processor);
    server = new AiToolServer(workspace, new AiSkillManager(path.join(temporary, "private-ai")), () => ({ conversationId: id, turnToken: "compiled-historical-video" }), undefined, undefined, archive);
  };
  const rpc = async (method, params) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }) }));
    assert.equal(response.status, 200); return (await response.json()).result;
  };
  const args = message => ({ messageId: message.id, attachmentId: message.attachments[0].id });
  const call = (message, options) => rpc("tools/call", { name: "read_chat_attachment", arguments: { ...args(message), ...options } });
  const read = async (message, video) => {
    const result = await call(message, { video }); assert.notEqual(result.isError, true, result.content[0]?.text);
    assert.ok(!JSON.stringify(result).includes("ai-chat-attachments"));
    const metadata = JSON.parse(result.content[0].text); assert.equal(metadata.source, "archive"); assert.equal(metadata.readyForEdit, false);
    assert.equal(metadata.messageId, message.id); assert.equal(metadata.attachmentId, message.attachments[0].id);
    assert.equal(metadata.sha256, message.attachments[0].archive.sha256); assert.equal(metadata.version, undefined);
    return { metadata, content: result.content, images: result.content.filter(item => item.type === "image") };
  };
  const checkImages = async (images, ratio, edge) => {
    const stats = [];
    for (const image of images) {
      assert.equal(image.mimeType, "image/jpeg"); const decoded = sharp(Buffer.from(image.data, "base64")), metadata = await decoded.metadata(), channels = (await decoded.stats()).channels;
      assert.equal(metadata.format, "jpeg"); assert.ok(Math.abs(metadata.width / metadata.height - ratio) < 0.01); assert.ok(Math.max(metadata.width, metadata.height) <= edge);
      assert.ok(channels.every(channel => channel.stdev < 3), "generated uniform frames must not acquire colored stripes"); stats.push(channels.map(channel => channel.mean));
    }
    return stats;
  };
  open(); const grant = { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }; workspace.grant(id, grant);
  const names = (await rpc("tools/list", {})).tools.map(tool => tool.name).sort(); assert.deepEqual(names, [...AI_FILE_TOOLS, ...AI_ATTACHMENT_TOOLS].sort());
  const fixtures = require("../tests/fixtures/ai-media.json"), messages = [], originalHashes = {};
  for (const [name, fixture] of [["portrait.mp4", "portrait4"], ["landscape.mp4", "landscape4"], ["tamper-test.mp4", "portrait4"]]) {
    const original = path.join(content, name), bytes = Buffer.from(fixtures[fixture], "base64"); fs.writeFileSync(original, bytes); originalHashes[name] = hash(bytes);
    store.update(id, { draftAttachments: [] }); new AiAttachmentService(store, workspace).add(id, [original]); const messageId = randomUUID();
    const stage = await archive.stage(id, messageId, store.getConversation(id).draftAttachments, new AbortController().signal, () => {});
    const message = { id: messageId, conversationId: id, role: "user", text: "isolated synthetic video", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); store.update(id, { draftAttachments: [] }); messages.push(message);
    assert.equal(path.dirname(original), content); assert.equal(hash(fs.readFileSync(original)), originalHashes[name]); fs.unlinkSync(original);
  }
  const [portrait, landscape, tamper] = messages;
  const ordinary = await call(portrait, {}); assert.notEqual(ordinary.isError, true); assert.equal(JSON.parse(ordinary.content[0].text).media.kind, "video"); assert.equal(ordinary.content.filter(item => item.type === "image").length, 0);
  const specified = await read(portrait, { kind: "frame", seconds: 1.5 }); assert.equal(specified.metadata.seconds, 1.5); assert.equal(specified.images.length, 1); await checkImages(specified.images, 180 / 320, 1280);
  const beforeSampling = children.length, samples = await read(portrait, { kind: "storyboard" }); assert.equal(samples.images.length, 4);
  assert.deepEqual(samples.content.filter(item => item.type === "text").slice(1).map(item => JSON.parse(item.text).seconds), [0.5, 1.5, 2.5, 3.5]);
  assert.equal(children.slice(beforeSampling).filter(entry => entry.name.toLowerCase().startsWith("ffprobe")).length, 1); assert.equal(children.length - beforeSampling, 5);
  assert.equal(new Set(samples.images.map(image => image.data)).size, 4); const sampleColors = await checkImages(samples.images, 180 / 320, 768);
  const selected = await read(landscape, { kind: "storyboard", count: 2, startSeconds: 1, endSeconds: 3 }); assert.equal(selected.images.length, 2); await checkImages(selected.images, 320 / 180, 768);
  assert.deepEqual(selected.content.filter(item => item.type === "text").slice(1).map(item => JSON.parse(item.text).seconds), [1.5, 2.5]);
  const zero = await read(portrait, { kind: "frame", seconds: 0 }), beforeFirst = children.length;
  const first = await read(portrait, { kind: "endpoint", endpoint: "first" }), beforeLast = children.length;
  const last = await read(portrait, { kind: "endpoint", endpoint: "last" });
  assert.equal(first.metadata.extraction, "first-decoded-frame"); assert.equal(last.metadata.extraction, "decode-to-eof");
  const firstArgs = children.slice(beforeFirst, beforeLast).find(entry => entry.name.toLowerCase().startsWith("ffmpeg")).args;
  const lastArgs = children.slice(beforeLast).find(entry => entry.name.toLowerCase().startsWith("ffmpeg")).args;
  assert.equal(firstArgs[firstArgs.indexOf("-frames:v") + 1], "1"); assert.ok(!firstArgs.includes("-ss"));
  assert.ok(lastArgs.includes("-xerror") && lastArgs.includes("-update") && !lastArgs.includes("-ss") && !lastArgs.includes("-frames:v"));
  const [firstColor] = await checkImages(first.images, 180 / 320, 1280), [lastColor] = await checkImages(last.images, 180 / 320, 1280);
  const [zeroColor] = await checkImages(zero.images, 180 / 320, 1280);
  assert.ok(firstColor.every((value, index) => Math.abs(value - zeroColor[index]) < 3));
  assert.ok(firstColor.some((value, index) => Math.abs(value - sampleColors[0][index]) > 10), "the initial frame must not be replaced by the 0.5-second midpoint");
  assert.ok(lastColor.every((value, index) => Math.abs(value - sampleColors[3][index]) < 3));
  await sharp({ create: { width: 4 * 180, height: 320, channels: 3, background: "#181818" } }).composite(await Promise.all(samples.images.map(async (image, index) => ({ input: await sharp(Buffer.from(image.data, "base64")).resize(180, 320).toBuffer(), left: index * 180, top: 0 })))).jpeg().toFile(path.join(attempt, "portrait-storyboard.jpg"));
  const saved = store.get(id); await close(); open(); assert.deepEqual(store.get(id), saved);
  const resumed = await read(portrait, { kind: "endpoint", endpoint: "last" }); assert.equal(resumed.images[0].data, last.images[0].data);
  const beforeRejected = children.length; workspace.grant(id, { ...grant, cloudAnalysis: false }); assert.equal((await call(portrait, { video: { kind: "storyboard" } })).isError, true); workspace.grant(id, grant);
  for (const options of [{ video: { kind: "storyboard", count: 9 } }, { video: { kind: "storyboard", path: "private.mp4" } }, { video: { kind: "storyboard" }, offset: 0 }, { video: { kind: "storyboard" }, document: {} }]) assert.equal((await call(portrait, options)).isError, true);
  const tamperedFile = path.join(temporary, "ai-chat-attachments", tamper.id, `${tamper.attachments[0].id}.mp4`); fs.writeFileSync(tamperedFile, Buffer.alloc(tamper.attachments[0].size, 65));
  const rejected = await call(tamper, { video: { kind: "storyboard" } }); assert.equal(rejected.isError, true); assert.ok(!JSON.stringify(rejected).includes("ai-chat-attachments")); assert.equal(children.length, beforeRejected);
  for (const message of [portrait, landscape]) assert.equal(hash(fs.readFileSync(path.join(temporary, "ai-chat-attachments", message.id, `${message.attachments[0].id}.mp4`))), originalHashes[message.attachments[0].name]);
  assert.deepEqual(fs.readdirSync(content), []); assert.deepEqual(store.get(id).messages, saved.messages); assert.deepEqual(store.getConversation(id).workspace, grant);
  assert.equal(database.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0); await close();
  assert.equal(workerExits.length, workers.length); assert.ok(workers.every(worker => worker.threadId === -1)); assert.ok(children.every(entry => entry.closed && entry.exitCode === 0));
  for (const [file, expected] of Object.entries(buildHashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected, `Source/build changed: ${file}`);
  const report = { attemptId, startedAt, verifiedAt: new Date().toISOString(), runtime: process.version, temporary, buildHashes, mediaBinaries,
    actualCompiledMcp: true, sqliteReopened: true, originalsAbsent: true, validArchiveBytesPreserved: true, ordinaryPreviewStillSpecsOnly: true,
    timedPortraitAndLandscapePixels: true, actualFirstAndLastFrame: true, resumedLastFrameIdentical: true, oneProbeForFourSamples: true,
    currentCloudPermissionRequired: true, malformedOptionsRejected: true, corruptionRejectedBeforeDecoder: true, privateArchivePathsNotReturned: true,
    messagesPreserved: true, platformUpload: false, generationJobs: 0, mcpCalls: sequence, toolCount: names.length,
    workersStarted: workers.length, actualWorkerExits: workerExits, activeWorkers: 0,
    mediaProcesses: children.map(({ name, exitCode, signal }) => ({ name, exitCode, signal })), activeMediaProcesses: 0,
    realModelOrPlatformRequests: 0, productionMainStarted: false, installedProfilesRead: false, macVerified: false };
  const bytes = JSON.stringify(report, null, 2); fs.writeFileSync(path.join(attempt, "report.json"), bytes); fs.writeFileSync(path.join(root, "test-results/ai-archive-video.json"), bytes);
  record("passed", { reportSha256: hash(bytes) }); console.log(bytes);
} catch (error) {
  for (const entry of children) if (!entry.closed) entry.child.kill();
  await Promise.all(children.map(entry => entry.completion)); await Promise.all(workers.filter(worker => worker.threadId !== -1).map(worker => worker.terminate()));
  await close().catch(() => undefined); record("failed", { error: String(error.stack ?? error), actualWorkerExits: workerExits, mediaProcesses: children.map(({ name, closed, exitCode }) => ({ name, closed, exitCode })) }); throw error;
}
