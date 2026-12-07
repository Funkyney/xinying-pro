import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { configureProductionClient, configureProductionProfile, PRODUCTION_PROFILE_MARKER, PROMOTED_PROFILE } from "../src/shared/production-profile";

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const appData = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-promotion-test-"))); roots.push(appData);
  const root = path.join(appData, "xinying-pro-pure-mcp-local-preview");
  const dataDir = path.join(root, "data"), chromiumDir = path.join(root, "electron-profile");
  fs.mkdirSync(dataDir, { recursive: true }); fs.mkdirSync(chromiumDir);
  fs.writeFileSync(path.join(root, ".xinying-preview-profile.json"), JSON.stringify({ schemaVersion: 1, build: "pure-mcp-local-v1" }));
  fs.writeFileSync(path.join(dataDir, "xinying.sqlite3"), "database-fixture");
  const marker = path.join(appData, PRODUCTION_PROFILE_MARKER);
  const setPath = vi.fn(), env: NodeJS.ProcessEnv = {};
  const host = { isPackaged: true, getPath: () => appData, setPath };
  return { appData, root, dataDir, chromiumDir, marker, env, host, setPath };
}
it("does not discover or migrate a preview without an explicit promotion marker", () => {
  const f = fixture(); expect(configureProductionProfile(f.host, f.env)).toBeNull();
  expect(f.env).toEqual({}); expect(f.setPath).not.toHaveBeenCalled();
});
it.skipIf(process.platform !== "win32")("continues the existing profile without copying credentials or disabling production updates", () => {
  const f = fixture(); fs.writeFileSync(f.marker, JSON.stringify(PROMOTED_PROFILE));
  const write = vi.spyOn(fs, "writeFileSync");
  expect(configureProductionProfile(f.host, f.env)).toBe(f.dataDir);
  expect(f.env).toEqual({ XINYING_DATA_DIR: f.dataDir });
  expect(f.setPath.mock.calls).toEqual([["userData", f.chromiumDir], ["sessionData", f.chromiumDir]]);
  expect(write).not.toHaveBeenCalled();
});
it.skipIf(process.platform !== "win32")("fails closed on malformed markers, extra fields, missing data and links", () => {
  const f = fixture();
  for (const saved of [{}, { ...PROMOTED_PROFILE, path: f.root }, { ...PROMOTED_PROFILE, schemaVersion: 2 }]) {
    fs.writeFileSync(f.marker, JSON.stringify(saved)); expect(() => configureProductionProfile(f.host, f.env)).toThrow();
  }
  fs.writeFileSync(f.marker, JSON.stringify(PROMOTED_PROFILE));
  fs.renameSync(f.dataDir, `${f.dataDir}-saved`);
  expect(() => configureProductionProfile(f.host, f.env)).toThrow();
  fs.symlinkSync(`${f.dataDir}-saved`, f.dataDir, "junction");
  expect(() => configureProductionProfile(f.host, f.env)).toThrow();
  expect(f.setPath).not.toHaveBeenCalled(); expect(f.env).toEqual({});
});
it("ignores production markers in development and source CLI invocations", () => {
  const f = fixture(); fs.writeFileSync(f.marker, JSON.stringify(PROMOTED_PROFILE));
  expect(configureProductionProfile({ ...f.host, isPackaged: false }, f.env)).toBeNull();
  configureProductionClient(f.appData, f.env); expect(f.env).toEqual({});
});
it.skipIf(process.platform !== "win32")("keeps the established logical namespace under Windows packaged-app virtualization", () => {
  const f = fixture(); fs.writeFileSync(f.marker, JSON.stringify(PROMOTED_PROFILE));
  const native = vi.spyOn(fs.realpathSync, "native").mockImplementation(() => "C:\\virtualized-private-backing-store");
  expect(configureProductionProfile(f.host, f.env)).toBe(f.dataDir);
  expect(native).not.toHaveBeenCalled();
});
it("initializes desktop, CLI and MCP before opening a database", () => {
  for (const file of ["src/main/main.ts", "src/cli/index.ts", "src/mcp/server.mts"]) {
    const source = fs.readFileSync(file, "utf8");
    expect(source).toContain("production-profile");
    expect(source.indexOf("if (!" + (file.includes("main/main") ? "preview) configureProductionProfile" : "localPreview) configureProductionClient"))).toBeGreaterThan(0);
  }
});
