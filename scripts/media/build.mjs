import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { AI_MEDIA_RECIPE: recipe, AI_MEDIA_RECIPE_HASH, aiMediaBundleTarget, aiMediaBundleFiles, hashAiMediaFile, verifyAiMediaBundle } = require(path.join(repo, "dist-electron/main/ai/media-binaries.js"));
const target = aiMediaBundleTarget(process.platform, process.arch);
const work = path.join(repo, ".media-build"); const downloads = path.join(work, "downloads");
const outputRoot = path.join(repo, "vendor/media-tools"); const output = path.join(outputRoot, target);
if (process.argv.length !== 2) throw new Error("build:media 不接受路径或任意configure参数；修改受版本管理的配方后重建");
await fs.promises.mkdir(downloads, { recursive: true });
if (fs.existsSync(output)) {
  await verifyAiMediaBundle(outputRoot, target);
  console.log(`Verified existing ${target} FFmpeg ${recipe.version}`);
  process.exit(0);
}
async function run(file, args, options = {}) {
  const { log, ...spawnOptions } = options; const fd = log ? fs.openSync(log, "wx") : undefined;
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(file, args, { cwd: repo, windowsHide: true, shell: false, stdio: fd === undefined ? "inherit" : ["ignore", fd, fd], ...spawnOptions });
      child.once("error", reject); child.once("close", code => code === 0 ? resolve() : reject(new Error(`Build process failed (${code}): ${path.basename(file)}${log ? `; details: ${log}` : ""}`)));
    });
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
async function download(url, name, sha256, maxBytes) {
  const destination = path.join(downloads, name);
  if (fs.existsSync(destination)) {
    if (await hashAiMediaFile(destination) !== sha256) throw new Error(`Cached archive checksum mismatch: ${name}; preserved for inspection`);
    return destination;
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body || !response.url.startsWith("https://")) throw new Error(`Cannot download ${name}: ${response.status}`);
  const partial = `${destination}.${process.pid}.partial`; let bytes = 0;
  await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _encoding, done) {
    bytes += chunk.length; done(bytes > maxBytes ? new Error(`Archive exceeds limit: ${name}`) : null, chunk);
  } }), fs.createWriteStream(partial, { flags: "wx" }));
  if (await hashAiMediaFile(partial) !== sha256) throw new Error(`Downloaded archive checksum mismatch: ${name}; partial preserved`);
  // Exclusive publication, no accidental replacement by a parallel build.
  await fs.promises.link(partial, destination); await fs.promises.unlink(partial);
  return destination;
}
let shell = "/bin/sh"; let tar = "tar"; let env = {};
for (const key of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL", "SDKROOT", "MACOSX_DEPLOYMENT_TARGET"]) if (process.env[key]) env[key] = process.env[key];
if (process.platform === "win32") {
  // Build-only portable compiler, not installed globally and never distributed
  // with Pro. Digest is the upstream v2.11.0 release asset's published SHA-256.
  const compiler = { name: "w64devkit-x64-2.11.0.7z.exe", sha256: "54c2bb9962e8a30c8270e34c5efc3d5fee579f53087fa7d435b95fbba2af7b2b" };
  const archive = await download(`https://github.com/skeeto/w64devkit/releases/download/v2.11.0/${compiler.name}`, compiler.name, compiler.sha256, 100 * 1024 * 1024);
  const toolchain = path.join(work, "toolchain"); const bin = path.join(toolchain, "w64devkit/bin");
  if (!fs.existsSync(path.join(bin, "gcc.exe"))) await run(archive, ["-y", `-o${toolchain}`]);
  shell = path.join(bin, "sh.exe"); tar = path.join(bin, "tar.exe");
  // Do not inherit another compiler from a user's removable drive/virtualenv.
  env = { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PATH: `${bin};${process.env.SystemRoot}\\System32`, LC_ALL: "C", LANG: "C" };
}
const archive = await download(recipe.sourceUrl, `ffmpeg-${recipe.version}.tar.xz`, recipe.sourceSha256, 40 * 1024 * 1024);
const zlibArchive = await download(recipe.zlib.sourceUrl, `zlib-${recipe.zlib.version}.tar.xz`, recipe.zlib.sourceSha256, 4 * 1024 * 1024);
const workspace = await fs.promises.mkdtemp(path.join(work, `${target}-`));
// A shell may read later lines lazily. Freeze this exact build's orchestration
// so an editor saving the repo script cannot change a process already running.
const buildScript = path.join(workspace, "build-ffmpeg.sh");
await fs.promises.copyFile(path.join(repo, "scripts/media/build-ffmpeg.sh"), buildScript, fs.constants.COPYFILE_EXCL);
const scratch = path.join(workspace, "tmp"); await fs.promises.mkdir(scratch);
// FFmpeg's POSIX configure must not receive a backslash Windows TEMP path.
env.TMPDIR = scratch.replace(/\\/g, "/");
const source = path.join(workspace, "source"); await fs.promises.mkdir(source);
await run(tar, ["-xf", archive, "-C", source, "--strip-components=1"], { env });
const zlibSource = path.join(workspace, "zlib-source"); await fs.promises.mkdir(zlibSource);
await run(tar, ["-xf", zlibArchive, "-C", zlibSource, "--strip-components=1"], { env });
const unix = value => value.replace(/\\/g, "/");
const builds = [];
for (const arch of process.platform === "darwin" ? ["x64", "arm64"] : [process.arch]) {
  const build = path.join(workspace, arch); await fs.promises.mkdir(build);
  // FFmpeg explicitly supports an adjacent src/ tree. Relative make paths also
  // work on Windows where GNU make cannot open UTF-8 absolute source paths.
  await fs.promises.cp(source, path.join(build, "src"), { recursive: true, errorOnExist: true });
  await fs.promises.cp(zlibSource, path.join(build, "zlib-src"), { recursive: true, errorOnExist: true });
  console.log(`Building ${process.platform}/${arch}; log: ${path.join(build, "build.log")}`);
  await run(shell, [unix(buildScript), unix(source), unix(build), process.platform, arch,
    String(Math.min(12, Math.max(1, os.availableParallelism()))), ...recipe.configure], { env, log: path.join(build, "build.log") });
  builds.push(build);
}
await fs.promises.mkdir(outputRoot, { recursive: true });
const stagingRoot = await fs.promises.mkdtemp(path.join(work, "staging-"));
const staging = path.join(stagingRoot, target); await fs.promises.mkdir(staging);
for (const name of ["ffmpeg", "ffprobe"]) {
  const filename = `${name}${process.platform === "win32" ? ".exe" : ""}`; const destination = path.join(staging, filename);
  if (process.platform === "darwin") await run("lipo", ["-create", ...builds.map(build => path.join(build, name)), "-output", destination]);
  else await fs.promises.copyFile(path.join(builds[0], filename), destination, fs.constants.COPYFILE_EXCL);
  await fs.promises.chmod(destination, 0o755);
}
await fs.promises.copyFile(path.join(source, "COPYING.LGPLv2.1"), path.join(staging, "COPYING.LGPLv2.1"));
await fs.promises.copyFile(archive, path.join(staging, `ffmpeg-${recipe.version}.tar.xz`));
await fs.promises.copyFile(zlibArchive, path.join(staging, `zlib-${recipe.zlib.version}.tar.xz`));
await fs.promises.copyFile(path.join(zlibSource, "LICENSE"), path.join(staging, "LICENSE.zlib"));
await fs.promises.writeFile(path.join(staging, "build-recipe.json"), `${JSON.stringify(recipe, null, 2)}\n`, { flag: "wx" });
await fs.promises.writeFile(path.join(staging, "NOTICE.txt"), [
  `FFmpeg / FFprobe ${recipe.version} — https://ffmpeg.org/`,
  "Copyright (c) the FFmpeg developers. Licensed under LGPL version 2.1 or later.",
  "These are separate local executables, not linked into the Pro application.",
  "No GPL/nonfree/version3/external autodetected dependencies or network protocols enabled.",
  `Explicit static dependency: zlib ${recipe.zlib.version}, copyright Jean-loup Gailly and Mark Adler, Zlib license (LICENSE.zlib).`,
  `zlib source: ${recipe.zlib.sourceUrl}; SHA-256: ${recipe.zlib.sourceSha256}`,
  "Complete corresponding unmodified FFmpeg and zlib sources are included beside this notice.",
  `Source: ${recipe.sourceUrl}`, `SHA-256: ${recipe.sourceSha256}`,
  `Release signature key: ${recipe.signingFingerprint}`, "License: COPYING.LGPLv2.1",
  "Build configuration: build-recipe.json; reproducible build orchestration: scripts/media/ in the Pro source.",
  "Use a C compiler and make. Run configure with the listed flags, then make -j; macOS additionally uses clang -arch for x86_64 and arm64, deployment target 12.0, and lipo -create.",
  "Windows additionally uses --cc=gcc --arch=x86_64 --target-os=mingw32 --extra-ldflags=-static.",
  "The bundled build is for bounded local media metadata/decoding, not a general FFmpeg command interface.", "",
].join("\n"), { flag: "wx" });
const files = {};
for (const name of aiMediaBundleFiles(target)) files[name] = { bytes: (await fs.promises.stat(path.join(staging, name))).size, sha256: await hashAiMediaFile(path.join(staging, name)) };
await fs.promises.writeFile(path.join(staging, "manifest.json"), `${JSON.stringify({ schema: 1, target, version: recipe.version,
  recipeSha256: AI_MEDIA_RECIPE_HASH, sourceSha256: recipe.sourceSha256, license: recipe.license, files }, null, 2)}\n`, { flag: "wx" });
await verifyAiMediaBundle(stagingRoot, target);
// Same-volume, exclusive directory publication. Existing builds are verified
// above rather than overwritten/deleted. Build trees remain ignored diagnostics.
if (fs.existsSync(output)) throw new Error("Output appeared during build; both builds preserved, not overwritten");
await fs.promises.rename(staging, output);
await verifyAiMediaBundle(outputRoot, target);
console.log(`Built and verified ${target} FFmpeg ${recipe.version}; no installation or publication performed`);
