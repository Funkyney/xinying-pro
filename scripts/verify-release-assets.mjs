import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";

export async function verifyReleaseAssets(directory, version, platforms = "all") {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(["all", "windows"].includes(platforms));
  const hash = async file => {
    const digest = createHash("sha512");
    for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
    return digest.digest("base64");
  };
  const reports = [];
  for (const [manifestName, suffixes] of [["latest.yml", ["win-x64.exe"]],
    ...(platforms === "all" ? [["latest-mac.yml", ["mac-universal.zip", "mac-universal.dmg"]]] : [])]) {
    const manifest = yaml.load(fs.readFileSync(path.join(directory, manifestName), "utf8"));
    assert.equal(manifest.version, version, manifestName);
    assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
    for (const suffix of suffixes) {
      const name = `Xinying-Pro-${version}-${suffix}`;
      const entry = manifest.files.find(item => item.url === name);
      assert.ok(entry, `Missing release entry: ${name}`);
      const file = path.join(directory, name), stat = fs.lstatSync(file);
      assert.ok(stat.isFile() && !stat.isSymbolicLink());
      assert.ok(stat.size > 0 && stat.size < 2 ** 31, `GitHub per-asset size limit: ${name}`);
      assert.equal(entry.size, stat.size, name);
      assert.equal(entry.sha512, await hash(file), name);
      reports.push({ name, bytes: stat.size, sha512: entry.sha512 });
    }
    const primary = manifest.files.find(item => item.url === manifest.path);
    assert.ok(primary, `Primary update asset missing: ${manifestName}`);
    assert.equal(manifest.sha512, primary.sha512);
  }
  return { ok: true, version, platforms, assets: reports };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await verifyReleaseAssets(path.resolve(process.argv[2]), process.argv[3], process.argv[4]), null, 2));
}
