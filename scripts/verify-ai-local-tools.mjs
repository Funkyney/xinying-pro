import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import ts from "typescript";

// Runs compiled production classes + bundled native engine, never Electron main.
// All model replies come from an in-memory fixture provider. No API or platform call.
const require = createRequire(import.meta.url);
const { XinyingDatabase } = require("../dist-electron/core/database.js");
const { AiStore } = require("../dist-electron/main/ai/store.js");
const { AiRuntime } = require("../dist-electron/main/ai/runtime.js");
const { AiDirectorService } = require("../dist-electron/main/ai/service.js");
const { AiApiBridge } = require("../dist-electron/main/ai/api-bridge.js");
const mediaFixtures = require("../tests/fixtures/ai-media.json");
const { AI_MODEL } = require("../dist-electron/shared/ai-contracts.js");
const fixtureModule = { exports: {} };
const fixtureCode = ts.transpileModule(fs.readFileSync(new URL("../tests/fixtures/ai-documents.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
new Function("require", "exports", fixtureCode)(require, fixtureModule.exports);
const { wordFixture, workbookFixture, pdfFixture } = fixtureModule.exports;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-compiled-verify-"));
let database; let service;
try {
  const content = path.join(root, "项目资料"); fs.mkdirSync(content);
  const docx = path.join(content, "导演脚本.docx"); fs.writeFileSync(docx, wordFixture());
  const pdf = path.join(content, "脚本.pdf"); fs.writeFileSync(pdf, pdfFixture(2));
  const xlsx = path.join(content, "分镜.xlsx"); fs.writeFileSync(xlsx, workbookFixture());
  const image = path.join(content, "参考图.png"); await sharp({ create: { width: 240, height: 360, channels: 3, background: "#236caa" } }).png().toFile(image);
  const video = path.join(content, "竖屏.mp4");
  fs.writeFileSync(video, Buffer.from(mediaFixtures.portraitAudio1, "base64"));
  database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
  store.configure("https://fixture.invalid/v1", "fixture-only-no-real-api-key");
  const detail = store.create();
  const calls = [
    ["read_file", { path: docx }],
    ["view_image", { path: image }],
    ["inspect_media", { path: video }],
    ["view_video_frame", { path: video, seconds: 0.3 }],
    ["view_video_storyboard", { path: video, count: 4 }],
    ["view_video_endpoint", { path: video, endpoint: "last" }],
  ];
  const bodies = [];
  function response(item, text, sequence) {
    const id = `response_${sequence}`;
    const events = [
      { type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } },
      { type: "response.output_item.added", output_index: 0, item: text ? { ...item, status: "in_progress", content: [] } : item },
      ...(text ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
    ];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  }
  const provider = async (_url, options) => {
    const body = JSON.parse(String(options.body)); bodies.push(body);
    const next = calls[bodies.length - 1];
    if (next) return response({ id: `tool_${bodies.length}`, type: "function_call", namespace: "mcp__xinying_pro", name: next[0], call_id: `call_${bodies.length}`, arguments: JSON.stringify(next[1]), status: "completed" }, null, bodies.length);
    return response({ id: "message_finished", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "隔离验证完成", annotations: [] }] }, "隔离验证完成", bodies.length);
  };
  service = new AiDirectorService(store, new AiRuntime(path.join(root, "private-ai")), (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
  const skillSource = path.join(root, "fixture-director"); fs.mkdirSync(skillSource);
  fs.writeFileSync(path.join(skillSource, "SKILL.md"), "---\nname: fixture-director\ndescription: Compiled isolated verification only\n---\nPro-owned-skill-marker-9527. Use the controlled Pro file tools.\n");
  service.skillManager.importDirectory(skillSource);
  service.workspace.grant(detail.conversation.id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  assert.match((await service.workspace.readContent(detail.conversation.id, pdf)).text, /Director script page 2/);
  assert.match((await service.workspace.readContent(detail.conversation.id, xlsx)).text, /海边日出/);
  await service.send({ conversationId: detail.conversation.id, text: "隔离测试：读取脚本、参考图和视频规格，查看指定一帧；不生成。", skillName: "fixture-director" });
  const deadline = Date.now() + 60_000;
  while (store.get(detail.conversation.id).messages.at(-1)?.status === "streaming" && Date.now() < deadline) await delay(100);
  const last = store.get(detail.conversation.id).messages.at(-1);
  assert.equal(last?.status, "completed", last?.text);
  assert.equal(bodies.length, 7);
  assert.match(JSON.stringify(bodies[1].input), /导演脚本 & 素材顺序/);
  const imageInputs = body => body.input.flatMap(item => [...(item.content ?? []), ...(Array.isArray(item.output) ? item.output : [])]).filter(item => item.type === "input_image");
  assert.equal(imageInputs(bodies[2]).length, 1, "MCP image must become real model image input, not text-only base64");
  assert.ok(String(imageInputs(bodies[2])[0].image_url).startsWith("data:image/jpeg;base64,"));
  assert.match(JSON.stringify(bodies[3].input), /durationSeconds/);
  assert.equal(imageInputs(bodies[4]).length, 2);
  assert.match(JSON.stringify(bodies[4].input), /不能据此断言全片无人/);
  assert.equal(imageInputs(bodies[5]).length, 6, "four sampled frames must become four additional real model images");
  assert.match(JSON.stringify(bodies[5].input), /uniform-midpoints/);
  assert.match(JSON.stringify(bodies[5].input), /0.125/); assert.match(JSON.stringify(bodies[5].input), /0.875/);
  assert.equal(imageInputs(bodies[6]).length, 7, "the true final frame must become an additional real model image");
  assert.match(JSON.stringify(bodies[6].input), /decode-to-eof/);
  assert.ok(!JSON.stringify(bodies).includes("fixture-only-no-real-api-key"));
  const hostSkillRoot = path.join(os.homedir(), ".agents", "skills").replace(/\\/g, "/");
  assert.ok(!JSON.stringify(bodies).replace(/\\\\/g, "/").includes(hostSkillRoot), "native engine must not discover external user Skills");
  assert.match(JSON.stringify(bodies[0].input), /Pro-owned-skill-marker-9527/, "explicit Pro-owned Skill must still load without the external catalog");
  const execution = store.get(detail.conversation.id).executions.find(record => record.id === last.id);
  assert.equal(execution.status, "completed");
  assert.equal(execution.modelRequests.attempted, 7); assert.equal(execution.modelRequests.completed, 7); assert.equal(execution.modelRequests.pending, 0);
  assert.deepEqual(execution.modelRequests.input, { tokens: 140, reportedRequests: 7 });
  assert.deepEqual(execution.modelRequests.output, { tokens: 35, reportedRequests: 7 });
  assert.deepEqual(execution.modelRequests.cached, { tokens: null, reportedRequests: 0 });
  assert.equal(execution.tools.reduce((sum, tool) => sum + tool.calls, 0), 6);
  assert.equal(execution.tools.reduce((sum, tool) => sum + tool.completed, 0), 6);
  for (const secret of ["fixture-only-no-real-api-key", docx, image, "隔离验证完成"]) assert.ok(!JSON.stringify(execution).includes(secret), "execution ledger must be content-free");
  console.log(JSON.stringify({ verified: ["compiled PDF/DOCX/XLSX worker", "compiled image worker", "actual native engine MCP image input", "real FFprobe metadata", "real FFmpeg portrait frame", "four real timed storyboard frames through native engine MCP", "true decode-to-EOF frame through native engine MCP", "no cloud/platform requests"], modelRequestsToFixtureOnly: bodies.length, liveApiVerified: false, liveGenerationVerified: false }, null, 2));
} finally {
  await service?.shutdown(); database?.close();
  assert.equal(path.dirname(root), os.tmpdir()); assert.ok(path.basename(root).startsWith("xinying-ai-compiled-verify-"));
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
