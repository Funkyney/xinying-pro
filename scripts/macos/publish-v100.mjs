// Deliberately pinned, one-off delivery: no build, Windows writes or tag changes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import yaml from "js-yaml";

const repository = "Funkyney/xinying-pro", tag = "v1.0.0";
const producer = "46734332827", verification = "46742965942", artifact = 15539175311;
const artifactDigest = "375c9ff4bff80c29aed15d54caafbd0e954282747bae6e30a28c67ff1ef77a3c";
const source = "f1bab2cf5a3c859bbea039fa49016344c0199948";
const oldManifestDigest = "ad6cd120e27d97f089474e3b830439f906d9d9b25cda9dee409a5a33b814338e";
export const names = ["Xinying-Pro-1.0.0-mac-universal.dmg", "Xinying-Pro-1.0.0-mac-universal.dmg.blockmap",
  "Xinying-Pro-1.0.0-mac-universal.zip", "Xinying-Pro-1.0.0-mac-universal.zip.blockmap", "latest-mac.yml"];
const preserved = {
  "Xinying-Pro-1.0.0-win-x64.exe": "de050f9595e0e2ac15822c93aa608aaec1d0d6f0dbd155a5f37db124f4789717",
  "Xinying-Pro-1.0.0-win-x64.exe.blockmap": "329317d335eaea64685f90805652d4aafeb8cbf8400f2da4dfe2f2d1ae3ce0f1",
  "latest.yml": "c93f30c03fccd5f9cd7d3e254b7c1e209a1a059689f024b3ae9ac77746ed0097",
  "Xinying-Pro-0.5.71-mac-universal.dmg": "eaa9af73e242251a0e6ce15e65caf74aaebedb4ea3997a5c549732b4eff95659",
  "Xinying-Pro-0.5.71-mac-universal.dmg.blockmap": "752f3445bd78684bf0c45de712f3a8540e26baf482f18598a169fdbcbf22fad3",
  "Xinying-Pro-0.5.71-mac-universal.zip": "cf87286479473965eaf78481a2cf7ea40294a6c8fff9cdf3f8d56b11e1473a41",
  "Xinying-Pro-0.5.71-mac-universal.zip.blockmap": "7558398279e3cd750adc4ff67809bc4c5d9d2cf5a5b82ef38bee290c616a1c92",
};
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const api = endpoint => JSON.parse(gh("api", `repos/${repository}/${endpoint}`));
// Read only pinned, successful CI jobs into memory, never render their ANSI data.
export const verificationLogArguments = id => ["api", `repos/${repository}/actions/jobs/${id}/logs`, "--allow-escape-sequences"];
function release() {
  const current = api(`releases/tags/${tag}`);
  assert.equal(current.draft, false); assert.equal(current.prerelease, false);
  assert.equal(api("releases/latest").id, current.id);
  const reference = api(`git/ref/tags/${tag}`);
  assert.equal(reference.object.type === "tag" ? api(`git/tags/${reference.object.sha}`).object.sha : reference.object.sha, source);
  const assets = new Map(current.assets.map(asset => [asset.name, asset]));
  for (const [name, digest] of Object.entries(preserved)) assert.equal(assets.get(name)?.digest, `sha256:${digest}`, name);
  return assets;
}
export function verifyEvidence(readApi, readLogs) {
  const build = readApi(`actions/runs/${producer}`), verify = readApi(`actions/runs/${verification}`);
  for (const run of [build, verify]) {
    assert.equal(run.event, "workflow_dispatch"); assert.equal(run.head_branch, "main");
    assert.equal(run.repository.full_name, repository);
  }
  assert.equal(build.path, ".github/workflows/build-macos.yml");
  assert.equal(build.head_sha, "d0bca3b1c95e2c146027c014ee0406d21cb294ff");
  assert.equal(verify.path, ".github/workflows/verify-macos-candidate.yml");
  assert.equal(verify.head_sha, "b6b704b5853d0b96e759944527ca2d8d439cade7");
  assert.equal(verify.status, "completed"); assert.equal(verify.conclusion, "success", "Both actual Mac hosts must pass first");
  const built = readApi(`actions/runs/${producer}/jobs`).jobs.find(job => job.name === "build");
  for (const name of ["Verify immutable release source", "Build unsigned macOS candidate", "Run actions/upload-artifact@v4"])
    assert.equal(built?.steps.find(step => step.name === name)?.conclusion, "success", name);
  const candidate = readApi(`actions/runs/${producer}/artifacts`).artifacts;
  assert.equal(candidate.length, 1); assert.equal(candidate[0].id, artifact);
  assert.equal(candidate[0].name, "macos-v1.0.0"); assert.equal(candidate[0].expired, false);
  assert.equal(candidate[0].digest, `sha256:${artifactDigest}`);
  const jobs = readApi(`actions/runs/${verification}/jobs`).jobs;
  assert.equal(jobs.length, 2);
  for (const [name, arch] of [["native (macos-15-intel, x86_64)", "x64"], ["native (macos-26, arm64)", "arm64"]]) {
    const job = jobs.find(item => item.name === name); assert.equal(job?.conclusion, "success", name);
    const logs = stripVTControlCharacters(readLogs(job.id));
    assert.ok(logs.includes(`Downloading artifact '${artifact}' from '${repository}'`));
    assert.ok(logs.includes(`SHA256 digest of downloaded artifact is ${artifactDigest}`));
    for (const fragment of [`"arch": "${arch}"`, '"appVersion": "1.0.0"', '"nativeDirectorEngineExecuted": true',
      '"nativeDocumentCanvasExecuted": true', '"fixtureProviderCalls": 1', '"realModelCalls": 0', '"productionProfileAccessed": false'])
      assert.ok(logs.includes(fragment), `Missing native evidence: ${name}: ${fragment}`);
  }
}
async function digest(file, algorithm, encoding) {
  const hash = createHash(algorithm); for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest(encoding);
}
export async function inspectAssets(directory) {
  assert.deepEqual(fs.readdirSync(directory).sort(), [...names].sort());
  for (const name of names) assert.ok(fs.lstatSync(path.join(directory, name)).isFile(), "No link or directory assets");
  const manifest = yaml.load(fs.readFileSync(path.join(directory, "latest-mac.yml"), "utf8"));
  assert.equal(manifest.version, "1.0.0"); assert.equal(manifest.path, names[2]);
  assert.deepEqual(manifest.files.map(file => file.url).sort(), [names[0], names[2]].sort());
  for (const entry of manifest.files) {
    const file = path.join(directory, entry.url), size = fs.statSync(file).size;
    assert.ok(size > 0 && size < 2 ** 31, "Installer must fit GitHub's per-file limit");
    assert.equal(entry.size, size); assert.equal(entry.sha512, await digest(file, "sha512", "base64"));
    if (entry.url === manifest.path) assert.equal(manifest.sha512, entry.sha512);
    const map = JSON.parse(gunzipSync(fs.readFileSync(`${file}.blockmap`)));
    assert.equal(map.version, "2"); assert.ok(map.files.length > 0);
    let bytes = 0;
    for (const item of map.files) {
      assert.equal(item.sizes.length, item.checksums.length);
      for (const length of item.sizes) { assert.ok(Number.isSafeInteger(length) && length > 0); bytes += length; }
    }
    assert.equal(bytes, size, "Complete external blockmap coverage");
  }
  return Promise.all(names.map(async name => ({ name, size: fs.statSync(path.join(directory, name)).size,
    digest: `sha256:${await digest(path.join(directory, name), "sha256", "hex")}` })));
}
async function main() {
  assert.equal(process.env.GITHUB_REPOSITORY, repository);
  verifyEvidence(api, id => gh(...verificationLogArguments(id)));
  let current = release();
  if (process.argv[2] === "--check-evidence") { console.log(JSON.stringify({ ok: true, producer, verification, artifact, source })); return; }
  assert.equal(process.argv[2], "--publish"); assert.equal(process.argv.length, 4);
  const directory = path.resolve(process.argv[3]), files = await inspectAssets(directory);
  const same = (asset, file) => asset?.state === "uploaded" && asset.size === file.size && asset.digest === file.digest;
  // Upload immutable installers first. Never clobber an existing installer.
  for (const file of files.filter(file => file.name !== "latest-mac.yml")) {
    if (current.has(file.name)) assert.ok(same(current.get(file.name), file), `Existing asset differs: ${file.name}`);
    else gh("release", "upload", tag, path.join(directory, file.name), "--repo", repository);
  }
  current = release();
  for (const file of files.filter(file => file.name !== "latest-mac.yml")) assert.ok(same(current.get(file.name), file), file.name);
  const manifest = files.find(file => file.name === "latest-mac.yml");
  assert.ok([`sha256:${oldManifestDigest}`, manifest.digest].includes(current.get(manifest.name)?.digest), "Unexpected concurrent Mac update");
  if (!same(current.get(manifest.name), manifest)) gh("release", "upload", tag, path.join(directory, manifest.name), "--repo", repository, "--clobber");
  current = release(); for (const file of files) assert.ok(same(current.get(file.name), file), file.name);
  console.log(JSON.stringify({ ok: true, producer, verification, source, windowsUnchanged: true,
    oldMacInstallersPreserved: true, manifestUpdatedLast: true, files }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
