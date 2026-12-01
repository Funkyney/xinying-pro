// Invoked ONLY by verify-packaged.mjs with ELECTRON_RUN_AS_NODE=1. Import the
// actual packaged modules/workers without starting Pro's production main.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { syntheticTailFixture } = require("./endpoint-fixture.cjs");
(async () => {
  const [resources, temporary, fixtureFile] = process.argv.slice(2);
  assert.ok(process.versions.electron, "Must use the actual package's Electron executable");
  assert.equal(process.env.PATH, "");
  const modules = path.join(resources, "app.asar", "dist-electron/main/ai");
  const { resolveAiMediaBinary, AI_MEDIA_RECIPE, readAiMediaBundle, aiMediaBundleTarget } = require(path.join(modules, "media-binaries.js"));
  const { AiMediaProcessor } = require(path.join(modules, "media.js"));
  const sharp = require(path.join(resources, "app.asar/node_modules/sharp"));
  const { bundledCodexBinary } = require(path.join(modules, "security.js"));
  assert.ok(fs.statSync(bundledCodexBinary()).isFile(), "the private director engine must remain packaged");
  assert.ok(fs.statSync(path.join(resources, "codex-skills/xinying-pro-generate/SKILL.md")).isFile(), "existing Skill resources must remain packaged");
  const fixtures = JSON.parse(fs.readFileSync(fixtureFile, "utf8"));
  const target = aiMediaBundleTarget(process.platform, process.arch);
  readAiMediaBundle(path.join(resources, "media-tools"), target);
  const resolveBinary = name => resolveAiMediaBinary(name, { packaged: true, resourcesPath: resources });
  assert.ok(resolveBinary("ffmpeg").startsWith(path.join(resources, "media-tools") + path.sep));
  const media = new AiMediaProcessor({ resolveBinary });
  for (const name of ["portrait4", "landscape4", "portraitAudio1"]) {
    const file = path.join(temporary, `${name}.mp4`); fs.writeFileSync(file, Buffer.from(fixtures[name], "base64"), { flag: "wx" });
    const info = await media.probe(file);
    assert.equal(info.kind, "video");
    if (name === "portraitAudio1") { assert.equal(info.hasAudio, true); continue; }
    const frames = await media.storyboard(file, { count: 4 });
    assert.equal(new Set(frames.frames.map(frame => frame.data)).size, 4);
    for (const frame of frames.frames) {
      assert.ok(Math.abs(frame.width / frame.height - info.width / info.height) < 0.01);
      assert.ok((await sharp(Buffer.from(frame.data, "base64")).stats()).channels.every(channel => channel.stdev < 3), "packaged scaler must preserve uniform color");
    }
  }
  const pngFile = path.join(temporary, "打包抽帧.png");
  const env = { PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  await promisify(execFile)(resolveBinary("ffmpeg"), ["-v", "error", "-nostdin", "-i", path.join(temporary, "landscape4.mp4"),
    "-frames:v", "1", "-q:v", "2", pngFile], { windowsHide: true, env, timeout: 20_000 });
  assert.deepEqual([...fs.readFileSync(pngFile).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal((await sharp(pngFile).metadata()).format, "png");
  assert.ok((await sharp(pngFile).stats()).channels.every(channel => channel.stdev < 3));
  const tailFile = path.join(temporary, "最终帧变化.mp4"); fs.writeFileSync(tailFile, syntheticTailFixture(fixtures).bytes, { flag: "wx" });
  const endpoint = await media.endpoint(tailFile, "last"); assert.equal(endpoint.extraction, "decode-to-eof");
  const endpointStats = await sharp(Buffer.from(endpoint.data, "base64")).stats();
  assert.ok(endpointStats.channels.every(channel => channel.stdev < 3));
  assert.ok(Math.abs(endpointStats.channels[0].mean) < 4 && Math.abs(endpointStats.channels[1].mean - 89) < 4 && Math.abs(endpointStats.channels[2].mean) < 4);
  process.stdout.write(JSON.stringify({ ok: true, target, version: AI_MEDIA_RECIPE.version,
    actualPackagedExecutable: true, asarModules: true, unpackedSharpWorker: true,
    pathIndependent: true, actualPngFile: true, nativeFinalFrame: true, bundledDirectorEnginePresent: true, skillResourcesPreserved: true,
    originalProductionMainStarted: false, userDataAccessed: false, platformCalls: 0 }) + "\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
