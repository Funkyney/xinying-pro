import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { finished } from "node:stream/promises";
import ts from "typescript";
import * as asar from "@electron/asar";
import { liquiLicenseSha256, liquiRegistryHashes } from "../scripts/qa/opensource-ui-audit.mjs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertNewOutput, createBuildEnvironment, discoverRendererAssets, prepareBuildPlan, verifyConfiguration, verifyLicenseSources, verifyPackagedLicenses } from "../scripts/packaging/ui-opensource-windows.mjs";

const require = createRequire(import.meta.url);
const repository = path.resolve(import.meta.dirname, "..");
const base = require("../package.json"), config = require("../scripts/packaging/local-ui-opensource.cjs"), original = require("../scripts/packaging/local-ui-suite.cjs");
const bootstrap = require("../scripts/packaging/ui-liquid-bootstrap.cjs");
const script = fs.readFileSync(path.join(repository, "scripts/packaging/ui-opensource-windows.mjs"), "utf8");
// This one historical Windows QA integration needs its original local baseline,
// audited offline cache and compiled output. Pure unit cases below need none.
const localOfflinePreflightAvailable = process.platform === "win32" && [
  "artifacts/ui-liquid-dsh-preflight-2PJy67/report.json",
  "artifacts/ui-liquid-dsh-preflight-2PJy67/empty-user.npmrc",
  "artifacts/ui-liquid-dsh-preflight-2PJy67/empty-global.npmrc",
  "artifacts/ui-liquid-dsh-preflight-2PJy67/npm-cache/_cacache",
  "artifacts/opensource-ui-integration-20261213/baseline.json",
  "artifacts/opensource-ui-integration-20261213/package.json",
  "artifacts/opensource-ui-integration-20261213/package-lock.json",
  ...Object.keys(liquiRegistryHashes).map(entry => `prototypes/opensource-suite-20261213/src/${entry.startsWith("ui/") ? `components/${entry}` : entry}`),
  "vendor/dsh-mobile/package-lock.json", "vendor/dsh-mobile/node_modules", "dist/index.html", "dist/assets", "dist-electron/main/main.js",
  "dist/third-party/liqui-design-LICENSE.txt", "dist/third-party/liquid-glass-LICENSE.txt",
].every(entry => fs.existsSync(path.join(repository, entry)))
  && JSON.parse(fs.readFileSync(path.join(repository, "artifacts/ui-liquid-dsh-preflight-2PJy67/report.json"), "utf8")).dependencyLockSha256
    === createHash("sha256").update(fs.readFileSync(path.join(repository, "vendor/dsh-mobile/package-lock.json"))).digest("hex");
const temporary: string[] = [];
// Metadata-only candidate digest: do not read executables, user profiles or
// runtime contents. Mutation guards below also forbid writes at any depth.
const candidateSnapshot = (output: string) => {
  const record = (file: string) => {
    const stat = fs.lstatSync(file);
    return { kind: stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "directory" : "file", size: stat.size, mode: stat.mode, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
  };
  let own: ReturnType<typeof record>;
  try { own = record(output); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false, digest: null }; throw error; }
  const children = own.kind === "directory" ? fs.readdirSync(output).sort().map(name => ({ name, ...record(path.join(output, name)) })) : [];
  return { exists: true, digest: createHash("sha256").update(JSON.stringify({ own, children })).digest("hex") };
};
const temporaryRoot = () => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ui-opensource-package-test-")));
  temporary.push(directory); return directory;
};
afterEach(() => {
  for (const directory of temporary.splice(0)) {
    expect(path.basename(directory)).toMatch(/^xinying-ui-opensource-package-test-/);
    expect(fs.realpathSync(directory)).toBe(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("separate Open Source acceptance package configuration", () => {
  it("uses a new app/output identity without touching the rejected Liquid package", () => {
    expect(verifyConfiguration()).toMatchObject({ appId: `${base.build.appId}.ui.opensource.validation`, productName: "心影Pro Open Source UI 验收版", output: "test-results/ui-opensource-20261213", publish: "never", target: "win32-x64" });
    expect(config.appId).not.toBe(base.build.appId); expect(config.appId).not.toBe(original.appId);
    expect(config.directories.output).not.toBe(original.directories.output);
    expect(config.extraMetadata).toEqual(original.extraMetadata);
    expect(config.extraMetadata).not.toHaveProperty("version"); expect(config.publish).toBeNull();
  });

  it("preserves the complete production resources, hooks, exclusions and the tested isolation bootstrap", () => {
    for (const key of ["asar", "asarUnpack", "extraResources", "files", "beforePack", "afterPack", "mac", "win", "nsis", "npmRebuild", "electronDist"]) expect(config[key]).toEqual(original[key]);
    expect(config.beforePack).toBe(base.build.beforePack); expect(config.afterPack).toBe(base.build.afterPack);
    for (const file of base.build.files) expect(config.files).toContain(file);
    expect(config.files).toContain(bootstrap.BOOTSTRAP_ENTRY);
    expect(config.mac.files).toContain("!node_modules/@openai/codex-darwin-{x64,arm64}{,/**/*}");
    expect(config.extraMetadata.main).toBe(bootstrap.BOOTSTRAP_ENTRY);
    expect(config.extraMetadata.xinyingLocalPreview).toBe(bootstrap.PREVIEW_BUILD);
  });

  it("uses the unchanged bootstrap with new metadata and never inspects a sibling old package/profile", () => {
    const root = temporaryRoot(), old = path.join(root, "ui-liquid-20261213"), suite = path.join(root, "ui-opensource-20261213");
    fs.mkdirSync(old); fs.writeFileSync(path.join(old, "old-user-data.txt"), "untouched");
    fs.mkdirSync(suite); const appDirectory = path.join(suite, "app"); fs.mkdirSync(appDirectory);
    const executable = path.join(suite, `${config.productName}.exe`); fs.writeFileSync(executable, "fixture-not-an-executable");
    fs.writeFileSync(path.join(appDirectory, "package.json"), JSON.stringify({ ...base, ...config.extraMetadata, productName: config.productName }));
    const io = new Proxy(fs, { get(target, property) {
      const value = Reflect.get(target, property);
      return typeof value !== "function" ? value : (...args: unknown[]) => {
        if (typeof args[0] === "string" && args[0].startsWith(old)) throw Error("Old package/profile must never be inspected");
        return value.apply(target, args);
      };
    } });
    const app = { isPackaged: true, getAppPath: () => appDirectory, getPath: vi.fn(() => { throw Error("Existing appData must not be read"); }), setPath: vi.fn() };
    const env = { APPDATA: old, CODEX_HOME: old, DSH_HOME: old, OPENAI_API_KEY: "fixture-only" };
    const result = bootstrap.configureUiValidation(app, env, executable, io, "win32");
    expect(result.root).toBe(path.join(suite, bootstrap.ROOT_FOLDER));
    expect(env.APPDATA).toBe(result.root); expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(app.getPath).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(old, "old-user-data.txt"), "utf8")).toBe("untouched");
  });
});

describe("overwrite refusal and dynamic current renderer inputs", () => {
  it.each(["directory", "file"])("refuses an existing new Open Source output %s without removing or changing it", kind => {
    const root = temporaryRoot(); fs.mkdirSync(path.join(root, "test-results"));
    const output = path.join(root, "test-results/ui-opensource-20261213");
    if (kind === "directory") { fs.mkdirSync(output); fs.writeFileSync(path.join(output, "keep.txt"), "retained"); }
    else fs.writeFileSync(output, "retained");
    expect(() => assertNewOutput(root)).toThrow(/already exists/);
    expect(fs.readFileSync(kind === "directory" ? path.join(output, "keep.txt") : output, "utf8")).toBe("retained");
  });

  it("does not traverse a linked output parent and permits only an absent exact new target", () => {
    const root = temporaryRoot(), external = path.join(root, "external"); fs.mkdirSync(external);
    fs.symlinkSync(external, path.join(root, "test-results"), process.platform === "win32" ? "junction" : "dir");
    expect(() => assertNewOutput(root)).toThrow(/Linked/);
    expect(fs.readdirSync(external)).toEqual([]);
    const fresh = temporaryRoot(); expect(assertNewOutput(fresh)).toBe(path.join(fresh, "test-results/ui-opensource-20261213"));
    expect(fs.readdirSync(fresh)).toEqual([]);
  });

  it("discovers changed CSS/JS hash names from current dist/index.html instead of pinning a rejected build", () => {
    const dist = temporaryRoot(), assets = path.join(dist, "assets"); fs.mkdirSync(assets);
    const write = (version: string) => {
      fs.writeFileSync(path.join(assets, `current-${version}.js`), "export {};");
      fs.writeFileSync(path.join(assets, `current-${version}.css`), ".suite-sidebar{}");
      fs.writeFileSync(path.join(dist, "index.html"), `<script type="module" src="./assets/current-${version}.js"></script><link rel="stylesheet" href="./assets/current-${version}.css">`);
    };
    write("first"); expect(discoverRendererAssets(dist).map(file => path.basename(file))).toEqual(["current-first.css", "current-first.js"]);
    write("second"); expect(discoverRendererAssets(dist).map(file => path.basename(file))).toEqual(["current-second.css", "current-second.js"]);
    expect(script).not.toMatch(/dist\/assets\/index-[A-Za-z0-9_-]+\.(?:js|css)/);
  });

  it("rejects asset traversal before opening anything outside dist", () => {
    const dist = temporaryRoot(); fs.mkdirSync(path.join(dist, "assets"));
    fs.writeFileSync(path.join(dist, "assets/current.css"), "");
    fs.writeFileSync(path.join(dist, "index.html"), '<script src="./assets/../outside.js"></script><link href="./assets/current.css">');
    expect(() => discoverRendererAssets(dist)).toThrow(/Unsafe renderer asset/);
  });
});

describe("explicit offline build entry and read-only preparation", () => {
  it("uses only the dedicated cache/empty npmrc files and removes inherited npm/auth/publish settings", () => {
    const inherited = { Path: "safe-system-path", npm_config_cache: "forbidden-default-cache", NPM_CONFIG_USERCONFIG: "forbidden-user-config", NPM_TOKEN: "fixture", NODE_AUTH_TOKEN: "fixture", GITHUB_TOKEN: "fixture", NODE_OPTIONS: "fixture", OPENAI_API_KEY: "fixture", KEEP_SAFE_VALUE: "yes" };
    const root = path.join(repository, "artifacts/ui-liquid-dsh-preflight-2PJy67"), logs = path.join(repository, "artifacts/future-opensource-logs");
    const env = createBuildEnvironment(inherited, root, logs);
    expect(env.npm_config_cache).toBe(path.join(root, "npm-cache")); expect(env.npm_config_offline).toBe("true");
    expect(env.npm_config_userconfig).toBe(path.join(root, "empty-user.npmrc")); expect(env.npm_config_globalconfig).toBe(path.join(root, "empty-global.npmrc"));
    expect(env.npm_config_logs_dir).toBe(logs);
    for (const key of ["NPM_CONFIG_USERCONFIG", "NPM_TOKEN", "NODE_AUTH_TOKEN", "GITHUB_TOKEN", "NODE_OPTIONS", "OPENAI_API_KEY"]) expect(env[key]).toBeUndefined();
    expect(env.Path).toBe("safe-system-path"); expect(env.KEEP_SAFE_VALUE).toBe("yes");
    expect(inherited.npm_config_cache).toBe("forbidden-default-cache");
  });

  it("can only spawn builder inside the explicit build function and keeps publish never / no release operations", () => {
    const parsed = ts.createSourceFile("ui-opensource-windows.mjs", script, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), owners: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.getText(parsed) === "spawn") {
        let current: ts.Node | undefined = node;
        while (current && !(ts.isFunctionDeclaration(current) && current.name?.text === "buildPackage")) current = current.parent;
        owners.push(current ? "buildPackage" : "outside-build");
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed); expect(owners).toEqual(["buildPackage"]);
    expect(script).toContain('"--publish", "never"'); expect(script).toContain('"--win", "--x64", "--dir"');
    expect(script).toContain('flags: "wx"'); expect(script).toContain('flag: "wx"');
    expect(script).not.toMatch(/rmSync|unlinkSync|renameSync|copyFileSync|fetch\(|https\.request|git\s+push|shell\.open|execFileSync/);
  });

  it.skipIf(!localOfflinePreflightAvailable)("performs historical read-only preflight with the fixed local QA cache, baseline and compiled evidence, without replacing a candidate", async () => {
    const evidence = () => fs.readdirSync(path.join(repository, "artifacts")).filter(name => name.startsWith("ui-opensource-windows-build-")).sort();
    const before = evidence(), output = path.join(repository, "test-results/ui-opensource-20261213");
    const candidateBefore = candidateSnapshot(output);
    const writes = ["writeFileSync", "appendFileSync", "mkdirSync", "copyFileSync", "renameSync", "rmSync", "rmdirSync", "unlinkSync", "truncateSync", "createWriteStream"] as const;
    const guards = writes.map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error(`Read-only preflight attempted ${name}`); }));
    try {
      if (candidateBefore.exists) await expect(prepareBuildPlan()).rejects.toThrow(/output already exists|Linked/);
      else {
        const plan = await prepareBuildPlan();
        expect(plan.identity.output).toBe("test-results/ui-opensource-20261213");
        expect(plan.audits.business.files).toBe(307); expect(plan.audits.dependencies.addedLockedEntries).toBe(179);
        expect(plan.licenses).toContainEqual(expect.objectContaining({ name: "Liqui Design", sha256: liquiLicenseSha256 }));
        expect(plan.cache.cachedTarballs).toBe(90); expect(plan.cache.vendorVersions).toHaveLength(90);
        expect(plan.assets.some(file => file.endsWith(".css"))).toBe(true); expect(plan.assets.some(file => file.endsWith(".js"))).toBe(true);
        expect(plan.inputs.some(item => item.path === "dist/index.html")).toBe(true);
        for (const asset of plan.assets) expect(plan.inputs.some(item => item.path === asset)).toBe(true);
        expect(plan.args.slice(-2)).toEqual(["--publish", "never"]);
      }
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
    expect(evidence()).toEqual(before); expect(candidateSnapshot(output)).toEqual(candidateBefore);
  });
});


describe("original MIT licenses in source, public, dist and the actual asar archive", () => {
  const fixture = () => {
    const root = temporaryRoot(), app = path.join(root, "app");
    fs.mkdirSync(app);
    for (const record of verifyLicenseSources()) {
      const bytes = fs.readFileSync(path.join(repository, record.source));
      for (const entry of [record.source, record.public, record.packaged]) {
        const target = path.join(root, entry); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
      }
      const target = path.join(app, record.packaged);
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
    }
    return { root, app, archive: path.join(root, "app.asar") };
  };

  it("pins the full original Liqui Design license rather than a replacement or the old comparison license", () => {
    const licenses = verifyLicenseSources();
    expect(licenses).toHaveLength(2);
    expect(licenses.find(license => license.name === "Liqui Design")).toMatchObject({
      source: "src/renderer/liqui/LICENSE", public: "public/third-party/liqui-design-LICENSE.txt",
      packaged: "dist/third-party/liqui-design-LICENSE.txt", sha256: "cca808024a02e9297faaec9c0755f0be71814210a4320a93d161d0ff96131977",
    });
    expect(script).toContain("verifyPackagedLicenses(archive)");
    expect(script).toContain("liquiDesignOriginalMitLicenseMatchesSourcePublicDistAndAsar: true");
  });

  it.each(["src/renderer/liqui/LICENSE", "public/third-party/liqui-design-LICENSE.txt", "dist/third-party/liqui-design-LICENSE.txt"])("refuses a changed full license before packaging: %s", entry => {
    const { root } = fixture();
    fs.writeFileSync(path.join(root, entry), "incomplete or replaced MIT license");
    expect(() => verifyLicenseSources(root)).toThrow(/Liqui Design original MIT license differs/);
  });

  it("compares both real archive license entries and rejects altered packaged Liqui text", async () => {
    const { root, app, archive } = fixture();
    await finished(await asar.createPackage(app, archive));
    expect(verifyPackagedLicenses(archive, root)).toHaveLength(2);
    fs.writeFileSync(path.join(app, "dist/third-party/liqui-design-LICENSE.txt"), "wrong packaged text");
    const changed = path.join(root, "changed.asar"); await finished(await asar.createPackage(app, changed));
    expect(() => verifyPackagedLicenses(changed, root)).toThrow(/Packaged MIT license differs: Liqui Design/);
  });
});
