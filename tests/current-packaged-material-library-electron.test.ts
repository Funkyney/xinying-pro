import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { finished } from "node:stream/promises";
import { createRequire, isBuiltin } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as asar from "@electron/asar";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditCurrentReleasePackageTransition } from "../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { auditMaterialDetailBusinessTransition } from "../scripts/qa/material-detail-transition-20261217.mjs";
import { verifyVideoReferencePermissionBusinessSnapshot } from "../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { createReviewed109ReleaseMirror, readReviewedVideoReferencePermissionSnapshot } from "./helpers/project-entry-historical-snapshot";

const root = path.resolve(import.meta.dirname, ".."), require = createRequire(import.meta.url);
const execute = promisify(execFile);
// Only the owned synthetic ASAR below uses this historical fixture version.
// Neither its label nor native execution grants current installation/release
// approval: the unchanged production release audit still rejects this source.
const history = createReviewed109ReleaseMirror(root);
const approvedVersion = auditCurrentReleasePackageTransition(history.root).version;
let sourceRepairSnapshot: ReturnType<typeof readReviewedVideoReferencePermissionSnapshot>;
// The complete pinned successor-to-history chain is bounded shared setup,
// not a relaxation of the historical assertions or native process budgets.
beforeAll(() => { sourceRepairSnapshot = readReviewedVideoReferencePermissionSnapshot(root); }, 30_000);
afterAll(() => history.cleanup());

describe("new material-detail repair cannot inherit historical release permission", () => {
  it("keeps the independently prepared source-only repair free of installation or publication permission", () => {
    expect(verifyVideoReferencePermissionBusinessSnapshot(sourceRepairSnapshot)).toMatchObject({ repairOnly: true,
      installationOrPublicationApproved: false, localReplacementAuthorized: false, publicationAuthorized: false });
  });
  it("rejects the current source in the unchanged material-detail business gate", () => {
    expect(() => auditMaterialDetailBusinessTransition(root)).toThrow(/Complete material-detail src inventory differs/);
  });
  it("rejects the current source in the unchanged project-entry publication gate", () => {
    expect(() => auditCurrentReleasePackageTransition(root)).toThrow(/Complete project-entry src inventory differs/);
  });
});

// Native Windows regression for the reported CI failure. Other platforms run
// the same new fixture from their actual release package in release.yml.
describe.skipIf(process.platform !== "win32")("real ElectronRunAsNode with an owned minimal current-module ASAR", () => {
  let temporary: string, source: string, electron: string;
  const fixture = path.join(root, "scripts/fixtures/current-packaged-material-library.cjs");
  const material = path.join(root, "tests/fixtures/official-material-list-20261216.json");
  const session = path.join(root, "tests/fixtures/official-session-material-membership-20261216.json");

  beforeAll(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-packaged-material-library-")));
    source = path.join(temporary, "owned-minimal-source"); fs.mkdirSync(source);
    electron = require("electron"); expect(typeof electron).toBe("string");
    const compiled = new Set<string>(), packages = new Set<string>();
    const copyOrdinary = (from: string, to: string) => {
      const stat = fs.lstatSync(from); expect(stat.isSymbolicLink()).toBe(false);
      if (stat.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        for (const name of fs.readdirSync(from)) copyOrdinary(path.join(from, name), path.join(to, name));
      } else { expect(stat.isFile()).toBe(true); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
    };
    const addPackage = (name: string, owner: string) => {
      const resolved = createRequire(path.join(owner, "package.json")).resolve(`${name}/package.json`);
      const directory = path.dirname(resolved), metadata = JSON.parse(fs.readFileSync(resolved, "utf8"));
      if (packages.has(metadata.name)) return; packages.add(metadata.name);
      copyOrdinary(directory, path.join(source, "node_modules", metadata.name));
      for (const dependency of Object.keys(metadata.dependencies ?? {})) addPackage(dependency, directory);
    };
    const addCompiled = (relative: string) => {
      if (compiled.has(relative)) return; compiled.add(relative);
      expect(relative.startsWith("dist-electron/")).toBe(true); expect(relative).not.toBe("dist-electron/main/main.js");
      const file = path.join(root, relative); expect(fs.lstatSync(file).isFile()).toBe(true);
      copyOrdinary(file, path.join(source, relative));
      const text = fs.readFileSync(file, "utf8");
      for (const match of text.matchAll(/require\(["']([^"']+)["']\)/g)) {
        const request = match[1]; if (isBuiltin(request)) continue;
        if (request.startsWith(".")) {
          const resolved = require.resolve(path.resolve(path.dirname(file), request));
          addCompiled(path.relative(root, resolved).split(path.sep).join("/"));
        } else addPackage(request.startsWith("@") ? request.split("/").slice(0, 2).join("/") : request.split("/")[0], root);
      }
    };
    for (const name of ["material-library", "session-material-membership", "project-material-membership", "request-contract"])
      addCompiled(`dist-electron/main/official-mcp/${name}.js`);
    expect(compiled.has("dist-electron/main/main.js")).toBe(false);
    expect(compiled.size).toBeGreaterThan(4);
  }, 30_000);

  afterAll(() => {
    if (!temporary) return;
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(temporary).startsWith("xinying-packaged-material-library-")).toBe(true);
    expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false);
    fs.rmSync(temporary, { recursive: true, force: true });
  });

  async function run(version: string) {
    const directory = path.join(temporary, `owned-${version}`); fs.mkdirSync(directory);
    fs.writeFileSync(path.join(source, "package.json"), JSON.stringify({ name: "xinying-director", version, main: "dist-electron/main/main.js" }));
    const archive = path.join(directory, "app.asar"); await finished(await asar.createPackage(source, archive));
    const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
    for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name]!;
    return execute(electron, [fixture, archive, material, session, temporary, approvedVersion],
      { cwd: temporary, env, windowsHide: true, timeout: 90_000, maxBuffer: 1024 * 1024 });
  }

  it("executes all retained material/session/membership checks in actual Electron using current compiled modules, with no profile/main/network", async () => {
    const result = await run(approvedVersion), report = JSON.parse(result.stdout.trim());
    expect(report).toMatchObject({ ok: true, packagedVersion: approvedVersion, electronVersion: "43.9.2", actualPackagedAsarModules: true,
      numberedProjectPagination: true, exactSessionMaterialIds: true, allSessionOutputsIncluded: true,
      attachmentsAndOtherSessionAssetsExcluded: true, projectMembershipLocatedOnSecondPage: true, incompleteHistoryRejected: true,
      immutableOfficialDeclarations: true, syntheticProjectResults: 30, syntheticPersonalResults: 4,
      originalProductionMainStarted: false, productionProfileAccessed: false, workerStarted: false, uploads: 0, realGenerations: 0, networkRequests: 0, subprocesses: 0 });
    expect(report.scopeChecks).toBeGreaterThan(0);
  }, 120_000);

  it("rejects an actual ASAR labeled 1.0.8 when the fully audited runner approves only 1.0.9", async () => {
    await expect(run("1.0.8")).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("Packaged metadata must exactly match the approved current release") });
  }, 120_000);
});
