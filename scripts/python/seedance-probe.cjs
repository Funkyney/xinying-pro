// Exact inspected Seedance20 scripts, full import + controlled MCP + managed
// runtimes. No installer/live eval. Corpus diagnostics are NOT a runtime pass.
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process"), { promisify } = require("node:util");
const { syntheticTailFixture } = require("../media/endpoint-fixture.cjs");
const hashes = require("./seedance-script-hashes.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function offlineArguments(name, root) {
  assert.ok(Object.hasOwn(hashes, name), "Only individually inspected offline scripts are allowed");
  return name === "extract_last_frame.py" ? ["--self-test", "--strict"] : [root, "--strict",
    ...(["prompt_lint.py", "eval_run.py"].includes(name) ? ["--self-test"] : [])];
}
function inventory(root) {
  const result = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if ([".git", ".DS_Store", ".xinying-skill.json"].includes(entry.name)) continue;
      const file = path.join(directory, entry.name); assert.equal(entry.isSymbolicLink(), false);
      if (entry.isDirectory()) visit(file);
      else { assert.ok(entry.isFile()); result.push([path.relative(root, file).split(path.sep).join("/"), hash(fs.readFileSync(file))]); }
    }
  }
  visit(root); return result.sort((a, b) => a[0].localeCompare(b[0]));
}

module.exports = async ({ modules, resources, temporary, skillSource, fixtureFile }) => {
  assert.equal(process.platform, "win32"); assert.equal(process.env.PATH, "");
  assert.ok(path.isAbsolute(skillSource));
  const source = fs.realpathSync(skillSource), before = inventory(source);
  for (const [name, digest] of Object.entries(hashes)) assert.equal(hash(fs.readFileSync(path.join(source, "scripts", name))), digest,
    `Inspect changed Skill source before approving it: ${name}`);
  assert.equal(Object.keys(hashes).length, 14); assert.equal(hashes["install_codex_skill.py"], undefined);
  const { XinyingDatabase } = require(path.join(modules, "core/database.js"));
  const { AiStore } = require(path.join(modules, "main/ai/store.js"));
  const { AiSkillManager } = require(path.join(modules, "main/ai/skills.js"));
  const { AiWorkspaceService } = require(path.join(modules, "main/ai/workspace.js"));
  const { AiWorkspaceScripts } = require(path.join(modules, "main/ai/workspace-scripts.js"));
  const { AiToolServer } = require(path.join(modules, "main/ai/tool-server.js"));
  const { aiScriptTools } = require(path.join(modules, "main/ai/script-tools.js"));
  const { verifyAiPythonBundle, resolveAiPythonRuntime } = require(path.join(modules, "main/ai/python-runtime.js"));
  const { resolveAiMediaBinary, verifyAiMediaBundle } = require(path.join(modules, "main/ai/media-binaries.js"));
  verifyAiPythonBundle(path.join(resources, "python-runtime"), "win32-x64");
  await verifyAiMediaBundle(path.join(resources, "media-tools"), "win32-x64");
  const resolvePython = () => resolveAiPythonRuntime({ packaged: true, resourcesPath: resources, pathValue: "" });
  const resolveMedia = name => resolveAiMediaBinary(name, { packaged: true, resourcesPath: resources, pathValue: "" });
  const runtime = resolvePython();
  const database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
  const workspace = new AiWorkspaceService(store, database, undefined, undefined,
    new AiWorkspaceScripts(database, () => ["fixture-only-not-a-real-key"], process.execPath, () => resolvePython().executable));
  const project = path.join(temporary, "授权工作区"); fs.mkdirSync(project);
  const skills = new AiSkillManager(path.join(temporary, "skill-state"), resolvePython);
  const installed = skills.importDirectory(source), skillRoot = path.dirname(installed.path);
  assert.equal(installed.name, "seedance-20"); assert.deepEqual(inventory(skillRoot), before);
  const id = store.create().conversation.id;
  workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
  let context = { conversationId: id, skillName: installed.name, turnToken: randomUUID() };
  const server = new AiToolServer(workspace, skills, () => context, undefined, undefined, undefined, () => aiScriptTools(resolveMedia));
  let sequence = 0, confirmations = 0;
  const callRaw = async (name, args) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name, arguments: args } }) }));
    assert.equal(response.status, 200); const result = (await response.json()).result;
    assert.notEqual(result.isError, true, JSON.stringify(result)); return result;
  };
  const call = async (name, args) => JSON.parse((await callRaw(name, args)).content[0].text);
  const execute = async (name, args) => {
    context = { ...context, turnToken: randomUUID() };
    const read = await call("read_file", { path: `scripts/${name}`, maxCharacters: 30000 });
    assert.equal(read.readyForEdit, true); assert.equal(hash(read.text), hashes[name]);
    assert.equal(read.scriptRuntime.media.available, true);
    assert.equal(read.scriptRuntime.pathLookup, "disabled"); assert.equal(read.scriptRuntime.executionAuthorized, false);
    workspace.setScriptConfirmation(async input => {
      confirmations++; assert.equal(input.interpreter, runtime.executable); assert.equal(input.sha256, hashes[name]);
      assert.deepEqual(input.args, args); return true;
    });
    const request = { requestId: randomUUID(), path: read.path, expectedVersion: read.version, args, cwd: project, timeoutMs: 20000 };
    const receipt = await call("run_script", request);
    assert.ok([0, 1].includes(receipt.exitCode), `${name}: ${receipt.stderr} ${receipt.message}`);
    assert.equal(receipt.status, receipt.exitCode === 0 ? "completed" : "failed");
    const confirmationCount = confirmations;
    assert.deepEqual(await call("run_script", request), receipt); assert.equal(confirmations, confirmationCount);
    return receipt;
  };
  try {
    const checks = [];
    for (const name of Object.keys(hashes)) {
      const args = offlineArguments(name, skillRoot);
      const receipt = await execute(name, args);
      checks.push({ script: name, sha256: hashes[name], executionVerified: true, passed: receipt.exitCode === 0,
        exitCode: receipt.exitCode, stdout: receipt.stdout.trim(), stderr: receipt.stderr.trim() });
    }
    // Keep the original Skill unchanged and use its DEFAULT PNG filename. The
    // real FFmpeg encoder and Sharp decoder must agree that this is PNG, not a
    // renamed JPEG or a metadata-only success.
    const media = aiScriptTools(resolveMedia).media; assert.equal(media.available, true);
    const fixtures = JSON.parse(fs.readFileSync(fixtureFile, "utf8"));
    const video = path.join(project, "自制参考视频.mp4"), frame = `${video}.first.png`;
    fs.writeFileSync(video, Buffer.from(fixtures.landscape4, "base64"), { flag: "wx" });
    assert.equal(fs.existsSync(frame), false);
    const extraction = await execute("extract_last_frame.py", [video, "--first-frame", "--ffmpeg", media.ffmpeg, "--emit-record"]);
    assert.equal(extraction.exitCode, 0, extraction.stdout + extraction.stderr);
    assert.match(extraction.stdout, /OBSERVATION RECORD/); assert.match(extraction.stdout, /audio_phase/);
    const sharp = require(path.join(path.dirname(modules), "node_modules/sharp"));
    const metadata = await sharp(frame).metadata();
    assert.equal(metadata.format, "png"); assert.ok(metadata.width > metadata.height);
    assert.deepEqual([...fs.readFileSync(frame).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.ok((await sharp(frame).stats()).channels.every(channel => channel.stdev < 3));

    // Regression evidence for the upstream last-frame bug: its -frames:v 1
    // stops at the FIRST picture after the near-tail seek. Our short, changing
    // synthetic tail makes that visibly different from the actual final frame.
    const tailVideo = path.join(project, "结尾变化.mp4"), nearTail = `${tailVideo}.last.png`;
    const exactFinal = path.join(project, "完整解码.final.png");
    fs.writeFileSync(tailVideo, syntheticTailFixture(fixtures).bytes, { flag: "wx" });
    const nearTailExtraction = await execute("extract_last_frame.py", [tailVideo, "--ffmpeg", media.ffmpeg, "--emit-record"]);
    assert.equal(nearTailExtraction.exitCode, 0, nearTailExtraction.stdout + nearTailExtraction.stderr);
    const env = { PATH: "" };
    for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
    // Test-only reference: decode to EOF, overwriting the same new image. No
    // one-frame cap, so the final decoded picture really does win. This is not
    // advertised as an implemented Pro endpoint tool or a fix to the Skill.
    await promisify(execFile)(media.ffmpeg, ["-v", "error", "-nostdin", "-i", tailVideo, "-map", "0:v:0",
      "-an", "-sn", "-dn", "-update", "1", "-fps_mode", "passthrough", "-c:v", "png", exactFinal],
      { windowsHide: true, env, cwd: project, timeout: 20000 });
    const nearPixels = await sharp(nearTail).raw().toBuffer(), finalPixels = await sharp(exactFinal).raw().toBuffer();
    assert.equal(nearPixels.equals(finalPixels), false, "The fixture must expose the upstream near-tail/final-frame mismatch");
    const nearStats = await sharp(nearTail).stats(), finalStats = await sharp(exactFinal).stats();
    assert.ok(nearStats.channels.every(channel => channel.stdev < 3));
    assert.ok(finalStats.channels.every(channel => channel.stdev < 3));
    const nativeResult = await callRaw("view_video_endpoint", { path: tailVideo, endpoint: "last" });
    assert.deepEqual(nativeResult.content.map(item => item.type), ["text", "image"]);
    const nativeMetadata = JSON.parse(nativeResult.content[0].text);
    assert.equal(nativeMetadata.path, tailVideo); assert.equal(nativeMetadata.endpoint, "last"); assert.equal(nativeMetadata.extraction, "decode-to-eof");
    assert.equal(nativeMetadata.data, undefined);
    const nativeStats = await sharp(Buffer.from(nativeResult.content[1].data, "base64")).stats();
    assert.ok(nativeStats.channels.every(channel => channel.stdev < 3));
    for (let channel = 0; channel < 3; channel++) assert.ok(Math.abs(nativeStats.channels[channel].mean - finalStats.channels[channel].mean) < 4,
      "Pro's bounded native endpoint must match full-decode final pixels, not upstream near-tail pixels");
    assert.deepEqual(inventory(source), before); assert.deepEqual(inventory(skillRoot), before);
    assert.equal(confirmations, 16);
    return { runtimeVerificationPassed: true, platform: "win32-x64", completeSkillFiles: before.length,
      actualScriptsReadThroughMcp: 14, independentlyConfirmedExecutions: confirmations,
      offlineChecksPassed: checks.every(check => check.passed), checks,
      sourceIssues: checks.filter(check => !check.passed).map(check => ({ script: check.script, message: check.stdout || check.stderr })),
      extractedSyntheticFirstFrame: { verified: true, format: metadata.format, width: metadata.width, height: metadata.height,
        managedFfmpeg: true, explicitJpegOutput: false, upstreamDefaultPngSupported: true, actualLastFrameVerified: false },
      upstreamLastFrameCheck: { changingSyntheticTail: true, originalScriptExecuted: true,
        fullDecodeReference: true, matchesActualFinalFrame: false, limitationReproduced: true,
        nearTailRgb: nearStats.channels.slice(0, 3).map(channel => Math.round(channel.mean)),
        actualFinalRgb: finalStats.channels.slice(0, 3).map(channel => Math.round(channel.mean)),
        proExactEndpointToolImplemented: true, proNativeEndpointVerifiedThroughMcp: true },
      originalSkillUnmodified: true, importedResourcesUnmodified: true, repeatedRequestsNotReplayed: true,
      installerExecuted: false, liveEvaluationExecuted: false, realModelCreativityVerified: false,
      confirmationsAreFixtureResponses: true, originalProductionMainStarted: false, userProfileAccessed: false,
      modelCalls: 0, platformCalls: 0, paidGeneration: false };
  } finally { server.close(); await workspace.drainPending(); database.close(); }
};
module.exports.offlineArguments = offlineArguments;

if (require.main === module) {
  const [resources, temporary, skillSource, fixtureFile] = process.argv.slice(2);
  module.exports({ resources, temporary, skillSource, fixtureFile, modules: path.join(resources, "app.asar/dist-electron") })
    .then(result => process.stdout.write(JSON.stringify({ ...result, actualPackagedExecutable: true }) + "\n"))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
