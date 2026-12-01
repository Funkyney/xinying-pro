import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import sharp from "sharp";

// Compiled production SQLite/core/official service/shared worker. No production
// Electron main, external Codex state, model provider, real OAuth or paid task.
const require = createRequire(import.meta.url);
const { createAppPaths } = require("../dist-electron/core/paths.js");
const { XinyingDatabase } = require("../dist-electron/core/database.js");
const { XinyingService } = require("../dist-electron/core/service.js");
const { OfficialMcpService } = require("../dist-electron/main/official-mcp/service.js");
const { JobWorker } = require("../dist-electron/main/job-worker.js");
const media = require("../tests/fixtures/ai-media.json");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-official-results-"));
const paths = createAppPaths(temporary), calls = [], received = new Map();
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
let database, worker;
const originalFetch = globalThis.fetch;
try {
  const bodies = new Map([
    ["https://media.example/portrait-original.mp4", Buffer.from(media.portraitAudio1, "base64")],
    ["https://media.example/landscape-original.mp4", Buffer.from(media.landscape4, "base64")],
    ["https://media.example/image-original-one.png", await sharp({ create: { width: 48, height: 64, channels: 3, background: "#2d5b89" } }).png().toBuffer()],
    ["https://media.example/image-original-two.png", await sharp({ create: { width: 64, height: 48, channels: 3, background: "#9f793c" } }).png().toBuffer()],
  ]);
  let downloads = 0;
  globalThis.fetch = async () => { throw Error("No automatic or external download in fixture"); };
  const scope = (id, session) => ({ context_ref: `fixture-${id}-${session}`, project_id: `fixture-${id}`, project_name: `隔离项目${id}`, avp_session_id: `fixture-${session}`, mode: "capability" });
  const a = scope("a", "session-a"), b = scope("b", "session-b"), c = scope("b", "session-c");
  const contexts = new Map([a, b, c].map(context => [context.context_ref, context]));
  let remote = a, switched = 0, creates = 0, queries = 0;
  const image = { model_name: "GPT Image 2 稳定版", model_variant: "gpt-image-2:txt2img", agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 16 }],
    params: { aspect: { options: ["16:9", "9:16"] }, resolution: { options: ["2K"] }, image_generation_numbers: { supported: true, options: [1], default: 1 } } },
    function_list: [{ inner_task_type: "txt2img", inputConfig: {}, outputConfig: {} }] };
  const video = { model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video", agent_schema: { input_slots: [{ slot: "prompt", required: true }],
    params: { aspect: { options: ["16:9", "9:16"] }, resolution: { options: ["720p"] }, duration: { options: [5] }, generateAudio: { supported: true, default: true }, output_format: { supported: true, options: ["mp4"], default: "mp4" } } },
    function_list: [{ inner_task_type: "reference2video", inputConfig: {}, outputConfig: { enhance_video_hd: { supported: true, default: true } } }] };
  const fields = Object.fromEntries(["model_variant", "prompt", "aspect", "resolution", "duration", "generateAudio", "image_generation_numbers"].map(key => [key, {}]));
  const transport = { reset() {}, async callTool(name, args = {}) {
    calls.push({ name, ...structuredClone(args) });
    if (name === "get_current_context") return { active_context: args.context_ref ? contexts.get(args.context_ref) ?? null : remote };
    if (name === "browse_contexts") return { items: [{ ...b, context_ref: "fixture-b-directory" }] };
    if (name === "switch_context") { assert.equal(args.new_session, true); remote = ++switched === 1 ? b : c; return { active_context: remote }; }
    if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "task_detail" ? { project_id: {}, task_ids: {} } : fields } } };
    if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: args.body.select_tag_list.includes("图像生成") ? [image] : [video] } };
    if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
      creates++; const context = contexts.get(args.context_ref); assert.ok(context);
      const data = { task_id: 200 + creates, event_id: 100 + creates, status: "SUCCESS", artifacts: creates === 1
        ? [{ state: "pending", media_type: "video", url: null }]
        : [...bodies.keys()].filter(url => url.endsWith(".png")).map(url => ({ state: "ready", media_type: "image", url })) };
      received.set(data.task_id, { context, data });
      return { data: { id: data.event_id, data: { base_task_id: data.task_id, project_id: context.project_id } } };
    }
    if (name === "blue_exec_api" && args.api_code === "task_detail") {
      queries++; assert.equal(args.body.task_ids.length, 1); const task = received.get(args.body.task_ids[0]); assert.ok(task);
      assert.equal(args.context_ref, task.context.context_ref); assert.equal(args.body.project_id, task.context.project_id);
      return { data: [structuredClone(task.data)] };
    }
    throw Error(`Unexpected or unsafe fixture operation: ${name}/${args.api_code}`);
  } };
  const oauth = { store: { available: () => true, read: () => ({ clientId: "fixture-local-client" }) }, connecting: false };
  const runtime = { available: async () => true, upload: async () => { throw Error("NO UPLOAD"); }, install: async () => { throw Error("NO INSTALL"); } };
  const web = { submitGeneration: async () => { throw Error("NO WEB SUBMISSION"); }, inspectGenerationJobs: async () => { throw Error("NO WEB RESULTS"); } };
  database = new XinyingDatabase(paths.databasePath);
  let core = new XinyingService(database, paths), official = new OfficialMcpService(core, oauth, runtime, transport);
  worker = new JobWorker(core, web, undefined, undefined, null, official);
  const url = context => `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}`;
  const first = core.createProject({ name: "原视频项目", prompt: "固定镜头，保留原文。", modelName: video.model_name, mode: "text-to-video", platformWorkspaceId: "space", platformProjectId: "catalog-a", platformUrl: url(a),
    aspectRatio: "9:16", resolution: "720p", duration: 5, smartBalance: true, networkEnabled: false, videoFormat: "mp4" });
  const videoJob = core.submitGeneration(first.id); await worker.processQueue();
  assert.equal(core.getJob(videoJob.id).status, "running"); assert.equal(queries, 0);
  const second = core.createProject({ name: "原图片项目", prompt: "完整提示词。", modelName: image.model_name, mode: "image-generation", platformWorkspaceId: "space", platformProjectId: "catalog-b", platformUrl: url(b),
    aspectRatio: "16:9", resolution: "2K", smartBalance: false, networkEnabled: false });
  await official.createConversation(second.id); // Explicit isolated fixture selection; no live switch.
  const imageJob = core.submitGeneration(second.id); await worker.processQueue();
  assert.equal(core.getJob(imageJob.id).status, "running"); assert.equal(queries, 0);
  await official.createConversation(second.id); // Later conversation, while both originals still run.
  const laterDraft = core.updateProject(second.id, { prompt: "后来编辑的草稿不能被结果同步覆盖" });
  const selectedContext = JSON.parse(database.db.prepare("SELECT value_json FROM settings WHERE key = 'official_mcp_context_v1'").get().value_json);
  assert.deepEqual(selectedContext, c);
  const readsStart = calls.length;
  await worker.refreshGenerationJobs([videoJob.id]);
  assert.equal(core.getJob(videoJob.id).status, "running"); assert.equal(core.listResults().length, 0);
  assert.match(core.getJob(videoJob.id).progressLabel, /原视频仍在准备/);
  received.get(201).data.artifacts = [...bodies.keys()].filter(url => url.endsWith(".mp4")).map(url => ({ state: "ready", media_type: "video", url }));
  worker.stop(); await worker.drain(); database.close();
  // Actual SQLite reopen, not just another in-memory service instance.
  database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
  official = new OfficialMcpService(core, oauth, runtime, transport);
  worker = new JobWorker(core, web, undefined, undefined, null, official);
  for (const job of core.listJobsByKindAndStatus("generation", "running")) core.updateJob(job.id, { lastCheckedAt: new Date(Date.now() - 20_000).toISOString() });
  await worker.monitorRunning(); assert.equal(core.listResults().length, 2);
  await worker.monitorRunning(); assert.equal(core.listResults().length, 4);
  assert.deepEqual(core.getProject(second.id), laterDraft);
  assert.deepEqual(JSON.parse(database.db.prepare("SELECT value_json FROM settings WHERE key = 'official_mcp_context_v1'").get().value_json), selectedContext);
  assert.equal(creates, 2); assert.equal(queries, 3); assert.equal(downloads, 0);
  assert.ok(calls.slice(readsStart).every(call => ["get_current_context", "blue_query_api_docs", "blue_exec_api"].includes(call.name) && (!call.api_code || call.api_code === "task_detail")));
  const results = core.listResults();
  assert.equal(results.filter(result => result.mediaKind === "video").length, 2); assert.equal(results.filter(result => result.mediaKind === "image").length, 2);
  globalThis.fetch = async input => { const value = bodies.get(String(input)); assert.ok(value, "Only original fixture URL may be downloaded"); downloads++; return new Response(value); };
  for (const [index, result] of results.entries()) {
    const destination = path.join(temporary, `export-${index}${path.extname(new URL(result.outputUrl).pathname)}`);
    await core.exportResult(result.id, destination);
    assert.equal(hash(fs.readFileSync(destination)), hash(bodies.get(result.outputUrl)), "Each output must export its own original bytes");
  }
  assert.equal(downloads, 4); assert.equal(creates, 2); assert.equal(queries, 3);
  console.log(JSON.stringify({ verified: ["compiled production core/official service/shared worker", "exact submission context persisted before dispatch", "explicit isolated project and later-session selection", "video SUCCESS with pending original remains running", "actual SQLite close/reopen with original scope retained", "one accepted result per low-priority tick across project/session changes", "selected context and later draft unchanged", "two video and two image originals independently exported by SHA-256", "no model, automatic download, browser, new context or repeated paid dispatch during result reads"], fixtureCreates: creates, fixtureQueries: queries, explicitFixtureDownloads: downloads, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} finally {
  globalThis.fetch = originalFetch;
  worker?.stop(); await worker?.drain(); database?.close();
  const resolved = path.resolve(temporary);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-ai-official-results-")) throw Error("Unsafe fixture cleanup path");
  fs.rmSync(resolved, { recursive: true, force: true });
}
