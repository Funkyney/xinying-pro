import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AI_PYTHON_RECIPE, aiPythonBundleFiles, aiPythonBundleTarget, aiPythonPackagingTarget, resolveAiPythonRuntime, verifyAiPythonBundle } from "../src/main/ai/python-runtime";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiWorkspaceScripts } from "../src/main/ai/workspace-scripts";
import { randomUUID } from "node:crypto";

let temporary: string | undefined;
const vendor = path.resolve("vendor/python-runtime"), available = fs.existsSync(path.join(vendor, "win32-x64"));
afterEach(async () => {
  if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-python-test-")) {
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
  temporary = undefined;
});
function setup(copy = false) {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-python-test-"));
  const resourcesPath = path.join(temporary, "独立应用", "resources"), root = path.join(resourcesPath, "python-runtime");
  fs.mkdirSync(root, { recursive: true });
  const base = path.join(root, "win32-x64");
  if (copy) fs.cpSync(path.join(vendor, "win32-x64"), base, { recursive: true, errorOnExist: true });
  const fallback = path.join(temporary, "path-python"); fs.mkdirSync(fallback);
  fs.writeFileSync(path.join(fallback, "python.exe"), "never executed");
  return { root, base, resourcesPath, fallback, options: { packaged: true, platform: "win32" as const, arch: "x64", resourcesPath, pathValue: fallback } };
}
describe("app-owned Python runtime provenance and fail-closed resolution", () => {
  it("pins upstream Windows distribution and every file, including the stdlib, DLLs, isolation file and licenses", () => {
    const source = AI_PYTHON_RECIPE.targets["win32-x64"];
    expect(source.archiveSha256).toBe("90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159");
    expect(source.url).toBe("https://www.python.org/ftp/python/3.14.10/python-3.14.10-embed-amd64.zip");
    expect(aiPythonBundleFiles("win32-x64")).toEqual(expect.arrayContaining(["python.exe", "python314.zip", "python314._pth", "python314.dll", "LICENSE.txt"]));
    for (const file of Object.values(source.files)) { expect(file.sha256).toMatch(/^[a-f0-9]{64}$/); expect(file.bytes).toBeGreaterThan(0); }
  });
  it("rejects unsupported runtime and packaging targets rather than selecting the wrong platform", () => {
    expect(aiPythonBundleTarget("win32", "x64")).toBe("win32-x64"); expect(aiPythonPackagingTarget("win32", 1)).toBe("win32-x64");
    for (const pair of [["win32", "arm64"], ["darwin", "x64"], ["linux", "x64"]] as const) expect(() => aiPythonBundleTarget(...pair)).toThrow("尚未提供");
    expect(() => aiPythonPackagingTarget("win32", 3)).toThrow("尚未提供");
    expect(() => aiPythonBundleFiles("../win32-x64")).toThrow("尚未提供");
  });
  it("never falls back to a usable PATH when packaged resources are missing or unsupported", () => {
    const f = setup(); expect(() => resolveAiPythonRuntime(f.options)).toThrow("未扫描外部应用");
    expect(() => resolveAiPythonRuntime({ ...f.options, arch: "arm64" })).toThrow("自管 Python");
  });
  it("only allows explicit development PATH compatibility and excludes relative paths and WindowsApps aliases", () => {
    const f = setup();
    const options = { ...f.options, packaged: false, developmentRoot: f.root };
    expect(resolveAiPythonRuntime(options)).toMatchObject({ source: "development-path", version: null, executable: fs.realpathSync(path.join(f.fallback, "python.exe")) });
    expect(() => resolveAiPythonRuntime({ ...options, pathValue: "" })).toThrow("build:python");
    const alias = path.join(temporary!, "WindowsApps"); fs.mkdirSync(alias); fs.writeFileSync(path.join(alias, "python.exe"), "never");
    expect(() => resolveAiPythonRuntime({ ...options, pathValue: ["relative", alias].join(path.delimiter) })).toThrow("WindowsApps");
  });
  it("a corrupt managed development bundle never falls back to PATH", () => {
    const f = setup(); fs.mkdirSync(f.base);
    expect(() => resolveAiPythonRuntime({ ...f.options, packaged: false, developmentRoot: f.root })).toThrow("自管 Python");
  });
  it.skipIf(!available)("verifies real upstream bytes after relocation; a manifest cannot self-certify a modified interpreter", () => {
    const f = setup(true); expect(verifyAiPythonBundle(f.root, "win32-x64").version).toBe(AI_PYTHON_RECIPE.version);
    expect(resolveAiPythonRuntime(f.options)).toEqual({ executable: path.join(f.base, "python.exe"), source: "bundled", version: AI_PYTHON_RECIPE.version });
    const executable = path.join(f.base, "python.exe"); const bytes = fs.readFileSync(executable); bytes[100] ^= 1; fs.writeFileSync(executable, bytes);
    expect(() => verifyAiPythonBundle(f.root, "win32-x64")).toThrow("完整性");
    expect(() => resolveAiPythonRuntime(f.options)).toThrow("未扫描外部应用");
  });
  it.skipIf(!available).each(["python314.zip", "python314._pth", "python314.dll", "LICENSE.txt"])("rejects modified %s, not only a modified executable", name => {
    const f = setup(true), file = path.join(f.base, name), bytes = fs.readFileSync(file); bytes[0] ^= 1; fs.writeFileSync(file, bytes);
    expect(() => verifyAiPythonBundle(f.root, "win32-x64")).toThrow("完整性");
  });
  it.skipIf(!available)("rejects extra site packages, forged manifests and changed notices without executing anything", () => {
    const f = setup(true); const extra = path.join(f.base, "sitecustomize.py"); fs.writeFileSync(extra, "raise Exception('NEVER')");
    expect(() => verifyAiPythonBundle(f.root, "win32-x64")).toThrow("未列入"); fs.unlinkSync(extra);
    const file = path.join(f.base, "manifest.json"), manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...manifest, version: "3.10.0" })); expect(() => verifyAiPythonBundle(f.root, "win32-x64")).toThrow("清单");
    fs.writeFileSync(file, JSON.stringify(manifest)); fs.writeFileSync(path.join(f.base, "NOTICE.txt"), "not the required license/provenance notice");
    expect(() => verifyAiPythonBundle(f.root, "win32-x64")).toThrow("许可");
  });
  it.skipIf(!available)("rechecks the entire managed runtime after native approval, before creating execution copies", async () => {
    const f = setup(true); const project = path.join(temporary!, "project"); fs.mkdirSync(project);
    const file = path.join(project, "fixture.py"); fs.writeFileSync(file, "raise Exception('NEVER')");
    const db = new XinyingDatabase(path.join(temporary!, "fixture.sqlite3"));
    const store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text });
    const workspace = new AiWorkspaceService(store, db, undefined, undefined,
      new AiWorkspaceScripts(db, () => [], process.execPath, () => resolveAiPythonRuntime(f.options).executable));
    const id = store.create().conversation.id; workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    workspace.setScriptConfirmation(async () => { const zip = path.join(f.base, "python314.zip"), data = fs.readFileSync(zip); data[20] ^= 1; fs.writeFileSync(zip, data); return true; });
    try {
      const result = await workspace.runScript(id, { requestId: randomUUID(), path: file, expectedVersion: workspace.read(id, file).version!, args: [], timeoutMs: 5000 });
      expect(result.status).toBe("failed"); expect(result.startedAt).toBeNull(); expect(result.message).toContain("自管 Python");
      expect(fs.existsSync(path.join(temporary!, "ai-script-runs"))).toBe(false);
    } finally { await workspace.drainPending(); db.close(); }
  });
});
