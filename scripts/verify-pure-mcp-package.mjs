import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";
import { pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Static inspection only: never starts production main, installs, authenticates
// or inspects an installed user profile. Only a repository-owned preview path.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.argv.length, 3);
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const { directory, archive, resources, executable, outputRoot } = layout;
// asar's filesystem API takes native separators on Windows (not URL paths).
const read = relative => asar.extractFile(archive, relative.split("/").join(path.sep));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const fileDigest = async file => { const hash = createHash("sha256"); for await (const chunk of fs.createReadStream(file)) hash.update(chunk); return hash.digest("hex"); };
const walk = folder => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(folder, entry.name); assert.equal(entry.isSymbolicLink(), false);
  return entry.isDirectory() ? walk(file) : [file];
});
const pkg = JSON.parse(read("package.json")); assert.equal(pkg.version, "1.0.0");
const isolated = pkg.xinyingLocalPreview === "pure-mcp-local-v1";
if (Object.hasOwn(pkg, "xinyingLocalPreview")) assert.equal(isolated, true, "Unknown preview build marker");
if (isolated) {
  const config = (await import("./packaging/local-pure-mcp.cjs")).default;
  assert.equal(config.appId, "com.liambao.xinyingdirector.puremcp.localpreview"); assert.equal(config.publish, null);
  assert.equal(config.productName, "心影Pro MCP 体验版");
  for (const module of ["shared/local-preview-profile", "main/main", "cli/index", "mcp/server"]) {
    assert.match(read(`dist-electron/${module}.${module === "mcp/server" ? "mjs" : "js"}`).toString("utf8"), /[Ll]ocalPreview/);
  }
}
let matchedFiles = 0;
for (const root of ["dist", "dist-electron"]) for (const source of walk(path.join(repo, root))) {
  const relative = path.relative(repo, source).split(path.sep).join("/");
  assert.equal(digest(read(relative)), digest(fs.readFileSync(source)), `Stale packaged file: ${relative}`); matchedFiles++;
}
let matchedSkillFiles = 0;
for (const source of walk(path.join(repo, "codex-skills"))) {
  const relative = path.relative(repo, source);
  const packaged = path.join(resources, relative);
  assert.equal(fs.lstatSync(packaged).isFile(), true);
  assert.equal(digest(fs.readFileSync(packaged)), digest(fs.readFileSync(source)), `Stale packaged skill: ${relative}`);
  matchedSkillFiles++;
}
const entries = asar.listPackage(archive).map(entry => entry.replaceAll("\\", "/").replace(/^\//, ""));
for (const forbidden of ["test-results", "docs", ".git", ".env", ".codex"]) assert.equal(entries.some(entry => entry === forbidden || entry.startsWith(`${forbidden}/`)), false, `Unexpected packaged root: ${forbidden}`);
const worker = read("dist-electron/main/job-worker.js").toString("utf8");
assert.equal(/this\.adapter\.[\w]+\(/.test(worker), false);
for (const module of ["portrait-generation", "portrait-review", "portrait-library", "history-materials", "conversation-history", "read-retry", "phase-timing"]) {
  assert.ok(read(`dist-electron/main/official-mcp/${module}.js`).length);
}
const report = { ok: true, packageDirectory: directory, hostPlatform: process.platform, packagePlatform: layout.platform,
  version: pkg.version, matchedCurrentEmittedFiles: matchedFiles, matchedCurrentBundledSkillFiles: matchedSkillFiles,
  asarSha256: await fileDigest(archive), executableSha256: await fileDigest(executable),
  staticPackageInspection: true, workerBrowserCalls: 0, productionMainStarted: false, installedProfilesRead: false,
  embeddedIsolatedPreviewPolicy: isolated, unqualifiedLaunchProfileIsolationConfigured: isolated,
  isolatedAppIdConfigured: isolated ? "com.liambao.xinyingdirector.puremcp.localpreview" : null,
  updaterAndExternalCodexDisabledByPolicy: isolated, runtimeStartupVerifiedByThisStaticAudit: false,
  installed: false, published: false, appOwnOAuthOrRealGenerationVerified: false };
fs.writeFileSync(path.join(outputRoot, "pure-mcp-package-audit.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
