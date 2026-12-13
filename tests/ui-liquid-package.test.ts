import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const repository = path.resolve(import.meta.dirname, "..");
const baseMetadata = require("../package.json");
const config = require("../scripts/packaging/local-ui-liquid.cjs");
const bootstrapPath = path.join(repository, "scripts/packaging/ui-liquid-bootstrap.cjs");
const source = fs.readFileSync(bootstrapPath, "utf8");
const bootstrap = require(bootstrapPath) as {
  configureUiValidation(app: unknown, env: NodeJS.ProcessEnv, executablePath: string, io?: typeof fs, platform?: NodeJS.Platform): { root: string; codexHome: string; dshHome: string; main: string };
  BOOTSTRAP_ENTRY: string; PREVIEW_BUILD: string; ROOT_FOLDER: string; OWNER_FILE: string;
};
const temporary: string[] = [];
afterEach(() => {
  for (const directory of temporary.splice(0)) {
    expect(path.basename(directory)).toMatch(/^xinying-ui-liquid-test-/);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function fixture() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ui-liquid-test-")));
  temporary.push(directory);
  const appDirectory = path.join(directory, "app");
  fs.mkdirSync(appDirectory);
  const executable = path.join(directory, "心影Pro UI 验收版.exe");
  fs.writeFileSync(executable, "unit-test-not-an-executable");
  fs.writeFileSync(path.join(appDirectory, "package.json"), JSON.stringify({ ...baseMetadata, ...config.extraMetadata }));
  const paths: Record<string, string> = {};
  const events: string[] = [];
  const app = {
    isPackaged: true,
    getAppPath: () => appDirectory,
    getPath: vi.fn(() => { throw new Error("Must not inspect any existing Electron profile"); }),
    setPath: vi.fn((key: string, value: string) => { events.push(`set:${key}`); paths[key] = value; }),
    exit: vi.fn(),
  };
  const env: NodeJS.ProcessEnv = {
    APPDATA: path.join(directory, "forbidden-original-appdata"),
    CODEX_HOME: path.join(directory, "forbidden-original-codex"),
    DSH_HOME: path.join(directory, "forbidden-original-dsh"),
    XINYING_DATA_DIR: path.join(directory, "forbidden-original-data"),
    XINYING_APP_EXECUTABLE: path.join(directory, "forbidden-stable.exe"),
    XINYING_CDP_PORT: "9333", CDP_ENDPOINT: "http://127.0.0.1:9333",
    VITE_DEV_SERVER_URL: "http://127.0.0.1:5173", TYPESAFE_API_KEY: "unit-test-credential",
    OPENAI_API_KEY: "unit-test-credential", Path: "unit-test-system-path",
  };
  const io = new Proxy(fs, {
    get(target, property) {
      const member = Reflect.get(target, property);
      if (typeof member !== "function") return member;
      return (...args: unknown[]) => {
        const targetPath = typeof args[0] === "string" ? args[0] : "";
        if (targetPath.includes("forbidden-original")) throw new Error("Attempt to inspect original data");
        events.push(`fs:${String(property)}:${targetPath}`);
        return member.apply(target, args);
      };
    },
  });
  return { directory, appDirectory, executable, app, env, paths, events, io };
}

describe("Liquid UI local acceptance package", () => {
  it("inherits production business resources and hooks without changing version or publishing", () => {
    expect(config.appId).not.toBe(baseMetadata.build.appId);
    expect(config.productName).toBe("心影Pro UI 验收版");
    expect(config.directories.output).toBe("test-results/ui-liquid-20261213");
    expect(config.publish).toBeNull();
    expect(config.extraMetadata).toMatchObject({ main: bootstrap.BOOTSTRAP_ENTRY, xinyingLocalPreview: "pure-mcp-local-v1" });
    expect(config.extraMetadata).not.toHaveProperty("version");
    for (const file of baseMetadata.build.files) expect(config.files).toContainEqual(file);
    expect(config.files).toContain(bootstrap.BOOTSTRAP_ENTRY);
    for (const key of ["asar", "asarUnpack", "extraResources", "beforePack", "afterPack", "nsis", "bin"]) {
      if (Object.hasOwn(baseMetadata.build, key)) expect(config[key]).toEqual(baseMetadata.build[key]);
    }
    expect(config.win).toEqual({ ...baseMetadata.build.win, signAndEditExecutable: false });
    expect(config.npmRebuild).toBe(false);
    expect(config.electronDist).toBe(path.join(repository, "node_modules/electron/dist"));
    expect(fs.readFileSync(path.join(repository, "scripts/packaging/local-ui-liquid.cjs"), "utf8")).toContain("--publish never");
    expect(source).toContain('const REAL_MAIN = "dist-electron/main/main.js"');
    expect(source).not.toMatch(/mock|fixture|electron-updater|register.*(?:mcp|skill)/i);
  });

  it("retains macOS-specific runtime resources and exclusions while shipping the bootstrap", () => {
    expect(config.mac).toEqual({
      ...baseMetadata.build.mac,
      files: [...baseMetadata.build.mac.files, bootstrap.BOOTSTRAP_ENTRY],
    });
    for (const pattern of baseMetadata.build.mac.files) expect(config.mac.files).toContain(pattern);
    expect(config.mac.files).toContain("!node_modules/@openai/codex-darwin-{x64,arm64}{,/**/*}");
    expect(config.mac.files).toContain(bootstrap.BOOTSTRAP_ENTRY);
    expect(config.mac.extraResources).toEqual(baseMetadata.build.mac.extraResources);
  });

  it("places fresh appData and optional integrations next to the executable without reading old paths", () => {
    const f = fixture();
    const isolated = bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io, "win32");
    expect(isolated.root).toBe(path.join(f.directory, "ui-validation-profile"));
    expect(f.paths.appData).toBe(isolated.root);
    expect(f.env.APPDATA).toBe(isolated.root);
    expect(f.env.CODEX_HOME).toBe(path.join(isolated.root, "codex-profile"));
    expect(f.env.DSH_HOME).toBe(path.join(isolated.root, "dsh-profile"));
    expect(f.env.XINYING_DISABLE_AUTO_UPDATE).toBe("1");
    for (const key of ["XINYING_DATA_DIR", "XINYING_CDP_PORT", "CDP_ENDPOINT", "VITE_DEV_SERVER_URL", "XINYING_APP_EXECUTABLE", "TYPESAFE_API_KEY", "OPENAI_API_KEY"]) expect(f.env[key]).toBeUndefined();
    expect(f.env.Path).toBe("unit-test-system-path");
    expect(f.app.getPath).not.toHaveBeenCalled();
    expect(isolated.main).toBe(path.join(f.appDirectory, "dist-electron/main/main.js"));
    expect(fs.existsSync(path.join(isolated.root, bootstrap.OWNER_FILE))).toBe(true);
  });

  it("allows only a matching previously owned validation root", () => {
    const f = fixture();
    const first = bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io);
    fs.writeFileSync(path.join(first.codexHome, "local-test.txt"), "kept");
    expect(bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toEqual(first);
    const proof = path.join(first.root, bootstrap.OWNER_FILE);
    fs.writeFileSync(proof, JSON.stringify({ schemaVersion: 1, build: "another-build", purpose: "app-data", root: first.root }));
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/归属标记不一致/);
    expect(fs.readFileSync(path.join(first.codexHome, "local-test.txt"), "utf8")).toBe("kept");
  });

  it.each([false, true])("rejects an unowned existing directory even when empty: %s", nonempty => {
    const f = fixture(), target = path.join(f.directory, bootstrap.ROOT_FOLDER), before = { ...f.env };
    fs.mkdirSync(target);
    if (nonempty) fs.writeFileSync(path.join(target, "unrelated.txt"), "original preserved");
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/归属无法确认/);
    expect(f.env).toEqual(before);
    expect(f.app.setPath).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(target, bootstrap.OWNER_FILE))).toBe(false);
    if (nonempty) expect(fs.readFileSync(path.join(target, "unrelated.txt"), "utf8")).toBe("original preserved");
  });

  it("rejects regular-file, symlink-directory and linked-marker targets", () => {
    const f = fixture(), root = path.join(f.directory, bootstrap.ROOT_FOLDER);
    fs.writeFileSync(root, "not a directory");
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/普通目录/);
    fs.unlinkSync(root);
    const unrelated = path.join(f.directory, "unrelated");
    fs.mkdirSync(unrelated);
    fs.symlinkSync(unrelated, root, process.platform === "win32" ? "junction" : "dir");
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/普通目录/);
    fs.unlinkSync(root);
    fs.mkdirSync(root);
    fs.symlinkSync(unrelated, path.join(root, bootstrap.OWNER_FILE), process.platform === "win32" ? "junction" : "dir");
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/归属无法确认/);
    expect(fs.readdirSync(unrelated)).toEqual([]);
  });

  it("rejects a symlinked optional integration directory without inspecting its contents", () => {
    const f = fixture();
    const isolated = bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io);
    fs.rmSync(isolated.codexHome, { recursive: true });
    const unrelated = path.join(f.directory, "unrelated-codex");
    fs.mkdirSync(unrelated);
    fs.writeFileSync(path.join(unrelated, "auth.json"), "must not be read");
    fs.symlinkSync(unrelated, isolated.codexHome, process.platform === "win32" ? "junction" : "dir");
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/普通目录/);
    expect(f.events.some(event => /readFileSync.*auth\.json/.test(event))).toBe(false);
  });

  it("refuses developer mode before any filesystem or profile access", () => {
    const f = fixture(), before = f.events.length;
    expect(() => bootstrap.configureUiValidation({ ...f.app, isPackaged: false }, f.env, f.executable, f.io)).toThrow(/仅允许打包/);
    expect(f.events).toHaveLength(before);
    expect(f.app.setPath).not.toHaveBeenCalled();
  });

  it("refuses an incorrect embedded preview marker", () => {
    const f = fixture();
    fs.writeFileSync(path.join(f.appDirectory, "package.json"), JSON.stringify({ main: bootstrap.BOOTSTRAP_ENTRY }));
    expect(() => bootstrap.configureUiValidation(f.app, f.env, f.executable, f.io)).toThrow(/构建标记不一致/);
    expect(fs.existsSync(path.join(f.directory, bootstrap.ROOT_FOLDER))).toBe(false);
    expect(f.app.setPath).not.toHaveBeenCalled();
  });

  it("loads the unchanged real backend only after isolation, without real Electron or backend execution", () => {
    const f = fixture(), module = { exports: {} };
    const load = vi.fn((specifier: string) => {
      if (specifier === "node:fs") return f.io;
      if (specifier === "node:path") return path;
      if (specifier === "electron") return { app: f.app, dialog: { showErrorBox: vi.fn() } };
      expect(specifier).toBe(path.join(f.appDirectory, "dist-electron/main/main.js"));
      expect(f.events).toContain("set:appData");
      expect(f.env.CODEX_HOME).toBe(path.join(f.paths.appData, "codex-profile"));
      expect(f.env.XINYING_DATA_DIR).toBeUndefined();
      f.events.push("load:real-main");
      return {};
    });
    Object.assign(load, { main: module });
    vm.runInNewContext(source, { require: load, module, process: { execPath: f.executable, env: f.env, platform: "win32" } });
    expect(f.events.at(-1)).toBe("load:real-main");
    expect(f.app.exit).not.toHaveBeenCalled();
    expect(load.mock.calls.filter(([specifier]) => specifier.endsWith("/main/main.js") || specifier.endsWith("\\main\\main.js"))).toHaveLength(1);
  });
});
