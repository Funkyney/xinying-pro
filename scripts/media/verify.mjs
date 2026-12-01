import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { aiMediaBundleTarget, verifyAiMediaBundle, resolveAiMediaBinary, AI_MEDIA_RECIPE } = require(path.join(root, "dist-electron/main/ai/media-binaries.js"));
const { AiMediaProcessor } = require(path.join(root, "dist-electron/main/ai/media.js"));
const media = require(path.join(root, "tests/fixtures/ai-media.json"));
const { syntheticTailFixture } = require("./endpoint-fixture.cjs");
const target = aiMediaBundleTarget(process.platform, process.arch);
await verifyAiMediaBundle(path.join(root, "vendor/media-tools"), target);
await require("./before-pack.cjs")({ packager: { projectDir: root }, electronPlatformName: process.platform, arch: process.arch === "x64" ? 1 : 3 });
const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), "xinying-media-bundle-"));
try {
  // Relocated installed resources with no PATH: never starts production main,
  // never reads the user's media, and never makes a model/platform request.
  const appOutDir = path.join(temporary, "独立应用");
  const resourcesPath = process.platform === "darwin" ? path.join(appOutDir, "心影Pro.app/Contents/Resources") : path.join(appOutDir, "resources");
  await fs.promises.mkdir(path.join(resourcesPath, "media-tools"), { recursive: true });
  await fs.promises.cp(path.join(root, "vendor/media-tools", target), path.join(resourcesPath, "media-tools", target), { recursive: true, errorOnExist: true });
  await require("./after-pack.cjs")({ packager: { projectDir: root, appInfo: { productFilename: "心影Pro" } }, appOutDir, electronPlatformName: process.platform, arch: process.arch === "x64" ? 1 : 3 });
  const resolveBinary = name => resolveAiMediaBinary(name, { packaged: true, resourcesPath, pathValue: "" });
  const run = promisify(execFile);
  const env = {};
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const ffmpeg = resolveBinary("ffmpeg");
  const version = await run(ffmpeg, ["-version"], { windowsHide: true, env, timeout: 20_000 });
  assert.match(version.stdout, new RegExp(`ffmpeg version ${AI_MEDIA_RECIPE.version.replaceAll(".", "\\.")}`));
  const license = await run(ffmpeg, ["-L"], { windowsHide: true, env, timeout: 20_000 });
  assert.match(license.stdout + license.stderr, /GNU\s+Lesser\s+General\s+Public\s+License/);
  const protocols = await run(ffmpeg, ["-hide_banner", "-protocols"], { windowsHide: true, env, timeout: 20_000 });
  assert.deepEqual([...new Set(protocols.stdout.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.endsWith(":")))].sort(), ["file", "pipe"]);
  const encoders = await run(ffmpeg, ["-hide_banner", "-encoders"], { windowsHide: true, env, timeout: 20_000 });
  assert.match(encoders.stdout, /\bpng\s+PNG/);
  const subject = new AiMediaProcessor({ resolveBinary });
  const files = {};
  for (const key of ["portrait4", "landscape4", "portraitAudio1"]) {
    files[key] = path.join(temporary, `${key}.mp4`);
    await fs.promises.writeFile(files[key], Buffer.from(media[key], "base64"), { flag: "wx" });
  }
  for (const key of ["portrait4", "landscape4"]) {
    const info = await subject.probe(files[key]);
    assert.equal(info.durationSeconds, 4); assert.equal(info.kind, "video");
    const storyboard = await subject.storyboard(files[key], { count: 4, startSeconds: 0.5, endSeconds: 3.5 });
    assert.equal(new Set(storyboard.frames.map(frame => frame.data)).size, 4);
    assert.equal(storyboard.frames.length, 4);
    for (const frame of storyboard.frames) {
      assert.ok(Math.abs(frame.width / frame.height - info.width / info.height) < 0.01);
      assert.ok((await sharp(Buffer.from(frame.data, "base64")).stats()).channels.every(channel => channel.stdev < 3), "uniform input must not develop colored stripes");
    }
  }
  const audioInfo = await subject.probe(files.portraitAudio1); assert.equal(audioInfo.hasAudio, true);
  const pngFile = path.join(temporary, "真实默认抽帧.png");
  await run(ffmpeg, ["-v", "error", "-nostdin", "-i", files.landscape4, "-frames:v", "1", "-q:v", "2", pngFile],
    { windowsHide: true, env, timeout: 20_000 });
  assert.deepEqual([...fs.readFileSync(pngFile).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal((await sharp(pngFile).metadata()).format, "png");
  assert.ok((await sharp(pngFile).stats()).channels.every(channel => channel.stdev < 3));
  const tailFile = path.join(temporary, "尾帧变化.mp4");
  fs.writeFileSync(tailFile, syntheticTailFixture(media).bytes, { flag: "wx" });
  const first = await subject.endpoint(tailFile, "first"), last = await subject.endpoint(tailFile, "last");
  assert.equal(first.extraction, "first-decoded-frame"); assert.equal(last.extraction, "decode-to-eof");
  const firstStats = await sharp(Buffer.from(first.data, "base64")).stats();
  const lastStats = await sharp(Buffer.from(last.data, "base64")).stats();
  assert.ok(lastStats.channels.every(channel => channel.stdev < 3));
  assert.ok(Math.abs(lastStats.channels[0].mean) < 4 && Math.abs(lastStats.channels[1].mean - 89) < 4 && Math.abs(lastStats.channels[2].mean) < 4);
  assert.ok(Math.abs(firstStats.channels[1].mean - lastStats.channels[1].mean) > 20);
  const audio = path.join(temporary, "audio.wav");
  await run(ffmpeg, ["-v", "error", "-i", files.portraitAudio1, "-vn", audio], { windowsHide: true, env, timeout: 20_000 });
  assert.equal((await subject.probe(audio)).kind, "audio");
  console.log(JSON.stringify({ ok: true, target, version: AI_MEDIA_RECIPE.version, sourceAndLicense: true,
    relocatedInstalledResources: true, pathIndependent: true, protocols: ["file", "pipe"],
    portraitAndLandscapeStoryboards: true, actualPngFile: true, nativeFirstAndFinalFrames: true, explicitZlibSourceAndLicense: true,
    audioDecode: true, productionMainStarted: false, platformCalls: 0 }, null, 2));
} finally {
  const absolute = path.resolve(temporary);
  if (path.dirname(absolute) !== path.resolve(os.tmpdir()) || !path.basename(absolute).startsWith("xinying-media-bundle-")) throw new Error("Unexpected fixture cleanup path");
  await fs.promises.rm(absolute, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
