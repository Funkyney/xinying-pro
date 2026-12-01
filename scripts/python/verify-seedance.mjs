import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url), args = process.argv.slice(2);
assert.ok(args[0] === "--skill" && [2, 4].includes(args.length) && (args.length === 2 || args[2] === "--packaged"),
  "Usage: node scripts/python/verify-seedance.mjs --skill <authorized-absolute-skill-directory> [--packaged <win-unpacked-directory>]");
assert.equal(process.platform, "win32"); assert.ok(path.isAbsolute(args[1]));
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-seedance-proof-"));
const fixtureFile = path.join(repo, "tests/fixtures/ai-media.json");
try {
  let result;
  if (args[3]) {
    const directory = path.resolve(args[3]), resources = path.join(directory, "resources");
    const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
    for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
    const output = await promisify(execFile)(path.join(directory, "心影Pro.exe"),
      [path.join(repo, "scripts/python/seedance-probe.cjs"), resources, temporary, args[1], fixtureFile],
      { cwd: temporary, env, windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
    result = JSON.parse(output.stdout.trim()); assert.equal(result.actualPackagedExecutable, true);
  } else {
    const previousPath = process.env.PATH;
    try {
      process.env.PATH = "";
      result = { ...await require("./seedance-probe.cjs")({ modules: path.join(repo, "dist-electron"), resources: path.join(repo, "vendor"),
        temporary, skillSource: args[1], fixtureFile }), actualPackagedExecutable: false };
    } finally { if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath; }
  }
  assert.equal(result.runtimeVerificationPassed, true);
  // A zero exit status means the inspected scripts ran through Pro correctly,
  // NOT that stale/incomplete upstream documentation passed its own audits.
  console.log(JSON.stringify(result, null, 2));
} finally {
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(temporary).startsWith("xinying-seedance-proof-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
