import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { finished } from "node:stream/promises";
import vm from "node:vm";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as asar from "@electron/asar";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertCurrentReleaseApproval, assertCurrentReleaseIdentity, assertReleaseEvidence, assertReleaseProbeReport,
  expectedReleaseVersion, releaseEvidence, videoReferenceCompiledFiles, verifyVideoReferenceCompiledFiles } from "../scripts/verify-video-reference-release-20261218.mjs";
import { releaseProbeEnvironment } from "../scripts/verify-material-detail-release-20261217.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
const runner = read("scripts/verify-video-reference-release-20261218.mjs");
const fixture = read("scripts/fixtures/video-reference-release-20261218.cjs");
const materialFixture = read("scripts/fixtures/video-reference-material-detail-release-20261218.cjs");
const approved = { version: "1.0.11", formalReleaseApproved: true, publicationAuthorized: true, videoReferenceSourceRepairVerified: true };
const metadata = { name: "xinying-director", version: "1.0.11", main: "dist-electron/main/main.js" };

describe("exact 1.0.11 reference-video release package acceptance", () => {
  it("requires independently authorized current proof before reading or executing the selected package", () => {
    expect(runner).toContain('import("./qa/release-video-reference-version-transition-20261218.mjs")');
    const proof = runner.indexOf("auditCurrentReleasePackageTransition(repository)");
    expect(proof).toBeGreaterThan(0); expect(proof).toBeLessThan(runner.indexOf("packagedLayout(target)"));
    expect(proof).toBeLessThan(runner.indexOf("promisify(execFile)(executable"));
    expect(runner).toContain('assert.equal(process.argv.length, 3,');
    expect(runner).not.toMatch(/C:\\\\|release-1\.0\.6-verify|AppData|os\.homedir|\.\.\.process\.env/);
  });
  it("requires the exact production identity and separately approved repair", () => {
    expect(expectedReleaseVersion).toBe("1.0.11"); expect(() => assertCurrentReleaseIdentity(metadata, false, approved)).not.toThrow();
    for (const key of ["formalReleaseApproved", "publicationAuthorized", "videoReferenceSourceRepairVerified"])
      expect(() => assertCurrentReleaseApproval({ ...approved, [key]: false })).toThrow();
    for (const patch of [{ name: "other" }, { main: "bootstrap.cjs" }, { xinyingLocalPreview: true }, { synthetic: true }])
      expect(() => assertCurrentReleaseIdentity({ ...metadata, ...patch }, false, approved)).toThrow();
    expect(() => assertCurrentReleaseIdentity(metadata, true, approved)).toThrow();
  });
  it.each(["1.0.10", "1.0.12", "1.0.11-beta.1", "v1.0.11", "", undefined])("rejects wrong metadata/proof/probe versions: %s", version => {
    expect(() => assertCurrentReleaseIdentity({ ...metadata, version }, false, approved)).toThrow();
    expect(() => assertCurrentReleaseApproval({ ...approved, version })).toThrow();
    for (const source of [fixture, materialFixture]) {
      const line = source.split("\n").find(value => value.includes('assert.equal(expectedVersion, "1.0.11")'))!;
      expect(() => vm.runInNewContext(line.trim(), { assert, expectedVersion: version, process: { argv: { slice: () => Array(3) } } })).toThrow();
    }
  });
  it("retains original historical fixture/declaration bytes and permits exactly one new material-probe version assertion", () => {
    expect(assertReleaseEvidence(root)).toEqual(releaseEvidence); expect(Object.keys(releaseEvidence)).toHaveLength(7);
    const predecessor = fs.readFileSync(path.join(root, "scripts/fixtures/material-detail-release-20261217.cjs"));
    expect(Buffer.from(materialFixture.replace('assert.equal(expectedVersion, "1.0.11");', 'assert.equal(expectedVersion, "1.0.10");'))).toEqual(predecessor);
    expect(releaseEvidence["scripts/fixtures/material-detail-release-20261217.cjs"]).toBe("017f65576687b1776f87482a7417f21f33392359f3b7aaa818000c00d454a6d2");
    expect(releaseEvidence["scripts/fixtures/current-packaged-material-library.cjs"]).toBe("701eb048053454f2715e2c6be465e853ccdb367aad980a01a21692067ae043b3");
  });
  it("executes actual ASAR permission/plan code using a synthetic database and an explicitly inert review boundary", () => {
    for (const name of ["core/database.js", "main/ai/store.js", "main/ai/workspace.js", "main/ai/full-access.js", "main/ai/generation-plan.js"])
      expect(fixture).toContain(`load("${name}")`);
    expect(fixture.match(/    checks.push\("/g)).toHaveLength(6);
    for (const scenario of ["new-full-access-needs-explicit-consent-and-revokes", "old-analysis-grant-is-not-silently-upgraded-and-cancel-is-lossless",
      "explicit-upgrade-resumes-only-the-current-reference-without-generation", "latest-empty-selection-never-revives-an-old-saved-reference",
      "ordinary-analysis-attachments-never-become-generation-references", "revocation-invalidates-the-live-reference-intent"])
      expect(fixture).toContain(scenario);
    expect(fixture).toContain("const core = {"); expect(fixture).toContain("syntheticReviewIntentCount:");
    expect(fixture).toContain("realOfficialReviewTested: false"); expect(fixture).toContain("actualOfficialReviewApproved: false");
    expect(fixture).toContain('database.db.pragma("quick_check", { simple: true })');
    expect(fixture).toContain('await workspace?.drainPending(); database.close();');
    expect(fixture).not.toContain('load("main/main.js")'); expect(fixture).not.toContain('load("core/service.js")');
  });
  it.each([
    { label: "Windows 8.3 temporary path", platform: "win32", api: path.win32,
      temporary: "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\xinying-video-reference-release-alias",
      canonical: "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\xinying-video-reference-release-alias" },
    { label: "linked temporary parent", platform: "darwin", api: path.posix,
      temporary: "/tmp/xinying-video-reference-release-alias",
      canonical: "/private/tmp/xinying-video-reference-release-real" },
  ])("canonicalizes $label before creating the root, retaining exact source containment", ({ platform, api, temporary, canonical }) => {
    const selector = fixture.split("\n").find(line => line.includes('const realpath = process.platform === "win32"'))!;
    const initializer = fixture.split("\n").find(line => line.includes("const root = path.join("))!;
    const guard = fixture.split("\n").find(line => line.includes("for (const file of files) assert.equal(path.dirname(file), root);"))!;
    expect(selector).toContain("fs.realpathSync.native : fs.realpathSync");
    expect(initializer).toContain("realpath(temporary)"); expect(guard).toBeTruthy();
    const expectedRoot = api.join(canonical, "synthetic-files");
    const run = (initialization: string, file = api.join(expectedRoot, "synthetic-reference.mp4")) => {
      const calls: string[] = [];
      const ordinary = (selected: string) => {
        assert.equal(selected, temporary); calls.push("regular-canonicalize-parent");
        return platform === "win32" ? selected : canonical;
      };
      ordinary.native = (selected: string) => { assert.equal(selected, temporary); calls.push("native-canonicalize-parent"); return canonical; };
      vm.runInNewContext(`${selector}\n${initialization}\n${guard}`, { assert, path: api, process: { platform }, temporary, files: [file], fs: {
        realpathSync: ordinary,
        mkdirSync: (selected: string) => { assert.equal(selected, expectedRoot); calls.push("create-canonical-owned-root"); },
      } }, { timeout: 1000 });
      return calls;
    };
    const expectedCalls = [platform === "win32" ? "native-canonicalize-parent" : "regular-canonicalize-parent", "create-canonical-owned-root"];
    expect(run(initializer)).toEqual(expectedCalls);
    // Both former Windows implementations must fail when JS realpath leaves
    // a short name intact. POSIX deliberately retains its ordinary resolver.
    expect(() => run(initializer.replace("realpath(temporary)", "temporary"))).toThrow();
    const previousRegular = initializer.replace("realpath(temporary)", "fs.realpathSync(temporary)");
    if (platform === "win32") expect(() => run(previousRegular)).toThrow();
    else expect(run(previousRegular)).toEqual(expectedCalls);
    expect(() => run(initializer, api.join(canonical, "synthetic-files-other", "synthetic-reference.mp4"))).toThrow();
  });
  it("carries forward protocol, semver and the unchanged material-library acceptance", () => {
    expect(runner).toContain("verifyReleaseSemverPackages(archive)");
    expect(runner).toContain('"scripts/fixtures/current-packaged-material-library.cjs", [path.join(repository, "tests/fixtures/official-material-list-20261216.json")');
    expect(runner).toContain("assert.equal(materialDetail.checks.length, 7)");
    expect(runner).toContain('assert.equal(materialDetail.updaterSemverVersion, "7.8.6")');
    expect(runner).toContain("assert.equal(videoReference.checks.length, 6)");
  });
  it("forwards only the isolated temp environment and rejects any actual network/worker/main activity", () => {
    const temporary = path.resolve(os.tmpdir(), "owned-release-probe");
    expect(releaseProbeEnvironment(temporary, { SystemRoot: "system", WINDIR: "windows", PATH: "unsafe", USERPROFILE: "private",
      APPDATA: "private", LOCALAPPDATA: "private", OPENAI_API_KEY: "never", HTTP_PROXY: "never", NODE_OPTIONS: "never" }))
      .toEqual({ SystemRoot: "system", WINDIR: "windows", ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary });
    expect(fixture).toContain("global.fetch = denyNetwork;"); expect(fixture).toContain("net.Socket.prototype.connect = denyNetwork;");
    expect(fixture).toContain('require("node:worker_threads").Worker = class'); expect(fixture).toContain("(?:main|ipc-handlers)");
    expect(fixture).toContain('SELECT count(*) AS count FROM jobs');
    expect(fixture).toContain('assert.equal(realpath(process.cwd()), realpath(temporary));');
    expect(fixture).toContain('path.basename(realpath(temporary)).startsWith("xinying-video-reference-release-")');
  });
  it("never accepts a false, wrong-version or side-effectful native report", () => {
    const report = { ok: true, packagedVersion: "1.0.11", electronVersion: "43.9.2", actualPackagedAsarModules: true,
      originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0 };
    expect(() => assertReleaseProbeReport(report, "43.9.2")).not.toThrow();
    for (const patch of [{ ok: false }, { packagedVersion: "1.0.10" }, { electronVersion: "43.9.1" }, { actualPackagedAsarModules: false },
      { originalProductionMainStarted: true }, { productionProfileAccessed: true }, { networkRequests: 1 }, { subprocesses: 1 }, { uploads: 1 }, { realGenerations: 1 }])
      expect(() => assertReleaseProbeReport({ ...report, ...patch }, "43.9.2")).toThrow();
  });
});

// Native Windows smoke of this fixture, not a distributable release approval.
// The same fixture executes inside both real Mac release jobs in release.yml.
describe.skipIf(process.platform !== "win32")("current code in an owned minimal real Electron ASAR", () => {
  let temporary: string, archive: string, electron: string;
  beforeAll(async () => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-video-reference-release-")));
    const source = path.join(temporary, "owned-minimal-source"); fs.mkdirSync(source);
    // Only current compiled code is copied. Dependencies resolve through this
    // owned link to the locked development runtime; no profile is linked/read.
    const compiled = path.join(root, "dist-electron");
    expect(fs.readFileSync(path.join(compiled, "main/ai/full-access.js"), "utf8")).toContain('"reference-upload"');
    fs.cpSync(compiled, path.join(source, "dist-electron"), { recursive: true, dereference: false, errorOnExist: true });
    fs.writeFileSync(path.join(source, "package.json"), JSON.stringify(metadata));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(temporary, "node_modules"), "junction");
    archive = path.join(temporary, "app.asar"); await finished(await asar.createPackage(source, archive));
    electron = createRequire(import.meta.url)("electron"); expect(typeof electron).toBe("string");
  }, 120_000);
  afterAll(() => {
    if (!temporary) return;
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-video-reference-release-/);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false);
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  it("runs all six permission/reference checks with actual ASAR code and SQLite, without main/profile/network or real review", async () => {
    // Read an existing 8.3 spelling of this owned directory only. The parent
    // cmd process cannot mutate files; the fixture itself still forbids all
    // subprocesses. Volumes without short names execute every check as well.
    expect(temporary).not.toMatch(/["%!\r\n]/);
    expect(path.basename(temporary)).toMatch(/^xinying-video-reference-release-/);
    const system = process.env.SystemRoot ?? process.env.WINDIR;
    expect(system && path.isAbsolute(system)).toBe(true);
    const command = path.join(system!, "System32", "cmd.exe");
    const alias = await promisify(execFile)(command, ["/d", "/c", `for %I in ("${temporary}") do @echo %~sI`],
      { cwd: temporary, env: releaseProbeEnvironment(temporary), windowsHide: true, windowsVerbatimArguments: true, timeout: 10_000, maxBuffer: 16 * 1024 });
    const shortTemporary = alias.stdout.trim();
    expect(path.isAbsolute(shortTemporary)).toBe(true); expect(shortTemporary).not.toMatch(/["\r\n]/);
    expect(fs.realpathSync.native(shortTemporary)).toBe(fs.realpathSync.native(temporary));
    const actualAliasExercised = shortTemporary !== temporary;
    const result = await promisify(execFile)(electron, [path.join(root, "scripts/fixtures/video-reference-release-20261218.cjs"), archive, shortTemporary, "1.0.11"],
      { cwd: shortTemporary, env: releaseProbeEnvironment(shortTemporary), windowsHide: true, timeout: 90_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, "43.9.2");
    expect(report).toMatchObject({ kind: "video-reference-release-packaged-module-acceptance", syntheticSQLite: true, sqliteOpenedAndReopened: true,
      syntheticReviewIntentCount: 1, realOfficialReviewTested: false, actualOfficialReviewApproved: false, workers: 0, portraitRegistrations: 0 });
    expect(report.checks).toHaveLength(6);
    console.info(JSON.stringify({ ownedNativeProbe: true, actualAliasExercised, windowsNativeCanonicalizationUsed: true }));
  }, 120_000);
});

describe("actual release reference-video compilation equivalence", () => {
  let temporary: string, compiled: string, serial: number;
  const files: Record<string, string> = { "dist/index.html": "synthetic current HTML", "dist/assets/current.js": "synthetic renderer", "dist/assets/current.css": "synthetic css" };
  for (const name of ["native-material-constraints", "request-contract", "service", "uploaded-material"])
    for (const extension of [".js", ".js.map"]) files[`dist-electron/main/official-mcp/${name}${extension}`] = `synthetic ${name}${extension}`;
  for (const name of videoReferenceCompiledFiles) files[name] = `synthetic current ${name}`;
  const write = (directory: string, inventory: Record<string, string>) => {
    for (const [name, contents] of Object.entries(inventory)) { const file = path.join(directory, ...name.split("/")); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents); }
  };
  beforeEach(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-release-video-verifier-unit-")));
    compiled = path.join(temporary, "owned-compiled"); serial = 0; write(compiled, files);
  });
  afterEach(() => {
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-release-video-verifier-unit-/);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false); fs.rmSync(temporary, { recursive: true, force: true });
  });
  const archive = async (inventory = files) => {
    const source = path.join(temporary, `owned-source-${serial++}`), result = path.join(temporary, `owned-${serial}.asar`);
    fs.mkdirSync(source); write(source, inventory); await finished(await asar.createPackage(source, result)); return result;
  };
  it("retains all previous backend/renderer checks and verifies all eight current AI/shared JS/maps", async () => {
    expect(verifyVideoReferenceCompiledFiles(await archive(), compiled)).toMatchObject({ compiledFilesVerified: 11,
      rendererFilesVerified: 3, backendFilesVerified: 8, videoReferenceCompiledFilesVerified: 8 });
  });
  it.each(videoReferenceCompiledFiles)("rejects a stale current module even if the historical protocol and renderer still match: %s", async name => {
    const selected = await archive({ ...files, [name]: `${files[name]}-stale` });
    expect(() => verifyVideoReferenceCompiledFiles(selected, compiled)).toThrow(/Stale compiled reference-video module/);
  });
  it("rejects a missing AI sourcemap instead of claiming the reference fix was packaged", async () => {
    const altered = { ...files }; delete altered["dist-electron/main/ai/full-access.js.map"];
    const selected = await archive(altered);
    expect(() => verifyVideoReferenceCompiledFiles(selected, compiled)).toThrow(/All current reference-video JS\/maps are required/);
  });
  it("rejects a stale renderer regardless of current backend bytes", async () => {
    const selected = await archive({ ...files, "dist/assets/old.js": "old" });
    expect(() => verifyVideoReferenceCompiledFiles(selected, compiled)).toThrow(/file set/);
  });
  it.each(["scripts/fixtures/video-reference-release-20261218.cjs", "scripts/fixtures/video-reference-material-detail-release-20261218.cjs",
    "tests/fixtures/official-material-detail-20261217.json"])("rejects any changed fixed current or historical evidence: %s", changed => {
    const mirror = path.join(temporary, "owned-evidence");
    for (const name of Object.keys(releaseEvidence)) { const target = path.join(mirror, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(path.join(root, name), target); }
    fs.appendFileSync(path.join(mirror, changed), " ");
    expect(() => assertReleaseEvidence(mirror)).toThrow(/Fixed release fixture\/declaration bytes changed/);
    expect(createHash("sha256").update(fs.readFileSync(path.join(mirror, changed))).digest("hex")).not.toBe(releaseEvidence[changed]);
  });
});
