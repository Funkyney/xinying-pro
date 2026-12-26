import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditCurrentReleasePackageTransition } from "../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { auditMaterialDetailBusinessTransition } from "../scripts/qa/material-detail-transition-20261217.mjs";
import { verifyVideoReferencePermissionBusinessSnapshot } from "../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { createReviewed109ReleaseMirror, readReviewedVideoReferencePermissionSnapshot } from "./helpers/project-entry-historical-snapshot";

const root = path.resolve(import.meta.dirname, "..");
const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
const normalized = (value: string) => value.replaceAll("\r\n", "\n");
const runner = normalized(read("scripts/verify-current-packaged-material-library.mjs"));
const fixture = normalized(read("scripts/fixtures/current-packaged-material-library.cjs"));
const sha = (name: string) => createHash("sha256").update(fs.readFileSync(path.join(root, name))).digest("hex");
// Exercise the frozen approved-version fixture using only a fully verified
// historical source mirror. The real runner must reject today's repair tree.
const history = createReviewed109ReleaseMirror(root);
const currentProof = auditCurrentReleasePackageTransition(history.root);
let sourceRepairSnapshot: ReturnType<typeof readReviewedVideoReferencePermissionSnapshot>;
// The complete pinned successor-to-history chain is bounded shared setup,
// not a relaxation of the historical assertions or native process budgets.
beforeAll(() => { sourceRepairSnapshot = readReviewedVideoReferencePermissionSnapshot(root); }, 30_000);
afterAll(() => history.cleanup());
const replaceOnce = (source: string, from: string, to: string) => {
  expect(source.split(from)).toHaveLength(2); return source.replace(from, to);
};

describe("current approved packaged material-library verification", () => {
  it("does not grant the independently prepared source repair historical package or publication approval", () => {
    expect(verifyVideoReferencePermissionBusinessSnapshot(sourceRepairSnapshot)).toMatchObject({ repairOnly: true,
      installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
  });
  it("rejects the current source in the unchanged material-detail business gate", () => {
    expect(() => auditMaterialDetailBusinessTransition(root)).toThrow(/Complete material-detail src inventory differs/);
  });
  it("rejects the current source in the unchanged project-entry publication gate", () => {
    expect(() => auditCurrentReleasePackageTransition(root)).toThrow(/Complete project-entry src inventory differs/);
  });
  it("leaves both frozen 1.0.8 verifier files byte-for-byte unchanged", () => {
    expect(sha("scripts/verify-packaged-material-library.mjs")).toBe("b28e7203de9c3e623ebf6ba9de4ad58676d5c58d25e71148460db6ba1775b8d6");
    expect(sha("scripts/fixtures/packaged-material-library.cjs")).toBe("bc95074c5fdd59eb8b0fc28942c8924db864c20775fe677aa11403a18c6a9a3e");
  });

  it("is otherwise the complete original runner, with only audited version input and the new fixture path", () => {
    let previous = runner;
    previous = replaceOnce(previous, '\nimport { auditCurrentReleasePackageTransition } from "./qa/release-project-entry-version-transition-20261216.mjs";', "");
    previous = replaceOnce(previous, "Usage: node scripts/verify-current-packaged-material-library.mjs", "Usage: node scripts/verify-packaged-material-library.mjs");
    previous = replaceOnce(previous, 'const release = auditCurrentReleasePackageTransition(repository);\nassert.equal(release.formalReleaseApproved, true);\nassert.equal(release.projectEntrySourceRepairVerified, true);\nconst expectedVersion = release.version;\n', "");
    previous = replaceOnce(previous, 'assert.equal(metadata.version, expectedVersion, "Selected package must match the exact currently approved release");', 'assert.equal(metadata.version, "1.0.8");');
    previous = replaceOnce(previous, '"scripts/fixtures/current-packaged-material-library.cjs"', '"scripts/fixtures/packaged-material-library.cjs"');
    previous = replaceOnce(previous, "[fixture, archive, materialDocument, sessionDocument, temporary, expectedVersion]", "[fixture, archive, materialDocument, sessionDocument, temporary]");
    previous = replaceOnce(previous, 'assert.equal(report.ok, true); assert.equal(report.packagedVersion, expectedVersion, "Fixture must report the exact currently approved release");', 'assert.equal(report.ok, true); assert.equal(report.packagedVersion, "1.0.8");');
    expect(previous).toBe(normalized(read("scripts/verify-packaged-material-library.mjs")));
  });

  it("preserves every existing fixture protocol, scope, immutable-declaration and isolation assertion", () => {
    let previous = fixture;
    previous = replaceOnce(previous, "const [archive, materialFile, sessionFile, temporary, expectedVersion] = process.argv.slice(2);", "const [archive, materialFile, sessionFile, temporary] = process.argv.slice(2);");
    previous = replaceOnce(previous, 'assert.equal(process.argv.slice(2).length, 5);\n  assert.match(expectedVersion, /^\\d+\\.\\d+\\.\\d+$/, "Expected release version must be supplied by the fully audited current runner");', "assert.equal(process.argv.slice(2).length, 4);");
    previous = replaceOnce(previous, 'assert.equal(metadata.version, expectedVersion, "Packaged metadata must exactly match the approved current release");', 'assert.equal(metadata.version, "1.0.8");');
    expect(previous).toBe(normalized(read("scripts/fixtures/packaged-material-library.cjs")));
  });

  it("derives the only expected version from the full current source/package release proof before inspecting or executing a package", () => {
    expect(currentProof).toMatchObject({ version: "1.0.9", formalReleaseApproved: true, currentSourceFiles: 542,
      projectEntrySourceRepairVerified: true, publicationAuthorized: true, readOnly: true });
    expect(runner.indexOf("auditCurrentReleasePackageTransition(repository)")).toBeLessThan(runner.indexOf("packagedLayout(target)"));
    expect(runner.indexOf("auditCurrentReleasePackageTransition(repository)")).toBeLessThan(runner.indexOf("promisify(execFile)(executable"));
    expect(runner).toContain("const expectedVersion = release.version;");
    expect(runner).toContain("assert.equal(process.argv.length, 3,");
    expect(runner).not.toMatch(/process\.argv\[[3-9]\]|process\.env\.(?:.*VERSION|.*PROFILE|APPDATA|LOCALAPPDATA|CODEX_HOME)|os\.homedir|process\.env\s*[,}]/);
  });

  it.each(["1.0.8", "1.0.10", "1.0.9-beta.1", "v1.0.9", "", undefined])("rejects selected package and reported fixture versions other than the approved one: %s", actual => {
    const metadataCheck = runner.split("\n").find(line => line.startsWith("assert.equal(metadata.version,"))!;
    const reportCheck = runner.split("\n").find(line => line.includes("assert.equal(report.ok,"))!;
    const fixtureCheck = fixture.split("\n").find(line => line.trim().startsWith("assert.equal(metadata.version,"))!;
    const values = { assert, expectedVersion: currentProof.version, metadata: { version: actual }, report: { ok: true, packagedVersion: actual } };
    expect(() => vm.runInNewContext(metadataCheck, values, { timeout: 1000 })).toThrow();
    expect(() => vm.runInNewContext(reportCheck, values, { timeout: 1000 })).toThrow();
    expect(() => vm.runInNewContext(fixtureCheck, values, { timeout: 1000 })).toThrow();
  });

  it("accepts only the exact currently approved metadata and report, not a relaxed version range", () => {
    const lines = [runner.split("\n").find(line => line.startsWith("assert.equal(metadata.version,")),
      runner.split("\n").find(line => line.includes("assert.equal(report.ok,")),
      fixture.split("\n").find(line => line.trim().startsWith("assert.equal(metadata.version,"))].join("\n");
    expect(() => vm.runInNewContext(lines, { assert, expectedVersion: currentProof.version,
      metadata: { version: currentProof.version }, report: { ok: true, packagedVersion: currentProof.version } }, { timeout: 1000 })).not.toThrow();
  });

  it.each([undefined, "1.0.9-beta.1", "", "v1.0.9", "1.0.9\n", "../1.0.9"])("does not normalize malformed/missing fixture version parameters: %s", expectedVersion => {
    const check = fixture.split("\n").find(line => line.trim().startsWith("assert.match(expectedVersion,"))!;
    expect(() => vm.runInNewContext(check, { assert, expectedVersion }, { timeout: 1000 })).toThrow();
  });

  it("retains the owned empty cwd and minimal ElectronRunAsNode environment without forwarding profiles, credentials or network configuration", () => {
    expect(runner).toContain('const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };');
    expect(runner).toContain('["SystemRoot", "WINDIR", "TEMP", "TMP"]');
    expect(runner).toContain("{ cwd: temporary, env, windowsHide: true, timeout: 90_000");
    expect(runner).toContain('assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);');
    expect(runner).toContain("assert.equal(report.networkRequests, 0); assert.equal(report.subprocesses, 0);");
    expect(fixture).toContain('global.fetch = async () => { networkRequests++; throw Error("Packaged library probe forbids network access"); };');
    expect(fixture).toContain('childProcess[name] = () => { subprocesses++; throw Error("Packaged library probe forbids runtime/worker processes"); };');
    expect(fixture).toContain('endsWith("/dist-electron/main/main.js")');
  });
});
