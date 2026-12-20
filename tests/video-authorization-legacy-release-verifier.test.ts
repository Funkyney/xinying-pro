import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { assertCurrentReleaseApproval, assertCurrentReleaseIdentity, assertReleaseEvidence, assertReleaseProbeReport,
  assertLegacyVideoProbeReport, expectedLegacyVideoChecks, expectedReleaseVersion, releaseEvidence } from "../scripts/verify-video-authorization-legacy-release-20261220.mjs";
import { releaseProbeEnvironment } from "../scripts/verify-material-detail-release-20261217.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
const runner = read("scripts/verify-video-authorization-legacy-release-20261220.mjs");
const legacyFixture = read("scripts/fixtures/video-authorization-legacy-release-20261220.cjs");
const wrappers = [
  ["model-display-name-material-detail-release-20261220.cjs", "video-authorization-legacy-material-detail-release-20261220.cjs"],
  ["model-display-name-video-reference-release-20261220.cjs", "video-authorization-legacy-video-reference-release-20261220.cjs"],
  ["model-display-name-model-compatibility-release-20261220.cjs", "video-authorization-legacy-model-compatibility-release-20261220.cjs"],
  ["model-display-name-release-20261220.cjs", "video-authorization-legacy-model-display-name-release-20261220.cjs"],
  ["video-legacy-local-20261220.cjs", "video-authorization-legacy-release-20261220.cjs"],
];
const metadata = { name: "xinying-director", version: "1.0.14", main: "dist-electron/main/main.js" };
const approved = { version: "1.0.14", formalReleaseApproved: true, publicationAuthorized: true, localReplacementAuthorized: false,
  videoAuthorizationLegacySourceRepairVerified: true, completeSourceInventoryVerified: true, currentSourceFiles: 544 };
const report = () => ({ ok: true, packagedVersion: "1.0.14", electronVersion: "43.9.2", actualPackagedAsarModules: true,
  originalProductionMainStarted: false, productionProfileAccessed: false, networkRequests: 0, subprocesses: 0, uploads: 0, realGenerations: 0 });
const legacyReport = () => {
  const { packagedVersion: _packaged, ...base } = report();
  return { ...base, version: "1.0.14", kind: "video-legacy-local-packaged-native-probe", sqliteOpenedAndReopened: true,
    syntheticMediaOnly: true, actualOfficialReviewApproved: false, portraitRegistrations: 0, workers: 0, checks: [...expectedLegacyVideoChecks] };
};

describe("independent 1.0.14 legacy video authorization release verification", () => {
  it("requires the new exact source/publication approval without inheriting permission to replace locally", () => {
    expect(expectedReleaseVersion).toBe("1.0.14"); expect(() => assertCurrentReleaseApproval(approved)).not.toThrow();
    for (const patch of [{ version: "1.0.13" }, { formalReleaseApproved: false }, { publicationAuthorized: false },
      { localReplacementAuthorized: true }, { videoAuthorizationLegacySourceRepairVerified: false },
      { completeSourceInventoryVerified: false }, { currentSourceFiles: 543 }]) {
      expect(() => assertCurrentReleaseApproval({ ...approved, ...patch })).toThrow();
    }
    expect(() => assertCurrentReleaseIdentity(metadata, false, approved)).not.toThrow();
    for (const patch of [{ version: "1.0.13" }, { name: "preview" }, { main: "synthetic.cjs" }, { xinyingLocalPreview: "pure-mcp-local-v1" }, { validation: true }])
      expect(() => assertCurrentReleaseIdentity({ ...metadata, ...patch }, false, approved)).toThrow();
    expect(() => assertCurrentReleaseIdentity(metadata, true, approved)).toThrow();
  });

  it("validates new source approval and immutable evidence before reading or launching a selected package", () => {
    const proof = runner.indexOf("auditCurrentReleasePackageTransition(repository)");
    expect(runner).toContain('import("./qa/release-video-authorization-legacy-version-transition-20261220.mjs")');
    expect(proof).toBeGreaterThan(0); expect(proof).toBeLessThan(runner.indexOf("packagedLayout(target)"));
    expect(proof).toBeLessThan(runner.indexOf("promisify(execFile)(executable"));
    expect(runner).toContain("verifyModelCompatibilityCompiledFiles(archive)");
    expect(runner).toContain("verifyReleaseSemverPackages(archive)");
    expect(runner).not.toMatch(/C:\\\\|AppData|os\.homedir|\.\.\.process\.env|process\.execPath|skip.*(?:sign|audit|proof)/i);
  });

  it("retains every frozen historical probe byte with only five new exact version literals", () => {
    expect(assertReleaseEvidence()).toEqual(releaseEvidence);
    for (const [before, after] of wrappers) {
      const historical = fs.readFileSync(path.join(root, "scripts/fixtures", before)), current = fs.readFileSync(path.join(root, "scripts/fixtures", after));
      expect(current.toString("utf8").split('assert.equal(expectedVersion, "1.0.14");')).toHaveLength(2);
      expect(Buffer.from(current.toString("utf8").replace('assert.equal(expectedVersion, "1.0.14");', 'assert.equal(expectedVersion, "1.0.13");')).equals(historical)).toBe(true);
    }
    for (const [name, expected] of Object.entries(releaseEvidence))
      expect(createHash("sha256").update(fs.readFileSync(path.join(root, name))).digest("hex")).toBe(expected);
    expect(runner).not.toMatch(/runInNewContext|writeFileSync|writeFile\(/);
    expect(runner).toContain('"scripts/fixtures/current-packaged-material-library.cjs"');
  });

  it("requires all exact 21 legacy checks rather than count alone", () => {
    const checks = [...legacyFixture.matchAll(/checks\.push\(("(?:[^"\\]|\\.)*")\)/g)].map(match => JSON.parse(match[1]));
    expect(checks).toEqual(expectedLegacyVideoChecks); expect(checks).toHaveLength(21); expect(new Set(checks).size).toBe(21);
    expect(() => assertLegacyVideoProbeReport(legacyReport(), "43.9.2")).not.toThrow();
    for (const mutate of [
      (value: ReturnType<typeof legacyReport>) => { value.checks.pop(); },
      (value: ReturnType<typeof legacyReport>) => { value.checks[0] = value.checks[1]; },
      (value: ReturnType<typeof legacyReport>) => { value.checks.reverse(); },
      (value: ReturnType<typeof legacyReport>) => { value.checks[20] = "unsupported claim"; },
    ]) {
      const value = legacyReport(); mutate(value); expect(() => assertLegacyVideoProbeReport(value, "43.9.2")).toThrow();
    }
  });

  it("does not confuse the legacy version field with historical model packagedVersion", () => {
    expect(() => assertReleaseProbeReport(report(), "43.9.2")).not.toThrow();
    expect(() => assertReleaseProbeReport(legacyReport(), "43.9.2", "version")).not.toThrow();
    expect(() => assertReleaseProbeReport(legacyReport(), "43.9.2")).toThrow();
    expect(() => assertLegacyVideoProbeReport({ ...report(), ...legacyReport(), version: undefined }, "43.9.2")).toThrow();
    expect(() => assertReleaseProbeReport(report(), "43.9.2", "arbitraryVersion")).toThrow();
  });

  it("rejects a synthetic/native or moderation claim that crosses any offline boundary", () => {
    for (const patch of [{ ok: false }, { packagedVersion: "1.0.13" }, { electronVersion: "43.9.1" }, { actualPackagedAsarModules: false },
      { originalProductionMainStarted: true }, { productionProfileAccessed: true }, { networkRequests: 1 }, { subprocesses: 1 }, { uploads: 1 }, { realGenerations: 1 }])
      expect(() => assertReleaseProbeReport({ ...report(), ...patch }, "43.9.2")).toThrow();
    for (const patch of [{ version: "1.0.13" }, { kind: "another-probe" }, { sqliteOpenedAndReopened: false }, { syntheticMediaOnly: false },
      { actualOfficialReviewApproved: true }, { portraitRegistrations: 1 }, { workers: 1 }])
      expect(() => assertLegacyVideoProbeReport({ ...legacyReport(), ...patch }, "43.9.2")).toThrow();
    const temporary = path.resolve(os.tmpdir(), "isolated-video-authorization-release-probe");
    expect(releaseProbeEnvironment(temporary, { PATH: "secret", APPDATA: "private", OPENAI_API_KEY: "private", NODE_OPTIONS: "private" }))
      .toEqual({ ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary });
  });

  it("preserves the actual ASAR/native SQLite, recovery and revocation probes", () => {
    for (const statement of ['load("core/database.js")', 'load("core/service.js")', 'load("main/official-mcp/project-directory.js")',
      "exactOfficialPortraitDirectoryOwner", "new XinyingDatabase(paths.databasePath)", '"VIDEO_REFERENCE_AUTHORIZATION_ADOPTED"',
      '"VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED"', "assert.throws(() => core.videoAuthorizations.assertAllowed", '"portrait-consent"', '"snapshot-consent"'])
      expect(legacyFixture).toContain(statement);
    for (const statement of ["global.fetch = denyNetwork", "net.Socket.prototype.connect = denyNetwork", 'require("node:worker_threads").Worker = class',
      'delete process.env[name]', 'fs.readdirSync(isolatedRoot).length, 0', '"OPENAI_API_KEY", "XINYING_DATA_DIR", "XINYING_USER_DATA_DIR", "NODE_OPTIONS"'])
      expect(legacyFixture).toContain(statement);
    expect(legacyFixture).toContain('"&sessionId=legacy-" + label');
    expect(legacyFixture).toContain('"video_reference_metadata_recovery:v1:" + value.job.id');
  });

  it("uses the selected platform runtime on Windows and macOS and retains all historical packaged regression gates", () => {
    expect(runner).toContain('["win32", "darwin"].includes(process.platform)');
    expect(runner).toContain("packagedLayout(target)"); expect(runner).toContain("promisify(execFile)(executable");
    expect(runner).toContain("env: releaseProbeEnvironment(temporary)");
    expect(runner).toContain('inTemporary("xinying-video-legacy-local-"');
    expect(runner).toContain("assertLegacyVideoProbeReport(legacyVideoAuthorization, electronVersion)");
    for (const statement of ["assert.equal(modelDisplayName.declaredModelCount, 49)", "assert.equal(modelDisplayName.compatibleModelCount, 49)",
      "assert.equal(modelCompatibility.readyArtifactCount, 56)", "assert.equal(materialDetail.checks.length, 7)",
      "assert.equal(videoReference.checks.length, 6)", 'assert.equal(materialLibrary.workerStarted, false)']) expect(runner).toContain(statement);
    expect(runner).toContain("assert.equal(path.dirname(resolved), parent)");
    expect(runner).toContain("assert(path.basename(resolved).startsWith(prefix))");
    expect(runner).toContain("assert.equal(await hashLarge(archive), archiveSha256)");
    expect(runner).toContain("assert.equal(await hashLarge(executable), executableSha256)");
  });
});
