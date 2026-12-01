import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import Module, { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";

// Compiled production workspace/media/transcription/tool server + actual private
// Codex engine. Only the two cloud providers and human approval are fixtures.
// Never import production Electron main, existing profiles or real credentials.
const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
assert.ok(args.length === 0 || args.length === 2 && args[0] === "--packaged-resources", "Usage: verify-ai-audio.mjs [--packaged-resources <resources>]");
const resources = args.length ? fs.realpathSync(args[1]) : null;
if (resources) {
  assert.ok(process.versions.electron, "Packaged verification requires the actual package executable");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.env.PATH, "");
  assert.equal(fs.realpathSync(process.resourcesPath), resources, "Do not use another application's resources");
  assert.ok(require("original-fs").statSync(path.join(resources, "app.asar")).isFile());
}
const compiled = resources ? path.join(resources, "app.asar", "dist-electron") : path.join(repo, "dist-electron");
const productionEntry = path.join(compiled, "main/main.js");
const originalLoad = Module._load, originalFetch = globalThis.fetch;
Module._load = function(request, parent, isMain) {
  assert.notEqual(Module._resolveFilename(request, parent, isMain), productionEntry, "Never start production main");
  return originalLoad.call(this, request, parent, isMain);
};
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  assert.ok(url.protocol === "http:" && url.hostname === "127.0.0.1", "Only the isolated loopback bridge may use fetch");
  return originalFetch(input, options);
};
const { XinyingDatabase } = require(path.join(compiled, "core/database.js"));
const { AiStore } = require(path.join(compiled, "main/ai/store.js"));
const { AiRuntime } = require(path.join(compiled, "main/ai/runtime.js"));
const { AiDirectorService } = require(path.join(compiled, "main/ai/service.js"));
const { AiApiBridge } = require(path.join(compiled, "main/ai/api-bridge.js"));
const { AiAudioTranscription } = require(path.join(compiled, "main/ai/audio-transcription.js"));
const { AiWorkspaceService } = require(path.join(compiled, "main/ai/workspace.js"));
const { AiMediaProcessor } = require(path.join(compiled, "main/ai/media.js"));
const { AI_MODEL } = require(path.join(compiled, "shared/ai-contracts.js"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const packageVersion = resources ? require(path.join(resources, "app.asar/package.json")).version : null;
if (resources) {
  assert.match(packageVersion, /^\d+\.\d+\.\d+-local\.ai-client\.\d+$/, "Only a local AI preview may be probed here");
  const { bundledCodexBinary } = require(path.join(compiled, "main/ai/security.js"));
  const { resolveAiMediaBinary } = require(path.join(compiled, "main/ai/media-binaries.js"));
  assert.ok(bundledCodexBinary().startsWith(path.join(resources, "app.asar.unpacked") + path.sep));
  for (const name of ["ffmpeg", "ffprobe"]) assert.ok(resolveAiMediaBinary(name).startsWith(path.join(resources, "media-tools") + path.sep));
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-audio-verify-"));
let database, service, cancelWorkspace;
try {
  const content = path.join(root, "带空格的 创作资料"); fs.mkdirSync(content);
  const file = path.join(content, "合成测试音轨.wav"), duration = 300.125;
  const pcm = Buffer.alloc(duration * 32000);
  for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE(((offset / 2) * 131 % 60_000) - 30_000, offset);
  const header = Buffer.alloc(44); header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, pcm])); const originalHash = hash(fs.readFileSync(file));
  database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
  store.configure("https://fixture.invalid/v1", "fixture-only-never-real-api-key");
  const id = store.create().conversation.id, requestId = randomUUID();
  const uploads = [], approvals = [], modelRequests = [];
  const transcribe = async (url, options) => {
    assert.equal(url, "https://fixture.invalid/v1/audio/transcriptions"); assert.equal(options.redirect, "error");
    assert.equal(options.method, "POST"); const form = options.body; assert.ok(form instanceof FormData);
    assert.equal(form.get("model"), "gpt-transcribe"); assert.deepEqual([...form.keys()].sort(), ["file", "model"]);
    const wav = Buffer.from(await form.get("file").arrayBuffer());
    assert.equal(wav.toString("ascii", 0, 4), "RIFF"); assert.equal(wav.readUInt32LE(4) + 8, wav.length);
    assert.equal(wav.readUInt32LE(40) + 44, wav.length); assert.ok(wav.length < 25_000_000);
    uploads.push(wav); return new Response(JSON.stringify({ text: `隔离测试第${uploads.length}段：此文字来自内存替身，不是真实语音识别。`, languages: [{ code: "zh-cn" }] }));
  };
  const calls = [["transcribe_audio", { requestId, path: file }], ["audio_transcriptions", { requestId }]];
  const provider = async (url, options) => {
    assert.equal(new URL(url).hostname, "fixture.invalid");
    const body = JSON.parse(String(options.body)); modelRequests.push(body); assert.equal(body.model, AI_MODEL);
    const next = !resources && modelRequests.length === 4 ? ["audio_transcriptions", { requestId }] : calls[modelRequests.length - 1];
    const text = next ? null : "已完成隔离音轨转写验证，没有真实云端调用。";
    const item = next ? { id: `tool_${modelRequests.length}`, type: "function_call", namespace: "mcp__xinying_pro", name: next[0], call_id: `call_${modelRequests.length}`, arguments: JSON.stringify(next[1]), status: "completed" }
      : { id: "done", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
    const responseId = `response_${modelRequests.length}`;
    const events = [{ type: "response.created", response: { id: responseId, object: "response", status: "in_progress", output: [] } },
      { type: "response.output_item.added", output_index: 0, item: text ? { ...item, status: "in_progress", content: [] } : item },
      ...(text ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id: responseId, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } }];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  };
  service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe), undefined, null,
    (settings, workspace) => new AiAudioTranscription(settings, workspace, transcribe));
  service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  service.transcription.configure(true);
  await assert.rejects(service.transcription.request(id, { requestId, path: file }), /云端/);
  assert.equal(uploads.length, 0); assert.equal(approvals.length, 0);
  service.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  service.transcription.setConfirmation(async input => {
    approvals.push(input); assert.equal(input.sourceSha256, originalHash); assert.equal(input.audioSha256, hash(pcm));
    assert.equal(input.chunks, 2); assert.equal(input.completeSource, true); assert.equal(input.durationSeconds, duration);
    return true;
  });
  await service.send({ conversationId: id, text: "仅隔离验证：分析指定合成音轨，申请转写后查询原请求；不生成。", skillName: null });
  const deadline = Date.now() + 60_000;
  while (store.get(id).messages.at(-1)?.status === "streaming" && Date.now() < deadline) await delay(50);
  const last = store.get(id).messages.at(-1); assert.equal(last?.status, "completed", last?.text);
  let receipt;
  try { receipt = service.transcription.read(id, requestId); }
  catch (error) { process.stderr.write(`${JSON.stringify({ fixtureToolOutputs: modelRequests.flatMap(body => body.input.filter(item => item.type === "function_call_output")) }).slice(0, 5000)}\n`); throw error; }
  assert.equal(receipt.status, "completed"); assert.equal(uploads.length, 2); assert.equal(approvals.length, 1);
  assert.equal(modelRequests.length, 3); assert.ok(Buffer.concat(uploads.map(bytes => bytes.subarray(44))).equals(pcm), "every decoded sample must be covered exactly once, in order");
  assert.equal(receipt.segments[0].endSeconds, receipt.segments[1].startSeconds);
  assert.equal(receipt.segments[1].endSeconds, duration); assert.match(JSON.stringify(modelRequests[1].input), /内存替身/);
  await service.transcription.request(id, { requestId, path: file }); assert.equal(uploads.length, 2); assert.equal(approvals.length, 1);
  assert.equal(hash(fs.readFileSync(file)), originalHash); assert.ok(!JSON.stringify(modelRequests).includes("fixture-only-never-real-api-key"));
  const moved = path.join(content, "已移动的合成测试音轨.wav"); fs.renameSync(file, moved);
  service.transcription.configure(false);
  assert.equal((await service.transcription.request(id, { requestId, path: path.basename(file) })).text, receipt.text);
  assert.equal(uploads.length, 2); assert.equal(approvals.length, 1);
  assert.equal(fs.existsSync(file), false); fs.renameSync(moved, file);
  let clearedReceiptReadByActualEngine = false;
  if (!resources) {
    const inspection = service.transcription.inspectStorage(requestId);
    const result = await service.transcription.clearStorageText(requestId, inspection.token, async () => true);
    assert.equal(result.cleared, true); assert.equal(result.entry.textBytes, 0);
    assert.equal((await service.transcription.request(id, { requestId, path: file })).text, "");
    // A second real engine turn must get the cleared marker and warnings from
    // the real scoped MCP read, not infer an empty/silent source or re-upload.
    await service.send({ conversationId: id, text: "仅隔离验证：读取原请求的已清理回执，不重新转写，不生成。", skillName: null });
    const secondDeadline = Date.now() + 60_000;
    while (store.get(id).messages.at(-1)?.status === "streaming" && Date.now() < secondDeadline) await delay(50);
    assert.equal(store.get(id).messages.at(-1)?.status, "completed"); assert.equal(modelRequests.length, 5);
    const clearedReceipt = modelRequests[4].input.filter(item => item.type === "function_call_output" && item.call_id === "call_4")
      .flatMap(item => item.output).map(item => { try { return JSON.parse(item.text); } catch { return null; } }).find(item => item?.requestId === requestId);
    assert.ok(clearedReceipt); assert.equal(clearedReceipt.text, ""); assert.ok(clearedReceipt.textClearedAt); assert.equal(clearedReceipt.status, "completed");
    assert.match(clearedReceipt.warnings.join(), /本机转写文字已由用户清理/);
    assert.equal(uploads.length, 2); assert.equal(approvals.length, 1); clearedReceiptReadByActualEngine = true;
  }
  await service.shutdown(); service = null;

  // Cancel the actual bundled decoder, not a synthetic Promise or a timeout.
  const abort = new AbortController(); let decoderClosed = false, snapshot = "", generated = "", killed = false;
  const media = new AiMediaProcessor({ spawnProcess: (executable, args, options) => {
    const child = spawn(executable, args, options);
    if (path.basename(executable).startsWith("ffmpeg")) {
      generated = args.at(-1); snapshot = args[args.indexOf("-i") + 1];
      child.once("close", () => { decoderClosed = true; }); setTimeout(() => { killed = true; abort.abort(); }, 0);
    }
    return child;
  } });
  cancelWorkspace = new AiWorkspaceService(store, database, undefined, media);
  await assert.rejects(cancelWorkspace.withAudioForTranscription(id, file, {}, async () => { throw Error("cancelled decoder must never produce upload capability"); }, abort.signal));
  await cancelWorkspace.drainPending(); cancelWorkspace = null;
  assert.equal(killed, true); assert.equal(decoderClosed, true); assert.equal(fs.existsSync(snapshot), false); assert.equal(fs.existsSync(generated), false);
  assert.equal(hash(fs.readFileSync(file)), originalHash);
  const buildHashes = Object.fromEntries(["main/ai/service.js", "main/ai/workspace.js", "main/ai/audio-preparation.js", "main/ai/audio-transcription.js",
    "main/ai/tool-server.js", "main/ai/text-approval.js", "main/ai/runtime.js", "main/loopback-listener.js"]
    .map(name => [name, hash(fs.readFileSync(path.join(compiled, name)))]));
  assert.equal(require.cache[productionEntry], undefined);
  const report = { productionCompiledChain: true, actualPrivateCodexEngine: true, creativeModel: AI_MODEL,
    actualPackagedExecutable: Boolean(resources), asarProductionModules: Boolean(resources), cleanPath: resources ? process.env.PATH === "" : false, packageVersion, buildHashes,
    modelProvider: "in-memory fixture", modelRequests: modelRequests.length, transcriptionProvider: "in-memory fixture", nativeConfirmation: "fixture, not a real dialog",
    sourceSeconds: duration, actualBundledFfmpeg: true, decodedPcmBytes: pcm.length, segments: receipt.segments.map(({ index, bytes, startSeconds, endSeconds }) => ({ index, bytes, startSeconds, endSeconds })),
    fullSampleOrderVerified: true, replayUploads: 0, cachedReceiptAfterSourceMoved: true, clearedReceiptReadByActualEngine, actualDecoderCancellationAndExit: decoderClosed, originalUnchanged: true,
    realSpeechRecognitionVerified: false, realApiModelPermissionVerified: false, heartUploads: 0, paidCalls: 0, productionMainLaunched: false, macDeviceVerified: false };
  if (!resources) { fs.mkdirSync(path.join(repo, "test-results"), { recursive: true }); fs.writeFileSync(path.join(repo, "test-results/ai-audio.json"), JSON.stringify(report, null, 2)); }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await service?.shutdown(); await cancelWorkspace?.drainPending(); database?.close();
  if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("xinying-ai-audio-verify-")) throw Error("Unexpected audio probe cleanup root");
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  Module._load = originalLoad; globalThis.fetch = originalFetch;
}
