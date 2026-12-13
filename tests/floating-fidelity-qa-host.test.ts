import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const repo = path.resolve(import.meta.dirname, "..");
const host = require("../scripts/floating-fidelity-dev-host.cjs");
const source = fs.readFileSync(path.join(repo, "scripts/floating-fidelity-dev-host.cjs"), "utf8");
const fixtures = fs.readFileSync(path.join(repo, "scripts/suite-ui-fixtures.cjs"), "utf8");

describe("explicit source-only Floating fidelity QA host", () => {
  it("requires both explicit flags and rejects packaged execution", () => {
    for (const flags of [[], ["--floating-fidelity-qa"], ["--suite-fixtures"]]) expect(() => host.assertExplicitQa(flags, false)).toThrow(/requires/);
    expect(() => host.assertExplicitQa(["--floating-fidelity-qa", "--suite-fixtures"], true)).toThrow(/Source-only/);
    expect(() => host.assertExplicitQa(["--floating-fidelity-qa", "--suite-fixtures"], false)).not.toThrow();
    expect(source).toContain("if (shouldLaunch(process.argv, process.versions.electron, require.main === module)) launch()");
  });

  it("recognizes the exact Electron script entry while imports remain inert", () => {
    const file = path.join(repo, "scripts/floating-fidelity-dev-host.cjs");
    const argv = ["electron", file, "--floating-fidelity-qa", "--suite-fixtures"];
    expect(host.shouldLaunch(argv, "43.4.1", false, file)).toBe(true);
    expect(host.shouldLaunch(argv, undefined, false, file)).toBe(false);
    expect(host.shouldLaunch(["electron", path.join(repo, "scripts/other-host.cjs"), ...argv.slice(2)], "43.4.1", false, file)).toBe(false);
    expect(host.shouldLaunch(["electron", file, "--suite-fixtures"], "43.4.1", false, file)).toBe(false);
    expect(host.shouldLaunch(["electron", file, "--floating-fidelity-qa"], "43.4.1", false, file)).toBe(false);
    expect(host.shouldLaunch(["electron"], "43.4.1", false, file)).toBe(false);
    expect(host.shouldLaunch(["node", file], undefined, true, file)).toBe(true);
  });

  it("discards inherited credentials/agent overrides without reading an original profile", () => {
    const ticket = { dataDir: "fresh/data", codexHome: "fresh/codex", dshHome: "fresh/dsh", appDataDir: "fresh/app-data" };
    const env: Record<string, string> = { Path: "system", KEEP: "yes", APPDATA: "old/profile", CODEX_HOME: "old/codex", DSH_HOME: "old/dsh", CODEX_API_KEY: "fixture", XINYING_APP_EXECUTABLE: "old/app", XINYING_CDP_PORT: "9333", VITE_DEV_SERVER_URL: "https://fixture.invalid", OPENAI_API_KEY: "fixture", TYPESAFE_API_KEY: "fixture", SOME_AUTHORIZATION: "fixture", NPM_TOKEN: "fixture", NODE_OPTIONS: "injected" };
    host.sanitizeQaEnvironment(env, ticket);
    expect(env).toEqual({ Path: "system", KEEP: "yes", APPDATA: ticket.appDataDir, CODEX_HOME: ticket.codexHome, DSH_HOME: ticket.dshHome, XINYING_DATA_DIR: ticket.dataDir, XINYING_DISABLE_AUTO_UPDATE: "1" });
    for (const [name, field] of [["appData", "appDataDir"], ["userData", "profileDir"], ["sessionData", "sessionDir"]]) expect(source).toContain(`app.setPath("${name}", ticket.${field})`);
    expect(source).toContain("app.setAppLogsPath(ticket.logsDir)");
    expect(source).not.toMatch(/app\.getPath|os\.homedir|process\.env\.(?:HOME|USERPROFILE)/);
  });

  it("blocks external session requests and permissions while retaining local media", () => {
    let check: (details: { url: string }, done: (reply: { cancel: boolean }) => void) => void = () => { throw Error("not registered"); };
    const current = { webRequest: { onBeforeRequest: (listener: typeof check) => { check = listener; } }, setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() };
    host.blockNetwork(current);
    for (const url of ["https://example.invalid", "http://127.0.0.1:5173", "wss://example.invalid", "ws://localhost", "ftp://example.invalid"]) {
      const done = vi.fn(); check({ url }, done); expect(done).toHaveBeenCalledWith({ cancel: true });
    }
    for (const url of ["file:///fixture/index.html", "xinying-media://reference/file", "blob:file:///fixture"]) {
      const done = vi.fn(); check({ url }, done); expect(done).toHaveBeenCalledWith({ cancel: false });
    }
    const done = vi.fn(); current.setPermissionRequestHandler.mock.calls[0][0](null, "camera", done); expect(done).toHaveBeenCalledWith(false);
    expect(current.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    expect(source.indexOf('app.on("session-created", blockNetwork)')).toBeLessThan(source.indexOf("require(build.main)"));
    expect(source.indexOf("blockNetwork(session.defaultSession)")).toBeLessThan(source.indexOf("fixtures.seedSuiteUiFixtures(ticket"));
    expect(fixtures).toContain("globalThis.fetch = async () => { throw Error(");
  });

  it("uses the real current build and only the established fresh-root seed capability", () => {
    expect(source).toContain('path.join(repo, "dist")');
    expect(source).toContain('path.join(repo, "dist-electron", "main", "main.js")');
    expect(source).toContain("Current product build is not the approved Floating renderer");
    expect(source).toContain("fixtures.createSuiteUiFixtureRoot({ confirmOfflineOnly: true })");
    expect(source).toContain("fixtures.seedSuiteUiFixtures(ticket, { confirmOfflineOnly: true, rendererNetworkBlockedByHost: true })");
    expect(source).not.toMatch(/INSERT INTO|new (?:XinyingDatabase|AiStore)|copyFile|renameSync|rmSync|unlinkSync|OAuth|auth\.json/);
    expect(fixtures).toContain("data directory already exists; existing DB mode is not supported");
    expect(fixtures).toContain("'completed'");
    expect(source).not.toMatch(/playwright|connectOverCDP|executeJavaScript|capturePage|screenshot|\.evaluate\(/i);
  });

  it("sets the requested native window size and synthetic title without renderer injection", () => {
    const window = { setSize: vi.fn(), setTitle: vi.fn(), on: vi.fn(), webContents: { on: vi.fn() } };
    host.applyWindowPresentation(window);
    expect(window.setSize).toHaveBeenCalledWith(1600, 1000);
    expect(window.setTitle).toHaveBeenCalledWith("心影Pro · Floating UI 对照验收（合成测试数据）");
    const event = { preventDefault: vi.fn() }; window.on.mock.calls[0][1](event); expect(event.preventDefault).toHaveBeenCalledOnce();
    window.webContents.on.mock.calls[0][1](); expect(window.setTitle).toHaveBeenCalledTimes(2);
    expect(source).toContain('path.join(ticket.root, "floating-host-error.log")');
    expect(source).toContain('path.join(ticket.root, "floating-fidelity-host.json")');
  });

  it("uses an explicitly selected compact native window without changing default size or isolation guards", () => {
    const presentation = host.qaWindowPresentation(["--compact-window"]);
    expect(presentation).toEqual({ width: 1120, height: 720, title: "心影Pro · Floating UI 对照验收（合成测试数据） · 紧凑窗口" });
    expect(host.qaWindowPresentation([])).toEqual({ width: 1600, height: 1000, title: host.title });
    expect(host.dimensions).toEqual({ width: 1600, height: 1000 });
    const window = { setSize: vi.fn(), setTitle: vi.fn(), on: vi.fn(), webContents: { on: vi.fn() } };
    host.applyWindowPresentation(window, presentation);
    expect(window.setSize).toHaveBeenCalledWith(1120, 720);
    expect(window.setTitle).toHaveBeenCalledWith(presentation.title);
    window.webContents.on.mock.calls[0][1](); expect(window.setTitle).toHaveBeenLastCalledWith(presentation.title);
    expect(() => host.assertExplicitQa(["--compact-window"], false)).toThrow(/requires/);
    expect(() => host.assertExplicitQa(["--compact-window", "--floating-fidelity-qa", "--suite-fixtures"], true)).toThrow(/Source-only/);
    expect(source).toContain("applyWindowPresentation(window, presentation)");
    expect(source).toContain("...presentation, renderer: build.renderer");
    expect(source).toContain("fixtures.createSuiteUiFixtureRoot({ confirmOfflineOnly: true })");
  });

  it("does not enter production or acceptance package file allowlists", () => {
    const configurations = [require("../package.json").build, ...["liquid", "suite", "opensource", "floating", "floating-refined", "floating-final"].map(name => require(`../scripts/packaging/local-ui-${name}.cjs`))];
    for (const config of configurations) {
      for (const entries of [config.files, config.mac?.files, config.win?.files].filter(Boolean)) {
        expect(entries).not.toContain("scripts/floating-fidelity-dev-host.cjs");
        expect(entries).not.toContain("scripts/suite-ui-fixtures.cjs");
        expect(entries).not.toContain("scripts/**/*");
      }
      expect(config.extraMetadata?.main).not.toBe("scripts/floating-fidelity-dev-host.cjs");
    }
  });
});
