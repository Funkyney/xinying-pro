import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../scripts/qa/ui-authorized-business-transition.mjs", () => ({
  auditAuthorizedBusinessTransition: vi.fn(() => { throw Error("fixture: exact authorized transition is required"); }),
}));
import { assertNewOutput, assertPackageEntries, createBuildEnvironment, featureSourceAudit, frozenInputsUnchanged, selectBuildVariant, verifyCompiledFeatures, verifyConfiguration } from "../scripts/packaging/ui-models-covers-windows.mjs";

const require = createRequire(import.meta.url);
const repo = path.resolve(import.meta.dirname, ".."), base = require("../package.json");
const config = require("../scripts/packaging/local-models-covers.cjs"), bootstrap = require("../scripts/packaging/models-covers-bootstrap.cjs");
const source = fs.readFileSync(path.join(repo, bootstrap.BOOTSTRAP_ENTRY), "utf8");
const builder = fs.readFileSync(path.join(repo, "scripts/packaging/ui-models-covers-windows.mjs"), "utf8");
const temporary: string[] = [];
const temporaryRoot = () => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-models-covers-package-test-")));
  temporary.push(directory); return directory;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporary.splice(0)) {
    expect(path.basename(directory)).toMatch(/^xinying-models-covers-package-test-/); expect(fs.realpathSync(directory)).toBe(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
function fixture() {
  const directory = temporaryRoot(), packageRoot = path.join(directory, "app"); fs.mkdirSync(packageRoot);
  const executable = path.join(directory, `${config.productName}.exe`); fs.writeFileSync(executable, "not-an-executable-unit-fixture");
  fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ ...base, ...config.extraMetadata }));
  const paths: Record<string, string> = {}, events: string[] = [];
  const app = { isPackaged: true, getAppPath: () => packageRoot,
    getPath: vi.fn(() => { throw Error("must not read any original Electron profile"); }),
    setPath: vi.fn((key: string, value: string) => { events.push(`set:${key}`); paths[key] = value; }),
    setAppLogsPath: vi.fn((value: string) => { events.push("set:logs"); paths.logs = value; }), exit: vi.fn() };
  const forbidden = path.join(directory, "forbidden-original-profile");
  const env: NodeJS.ProcessEnv = { APPDATA: forbidden, CODEX_HOME: forbidden, DSH_HOME: forbidden, XINYING_DATA_DIR: forbidden,
    XINYING_APP_EXECUTABLE: forbidden, OPENAI_API_KEY: "unit-credential", COMPANY_PASSWORD: "unit-credential", CUSTOM_TOKEN: "unit-credential",
    XINYING_CDP_PORT: "9333", CDP_ENDPOINT: "http://127.0.0.1:9333", VITE_DEV_SERVER_URL: "http://127.0.0.1:5173", NODE_OPTIONS: "injected", Path: "safe-system-path" };
  const io = new Proxy(fs, { get(target, key) {
    const member = Reflect.get(target, key);
    return typeof member !== "function" ? member : (...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes("forbidden-original")) throw Error("original path access forbidden");
      events.push(`fs:${String(key)}:${typeof args[0] === "string" ? args[0] : ""}`); return member.apply(target, args);
    };
  } });
  return { directory, packageRoot, executable, app, env, paths, events, io };
}

describe("models/covers independent Windows acceptance identity", () => {
  it("selects R2 only by an explicit known flag and preserves the initial package identity and output", () => {
    const revised = require("../scripts/packaging/local-models-covers-r2.cjs");
    expect(selectBuildVariant([])).toMatchObject({ revision: "initial", output: config.directories.output, productName: config.productName });
    expect(selectBuildVariant(["--revision-r2"])).toMatchObject({ revision: "r2", configPath: "scripts/packaging/local-models-covers-r2.cjs", output: "test-results/ui-models-covers-20261214-r2", appIdSuffix: ".r2", productName: revised.productName });
    expect(() => selectBuildVariant(["--revision-r2", "--revision-r2"])).toThrow(/at most once/);
    expect(revised.appId).toBe(`${config.appId}.r2`); expect(revised.directories.output).not.toBe(config.directories.output); expect(revised.publish).toBeNull();
    expect(revised.extraMetadata).toEqual({ ...config.extraMetadata, xinyingModelsCoversRevision: "r2" });
    for (const key of ["files", "win", "mac", "extraResources", "asar", "asarUnpack", "beforePack", "afterPack", "npmRebuild", "electronDist"]) expect(revised[key]).toEqual(config[key]);
    expect(config.directories.output).toBe("test-results/ui-models-covers-20261214"); expect(config.extraMetadata).not.toHaveProperty("xinyingModelsCoversRevision");
  });

  it("gives R3 cover-motion acceptance a fresh identity/output while retaining the isolation and production resources", () => {
    const revised = require("../scripts/packaging/local-models-covers-r3.cjs"), previous = require("../scripts/packaging/local-models-covers-r2.cjs");
    expect(selectBuildVariant(["--revision-r3"])).toEqual({ revision: "r3", configPath: "scripts/packaging/local-models-covers-r3.cjs", appIdSuffix: ".r3", productName: "心影Pro 封面动效验收 R3", output: "test-results/ui-models-covers-20261214-r3" });
    expect(revised.productName).toBe("心影Pro 封面动效验收 R3"); expect(revised.appId).toBe(`${config.appId}.r3`);
    expect(revised.extraMetadata).toEqual({ ...config.extraMetadata, xinyingModelsCoversRevision: "r3" });
    expect(revised.extraMetadata.main).toBe(bootstrap.BOOTSTRAP_ENTRY); expect(revised.publish).toBeNull();
    for (const key of ["files", "win", "mac", "extraResources", "asar", "asarUnpack", "beforePack", "afterPack", "npmRebuild", "electronDist"]) expect(revised[key]).toEqual(config[key]);
    for (const earlier of [config, previous]) {
      expect(revised.appId).not.toBe(earlier.appId); expect(revised.productName).not.toBe(earlier.productName);
      expect(revised.directories.output).not.toBe(earlier.directories.output);
    }
    expect(() => selectBuildVariant(["--revision-r3", "--revision-r3"])).toThrow(/at most once/);
    expect(() => selectBuildVariant(["--revision-r2", "--revision-r3"])).toThrow(/at most once/);
    expect(() => selectBuildVariant(["--revision-r3", "--revision-r2"])).toThrow(/at most once/);
    expect(builder).toContain('variant.revision !== "initial"');
  });

  it("retains production resources/hooks, source version and Floating layout without publishing", () => {
    expect(verifyConfiguration()).toMatchObject({ appId: `${base.build.appId}.models.covers.validation.20261214`, productName: "心影Pro 模型与封面体验版", output: "test-results/ui-models-covers-20261214", target: "win32-x64", publish: "never", sourceVersion: base.version });
    expect(config.appId).not.toBe(base.build.appId); expect(config.publish).toBeNull(); expect(config.extraMetadata).not.toHaveProperty("version");
    for (const key of ["asar", "asarUnpack", "extraResources", "beforePack", "afterPack", "nsis"]) expect(config[key]).toEqual(base.build[key]);
    expect(config.files).toEqual([...base.build.files, bootstrap.BOOTSTRAP_ENTRY]);
    expect(config.mac.files).toEqual([...base.build.mac.files, bootstrap.BOOTSTRAP_ENTRY]);
    expect(config.win).toEqual({ ...base.build.win, signAndEditExecutable: false });
    expect(config.files).not.toContain("scripts/**/*"); expect(config.files).not.toContain("scripts/models-cover-ui-fixture.cjs");
    for (const name of ["local-ui-floating-readable.cjs", "local-ui-floating-fidelity.cjs", "local-ui-liquid.cjs"]) {
      const previous = require(`../scripts/packaging/${name}`);
      expect(config.appId).not.toBe(previous.appId); expect(config.directories.output).not.toBe(previous.directories.output);
    }
  });

  it("selects model adaptation only explicitly with an independent package/output and the same isolated bootstrap", () => {
    const next = require("../scripts/packaging/local-models-adaptation.cjs"), r3 = require("../scripts/packaging/local-models-covers-r3.cjs");
    expect(selectBuildVariant(["--models-adaptation"])).toEqual({ revision: "models-adaptation", configPath: "scripts/packaging/local-models-adaptation.cjs", appIdSuffix: ".models-adaptation", productName: "心影Pro 模型适配隔离验收", output: "test-results/models-adaptation-20261214" });
    expect(next.appId).toBe(`${config.appId}.models-adaptation`); expect(next.directories.output).not.toBe(r3.directories.output);
    expect(next.extraMetadata.main).toBe(bootstrap.BOOTSTRAP_ENTRY); expect(next.extraMetadata.xinyingModelsCoversRevision).toBe("models-adaptation");
    expect(next.publish).toBeNull();
    for (const key of ["files", "win", "mac", "extraResources", "asar", "asarUnpack", "beforePack", "afterPack", "npmRebuild", "electronDist"]) expect(next[key]).toEqual(config[key]);
    for (const flag of ["--models-adaptation", "--revision-r2", "--revision-r3"]) expect(() => selectBuildVariant(["--models-adaptation", flag])).toThrow(/at most once/);
  });

  it("sets only the new revision's first native-window title without changing other candidates or windows", () => {
    const legacy = { on: vi.fn() }; bootstrap.installModelAdaptationTitle(legacy, "r3"); expect(legacy.on).not.toHaveBeenCalled();
    const app = new EventEmitter(), first = Object.assign(new EventEmitter(), { isDestroyed: () => false, setTitle: vi.fn() }), second = Object.assign(new EventEmitter(), { isDestroyed: () => false, setTitle: vi.fn() });
    bootstrap.installModelAdaptationTitle(app, "models-adaptation"); app.emit("browser-window-created", {}, first); app.emit("browser-window-created", {}, second);
    expect(first.setTitle).toHaveBeenCalledExactlyOnceWith("心影Pro · 模型适配隔离验收"); expect(second.setTitle).not.toHaveBeenCalled();
    const event = { preventDefault: vi.fn() }; first.emit("page-title-updated", event); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(first.setTitle).toHaveBeenCalledTimes(2);
  });

  it("cannot import old UI-only business exemptions or build/publish merely by import", () => {
    expect(() => featureSourceAudit()).toThrow("fixture: exact authorized transition is required");
    expect(builder).toContain('variant.revision === "models-adaptation" ? auditModelAdaptationBusinessTransition(root) : auditAuthorizedBusinessTransition(root)');
    expect(builder).not.toMatch(/auditBusinessSources\(|catch\s*\([^)]*\)\s*\{\s*return.*audit/s);
    expect(builder).toContain('dependencies: auditDependencyChanges(root)'); expect(builder).toContain('liquiRegistry: auditLiquiRegistry(root)');
    expect(builder).toContain('"--publish", "never"'); expect(builder).toContain('"--offline"'); expect(builder).toContain('"--dir"');
    expect(builder).toContain('if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))');
    expect(builder).not.toMatch(/rmSync|unlinkSync|git\s+push|Start-Process|\.submit\(|\.authorize\(/);
    expect(builder).toContain('report.inputsAfter = captureFrozenInputs()'); expect(builder).toContain('frozenInputsUnchanged(plan.inputs, report.inputsAfter)');
    expect(builder).toContain('assert.equal(exitCode, 0'); expect(builder).toContain('report.sourceAuditsAfter = featureSourceAudit()');
  });
});

describe("fresh owned executable-adjacent profile boundary", () => {
  it("isolates appData, integrations and logs before real backend loading without reading inherited secrets", () => {
    const f = fixture();
    Object.defineProperty(f.env, "COMPANY_API_KEY", { configurable: true, enumerable: true, get: () => { throw Error("must not read secret value"); } });
    const result = bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32");
    expect(result.root).toBe(path.join(f.directory, bootstrap.ROOT_FOLDER)); expect(f.env.APPDATA).toBe(result.root);
    expect(f.env.CODEX_HOME).toBe(result.codexHome); expect(f.env.DSH_HOME).toBe(result.dshHome); expect(f.paths.appData).toBe(result.root); expect(f.paths.logs).toBe(result.logs);
    expect(f.env.XINYING_DISABLE_AUTO_UPDATE).toBe("1"); expect(f.env.Path).toBe("safe-system-path");
    for (const key of ["COMPANY_API_KEY", "COMPANY_PASSWORD", "CUSTOM_TOKEN", "OPENAI_API_KEY", "XINYING_DATA_DIR", "XINYING_APP_EXECUTABLE", "XINYING_CDP_PORT", "CDP_ENDPOINT", "VITE_DEV_SERVER_URL", "NODE_OPTIONS"]) expect(Object.hasOwn(f.env, key)).toBe(false);
    expect(f.app.getPath).not.toHaveBeenCalled(); expect(result.main).toBe(path.join(f.packageRoot, bootstrap.REAL_MAIN));
    for (const directory of [result.root, result.codexHome, result.dshHome, result.logs]) {
      const owner = JSON.parse(fs.readFileSync(path.join(directory, bootstrap.OWNER_FILE), "utf8"));
      expect(owner).toMatchObject({ schemaVersion: 1, build: bootstrap.VALIDATION_BUILD, root: directory }); expect(owner.nonce).toMatch(/^[a-f0-9-]{36}$/);
    }
  });

  it("reuses only this build's exactly owned profile and preserves files on a marker mismatch", () => {
    const f = fixture(), first = bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32");
    const kept = path.join(first.codexHome, "kept.txt"); fs.writeFileSync(kept, "preserved");
    expect(bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toEqual(first);
    const marker = path.join(first.root, bootstrap.OWNER_FILE), owner = JSON.parse(fs.readFileSync(marker, "utf8"));
    fs.writeFileSync(marker, JSON.stringify({ ...owner, build: "another-build" }));
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/归属标记不一致/);
    expect(fs.readFileSync(kept, "utf8")).toBe("preserved");
  });

  it.each([false, true])("rejects an unowned pre-existing root without modifying its data: nonempty=%s", nonempty => {
    const f = fixture(), target = path.join(f.directory, bootstrap.ROOT_FOLDER), before = { ...f.env }; fs.mkdirSync(target);
    if (nonempty) fs.writeFileSync(path.join(target, "keep.txt"), "preserved");
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/归属无法确认/);
    expect(f.app.setPath).not.toHaveBeenCalled(); expect(f.env).toEqual(before); expect(fs.existsSync(path.join(target, bootstrap.OWNER_FILE))).toBe(false);
    if (nonempty) expect(fs.readFileSync(path.join(target, "keep.txt"), "utf8")).toBe("preserved");
  });

  it("refuses linked roots and linked owner markers before reading their target contents", () => {
    const f = fixture(), target = path.join(f.directory, bootstrap.ROOT_FOLDER), unrelated = path.join(f.directory, "unrelated"); fs.mkdirSync(unrelated);
    fs.symlinkSync(unrelated, target, process.platform === "win32" ? "junction" : "dir");
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/普通目录/);
    fs.unlinkSync(target); fs.mkdirSync(target); fs.symlinkSync(unrelated, path.join(target, bootstrap.OWNER_FILE), process.platform === "win32" ? "junction" : "dir");
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/归属无法确认/);
    expect(fs.readdirSync(unrelated)).toEqual([]); expect(f.app.setPath).not.toHaveBeenCalled();
  });

  it("refuses developer/Mac startup and invalid embedded identity before opening any profile", () => {
    const f = fixture(), before = f.events.length;
    for (const [isPackaged, platform] of [[false, "win32"], [true, "darwin"]]) expect(() => bootstrap.configureModelsCoversValidation({ ...f.app, isPackaged }, f.env, f.executable, f.io, platform)).toThrow(/Windows 打包应用/);
    expect(f.events).toHaveLength(before);
    fs.writeFileSync(path.join(f.packageRoot, "package.json"), JSON.stringify({ ...base, ...config.extraMetadata, xinyingModelsCoversValidation: "other-build" }));
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/构建标记不一致/);
    expect(fs.existsSync(path.join(f.directory, bootstrap.ROOT_FOLDER))).toBe(false); expect(f.app.setPath).not.toHaveBeenCalled();
  });

  it("rejects oversized or hard-linked owner markers before reading their contents", () => {
    const f = fixture(), isolated = bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32");
    const marker = path.join(isolated.root, bootstrap.OWNER_FILE), reads = () => f.events.filter(event => event === `fs:readFileSync:${marker}`).length;
    fs.writeFileSync(marker, " ".repeat(4097)); let before = reads();
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/归属无法确认/); expect(reads()).toBe(before);
    fs.unlinkSync(marker); const unrelated = path.join(f.directory, "unrelated-owner.txt"); fs.writeFileSync(unrelated, "do not read this marker"); fs.linkSync(unrelated, marker); before = reads();
    expect(() => bootstrap.configureModelsCoversValidation(f.app, f.env, f.executable, f.io, "win32")).toThrow(/归属无法确认/); expect(reads()).toBe(before);
  });

  it("loads the real backend only after establishing isolation; failure never loads it", () => {
    const f = fixture(), module = { exports: {} }, showErrorBox = vi.fn();
    const load = vi.fn((name: string) => {
      if (name === "node:fs") return f.io; if (name === "node:path") return path; if (name === "node:crypto") return require("node:crypto");
      if (name === "electron") return { app: f.app, dialog: { showErrorBox } };
      expect(name).toBe(path.join(f.packageRoot, bootstrap.REAL_MAIN)); expect(f.events).toContain("set:appData"); expect(f.events).toContain("set:logs");
      expect(f.env.APPDATA).toBe(f.paths.appData); f.events.push("load:real-main"); return {};
    });
    Object.assign(load, { main: module });
    vm.runInNewContext(source, { require: load, module, process: { execPath: f.executable, env: f.env, platform: "win32" } });
    expect(f.events.at(-1)).toBe("load:real-main"); expect(f.app.exit).not.toHaveBeenCalled(); expect(showErrorBox).not.toHaveBeenCalled();
    const bad = fixture(), badModule = { exports: {} }; fs.writeFileSync(path.join(bad.packageRoot, "package.json"), "{}");
    const badLoad = vi.fn((name: string) => name === "node:fs" ? bad.io : name === "node:path" ? path : name === "node:crypto" ? require("node:crypto") : name === "electron" ? { app: bad.app, dialog: { showErrorBox } } : (() => { throw Error("must not load main"); })());
    Object.assign(badLoad, { main: badModule }); vm.runInNewContext(source, { require: badLoad, module: badModule, process: { execPath: bad.executable, env: bad.env, platform: "win32" } });
    expect(bad.app.exit).toHaveBeenCalledWith(1); expect(badLoad.mock.calls.some(([name]) => name.endsWith("main.js"))).toBe(false);
  });
});

describe("build and archive safety gates", () => {
  it("does not describe added, removed, renamed or changed build inputs as unchanged", () => {
    const before = [{ path: "src/example.ts", sha256: "a" }, { path: "dist/example.js", sha256: "b" }];
    expect(frozenInputsUnchanged(before, structuredClone(before))).toBe(true);
    expect(frozenInputsUnchanged(before, [...before, { path: "src/new.ts", sha256: "c" }])).toBe(false);
    expect(frozenInputsUnchanged(before, before.slice(0, 1))).toBe(false);
    expect(frozenInputsUnchanged(before, [{ path: "src/renamed.ts", sha256: "a" }, before[1]])).toBe(false);
    expect(frozenInputsUnchanged(before, [{ ...before[0], sha256: "changed" }, before[1]])).toBe(false);
    expect(frozenInputsUnchanged(before, [...before].reverse())).toBe(false);
  });

  it.each(["file", "directory"])("preserves an existing output %s and never overwrites", kind => {
    const root = temporaryRoot(); fs.mkdirSync(path.join(root, "test-results")); const target = path.join(root, config.directories.output);
    if (kind === "file") fs.writeFileSync(target, "preserved"); else { fs.mkdirSync(target); fs.writeFileSync(path.join(target, "keep.txt"), "preserved"); }
    expect(() => assertNewOutput(root)).toThrow(/already exists/); expect(fs.readFileSync(kind === "file" ? target : path.join(target, "keep.txt"), "utf8")).toBe("preserved");
  });

  it("rejects linked output parents and leaves a fresh target absent", () => {
    const root = temporaryRoot(), unrelated = path.join(root, "unrelated"); fs.mkdirSync(unrelated); fs.symlinkSync(unrelated, path.join(root, "test-results"), process.platform === "win32" ? "junction" : "dir");
    expect(() => assertNewOutput(root)).toThrow(/ordinary/); expect(fs.readdirSync(unrelated)).toEqual([]);
    const fresh = temporaryRoot(); expect(assertNewOutput(fresh)).toBe(path.join(fresh, config.directories.output)); expect(fs.readdirSync(fresh)).toEqual([]);
  });

  it("filters inherited build secrets before reading their values and uses only explicit audited offline cache/configs", () => {
    const inherited: any = { Path: "safe", KEEP: "safe", npm_config_userconfig: "forbidden", NODE_OPTIONS: "forbidden", GH_TOKEN: "forbidden", CSC_LINK: "forbidden", XINYING_DATA_DIR: "forbidden", DSH_HOME: "forbidden" };
    Object.defineProperty(inherited, "COMPANY_API_KEY", { enumerable: true, get: () => { throw Error("must not read secret value"); } });
    const env = createBuildEnvironment(inherited, "audited-cache", "new-logs");
    expect(env).toEqual({ Path: "safe", KEEP: "safe", npm_config_cache: path.join("audited-cache", "npm-cache"), npm_config_logs_dir: "new-logs", npm_config_offline: "true",
      npm_config_userconfig: path.join("audited-cache", "empty-user.npmrc"), npm_config_globalconfig: path.join("audited-cache", "empty-global.npmrc"), npm_config_update_notifier: "false" });
    expect(inherited.XINYING_DATA_DIR).toBe("forbidden");
  });

  it("requires the real backend and isolated bootstrap, rejects source-QA, synthetic, profile and unexpected script entries", () => {
    const good = [bootstrap.BOOTSTRAP_ENTRY, bootstrap.REAL_MAIN, "/scripts/", "/scripts/packaging/", "dist/index.html", "node_modules/safe/index.js"];
    expect(assertPackageEntries(good).has("dist/index.html")).toBe(true);
    for (const name of ["scripts/floating-fidelity-dev-host.cjs", "scripts/models-cover-ui-fixture.cjs", "scripts/suite-ui-fixtures.cjs", "scripts/history-cards-ui-fixture.cjs", "Scripts/unknown.cjs", "unknown.json", "artifacts/test.json", "test-results/test.json", "tests/test.ts", "prototypes/test/index.html", `${bootstrap.ROOT_FOLDER}/anything`, "node_modules/safe/auth.json", "node_modules/safe/AUTH.JSON", "native-acceptance-ABC/data/xinying.sqlite3", "scripts/../bad.js"]) {
      expect(() => assertPackageEntries([...good, name])).toThrow();
    }
    expect(() => assertPackageEntries([bootstrap.BOOTSTRAP_ENTRY])).toThrow(); expect(() => assertPackageEntries([bootstrap.REAL_MAIN])).toThrow();
  });

  it("rejects missing compiled features rather than packaging a legacy or mock renderer", () => {
    const root = temporaryRoot(), dist = path.join(root, "dist"); fs.mkdirSync(dist); fs.mkdirSync(path.join(dist, "assets"));
    fs.writeFileSync(path.join(dist, "index.html"), '<script type="module" src="./assets/index.js"></script><link rel="stylesheet" href="./assets/index.css">');
    fs.writeFileSync(path.join(dist, "assets/index.css"), "legacy{} "); fs.writeFileSync(path.join(dist, "assets/index.js"), "legacy()");
    expect(() => verifyCompiledFeatures(root)).toThrow(/Floating/);
    fs.writeFileSync(path.join(dist, "assets/index.css"), ".floating-context-sidebar{}.floating-studio-dock{}");
    fs.writeFileSync(path.join(dist, "assets/index.js"), 'document.documentElement.dataset.design="floating";');
    expect(() => verifyCompiledFeatures(root)).toThrow(/feature missing/);
  });
});
