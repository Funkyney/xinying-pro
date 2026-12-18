import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { finished } from "node:stream/promises";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as asar from "@electron/asar";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertCurrentReleaseApproval, assertCurrentReleaseIdentity, assertReleaseEvidence, assertReleaseProbeReport,
  expectedReleaseVersion, releaseEvidence, verifyModelCompatibilityCompiledFiles } from "../scripts/verify-model-compatibility-release-20261218.mjs";
import { videoReferenceCompiledFiles } from "../scripts/verify-video-reference-release-20261218.mjs";
import { releaseProbeEnvironment } from "../scripts/verify-material-detail-release-20261217.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
const runner = read("scripts/verify-model-compatibility-release-20261218.mjs");
const fixture = read("scripts/fixtures/model-compatibility-release-20261218.cjs");
const approved = { version: "1.0.12", formalReleaseApproved: true, publicationAuthorized: true, localReplacementAuthorized: true,
  modelCompatibilitySourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544 };
const metadata = { name: "xinying-director", version: "1.0.12", main: "dist-electron/main/main.js" };
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("independent 1.0.12 model release native verifier", () => {
  it("requires the new full source/publication proof before reading or executing any selected package", () => {
    expect(expectedReleaseVersion).toBe("1.0.12");
    expect(runner).toContain('import("./qa/release-model-compatibility-version-transition-20261218.mjs")');
    const proof = runner.indexOf("auditCurrentReleasePackageTransition(repository)");
    expect(proof).toBeGreaterThan(0); expect(proof).toBeLessThan(runner.indexOf("packagedLayout(target)"));
    expect(proof).toBeLessThan(runner.indexOf("promisify(execFile)(executable"));
    expect(runner).not.toMatch(/C:\\\\|release-1\.0\.6-verify|AppData|os\.homedir|\.\.\.process\.env/);
    expect(() => assertCurrentReleaseApproval(approved)).not.toThrow();
    for (const patch of [{ version: "1.0.11" }, { formalReleaseApproved: false }, { publicationAuthorized: false }, { localReplacementAuthorized: false },
      { modelCompatibilitySourceRepairVerified: false }, { completeSourceInventoryVerified: false }, { currentSourceFiles: 543 }]) {
      expect(() => assertCurrentReleaseApproval({ ...approved, ...patch })).toThrow();
    }
    expect(() => assertCurrentReleaseIdentity(metadata, false, approved)).not.toThrow();
    for (const patch of [{ version: "1.0.11" }, { name: "acceptance" }, { main: "synthetic.cjs" }, { xinyingLocalPreview: "pure-mcp-local-v1" }]) {
      expect(() => assertCurrentReleaseIdentity({ ...metadata, ...patch }, false, approved)).toThrow();
    }
    expect(() => assertCurrentReleaseIdentity(metadata, true, approved)).toThrow();
  });
  it("preserves old 1.0.11 evidence byte-for-byte and executes literal new probes, never runtime source rewriting", () => {
    expect(assertReleaseEvidence()).toEqual(releaseEvidence);
    for (const [oldFile, newFile] of [["video-reference-material-detail-release-20261218.cjs", "model-compatibility-material-detail-release-20261218.cjs"],
      ["video-reference-release-20261218.cjs", "model-compatibility-video-reference-release-20261218.cjs"]]) {
      const current = read(`scripts/fixtures/${newFile}`), old = read(`scripts/fixtures/${oldFile}`);
      expect(current.split('assert.equal(expectedVersion, "1.0.12");')).toHaveLength(2);
      expect(current.replace('assert.equal(expectedVersion, "1.0.12");', 'assert.equal(expectedVersion, "1.0.11");')).toBe(old);
      expect(read(`scripts/fixtures/${oldFile}`)).toContain('assert.equal(expectedVersion, "1.0.11");');
    }
    expect(runner).not.toContain("runInNewContext"); expect(runner).not.toContain("writeFileSync");
    expect(runner).toContain('"scripts/fixtures/current-packaged-material-library.cjs"');
  });
  it("pins all current official declaration, observed-artifact and native-probe bytes", () => {
    for (const [name, hash] of Object.entries(releaseEvidence)) expect(sha(fs.readFileSync(path.join(root, name)))).toBe(hash);
    expect(fixture).toContain('load("main/official-mcp/generation-model-adapter.js")');
    expect(fixture).toContain("const plan = planOfficialJob(job, context, [model], properties);");
    expect(fixture).toContain("preflightOfficialRequest(document.request_schema, plan.body, materials)");
    expect(fixture).toContain("validateOfficialRequest(document.request_schema, body)");
    expect(fixture).toContain("parseOfficialTaskResult(job, receipt, row.detail");
    expect(fixture).toContain("assert.equal(readyArtifacts, 56)"); expect(fixture).toContain("assert.equal(planned.length, 49)");
    expect(fixture).toContain("assert.equal(entry.verifiedGeneration, false)");
  });
  it("runs with only an isolated temporary environment and rejects side-effectful reports", () => {
    const temporary = path.resolve(os.tmpdir(), "isolated-model-release-probe");
    const env = releaseProbeEnvironment(temporary, { SystemRoot: "system", WINDIR: "windows", PATH: "secret", APPDATA: "private", OPENAI_API_KEY: "private", NODE_OPTIONS: "private" });
    expect(env).toEqual({ SystemRoot: "system", WINDIR: "windows", ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary });
    for (const statement of ["global.fetch = denyNetwork", "net.Socket.prototype.connect = denyNetwork", 'require("node:worker_threads").Worker = class', 'fs.readdirSync(temporary).length, 0']) expect(fixture).toContain(statement);
    const report = { ok: true, packagedVersion: "1.0.12", electronVersion: "43.9.2", actualPackagedAsarModules: true,
      originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0 };
    expect(() => assertReleaseProbeReport(report, "43.9.2")).not.toThrow();
    for (const patch of [{ ok: false }, { packagedVersion: "1.0.11" }, { electronVersion: "43.9.1" }, { actualPackagedAsarModules: false },
      { originalProductionMainStarted: true }, { productionProfileAccessed: true }, { networkRequests: 1 }, { subprocesses: 1 }, { uploads: 1 }, { realGenerations: 1 }]) {
      expect(() => assertReleaseProbeReport({ ...report, ...patch }, "43.9.2")).toThrow();
    }
  });
});

describe("complete compiled package equivalence", () => {
  let temporary: string, compiled: string, serial: number;
  const files: Record<string, string> = { "dist/index.html": "synthetic current HTML", "dist/assets/current.js": "synthetic renderer", "dist/assets/current.css": "synthetic CSS",
    "dist-electron/shared/generation-reference-policy.js": "synthetic new model protocol", "dist-electron/shared/ai-quick-generation.js": "synthetic new quick defaults" };
  for (const name of ["native-material-constraints", "request-contract", "service", "uploaded-material"])
    for (const extension of [".js", ".js.map"]) files[`dist-electron/main/official-mcp/${name}${extension}`] = `synthetic ${name}${extension}`;
  for (const name of videoReferenceCompiledFiles) files[name] = `synthetic current ${name}`;
  const write = (directory: string, inventory: Record<string, string>) => {
    for (const [name, contents] of Object.entries(inventory)) { const file = path.join(directory, ...name.split("/")); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents); }
  };
  beforeEach(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-model-release-verifier-unit-")));
    compiled = path.join(temporary, "owned-compiled"); serial = 0; write(compiled, files);
  });
  afterEach(() => {
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-model-release-verifier-unit-/);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false); fs.rmSync(temporary, { recursive: true, force: true });
  });
  const pack = async (inventory = files) => {
    const source = path.join(temporary, `owned-source-${serial++}`), archive = path.join(temporary, `owned-${serial}.asar`);
    fs.mkdirSync(source); write(source, inventory); await finished(await asar.createPackage(source, archive)); return archive;
  };
  it("checks all new model/main/shared/CLI modules, beyond the old changed-file subset", async () => {
    const report = verifyModelCompatibilityCompiledFiles(await pack(), compiled);
    expect(report.completeCompiledFilesVerified).toBe(Object.keys(files).length); expect(report.completeCompiledInventorySha256).toMatch(/^[a-f0-9]{64}$/);
    expect(report.videoReferenceCompiledFilesVerified).toBe(8);
  });
  it("rejects a stale newly added model policy module and any missing compiled module", async () => {
    const archive = await pack();
    fs.writeFileSync(path.join(compiled, "dist-electron/shared/generation-reference-policy.js"), "different model policy");
    expect(() => verifyModelCompatibilityCompiledFiles(archive, compiled)).toThrow("Stale compiled model release module");
    write(compiled, files); const missing = { ...files }; delete missing["dist-electron/shared/ai-quick-generation.js"];
    const incomplete = await pack(missing);
    expect(() => verifyModelCompatibilityCompiledFiles(incomplete, compiled)).toThrow("Complete compiled model release inventory differs");
  });
});

// Owned ASAR + current compiled code only. This is a native smoke test, not
// distributable-package approval; the release runner audits the genuine pack.
describe.skipIf(process.platform !== "win32")("current 49-model code under actual Electron ASAR", () => {
  let temporary: string, probeTemporary: string, archive: string, electron: string;
  beforeAll(async () => {
    const compiledRoot = path.resolve(process.env.XINYING_NATIVE_RELEASE_COMPILED_ROOT ?? root);
    const canonical = fs.realpathSync.native;
    temporary = fs.mkdtempSync(path.join(canonical(os.tmpdir()), "xinying-model-release-native-test-"));
    probeTemporary = fs.mkdtempSync(path.join(canonical(os.tmpdir()), "xinying-model-compatibility-release-"));
    const source = path.join(temporary, "owned-source"); fs.mkdirSync(source);
    fs.cpSync(path.join(compiledRoot, "dist-electron"), path.join(source, "dist-electron"), { recursive: true, dereference: false, errorOnExist: true });
    fs.writeFileSync(path.join(source, "package.json"), JSON.stringify(metadata));
    fs.symlinkSync(path.join(compiledRoot, "node_modules"), path.join(temporary, "node_modules"), "junction");
    archive = path.join(temporary, "app.asar"); await finished(await asar.createPackage(source, archive));
    electron = createRequire(path.join(compiledRoot, "package.json"))("electron");
  }, 120_000);
  afterAll(() => {
    const parent = fs.realpathSync.native(os.tmpdir());
    for (const [directory, prefix] of [[temporary, "xinying-model-release-native-test-"], [probeTemporary, "xinying-model-compatibility-release-"]]) {
      if (!directory) continue; expect(path.dirname(directory)).toBe(parent); expect(path.basename(directory).startsWith(prefix)).toBe(true);
      expect(fs.lstatSync(directory).isSymbolicLink()).toBe(false); fs.rmSync(directory, { recursive: true, force: true });
    }
  });
  it("plans all 49 and replays 56 observed originals without profiles, network, uploads or real generation", async () => {
    const result = await promisify(execFile)(electron, [path.join(root, "scripts/fixtures/model-compatibility-release-20261218.cjs"), archive,
      path.join(root, "tests/fixtures"), probeTemporary, "1.0.12"], { cwd: probeTemporary, env: releaseProbeEnvironment(probeTemporary), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, "43.9.2");
    expect(report).toMatchObject({ declaredModelCount: 49, plannedModelCount: 49, observedResultModelCount: 49, readyArtifactCount: 56,
      workers: 0, portraitRegistrations: 0, realOnlineGenerationTested: false, syntheticPlans: true, immutableFixtures: true });
    expect(report.checks).toHaveLength(7);
  }, 120_000);
});
