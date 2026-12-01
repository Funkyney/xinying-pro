import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

// Opt-in OS integration test: leaves two tiny, newly generated items in the
// Windows Recycle Bin. Never enumerates or clears the user's Recycle Bin.
assert.deepEqual(process.argv.slice(2), ["--confirm-fixture-recycle"],
  "Usage: node scripts/verify-ai-native-files.mjs --confirm-fixture-recycle (recycles only newly generated fixtures)");
assert.equal(process.platform, "win32", "This probe does not prove Mac behavior");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const { fixtureRoot } = require("./fixtures/ai-native-files.cjs");
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-native-files-"));
const nonce = randomUUID();
fs.writeFileSync(path.join(root, "fixture-identity.json"), JSON.stringify({ kind: "xinying-native-files", version: 1, nonce }), { flag: "wx" });
fixtureRoot(root, nonce);
let verified = false;
try {
  const env = { PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  const output = await promisify(execFile)(electron, [path.join(repo, "scripts/fixtures/ai-native-files.cjs"), root, nonce],
    { cwd: repo, env, windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024 });
  const result = JSON.parse(output.stdout.trim());
  assert.equal(result.ok, true); assert.equal(result.nativeCalls, 2);
  assert.equal(result.originalProductionMainStarted, false); assert.equal(result.userDataAccessed, false);
  verified = true;
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (verified) {
    fixtureRoot(root, nonce); // Revalidate exact absolute target before recursive fixture cleanup.
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } else {
    const progress = path.join(root, "progress.log");
    if (fs.existsSync(progress)) console.error(fs.readFileSync(progress, "utf8"));
    console.error(`Fixture retained for inspection; do not automatically replay native operations: ${root}`);
  }
}
