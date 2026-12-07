import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import sharp from "sharp";
import { chromium } from "playwright-core";
import { packagedLayout } from "./packaging/package-layout.mjs";

// Authorized paid acceptance, ONE attempt, through the packaged local MCP and
// the running App's own OAuth/Runtime. Never read/copy credentials, initialize
// or switch a remote context, restart the App, or replay an uncertain request.
assert.equal(process.platform, "win32");
assert.ok(process.argv.length === 6 || process.argv.length === 8 && process.argv[6] === "--scenario");
assert.equal(process.argv[5], "--confirm");
const scenario = process.argv[7] ?? "image";
assert.ok(["image", "order-batch", "mixed", "image-output"].includes(scenario));
const imageOutput = scenario === "image-output";
const count = scenario === "order-batch" ? 2 : 1;
const repo = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const [runningDirectory, clientDirectory] = process.argv.slice(2, 4).map(value => fs.realpathSync.native(path.resolve(value)));
for (const directory of [runningDirectory, clientDirectory]) {
  assert.equal(path.dirname(path.dirname(directory)), path.join(repo, "test-results"));
  assert.match(path.basename(path.dirname(directory)), /^pure-mcp-preview-[\w-]+$/);
  assert.equal(path.basename(directory), "win-unpacked");
}
const running = packagedLayout(runningDirectory), client = packagedLayout(clientDirectory);
assert.equal(running.localPreview && client.localPreview, true);
const inspection = JSON.parse(fs.readFileSync(path.resolve(process.argv[4]), "utf8"));
assert.equal(inspection.exactOwnedPreviewVerified, true);
const expected = inspection.generationInspection.target;
const template = inspection.generationInspection.localDrafts.find(value => {
  const url = new URL(value.platformUrl);
  return url.searchParams.get("projectId") === expected.remoteProjectId && url.searchParams.get("sessionId") === expected.sessionId;
});
assert.ok(template);
assert.equal(inspection.generationInspection.capabilities.mode, imageOutput ? "image-generation" : "reference-to-video");
const model = inspection.generationInspection.capabilities.models.find(value => value.name === (imageOutput ? "GPT Image 2 稳定版" : "Seedance 2.5 全能参考"));
assert.ok(model && !model.unavailableReason);
assert.equal(model.optionTransmission.networkEnabled.off, "declared-default");
assert.equal(imageOutput ? model.optionTransmission.smartBalance.off : model.optionTransmission.smartBalance.on, imageOutput ? "fixed-off" : "declared-default");
if (!imageOutput) assert.equal(model.autoPortraitAudit, true);
const output = path.join(repo, `test-results/pure-mcp-app-live-20261202-${scenario}`);
fs.mkdirSync(output); // Exclusive: an existing attempt is NEVER permission to repeat it.
const write = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2), { flag: "wx" });
const requestId = `pure-mcp-app-own-${scenario}-20261202-01`;
write("intent.json", { requestId, expected, count, scenario, state: "prepared-once", repeatAllowed: false,
  newTestSettings: { networkEnabled: false, smartBalance: !imageOutput, reason: "New independent test plan uses explicitly declared official defaults, not a modified user plan" } });
const profile = path.join(fs.realpathSync.native(process.env.APPDATA), "xinying-pro-pure-mcp-local-preview");
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, ".xinying-preview-profile.json"), "utf8")), { schemaVersion: 1, build: "pure-mcp-local-v1" });
const endpoint = JSON.parse(fs.readFileSync(path.join(profile, "data/preview-browser.json"), "utf8"));
assert.ok(Number.isInteger(endpoint.port) && endpoint.port >= 1024 && endpoint.port <= 65535);
assert.match(endpoint.browserPath, /^\/devtools\/browser\/[\w-]+$/);
const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`, { noDefaults: true, timeout: 5000 });
let mcp, closed, dispatched = false, counter = 0;
const pending = new Map();
const request = (method, params) => new Promise((resolve, reject) => {
  const id = ++counter, timer = setTimeout(() => { pending.delete(id); reject(Error("MCP observation timed out; original request must not be replayed")); }, 180000);
  pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
try {
  const suffix = path.sep + path.join("resources", "app.asar", "dist", "index.html");
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => {
    try { const file = fileURLToPath(page.url()); return file.endsWith(suffix) && fs.realpathSync.native(file.slice(0, -suffix.length)) === runningDirectory; }
    catch { return false; }
  });
  assert.equal(pages.length, 1);
  const page = pages[0];
  const scope = () => page.evaluate(async () => {
    const value = await window.xinying.officialMcp.status();
    return { connected: value.connected, enabled: value.enabled, busy: value.busy, runtimeAvailable: value.runtimeAvailable,
      remoteProjectId: value.remoteProjectId, sessionId: value.sessionId };
  });
  const before = await scope();
  assert.equal(before.connected && before.enabled && before.runtimeAvailable && !before.busy, true);
  assert.equal(before.remoteProjectId, expected.remoteProjectId); assert.equal(before.sessionId, expected.sessionId);
  assert.equal(browser.contexts().flatMap(context => context.pages()).some(page => /^https?:/.test(page.url())), false);
  let prompt = imageOutput
    ? "A simple geometric composition: one matte red cube beside one matte blue sphere on a neutral light gray background. Studio product photography. No people, no text, no logos."
    : JSON.parse(fs.readFileSync(path.join(repo, "test-results/pure-mcp-portrait-intent-20261202.json"), "utf8")).body.prompt;
  const source = path.join(repo, "test-results/virtual-portrait/synthetic-adult-portrait.png");
  const sourceSha256 = imageOutput ? null : createHash("sha256").update(fs.readFileSync(source)).digest("hex");
  let materials = imageOutput ? [] : [{ kind: "file", path: source, role: "character" }];
  if (scenario !== "image" && !imageOutput) {
    const scene = path.join(output, "99-geometric-scene.png"), marker = path.join(output, "50-geometric-marker.png");
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#cbd5e1"/><rect x="0" y="880" width="720" height="400" fill="#64748b"/></svg>')).png().toFile(scene);
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#e2e8f0"/><circle cx="360" cy="640" r="160" fill="#dc2626"/></svg>')).png().toFile(marker);
    prompt = prompt.replace("@图片1", "@图片2") + " @图片1仅参考色块背景。";
    materials = [{ kind: "file", path: scene, role: "scene" }, { kind: "file", path: source, role: "character" }, { kind: "file", path: marker, role: "product" }];
    if (scenario === "order-batch") prompt += " @图片3仅参考红色圆形道具，放在人物身旁。";
    else {
      const audio = path.join(output, "10-synthetic-tone.wav"), rate = 24000, samples = rate * 2, wav = Buffer.alloc(44 + samples * 2);
      wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
      wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples * 2, 40);
      for (let n = 0; n < samples; n++) wav.writeInt16LE(Math.round(Math.sin(n * 2 * Math.PI * 440 / rate) * 2000), 44 + n * 2);
      fs.writeFileSync(audio, wav, { flag: "wx" });
      const video = path.join(repo, "test-results/virtual-portrait/pure-mcp-synthetic-adult-video-valid-20261202.mp4");
      materials = [materials[0], { kind: "file", path: video, role: "motion", containsPerson: true, authorizeAsPortrait: true }, materials[1], { kind: "file", path: audio, role: "other" }];
      prompt += " @视频1只参考点头动作，不复制背景；@音频1只参考节奏，不模仿人声。";
    }
  }
  // 2K / 16:9 are explicit values from the real image-model projection retained
  // in official-mcp-image.test.ts, not inferred defaults. The running service
  // MUST revalidate them against the current model and original CREATE schema
  // before dispatch; a changed contract stops this one attempt, never adapts it.
  const settings = { modelName: model.name, mode: imageOutput ? "image-generation" : "reference-to-video", aspectRatio: imageOutput ? "16:9" : "9:16", duration: 4, resolution: imageOutput ? "2K" : "480p",
    audioEnabled: scenario === "mixed", videoFormat: "mp4", networkEnabled: false, autoPortraitAudit: true, promptOptimizer: false,
    draftMode: false, smartBalance: !imageOutput, inspiration: {} };
  const draft = await page.evaluate(input => window.xinying.projects.create(input), { ...settings, name: `纯 MCP 本机端到端验收 ${scenario} 20261202`, prompt,
    platformUrl: template.platformUrl, platformProjectId: template.platformProjectId, platformWorkspaceId: template.platformWorkspaceId });
  const manifestPath = path.join(output, ".xinying-run.json");
  write(".xinying-run.json", { version: 1, projectId: draft.id, prompt, count, replaceMaterials: true, settings, materials });
  write("local-preparation.json", { localProjectId: draft.id, requestId, manifestPath, sourceSha256, expected, settings });
  const env = { ELECTRON_RUN_AS_NODE: "1", APPDATA: process.env.APPDATA, PATH: path.join(process.env.SystemRoot, "System32") };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  mcp = spawn(client.executable, [path.join(client.archive, "dist-electron/mcp/server.mjs")], { cwd: clientDirectory, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  closed = new Promise(resolve => mcp.once("close", (code, signal) => {
    for (const value of pending.values()) value.reject(Error("Local MCP process closed; do not replay generation")); pending.clear(); resolve({ code, signal });
  }));
  mcp.stderr.resume(); // Do not copy arbitrary transport diagnostics into evidence.
  createInterface({ input: mcp.stdout }).on("line", line => {
    const packet = JSON.parse(line), target = pending.get(packet.id);
    if (!target) return; pending.delete(packet.id);
    if (packet.error) target.reject(Error("Local MCP returned a protocol error; preserve original attempt")); else target.resolve(packet.result);
  });
  await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "owned-pure-mcp-paid-acceptance", version: "1.0.0" } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  assert.ok((await request("tools/list", {})).tools.some(value => value.name === "generate"));
  const startedAt = Date.now();
  write("dispatch.json", { requestId, localProjectId: draft.id, startedAt: new Date(startedAt).toISOString(), repeatAllowed: false });
  dispatched = true; console.log(JSON.stringify({ stage: "one-generate-call-dispatched", localProjectId: draft.id, requestId }));
  const result = await request("tools/call", { name: "generate", arguments: { manifestPath, requestId, confirm: true } });
  const data = result.structuredContent ?? JSON.parse(result.content[0].text);
  write("mcp-result.json", { elapsedMs: Date.now() - startedAt, isError: result.isError === true, data });
  assert.notEqual(result.isError, true, "Original MCP generation returned an error; retained its result, no automatic replay");
  assert.equal(data.successBoundary, "heart-generating");
  assert.equal(data.batch.count, count); assert.equal(data.batch.jobs.length, count);
  assert.equal(data.mapping.materialCount, materials.length);
  assert.equal(data.authorization.required, scenario === "mixed" ? 1 : 0);
  const diagnostics = await page.evaluate(async ids => Promise.all(ids.map(id => window.xinying.jobs.diagnostics(id))), data.batch.jobs.map(job => job.id));
  write("diagnostics.json", diagnostics);
  for (const report of diagnostics) {
    assert.equal(report.submission.state, "accepted"); assert.equal(report.snapshot.snapshotRequestMatch, true);
    assert.equal(report.snapshot.requestedFlags.autoPortraitAudit, true);
  }
  const after = await scope();
  assert.equal(after.remoteProjectId, before.remoteProjectId); assert.equal(after.sessionId, before.sessionId);
  assert.equal(browser.contexts().flatMap(context => context.pages()).some(page => /^https?:/.test(page.url())), false);
  write("report.json", { ok: true, requestId, actualPackagedLocalMcp: true, runningPackage: runningDirectory, localMcpPackage: clientDirectory,
    ownAppOAuthAndRuntime: true, paidGenerationCalls: count, scopeUnchanged: true, noWebsiteTargets: true,
    submittedMode: settings.mode, modelName: model.name, materialInputCount: materials.length, runtimeUploadRequired: materials.length > 0,
    sourceSha256, result: data, clientTimings: diagnostics.flatMap(report => report.clientTimings),
    stoppedAtAcceptedReceipt: true, renderedResultVerified: false, appRestarted: false, published: false });
  console.log(JSON.stringify({ ok: true, output, result: data }));
} catch (error) {
  write("failure.json", { checkedAt: new Date().toISOString(), error: String(error), dispatched, repeatAllowed: false });
  throw error;
} finally {
  if (mcp && mcp.exitCode === null) { mcp.kill("SIGTERM"); await closed; }
  await browser.close();
}
