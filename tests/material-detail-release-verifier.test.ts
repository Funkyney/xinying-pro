import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { finished } from "node:stream/promises";
import { createHash } from "node:crypto";
import vm from "node:vm";
import * as asar from "@electron/asar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertCurrentReleaseApproval, assertCurrentReleaseIdentity, assertReleaseEvidence, assertReleaseProbeReport,
  expectedReleaseVersion, releaseEvidence, releaseProbeEnvironment, verifyReleaseCompiledFiles,
  verifyReleaseSemverPackages } from "../scripts/verify-material-detail-release-20261217.mjs";

const root = path.resolve(import.meta.dirname, "..");
const text = (name: string) => fs.readFileSync(path.join(root, name), "utf8").replaceAll("\r\n", "\n");
const runner = text("scripts/verify-material-detail-release-20261217.mjs");
const fixture = text("scripts/fixtures/material-detail-release-20261217.cjs");
// Freeze only the synthetic protocol scenario bytes that passed local ASAR
// acceptance; CI must not depend on local replacement tooling or artifacts.
const reviewedSyntheticScenariosSha256 = "f763e33b11df8e19cadad734bc5615ef3cb2cf024b30914f1283598d4da58f08";
const approved = { version: "1.0.10", formalReleaseApproved: true, publicationAuthorized: true, materialDetailSourceRepairVerified: true };
const metadata = { name: "xinying-director", version: "1.0.10", main: "dist-electron/main/main.js" };

describe("1.0.10 material-detail release package gate", () => {
  it("requires the new source/package proof before reading or running the chosen package", () => {
    expect(runner).toContain('import("./qa/release-material-detail-version-transition-20261217.mjs")');
    const proof = runner.indexOf("auditCurrentReleasePackageTransition(repository)");
    expect(proof).toBeGreaterThan(0);
    expect(proof).toBeLessThan(runner.indexOf("packagedLayout(target)"));
    expect(proof).toBeLessThan(runner.indexOf("promisify(execFile)(executable"));
    expect(runner).toContain('assert.equal(process.argv.length, 3,');
    expect(runner).not.toMatch(/C:\\\\|release-1\.0\.6-verify|AppData|os\.homedir|\.\.\.process\.env/);
  });
  it("accepts only the normal exact 1.0.10 package and explicitly approved new repair", () => {
    expect(expectedReleaseVersion).toBe("1.0.10");
    expect(() => assertCurrentReleaseIdentity(metadata, false, approved)).not.toThrow();
    for (const key of ["formalReleaseApproved", "publicationAuthorized", "materialDetailSourceRepairVerified"])
      expect(() => assertCurrentReleaseApproval({ ...approved, [key]: false })).toThrow();
    for (const patch of [{ name: "other" }, { main: "bootstrap.cjs" }, { xinyingLocalPreview: "pure-mcp-local-v1" }, { synthetic: true }])
      expect(() => assertCurrentReleaseIdentity({ ...metadata, ...patch }, false, approved)).toThrow();
    expect(() => assertCurrentReleaseIdentity(metadata, true, approved)).toThrow();
  });
  it.each(["1.0.9", "1.0.11", "1.0.10-beta.1", "v1.0.10", "", undefined])("rejects wrong package/proof/fixture versions without normalizing them: %s", actual => {
    expect(() => assertCurrentReleaseIdentity({ ...metadata, version: actual }, false, approved)).toThrow();
    expect(() => assertCurrentReleaseApproval({ ...approved, version: actual })).toThrow();
    const check = fixture.split("\n").find(line => line.trim().startsWith("assert.equal(expectedVersion,"))!;
    expect(() => vm.runInNewContext(check, { assert, expectedVersion: actual }, { timeout: 1000 })).toThrow();
  });
  it("pins independent fixture and official declaration raw bytes while preserving the old fixture", () => {
    expect(assertReleaseEvidence(root)).toEqual(releaseEvidence);
    expect(releaseEvidence["scripts/fixtures/material-detail-release-20261217.cjs"]).toBe("017f65576687b1776f87482a7417f21f33392359f3b7aaa818000c00d454a6d2");
    expect(releaseEvidence["scripts/fixtures/current-packaged-material-library.cjs"]).toBe("701eb048053454f2715e2c6be465e853ccdb367aad980a01a21692067ae043b3");
    expect(Object.keys(releaseEvidence)).toHaveLength(5);
    expect(runner).toContain('"scripts/fixtures/current-packaged-material-library.cjs", [path.join(repository, "tests/fixtures/official-material-list-20261216.json")');
  });
  it("retains all seven real-module protocol scenarios byte-for-byte independently of the local-only runner", () => {
    const scenarios = (source: string) => source.slice(source.indexOf('  const current = JSON.parse'),
      source.indexOf('  assert.equal(JSON.stringify(current), declarationBefore);') + '  assert.equal(JSON.stringify(current), declarationBefore);'.length);
    expect(createHash("sha256").update(scenarios(fixture)).digest("hex")).toBe(reviewedSyntheticScenariosSha256);
    expect(fixture.match(/  check\("/g)).toHaveLength(7);
    expect(fixture).toContain('require(path.join(archive, "dist-electron/core/database.js"))');
    expect(fixture).toContain('database.db.pragma("quick_check", { simple: true })');
    expect(fixture).toContain('iteration < 2');
    expect(fixture).not.toContain('load("main.js")');
  });
  it("checks the actual updater's semver resolution, not the external fixture's dependency tree", () => {
    expect(fixture).toContain('const rootRequire = createRequire(path.join(archive, "package.json"));');
    expect(fixture).toContain('const updaterManifest = rootRequire.resolve("electron-updater/package.json");');
    expect(fixture).toContain('const updaterRequire = createRequire(updaterManifest);');
    expect(fixture).toContain('updaterSemverEntry, rootSemverEntry');
    expect(fixture).toContain('assert.equal(updaterRequire("semver/package.json").version, "7.8.6");');
    expect(runner).toContain('assert.equal(materialDetail.patchedUpdaterSemverVerified, true);');
    expect(runner).toContain('materialDetail, materialLibrary, packagedSemver, patchedUpdaterSemverVerified: true');
  });
  it("never forwards credentials, profiles, PATH tools, proxies or Node options", () => {
    const temporary = path.resolve(os.tmpdir(), "owned-probe-env");
    const inherited = { SystemRoot: "system-root", WINDIR: "windows", PATH: "unsafe", HOME: "private", USERPROFILE: "private",
      APPDATA: "private", LOCALAPPDATA: "private", OPENAI_API_KEY: "never", HTTP_PROXY: "never", NODE_OPTIONS: "never", TMPDIR: "private" };
    expect(releaseProbeEnvironment(temporary, inherited)).toEqual({ SystemRoot: "system-root", WINDIR: "windows",
      ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary });
    expect(fixture).toContain('global.fetch = denyNetwork;');
    expect(fixture).toContain('net.Socket.prototype.connect = denyNetwork;');
    expect(fixture).toContain('require("node:worker_threads").Worker = class');
    expect(fixture).toContain('(?:main|ipc-handlers)');
  });
  it("rejects false acceptance reports and wrong actual Electron versions", () => {
    const report = { ok: true, packagedVersion: "1.0.10", electronVersion: "43.9.2", actualPackagedAsarModules: true,
      originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0 };
    expect(() => assertReleaseProbeReport(report, "43.9.2")).not.toThrow();
    for (const patch of [{ ok: false }, { packagedVersion: "1.0.9" }, { electronVersion: "43.9.1" }, { actualPackagedAsarModules: false },
      { originalProductionMainStarted: true }, { productionProfileAccessed: true }, { networkRequests: 1 }, { subprocesses: 1 }, { uploads: 1 }, { realGenerations: 1 }])
      expect(() => assertReleaseProbeReport({ ...report, ...patch }, "43.9.2")).toThrow();
  });
});

describe("release ASAR compilation equivalence", () => {
  let temporary: string, compiled: string, serial: number;
  const files: Record<string, string> = { "dist/index.html": "synthetic verifier unit HTML", "dist/assets/renderer.js": "synthetic renderer",
    "dist/assets/renderer.css": "synthetic style" };
  for (const name of ["native-material-constraints", "request-contract", "service", "uploaded-material"])
    for (const extension of [".js", ".js.map"]) files[`dist-electron/main/official-mcp/${name}${extension}`] = `synthetic ${name}${extension}`;
  const write = (directory: string, inventory: Record<string, string>) => {
    for (const [name, contents] of Object.entries(inventory)) {
      const file = path.join(directory, ...name.split("/")); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents);
    }
  };
  beforeEach(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-release-material-verifier-unit-")));
    compiled = path.join(temporary, "owned-compiled"); serial = 0; write(compiled, files);
  });
  afterEach(() => {
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(temporary).startsWith("xinying-release-material-verifier-unit-")).toBe(true);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false);
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  const archive = async (inventory = files) => {
    const directory = path.join(temporary, `owned-asar-${serial++}`), source = path.join(directory, "source"), result = path.join(directory, "app.asar");
    fs.mkdirSync(source, { recursive: true }); write(source, inventory); await finished(await asar.createPackage(source, result)); return result;
  };
  it("matches all eight backend JS/maps and the entire renderer without machine-specific paths", async () => {
    const result = verifyReleaseCompiledFiles(await archive(), compiled);
    expect(result).toMatchObject({ compiledFilesVerified: 11, rendererFilesVerified: 3, backendFilesVerified: 8 });
    expect(result.compiledInventorySha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each(Object.keys(files))("rejects stale compiled contents: %s", async name => {
    const selected = await archive({ ...files, [name]: `${files[name]}-stale` });
    expect(() => verifyReleaseCompiledFiles(selected, compiled)).toThrow(/Stale compiled release file/);
  });
  it("rejects a missing backend sourcemap", async () => {
    const altered = { ...files }; delete altered["dist-electron/main/official-mcp/service.js.map"];
    const selected = await archive(altered);
    expect(() => verifyReleaseCompiledFiles(selected, compiled)).toThrow(/file set/);
  });
  it("rejects stale renderer assets even when all expected files are present", async () => {
    const selected = await archive({ ...files, "dist/assets/old-renderer.js": "stale extra asset" });
    expect(() => verifyReleaseCompiledFiles(selected, compiled)).toThrow(/file set/);
  });
  it("rejects a renderer rename with unchanged contents", async () => {
    const altered = { ...files, "dist/assets/new-renderer.js": files["dist/assets/renderer.js"] }; delete altered["dist/assets/renderer.js"];
    const selected = await archive(altered);
    expect(() => verifyReleaseCompiledFiles(selected, compiled)).toThrow(/file set/);
  });
  it("detects changed pinned evidence before package execution", () => {
    const mirror = path.join(temporary, "owned-evidence");
    for (const name of Object.keys(releaseEvidence)) {
      const target = path.join(mirror, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(path.join(root, name), target);
    }
    const changed = path.join(mirror, "tests/fixtures/official-material-detail-20261217.json"); fs.appendFileSync(changed, " ");
    expect(() => assertReleaseEvidence(mirror)).toThrow(/Fixed release fixture\/declaration bytes changed/);
    expect(createHash("sha256").update(fs.readFileSync(changed)).digest("hex")).not.toBe(releaseEvidence["tests/fixtures/official-material-detail-20261217.json"]);
  });
  const semverManifest = (version: string) => JSON.stringify({ name: "semver", version });
  const safeSemverRuntime = {
    "node_modules/semver/package.json": semverManifest("7.8.6"),
    "node_modules/consumer-five/node_modules/semver/package.json": semverManifest("5.7.2"),
    "node_modules/consumer-six/node_modules/semver/package.json": semverManifest("6.3.1"),
  };
  it("requires patched root semver while preserving legitimate semver 5.x and 6.x consumers", async () => {
    const result = verifyReleaseSemverPackages(await archive(safeSemverRuntime));
    expect(result).toMatchObject({ packagedSemverManifestsVerified: 3, packagedSemver774Absent: true,
      removedUpdaterNestedSemverAbsent: true, buildOnlyAppBuilderLibAbsent: true });
    expect(result.manifests.map((item: { version: string }) => item.version).sort()).toEqual(["5.7.2", "6.3.1", "7.8.6"]);
  });
  it.each(["node_modules/other-consumer/node_modules/semver/package.json", "node_modules/aliased-semver/package.json"])("rejects semver 7.7.4 anywhere in the actual runtime graph: %s", async name => {
    const selected = await archive({ ...safeSemverRuntime,
      [name]: semverManifest("7.7.4") });
    expect(() => verifyReleaseSemverPackages(selected)).toThrow(/Vulnerable semver 7.7.4/);
  });
  it.each(["7.7.4", "7.8.6"])("rejects the removed updater nested node even if its version is %s", async version => {
    const selected = await archive({ ...safeSemverRuntime,
      "node_modules/electron-updater/node_modules/semver/package.json": semverManifest(version) });
    expect(() => verifyReleaseSemverPackages(selected)).toThrow(/Removed updater semver lock node/);
  });
  it.each(["node_modules/app-builder-lib/package.json", "node_modules/other/node_modules/app-builder-lib/package.json", "node_modules/aliased-builder/package.json"])("rejects build-only app-builder-lib in runtime: %s", async name => {
    const selected = await archive({ ...safeSemverRuntime, [name]: JSON.stringify({ name: "app-builder-lib", version: "26.18.1" }) });
    expect(() => verifyReleaseSemverPackages(selected)).toThrow(/Build-only app-builder-lib/);
  });
  it("does not mistake a safe nested semver for the required patched app root", async () => {
    const selected = await archive({ "node_modules/other/node_modules/semver/package.json": semverManifest("7.8.6") });
    expect(() => verifyReleaseSemverPackages(selected)).toThrow(/exact patched root semver/);
  });
});
