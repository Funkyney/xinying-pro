import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertBuildProof, assertNewNormalOutput, assertNormalMetadata, assertNormalPackageEntries, frozenInputsUnchanged, selectNormalBuildVariant, sourceRoot, verifyNormalConfiguration } from "../scripts/packaging/build-models-covers-replacement.mjs";

const require = createRequire(import.meta.url), base = require("../package.json"), config = require("../scripts/packaging/local-models-covers-replacement.cjs");
const script = fs.readFileSync(path.join(sourceRoot, "scripts/packaging/build-models-covers-replacement.mjs"), "utf8");
const configSource = fs.readFileSync(path.join(sourceRoot, "scripts/packaging/local-models-covers-replacement.cjs"), "utf8");
const temporary: string[] = [];
const temporaryRoot = () => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-models-covers-normal-package-test-")));
  temporary.push(directory); return directory;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporary.splice(0)) {
    expect(path.basename(directory)).toMatch(/^xinying-models-covers-normal-package-test-/); expect(fs.realpathSync(directory)).toBe(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const proofFixture = (change: Record<string, unknown> = {}) => {
  const inputs = [{ path: "src/a.ts", sha256: "a".repeat(64) }, { path: "dist/a.js", sha256: "b".repeat(64) }];
  const report = { schemaVersion: 1, kind: "normal-models-covers-local-build", ...verifyNormalConfiguration(), exitCode: 0, sourceInputsUnchanged: true,
    profileReadOrCopied: false, executableLaunched: false, installed: false, published: false, realGenerations: 0, uploads: 0,
    inputsBefore: inputs, inputsAfter: structuredClone(inputs), ...change };
  const reportBytes = Buffer.from(JSON.stringify(report));
  return { proof: { schemaVersion: 1, kind: "normal-models-covers-build-proof", output: config.directories.output, reportPath: "artifacts/models-covers-normal-build-ABC123/build-report.json", reportSha256: hash(reportBytes) }, report, reportBytes, currentInputs: structuredClone(inputs) };
};

describe("normal-profile models/covers replacement candidate identity", () => {
  it("preserves normal identity/main/resources/hooks and never inherits an acceptance bootstrap", () => {
    expect(verifyNormalConfiguration()).toMatchObject({ sourceRoot: path.resolve(import.meta.dirname, ".."), output: "test-results/local-models-covers-replacement-20261214", appId: base.build.appId, productName: base.build.productName,
      version: base.version, main: base.main, normalUserDataProfile: true, previewBootstrap: false, installed: false, published: false });
    expect(config.extraMetadata).toEqual({ ...(base.build.extraMetadata ?? {}), main: base.main }); expect(config.extraMetadata).not.toHaveProperty("version");
    for (const key of ["files", "mac", "asar", "asarUnpack", "extraResources", "beforePack", "afterPack", "nsis"]) expect(config[key]).toEqual(base.build[key]);
    expect(config.win).toEqual({ ...base.build.win, signExecutable: false }); expect(config.npmRebuild).toBe(false);
    expect(config.electronDist).toBe(path.join(sourceRoot, "node_modules/electron/dist")); expect(config.publish).toBeNull();
    expect(config.files).not.toContain("scripts/**/*"); expect(configSource).not.toMatch(/require\(["'].+local-models-covers(?:-r2)?\.cjs/);
  });

  it("requires an explicit adaptation flag, keeps production identity/resources and uses a new non-overwriting output", () => {
    const next = require("../scripts/packaging/local-models-adaptation-replacement.cjs");
    expect(selectNormalBuildVariant([])).toEqual({ name: "models-covers", configPath: "scripts/packaging/local-models-covers-replacement.cjs", output: config.directories.output });
    expect(selectNormalBuildVariant(["--models-adaptation"])).toEqual({ name: "models-adaptation", configPath: "scripts/packaging/local-models-adaptation-replacement.cjs", output: "test-results/local-models-adaptation-replacement-20261214" });
    expect(() => selectNormalBuildVariant(["--models-adaptation", "--models-adaptation"])).toThrow(/at most once/);
    for (const key of Object.keys(config).filter(key => key !== "directories")) expect(next[key]).toEqual(config[key]);
    expect(next.directories).toEqual({ ...config.directories, output: "test-results/local-models-adaptation-replacement-20261214" });
    expect(next.extraMetadata.main).toBe(base.main); expect(assertNormalMetadata({ ...base, ...next.extraMetadata })).toBe(true);
    expect(next.extraMetadata).not.toHaveProperty("xinyingModelsCoversRevision");
    expect(script).toContain('"authorized-model-adaptation-business-transition"');
  });

  it("rejects acceptance/synthetic metadata regardless of false-looking values and rejects changed normal identity", () => {
    expect(assertNormalMetadata({ ...base, ...config.extraMetadata })).toBe(true);
    for (const key of ["xinyingLocalPreview", "xinyingModelsCoversValidation", "xinyingModelsCoversRevision", "synthetic", "Fixture", "validation"]) {
      expect(() => assertNormalMetadata({ ...base, ...config.extraMetadata, [key]: false })).toThrow(/metadata/);
    }
    for (const changed of [{ main: "scripts/packaging/models-covers-bootstrap.cjs" }, { version: "99.0.0" }, { name: "other-app" }]) expect(() => assertNormalMetadata({ ...base, ...config.extraMetadata, ...changed })).toThrow();
  });

  it("cannot import business audit exemptions or install/launch the candidate through a build command", () => {
    expect(script).toContain("sourceAudits = featureSourceAudit()"); expect(script).not.toMatch(/auditBusinessSources\(/);
    expect(script).toContain('"--offline"'); expect(script).toContain('"--dir"'); expect(script).toContain('"--publish", "never"');
    expect(script).toContain('env.ELECTRON_BUILDER_OFFLINE = "true"');
    expect(script).not.toMatch(/rmSync|unlinkSync|renameSync|copyFile|Copy-Item|Move-Item|Start-Process|git\s+push|\.submit\(|\.authorize\(/);
    expect(script).not.toMatch(/app\.getPath|os\.homedir|process\.env\.(?:APPDATA|USERPROFILE|HOME)/);
    expect(script).toContain('if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))');
    expect(script).toContain('report.inputsAfter = captureSourceInputs()'); expect(script).toContain('frozenInputsUnchanged(plan.sourceInputs, report.inputsAfter)');
    expect(script).toContain('runtimeFiles: files.filter(file => file.path !== `${identity.productName}.exe` && file.path !== "resources/app.asar")');
  });
});

describe("normal output and archive safety", () => {
  it.each(["file", "directory"])("refuses an existing normal candidate %s without changing its contents", kind => {
    const root = temporaryRoot(); fs.mkdirSync(path.join(root, "test-results")); const target = path.join(root, config.directories.output);
    if (kind === "file") fs.writeFileSync(target, "preserved"); else { fs.mkdirSync(target); fs.writeFileSync(path.join(target, "keep.txt"), "preserved"); }
    expect(() => assertNewNormalOutput(root)).toThrow(/already exists/);
    expect(fs.readFileSync(kind === "file" ? target : path.join(target, "keep.txt"), "utf8")).toBe("preserved");
  });

  it("rejects linked output parents and does not create a fresh output on preflight", () => {
    const root = temporaryRoot(), unrelated = path.join(root, "unrelated"); fs.mkdirSync(unrelated); fs.symlinkSync(unrelated, path.join(root, "test-results"), process.platform === "win32" ? "junction" : "dir");
    expect(() => assertNewNormalOutput(root)).toThrow(/ordinary/); expect(fs.readdirSync(unrelated)).toEqual([]);
    const fresh = temporaryRoot(); expect(assertNewNormalOutput(fresh)).toBe(path.join(fresh, config.directories.output)); expect(fs.readdirSync(fresh)).toEqual([]);
  });

  it("accepts only the current normal root inventory, never scripts, fixture data or profile paths", () => {
    const good = [base.main, "package.json", "/dist/", "dist/index.html", "node_modules/pkg/index.js", "config/selectors.json"];
    expect(assertNormalPackageEntries(good).has(base.main)).toBe(true);
    for (const name of ["scripts/packaging/models-covers-bootstrap.cjs", "scripts/packaging/ui-liquid-bootstrap.cjs", "scripts/models-cover-ui-fixture.cjs", "artifacts/synthetic.json", "tests/a.ts", "test-results/foo", "prototypes/a.html", "node_modules/pkg/AUTH.JSON", "native-acceptance-ABC/data", "models-covers-validation-profile-20261214/a", "config/../auth.json", "unknown.json"]) expect(() => assertNormalPackageEntries([...good, name])).toThrow();
    expect(() => assertNormalPackageEntries(["package.json"])).toThrow(); expect(() => assertNormalPackageEntries([base.main])).toThrow();
  });
});

describe("normal source/build freshness proof", () => {
  it("binds an exact successful normal build report to unchanged current source/compiled inventory", () => {
    const fixture = proofFixture(); expect(assertBuildProof(fixture)).toBe(true);
    const before = structuredClone(fixture.currentInputs);
    expect(frozenInputsUnchanged(before, fixture.currentInputs)).toBe(true);
    expect(frozenInputsUnchanged(before, [...fixture.currentInputs, { path: "dist/new.js", sha256: "c".repeat(64) }])).toBe(false);
  });

  it("rejects failed, preview, launched, copied-profile, changed-version and inconsistent inventories", () => {
    for (const changed of [{ exitCode: 1 }, { sourceInputsUnchanged: false }, { normalUserDataProfile: false }, { previewBootstrap: true },
      { version: "other" }, { appId: "other" }, { sourceRoot: "outside" }, { profileReadOrCopied: true }, { executableLaunched: true }, { installed: true }, { published: true },
      { realGenerations: 1 }, { uploads: 1 }, { inputsAfter: [] }]) expect(() => assertBuildProof(proofFixture(changed))).toThrow();
  });

  it("rejects changed report bytes, out-of-root evidence paths, source drift and a mismatched report object", () => {
    for (const reportPath of ["../other/build-report.json", "artifacts/other/build-report.json", "C:/profile/build-report.json", "artifacts/models-covers-normal-build-ABC123/../other.json"]) {
      const fixture = proofFixture(); fixture.proof.reportPath = reportPath; expect(() => assertBuildProof(fixture)).toThrow(/evidence root/);
    }
    let fixture = proofFixture(); fixture.reportBytes = Buffer.from("{}"); expect(() => assertBuildProof(fixture)).toThrow(/hash changed/);
    fixture = proofFixture(); fixture.report = { ...fixture.report, installed: true }; expect(() => assertBuildProof(fixture)).toThrow(/hashed bytes/);
    fixture = proofFixture(); fixture.currentInputs[0].sha256 = "changed"; expect(() => assertBuildProof(fixture)).toThrow(/stale/);
    fixture = proofFixture(); fixture.currentInputs.push({ path: "dist/new.js", sha256: "c".repeat(64) }); expect(() => assertBuildProof(fixture)).toThrow(/stale/);
  });
});
