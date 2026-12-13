"use strict";

// Optional, non-production preflight. Never run npm ci in vendor/dsh-mobile.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");

const repository = path.resolve(__dirname, "../..");
const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const npmRequire = createRequire(npmCli);
const cacache = npmRequire("cacache");
const ssri = npmRequire("ssri");
const artifactParent = path.join(repository, "artifacts");
const stat = fs.lstatSync(artifactParent);
if (stat.isSymbolicLink() || !stat.isDirectory()
  || fs.realpathSync(artifactParent).toLocaleLowerCase("en-US") !== artifactParent.toLocaleLowerCase("en-US")) {
  throw new Error("Artifact parent is not an ordinary workspace directory");
}
const root = fs.mkdtempSync(path.join(artifactParent, "ui-liquid-dsh-preflight-"));
const cache = path.join(root, "npm-cache");
const contentCache = path.join(cache, "_cacache");
const staging = path.join(root, "staging");
const logs = path.join(root, "logs");
for (const directory of [cache, staging, logs]) fs.mkdirSync(directory);
const emptyConfig = path.join(root, "empty-user.npmrc");
const emptyGlobalConfig = path.join(root, "empty-global.npmrc");
fs.writeFileSync(emptyConfig, "", { flag: "wx" });
fs.writeFileSync(emptyGlobalConfig, "", { flag: "wx" });

const lockPath = path.join(repository, "vendor/dsh-mobile/package-lock.json");
const lockBytes = fs.readFileSync(lockPath);
const lock = JSON.parse(lockBytes);
const packages = Object.values(lock.packages).filter(item => item.resolved);
if (lock.name !== "dsh-mobile" || lock.lockfileVersion !== 3 || packages.length !== 90) {
  throw new Error("Unexpected audited DSH lock");
}
for (const item of packages) {
  const url = new URL(item.resolved);
  if (url.origin !== "https://registry.npmjs.org" || url.username || url.password
    || url.search || url.hash || !url.pathname.endsWith(".tgz") || !item.integrity
    || !ssri.parse(item.integrity).sha512?.length || item.hasInstallScript) {
    throw new Error("DSH dependency is not a locked public SHA-512 tarball");
  }
}
for (const filename of ["package.json", "package-lock.json"]) {
  fs.copyFileSync(path.join(repository, "vendor/dsh-mobile", filename), path.join(staging, filename), fs.constants.COPYFILE_EXCL);
}

const report = {
  schemaVersion: 1,
  root, cache, staging, logs,
  dependencyLock: "vendor/dsh-mobile/package-lock.json",
  dependencyLockSha256: crypto.createHash("sha256").update(lockBytes).digest("hex"),
  lockedTarballs: packages.length,
  cachedTarballs: 0,
  sourceCacheRead: false,
  vendorCiRun: false,
  packageBuilt: false,
  stage: "download-public-locked-tarballs",
};
function save() {
  fs.writeFileSync(path.join(root, "report.json"), JSON.stringify(report, null, 2) + "\n");
}
async function download(item) {
  const response = await fetch(item.resolved, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/octet-stream" },
  });
  if (response.status !== 200) {
    const error = new Error("Public locked tarball returned non-200");
    error.code = `HTTP_${response.status}`;
    throw error;
  }
  const declared = Number(response.headers.get("content-length") || "0");
  if (declared > 100 * 1024 * 1024) throw new Error("Public tarball exceeded preflight size bound");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 100 * 1024 * 1024 || !ssri.checkData(bytes, item.integrity)) {
    const error = new Error("Public tarball integrity mismatch");
    error.code = "INTEGRITY_MISMATCH";
    throw error;
  }
  await cacache.put(contentCache, `pacote:tarball:${item.resolved}`, bytes, { integrity: item.integrity });
  report.cachedTarballs += 1;
  save();
  console.log(`Verified public tarballs: ${report.cachedTarballs}/${packages.length}`);
}
async function main() {
  save();
  console.log(`Fresh workspace-only preflight: ${root}`);
  // A single normal-sandbox probe first. Failures are not retried or bypassed.
  await download(packages[0]);
  let next = 1;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < packages.length) await download(packages[next++]);
  }));
  report.stage = "offline-ci-fresh-staging";
  save();
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^npm_/i.test(key) || /^(NPM_TOKEN|NODE_AUTH_TOKEN|NODE_OPTIONS)$/i.test(key)) delete env[key];
  }
  Object.assign(env, {
    npm_config_cache: cache,
    npm_config_logs_dir: logs,
    npm_config_offline: "true",
    npm_config_userconfig: emptyConfig,
    npm_config_globalconfig: emptyGlobalConfig,
    npm_config_update_notifier: "false",
  });
  const args = [npmCli, "ci", "--ignore-scripts", "--legacy-peer-deps", "--omit=dev", "--no-audit", "--no-fund"];
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: staging, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const output = fs.createWriteStream(path.join(logs, "offline-ci-output.log"), { flags: "wx" });
    child.stdout.pipe(output, { end: false });
    child.stderr.pipe(output, { end: false });
    const timer = setTimeout(() => {
      report.timeout = true;
      child.kill();
    }, 180000);
    child.on("error", reject);
    child.on("close", code => { clearTimeout(timer); output.end(); resolve(code); });
  });
  report.exitCode = exitCode;
  report.stage = exitCode === 0 ? "success" : "offline-ci-failed";
  save();
  console.log(JSON.stringify(report, null, 2));
  if (exitCode !== 0) process.exitCode = 1;
}
main().catch(error => {
  report.failure = { name: error.name, code: error.code || error.cause?.code || "UNKNOWN" };
  save();
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
});
