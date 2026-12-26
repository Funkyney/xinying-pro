import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

// Execute the real successor fixture body with CURRENT COMPILED main modules
// and a real temporary SQLite database. This is an input regression, NOT an
// ASAR, Windows/Electron/native binary or real official generation claim.
const repository = path.resolve(import.meta.dirname, ".."), requireCompiled = createRequire(import.meta.url);
const fixture = fs.readFileSync(path.join(repository, "scripts/fixtures/resolution-case-release-native-20261226.cjs"), "utf8");
const begin = "  // BEGIN ACTUAL COMPILED RESOLUTION ACCEPTANCE", end = "  // END ACTUAL COMPILED RESOLUTION ACCEPTANCE";
const first = fixture.indexOf(begin), last = fixture.indexOf(end, first);
assert(first > 0 && last > first && fixture.indexOf(begin, first + 1) === -1 && fixture.indexOf(end, last + 1) === -1);
const section = fixture.slice(first + begin.length, last);
const expectedModules = ["shared/official-resolution.js", "main/official-mcp/create-receipt.js", "main/official-mcp/generation-protocol.js",
  "core/database.js", "core/service.js", "core/paths.js", "main/official-mcp/service.js", "main/job-worker.js",
  "shared/official-resolution-reverification.js", "core/official-accepted-recovery.js", "cli/director-run.js", "core/job-diagnostics.js",
  "main/ai/store.js", "main/ai/chat-generation-results.js"];
const expectedChecks = ["actual-asar-resolution-unit-case-only-with-strict-negative-aliases",
  "actual-legacy-one-create-retains-exact-body-and-active-parser-case",
  "actual-complete-task-detail-reverification-retains-original-rejection-and-worker-original",
  "actual-incomplete-conflicting-target-model-material-option-detail-never-accepted-or-replayed",
  "actual-pending-identity-digest-late-guard-and-tampered-proof-never-recovered",
  "actual-sqlite-reopen-cli-and-diagnostics-share-bound-proof-without-replay",
  "actual-chat-bounded-reverification-projection-retains-historical-inspection"];
const temporaryParent = fs.realpathSync(os.tmpdir()), AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
afterEach(() => { vi.unstubAllGlobals(); });

async function execute(actualSection: string) {
  const isolatedRoot = fs.mkdtempSync(path.join(temporaryParent, "xinying-resolution-native-input-compiled-"));
  const loadedModules: string[] = [], checks: string[] = [];
  const calls = { networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 };
  vi.stubGlobal("fetch", () => { calls.networkRequests++; throw Error("Compiled fixture input regression forbids network"); });
  const run = new AsyncFunction("support", [
    "const { require, assert, fs, path, isolatedRoot, calls, checks, load } = support;",
    "let database, worker, cards;",
    "try {",
    actualSection,
    "return nativeReport;",
    "} finally { cards?.close(); worker?.stop(); await worker?.drain(); database?.close(); }",
  ].join("\n"));
  try {
    const result = await run({ require: requireCompiled, assert, fs, path, isolatedRoot, calls, checks,
      load: (name: string) => {
        assert(expectedModules.includes(name), "Only the declared compiled application modules may be explicitly imported");
        loadedModules.push(name); return requireCompiled(path.join(repository, "dist-electron", name));
      } });
    expect(loadedModules).toEqual(expectedModules);
    expect(calls).toEqual({ networkRequests: 0, subprocesses: 0, workers: 0, uploads: 0, realGenerations: 0, portraitRegistrations: 0 });
    return { result, checks };
  } finally {
    expect(path.dirname(fs.realpathSync(isolatedRoot))).toBe(temporaryParent);
    expect(path.basename(isolatedRoot)).toMatch(/^xinying-resolution-native-input-compiled-/);
    expect(fs.lstatSync(isolatedRoot).isSymbolicLink()).toBe(false);
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  }
}

describe("1.0.17 resolution-case successor native fixture compiled-input regression", () => {
  it("pins the narrow native platform and all isolation fences before any explicit application load", () => {
    expect(fixture.match(/\bload\("([^"]+)"\)/g)?.map(value => value.slice(6, -2))).toEqual(expectedModules);
    expect([...fixture.matchAll(/checks\.push\("([^"]+)"\)/g)].map(match => match[1])).toEqual(expectedChecks);
    const safety = fixture.slice(0, first);
    for (const token of ['assert.equal(expectedVersion, "1.0.17")', 'assert.equal(expectedPlatform, "win32")',
      'assert.equal(expectedArch, "x64")', 'assert.equal(process.versions.electron, "43.9.2")',
      'process.env.ELECTRON_RUN_AS_NODE', 'process.env.PATH', 'delete process.env[key]',
      'realpath(process.execPath)', 'require("original-fs").lstatSync(archive)',
      'Module._load = function', 'global.fetch = denyNetwork', 'net.Socket.prototype.connect = denyNetwork',
      'require("node:tls").connect = denyNetwork', 'require("node:dgram").createSocket = denyNetwork',
      'require("node:http2").connect = denyNetwork', 'childProcess[name] = () =>',
      'require("node:worker_threads").Worker = class', 'require("node:os").homedir = () =>',
      'validatePath(args[0], true); validatePath(args[1], true)', 'fs.promises[name] = denyAliasing',
      'assert.deepEqual(fs.readdirSync(isolatedRoot), [])', 'assert(!Object.keys(metadata).some',
      'assert.equal(metadata.main, "dist-electron/main/main.js")']) expect(safety).toContain(token);
    expect(section).not.toMatch(/readFileSync|embeddedDeclarations|tests[/\\]fixtures|require\(["']\.\.?[/\\]/);
    expect(fixture).not.toContain("2577471");
  });
  it("executes one synthetic CREATE and all real SQLite worker, strict detail, replay, CLI, diagnostic and chat checks", async () => {
    const { result, checks } = await execute(section);
    expect(checks).toEqual(expectedChecks);
    expect(result).toMatchObject({ syntheticCreateCalls: 1, independentReverificationSuccesses: 1,
      resolutionNegativeCases: 11, negativeDetailCases: 20, negativeGuardCases: 7, tamperedProofCases: 8,
      originalResultCount: 2, sqliteOpenedAndReopened: true, resolutionCaseOnlyVerified: true,
      retainedRejectionEvidenceVerified: true, incompleteDetailsNeverAccepted: true, tamperedProofNeverConsumed: true,
      restartAndDiagnosticVerified: true, boundedChatProjectionVerified: true });
    expect(result.syntheticDetailQueries).toBe(27);
  });
  it("fails the ACTUAL body when the once-sent live resolution is changed to a non-equivalent value", async () => {
    const broken = section.replace('liveBody = structuredClone(args.body);', 'liveBody = { ...structuredClone(args.body), resolution: "1080p" };');
    expect(broken).not.toBe(section);
    await expect(execute(broken)).rejects.toThrow();
  });
});
