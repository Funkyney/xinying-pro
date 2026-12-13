import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { verifyConfiguration } from "./verify-ui-liquid-windows.mjs";

// Explicit standalone acceptance-package command, never a production hook.
// Caller must have frozen and normally built the current source first.
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const identity = verifyConfiguration();
const output = path.join(repository, identity.output);
try {
  fs.lstatSync(output);
  throw new Error("Acceptance output already exists; no build or overwrite was attempted");
} catch (error) { if (error.code !== "ENOENT") throw error; }
const preflightRoot = path.join(repository, "artifacts/ui-liquid-dsh-preflight-2PJy67");
const preflight = JSON.parse(fs.readFileSync(path.join(preflightRoot, "report.json"), "utf8"));
const digest = file => createHash("sha256").update(fs.readFileSync(path.join(repository, file))).digest("hex");
assert.equal(preflight.stage, "success");
assert.equal(preflight.exitCode, 0);
assert.equal(preflight.cachedTarballs, 90);
assert.equal(preflight.dependencyLockSha256, digest("vendor/dsh-mobile/package-lock.json"));
for (const filename of ["empty-user.npmrc", "empty-global.npmrc"]) {
  assert.equal(fs.readFileSync(path.join(preflightRoot, filename), "utf8"), "");
}
const evidence = fs.mkdtempSync(path.join(repository, "artifacts/ui-liquid-windows-build-"));
const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^npm_/i.test(key) || /^(NPM_TOKEN|NODE_AUTH_TOKEN|NODE_OPTIONS)$/i.test(key)) delete env[key];
}
Object.assign(env, {
  npm_config_cache: path.join(preflightRoot, "npm-cache"),
  npm_config_logs_dir: evidence,
  npm_config_offline: "true",
  npm_config_userconfig: path.join(preflightRoot, "empty-user.npmrc"),
  npm_config_globalconfig: path.join(preflightRoot, "empty-global.npmrc"),
  npm_config_update_notifier: "false",
});
const args = ["exec", "--offline", "--", "electron-builder", "--win", "--x64", "--dir", "--config", "scripts/packaging/local-ui-liquid.cjs", "--publish", "never"];
const tracked = [
  "package.json", "package-lock.json", "scripts/packaging/local-ui-liquid.cjs", "scripts/packaging/ui-liquid-bootstrap.cjs",
  "scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs", "scripts/dsh-mobile/before-pack.cjs",
  "scripts/dsh-mobile/after-pack.cjs", "vendor/dsh-mobile/package-lock.json", "dist/index.html",
  "dist/assets/index-XBGoLBTj.css", "dist/assets/index-DfgO9txg.js", "dist-electron/main/main.js",
  "src/renderer/vendor/liquid-glass/LICENSE", "public/third-party/liquid-glass-LICENSE.txt", "dist/third-party/liquid-glass-LICENSE.txt",
];
const lock = JSON.parse(fs.readFileSync(path.join(repository, "vendor/dsh-mobile/package-lock.json"), "utf8"));
const vendorBefore = [];
for (const [entry, item] of Object.entries(lock.packages)) {
  if (!entry) continue;
  const actual = JSON.parse(fs.readFileSync(path.join(repository, "vendor/dsh-mobile", entry, "package.json"), "utf8")).version;
  assert.equal(actual, item.version, `Unexpected current vendor dependency: ${entry}`);
  vendorBefore.push({ path: entry, version: actual });
}
const report = {
  schemaVersion: 1,
  ...identity,
  command: `npm ${args.join(" ")}`,
  startedAt: new Date().toISOString(),
  outputExistedBeforeBuild: false,
  cache: path.relative(repository, path.join(preflightRoot, "npm-cache")).split(path.sep).join("/"),
  usedEmptyNpmUserAndGlobalConfigs: true,
  productionHooksSkipped: false,
  packageLaunched: false,
  installed: false,
  published: false,
  inputsBefore: tracked.map(file => ({ path: file, sha256: digest(file) })),
  vendorDependenciesBefore: vendorBefore,
};
const reportPath = path.join(evidence, "build-report.json");
const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
save();
console.log(`Builder evidence: ${path.relative(repository, evidence)}`);
const logfile = fs.createWriteStream(path.join(evidence, "builder.log"), { flags: "wx" });
const child = spawn(process.execPath, [npmCli, ...args], { cwd: repository, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { logfile.write(bytes); process.stdout.write(bytes); });
const exitCode = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
await new Promise(resolve => logfile.end(resolve));
report.completedAt = new Date().toISOString();
report.exitCode = exitCode;
report.inputsAfter = tracked.map(file => ({ path: file, sha256: digest(file) }));
report.sourceInputsUnchanged = report.inputsBefore.every((item, index) => item.sha256 === report.inputsAfter[index].sha256);
save();
console.log(JSON.stringify({ evidence: path.relative(repository, evidence), exitCode, sourceInputsUnchanged: report.sourceInputsUnchanged }, null, 2));
if (exitCode !== 0 || !report.sourceInputsUnchanged) process.exitCode = 1;
