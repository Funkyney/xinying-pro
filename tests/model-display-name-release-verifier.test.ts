import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { finished } from "node:stream/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as asar from "@electron/asar";
import yaml from "js-yaml";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertCurrentReleaseApproval, assertCurrentReleaseIdentity, assertReleaseEvidence, assertReleaseProbeReport,
  expectedReleaseVersion, releaseEvidence } from "../scripts/verify-model-display-name-release-20261220.mjs";
import { releaseProbeEnvironment } from "../scripts/verify-material-detail-release-20261217.mjs";
import { readReviewedVideoAuthorizationLegacyHistoricalSnapshot } from "./helpers/submission-receipt-ui-historical-snapshot";

const root = path.resolve(import.meta.dirname, "..");
const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
const runner = read("scripts/verify-model-display-name-release-20261220.mjs");
const fixture = read("scripts/fixtures/model-display-name-release-20261220.cjs");
const metadata = { name: "xinying-director", version: "1.0.13", main: "dist-electron/main/main.js" };
const approved = { version: "1.0.13", formalReleaseApproved: true, publicationAuthorized: true, localReplacementAuthorized: false,
  modelDisplayNameSourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544 };
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// Read-only full-chain history is fixture preparation, not a workflow assertion.
// Reuse the same verified immutable snapshot for workflow and owned ASAR inputs.
let sourceHistory: ReturnType<typeof readReviewedVideoAuthorizationLegacyHistoricalSnapshot>;
beforeAll(() => { sourceHistory = readReviewedVideoAuthorizationLegacyHistoricalSnapshot(root); }, 30_000);

describe("independent 1.0.13 display-name release verifier", () => {
  it("requires exact current publication approval, without authorizing a new local replacement", () => {
    expect(expectedReleaseVersion).toBe("1.0.13"); expect(() => assertCurrentReleaseApproval(approved)).not.toThrow();
    for (const patch of [{ version: "1.0.12" }, { formalReleaseApproved: false }, { publicationAuthorized: false }, { localReplacementAuthorized: true },
      { modelDisplayNameSourceRepairVerified: false }, { completeSourceInventoryVerified: false }, { currentSourceFiles: 543 }])
      expect(() => assertCurrentReleaseApproval({ ...approved, ...patch })).toThrow();
    expect(() => assertCurrentReleaseIdentity(metadata, false, approved)).not.toThrow();
    for (const patch of [{ name: "acceptance" }, { version: "1.0.12" }, { main: "synthetic.cjs" }, { xinyingLocalPreview: "pure-mcp-local-v1" }])
      expect(() => assertCurrentReleaseIdentity({ ...metadata, ...patch }, false, approved)).toThrow();
    expect(() => assertCurrentReleaseIdentity(metadata, true, approved)).toThrow();
    const proof = runner.indexOf("auditCurrentReleasePackageTransition(repository)");
    expect(runner).toContain('import("./qa/release-model-display-name-version-transition-20261220.mjs")');
    expect(proof).toBeGreaterThan(0); expect(proof).toBeLessThan(runner.indexOf("packagedLayout(target)"));
    expect(proof).toBeLessThan(runner.indexOf("promisify(execFile)(executable"));
    expect(runner).toContain("verifyModelCompatibilityCompiledFiles(archive)");
    expect(runner).toContain("verifyReleaseSemverPackages(archive)");
    expect(runner).not.toMatch(/C:\\\\|AppData|os\.homedir|\.\.\.process\.env|skip.*(?:sign|audit|proof)/i);
  });
  it("retains all historical probe and declaration bytes, with only three new exact version literals", () => {
    expect(assertReleaseEvidence()).toEqual(releaseEvidence);
    for (const [before, after] of [
      ["model-compatibility-material-detail-release-20261218.cjs", "model-display-name-material-detail-release-20261220.cjs"],
      ["model-compatibility-video-reference-release-20261218.cjs", "model-display-name-video-reference-release-20261220.cjs"],
      ["model-compatibility-release-20261218.cjs", "model-display-name-model-compatibility-release-20261220.cjs"],
    ]) {
      const historical = read(`scripts/fixtures/${before}`), current = read(`scripts/fixtures/${after}`);
      expect(current.split('assert.equal(expectedVersion, "1.0.13");')).toHaveLength(2);
      expect(current.replace('assert.equal(expectedVersion, "1.0.13");', 'assert.equal(expectedVersion, "1.0.12");')).toBe(historical);
    }
    for (const [name, digest] of Object.entries(releaseEvidence)) expect(sha(fs.readFileSync(path.join(root, name)))).toBe(digest);
    expect(runner).not.toMatch(/runInNewContext|writeFileSync|writeFile\(/);
    expect(runner).toContain('"scripts/fixtures/current-packaged-material-library.cjs"');
  });
  it("adds all 49 display declarations, durable failed scans, recovery, removal and scope isolation to native acceptance", () => {
    for (const statement of ['load("main/official-mcp/generation-model-adapter.js")', 'load("main/official-mcp/generation-model-catalog.js")',
      "assert.equal(live.models.length, 49)", "assert.equal(entries.length, 49)", "assert.equal(persisted.adapterRevision, 5)",
      "assert.deepEqual(catalog().status(), pending)", "assert.equal(pending.checkedAt, first.checkedAt)",
      'assert.equal(removed.items.find(entry => entry.name === happywan.name).status, "unavailable")',
      "assert.equal(modelProfile(happywan.name), undefined)", "assert.throws(() => validateAiGenerationModels(preference))"])
      expect(fixture).toContain(statement);
    expect(fixture).toContain('invalid.model_display_name = { required: true }');
    expect(fixture).toContain('invalid.face_authorization = true');
    expect(fixture).toContain("entry.verifiedGeneration === false");
    expect(runner).toContain('assert.equal(modelDisplayName.checks.length, 7)');
    expect(runner).toContain('assert.equal(modelCompatibility.readyArtifactCount, 56)');
    expect(runner).toContain('assert.equal(materialDetail.checks.length, 7)');
    expect(runner).toContain('assert.equal(videoReference.checks.length, 6)');
  });
  it("enforces no-profile/no-network/no-worker/no-generation probes and reports", () => {
    for (const statement of ["global.fetch = denyNetwork", "net.Socket.prototype.connect = denyNetwork", 'require("node:worker_threads").Worker = class',
      'delete process.env[name]', 'fs.readdirSync(temporary).length, 0', '"OPENAI_API_KEY", "XINYING_DATA_DIR", "XINYING_USER_DATA_DIR", "NODE_OPTIONS"']) expect(fixture).toContain(statement);
    const report = { ok: true, packagedVersion: "1.0.13", electronVersion: "43.9.2", actualPackagedAsarModules: true,
      originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0 };
    expect(() => assertReleaseProbeReport(report, "43.9.2")).not.toThrow();
    for (const patch of [{ ok: false }, { packagedVersion: "1.0.12" }, { electronVersion: "43.9.1" }, { actualPackagedAsarModules: false },
      { originalProductionMainStarted: true }, { productionProfileAccessed: true }, { networkRequests: 1 }, { subprocesses: 1 }, { uploads: 1 }, { realGenerations: 1 }])
      expect(() => assertReleaseProbeReport({ ...report, ...patch }, "43.9.2")).toThrow();
    const temporary = path.resolve(os.tmpdir(), "isolated-display-name-release-probe");
    expect(releaseProbeEnvironment(temporary, { PATH: "secret", APPDATA: "private", OPENAI_API_KEY: "private", NODE_OPTIONS: "private" }))
      .toEqual({ ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary });
  });
  it("runs the new verifier on the same Windows/Intel/Apple-Silicon artifacts without relaxing release or signing gates", () => {
    const historical = sourceHistory.historicalSnapshot.workflowBytes;
    const workflow = yaml.load(Buffer.from(historical[".github/workflows/release.yml"]).toString("utf8")) as any;
    const ci = yaml.load(Buffer.from(historical[".github/workflows/ci.yml"]).toString("utf8")) as any;
    for (const document of [workflow, ci]) {
      const commands = document.jobs.verify.steps.map((step: any) => step.run).filter(Boolean);
      expect(commands).toContain("node scripts/qa/release-model-display-name-version-transition-20261220.mjs --verify");
      expect(commands.some((command: string) => command.includes("scripts/qa/release-model-display-name-security-guard-20261220.mjs --audit-file"))).toBe(true);
    }
    expect(workflow.jobs.windows.steps.some((step: any) => step.run === "node scripts/verify-model-display-name-release-20261220.mjs release/win-unpacked")).toBe(true);
    for (const name of ["macos", "macos-apple-silicon"]) {
      expect(workflow.jobs[name].steps.some((step: any) => step.run?.includes("scripts/verify-model-display-name-release-20261220.mjs"))).toBe(true);
      expect(workflow.jobs[name].steps.some((step: any) => step.run?.includes("codesign --verify --deep --strict"))).toBe(true);
    }
    expect(workflow.jobs.release.needs).toEqual(["prepare", "verify", "windows", "macos", "macos-apple-silicon"]);
    expect(workflow.jobs.release.if).toContain("needs.macos.result == 'success' && needs.macos-apple-silicon.result == 'success'");
    expect(workflow.jobs["macos-apple-silicon"].steps.some((step: any) => step.run?.includes("electron-builder"))).toBe(false);
  });
});

// Owned ASAR of independently verified historical source, not today's newer
// adapter pretending to be revision 5. The immutable old probes remain exact;
// current 551-source native behavior has its separately pinned verifier.
describe.skipIf(process.platform !== "win32")("display-name compatibility in exact historical Electron ASAR", () => {
  let temporary: string, archive: string, electron: string;
  const probeDirectories: string[] = [];
  beforeAll(async () => {
    const compiledRoot = path.resolve(process.env.XINYING_NATIVE_RELEASE_COMPILED_ROOT ?? root);
    temporary = fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "xinying-display-name-release-native-test-")));
    const source = path.join(temporary, "owned-source"); fs.mkdirSync(source);
    const historical = sourceHistory;
    const sources: Record<string, Uint8Array> = historical.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    let compiledSources = 0;
    for (const [name, bytes] of Object.entries(sources)) {
      if (!/^src\/(?:core|main|shared|cli)\//.test(name) || !/\.(?:ts|json)$/.test(name)) continue;
      const target = path.join(source, "dist-electron", ...name.slice(4).replace(/\.ts$/, ".js").split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (name.endsWith(".json")) fs.writeFileSync(target, bytes, { flag: "wx" });
      else {
        const result = ts.transpileModule(Buffer.from(bytes).toString("utf8"), { fileName: name, reportDiagnostics: true,
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
        expect(result.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error)).toEqual([]);
        fs.writeFileSync(target, result.outputText, { flag: "wx" }); compiledSources++;
      }
    }
    expect(compiledSources).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(source, "dist-electron/main/official-mcp/generation-model-catalog.js"), "utf8")).toContain("const adapterRevision = 5");
    fs.writeFileSync(path.join(source, "package.json"), JSON.stringify(metadata));
    fs.symlinkSync(path.join(compiledRoot, "node_modules"), path.join(temporary, "node_modules"), "junction");
    archive = path.join(temporary, "app.asar"); await finished(await asar.createPackage(source, archive));
    electron = createRequire(path.join(compiledRoot, "package.json"))("electron");
  }, 120_000);
  afterAll(() => {
    const parent = fs.realpathSync.native(os.tmpdir());
    for (const directory of [...probeDirectories, temporary]) {
      if (!directory) continue; expect(path.dirname(directory)).toBe(parent); expect(path.basename(directory).startsWith("xinying-")).toBe(true);
      expect(fs.lstatSync(directory).isSymbolicLink()).toBe(false); fs.rmSync(directory, { recursive: true, force: true });
    }
  });
  it.each([
    ["model-display-name-release-20261220.cjs", "xinying-model-display-name-release-", "model-display-name-release-packaged-module-acceptance"],
    ["model-display-name-model-compatibility-release-20261220.cjs", "xinying-model-compatibility-release-", "model-compatibility-release-packaged-module-acceptance"],
  ])("executes %s with immutable declarations and no external side effects", async (name, prefix, kind) => {
    const probeDirectory = fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), prefix))); probeDirectories.push(probeDirectory);
    const result = await promisify(execFile)(electron, [path.join(root, "scripts/fixtures", name), archive, path.join(root, "tests/fixtures"), probeDirectory, "1.0.13"],
      { cwd: probeDirectory, env: releaseProbeEnvironment(probeDirectory), windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const report = JSON.parse(result.stdout.trim()); assertReleaseProbeReport(report, "43.9.2");
    expect(report.kind).toBe(kind); expect(report.declaredModelCount).toBe(49); expect(report.workers).toBe(0); expect(report.immutableFixtures).toBe(true);
    if (kind === "model-display-name-release-packaged-module-acceptance") expect(report).toMatchObject({ compatibleModelCount: 49, adapterRevision: 5,
      failureSurvivesRestart: true, recoveryVerified: true, unavailableProfileRemoved: true, scopeIsolationVerified: true });
    else expect(report).toMatchObject({ plannedModelCount: 49, observedResultModelCount: 49, readyArtifactCount: 56 });
  }, 120_000);
});
