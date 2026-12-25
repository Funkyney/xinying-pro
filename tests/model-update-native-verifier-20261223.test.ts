import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { assertModelUpdateNativeReport, assertReviewedModelUpdateNativeFixture, modelUpdateEmbeddedDeclarationsSha256,
  modelUpdateNativeChecks, modelUpdateNativeFixturePath, modelUpdateNativePackagedModules, modelUpdateNativeProbeEnvironment,
  reviewedModelUpdateNativeFixtureSha256 } from "../scripts/verify-model-update-native-20261223.mjs";

const repository = path.resolve(import.meta.dirname, ".."), fixture = path.join(repository, modelUpdateNativeFixturePath);
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const report = () => ({ ok: true, kind: "model-update-packaged-native-probe", version: "1.0.13", sourceBaselineVersion: "1.0.14", electronVersion: "synthetic-electron",
  actualPackagedAsarModules: true, sqliteOpenedAndReopened: true, syntheticInputsOnly: true, compatibilityIsNotGenerationVerification: true,
  originalProductionMainStarted: false, productionProfileAccessed: false, credentialModulesLoaded: false, networkRequests: 0, subprocesses: 0, workers: 0,
  uploads: 0, realGenerations: 0, portraitRegistrations: 0, syntheticCreateCalls: 2, syntheticAcceptedCreateCalls: 1, syntheticUnknownCreateCalls: 1,
  syntheticLegacyCreateCalls: 0, syntheticTaskStatusQueries: 1, catalogModelCount: 58, catalogCompatibleCount: 58, originalResultCount: 2,
  dimensionChecks: "pure-metadata-no-image-decode", embeddedDeclarationsSha256: modelUpdateEmbeddedDeclarationsSha256,
  packagedModules: [...modelUpdateNativePackagedModules], checks: [...modelUpdateNativeChecks] });

describe("new model-update native verifier (static/synthetic tests; never candidate execution)", () => {
  it("does not inherit a production profile, key, Node runtime flag or executable search path", () => {
    const temporary = path.resolve(os.tmpdir(), "synthetic-model-update-only");
    expect(modelUpdateNativeProbeEnvironment(temporary, { APPDATA: "PRIVATE", LOCALAPPDATA: "PRIVATE", USERPROFILE: "PRIVATE", HOME: "PRIVATE",
      OPENAI_API_KEY: "PRIVATE", XINYING_DATA_DIR: "PRIVATE", NODE_OPTIONS: "PRIVATE", PATH: "PRIVATE", SystemRoot: "C:/Windows", WINDIR: "C:/Windows" })).toEqual({
      ELECTRON_RUN_AS_NODE: "1", PATH: "", TEMP: temporary, TMP: temporary, TMPDIR: temporary, SystemRoot: "C:/Windows", WINDIR: "C:/Windows" });
    expect(() => modelUpdateNativeProbeEnvironment("relative")).toThrow();
  });
  it("requires independent review of this new fixture rather than an old receipt-diagnostic approval", () => {
    const current = digest(fs.readFileSync(fixture));
    expect(() => assertReviewedModelUpdateNativeFixture(fixture, "")).toThrow("independently reviewed");
    expect(() => assertReviewedModelUpdateNativeFixture(fixture, "b71dfca07ede9f906e2c9810d693e9b0c6c0f93f66f2303e430835806dd735c6")).toThrow("changed");
    expect(assertReviewedModelUpdateNativeFixture(fixture, current)).toBe(current); // Pure byte comparator, not execution.
    if (reviewedModelUpdateNativeFixtureSha256) expect(assertReviewedModelUpdateNativeFixture(fixture)).toBe(current);
    else expect(() => assertReviewedModelUpdateNativeFixture(fixture)).toThrow("independently reviewed");
  });
  it("keeps the old b71 fixture and its pin unchanged", () => {
    expect(digest(fs.readFileSync(path.join(repository, "scripts/fixtures/submission-receipt-diagnostic-20261223.cjs"))))
      .toBe("b71dfca07ede9f906e2c9810d693e9b0c6c0f93f66f2303e430835806dd735c6");
    expect(fs.readFileSync(path.join(repository, "scripts/verify-submission-receipt-diagnostic-20261223.mjs"), "utf8"))
      .toContain('reviewedDiagnosticFixtureSha256 = "b71dfca07ede9f906e2c9810d693e9b0c6c0f93f66f2303e430835806dd735c6"');
  });
  it("embeds exactly the current reviewed declaration objects, not a runtime external data/profile import", () => {
    const source = fs.readFileSync(fixture, "utf8"), encoded = source.match(/const embeddedDeclarationsGzipBase64 = "([A-Za-z0-9+/=]+)";/)?.[1];
    expect(encoded).toBeTruthy();
    const decoded = gunzipSync(Buffer.from(encoded!, "base64"), { maxOutputLength: 2 * 1024 * 1024 });
    expect(digest(decoded)).toBe(modelUpdateEmbeddedDeclarationsSha256);
    expect(source).toContain(`const embeddedDeclarationsSha256 = "${modelUpdateEmbeddedDeclarationsSha256}"`);
    const current = JSON.parse(fs.readFileSync(path.join(repository, "tests/fixtures/official-generation-model-update-20261223.json"), "utf8"));
    const protocol = JSON.parse(fs.readFileSync(path.join(repository, "tests/fixtures/official-generation-protocol-20261223.json"), "utf8"));
    expect(JSON.parse(decoded.toString("utf8"))).toEqual({ schemaVersion: current.schemaVersion, observedAt: current.observedAt, source: current.source,
      models: current.models, catalog: current.catalog, createDocument: current.createDocument, submitDocument: current.submitDocument, taskStatusQuery: protocol.taskStatusQuery });
    expect(source).not.toMatch(/require\(["']\.\.?\//);
    expect(source).not.toContain("tests/fixtures/"); expect(source).not.toContain("official-documents.json");
  });
  it("accepts only the exact guarded synthetic report, including actual packaged-module coverage", () => {
    expect(assertModelUpdateNativeReport(report(), "synthetic-electron")).toEqual(report());
  });
  it.each(["ok", "kind", "version", "sourceBaselineVersion", "electronVersion", "actualPackagedAsarModules", "sqliteOpenedAndReopened", "syntheticInputsOnly",
    "compatibilityIsNotGenerationVerification", "originalProductionMainStarted", "productionProfileAccessed", "credentialModulesLoaded", "networkRequests", "subprocesses", "workers", "uploads",
    "realGenerations", "portraitRegistrations", "syntheticCreateCalls", "syntheticAcceptedCreateCalls", "syntheticUnknownCreateCalls", "syntheticLegacyCreateCalls", "syntheticTaskStatusQueries",
    "catalogModelCount", "catalogCompatibleCount", "originalResultCount", "dimensionChecks", "embeddedDeclarationsSha256", "packagedModules", "checks"])("rejects unsafe or missing field %s", field => {
    const value: any = report(); value[field] = typeof value[field] === "boolean" ? !value[field] : typeof value[field] === "number" ? value[field] + 1 : "unexpected";
    expect(() => assertModelUpdateNativeReport(value, "synthetic-electron")).toThrow();
    delete value[field]; expect(() => assertModelUpdateNativeReport(value, "synthetic-electron")).toThrow();
  });
  it("installs network/process/profile/filesystem and app-entry denials before any application module", () => {
    const source = fs.readFileSync(fixture, "utf8"), firstApplication = source.indexOf('load("main/official-mcp/generation-catalog-source.js")');
    for (const token of ["Module._load =", "global.fetch = denyNetwork", 'require("node:os").homedir', "const validatePath =", 'for (const name of ["linkSync"']) {
      expect(source.indexOf(token)).toBeGreaterThan(0); expect(source.indexOf(token)).toBeLessThan(firstApplication);
    }
    for (const marker of ["No inherited profile", "production profile discovery", "Filesystem access outside candidate/sandbox", "No uploads", "No runtime installation",
      "actual-sqlite-reopen-retains-exact-active-receipt", "syntheticCreateCalls, 2", "syntheticTaskStatusQueries, 1", "No legacy CREATE after an active dispatch"])
      expect(source).toContain(marker);
    expect(source).toContain('["electron", "node:electron", "original-fs", "node:original-fs"]');
    expect(source).toContain("main|ipc-handlers|official-mcp");
  });
  it("normalizes only local extended Windows drive paths, never UNC/devices/siblings/escapes", () => {
    const source = fs.readFileSync(fixture, "utf8"), start = source.indexOf("  const canonicalPath ="), end = source.indexOf("  const denyNetwork =");
    const { inside } = new Function("path", "process", `${source.slice(start, end)}; return { inside };`)(path.win32, { platform: "win32" });
    const candidate = String.raw`C:\selected-candidate`, sandbox = String.raw`C:\isolated-sandbox`;
    expect(inside(String.raw`\\?\C:\selected-candidate\resources\app.asar.unpacked\node_modules\better-sqlite3\package.json`, candidate)).toBe(true);
    expect(inside(String.raw`\\?\c:\ISOLATED-SANDBOX\data\synthetic.sqlite3`, sandbox)).toBe(true);
    for (const value of [String.raw`\\?\GLOBALROOT\Device\HarddiskVolume1\selected-candidate\file`, String.raw`\\?\UNC\server\selected-candidate\file`,
      String.raw`\\server\selected-candidate\file`, String.raw`\\.\C:\selected-candidate\file`, String.raw`\\?\C:\selected-candidate-other\file`,
      String.raw`\\?\C:\selected-candidate\..\private\file`, String.raw`C:\selected-candidate-other\file`]) expect(inside(value, candidate)).toBe(false);
  });
  it("cannot mutate or writable-alias the selected package through file operations", () => {
    const source = fs.readFileSync(fixture, "utf8");
    expect(source).toContain('["linkSync", "link", "symlinkSync", "symlink", "cpSync", "cp"]');
    expect(source).toContain('["link", "symlink", "cp"]');
    expect(source).toContain('validatePath(args[0], true); validatePath(args[1], true)');
    expect(source).toContain('"copyFile"].includes(name)');
    const verifier = fs.readFileSync(path.join(repository, "scripts/verify-model-update-native-20261223.mjs"), "utf8");
    expect(verifier).toContain('await import("./packaging/local-official-model-update-20261223.mjs")');
    expect(verifier).not.toContain('from "./packaging/local-submission-receipt-diagnostic');
    expect(verifier.indexOf("assertReviewedModelUpdateNativeFixture(fixture)")).toBeLessThan(verifier.indexOf('await import("./packaging/local-official-model-update-20261223.mjs")'));
  });
});
