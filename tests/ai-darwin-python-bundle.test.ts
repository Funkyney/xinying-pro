import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { darwinPythonPackagingTarget, readDarwinPythonResourcePlan, stageDarwinPythonResources, verifyDarwinPythonResources, type DarwinPythonResourcePlan } from "../src/main/ai/darwin-python-bundle";

let temporary: string | undefined;
const root = () => temporary ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-darwin-bundle-"));
afterEach(async () => {
  if (temporary) {
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-darwin-bundle-/);
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 70 });
  }
  temporary = undefined;
});

describe("Mac runtime/source resource packaging authority", () => {
  it("allows only supported Mac packaging architectures and always ships both fixed distributions", () => {
    for (const arch of [1, 3, 4]) expect(darwinPythonPackagingTarget("darwin", arch)).toBe("darwin-universal");
    for (const [platform, arch] of [["win32", 1], ["darwin", 0], ["darwin", 2], ["darwin", 999], ["darwin", NaN]] as const) expect(() => darwinPythonPackagingTarget(platform, arch)).toThrow("Unsupported");
  });
  it("rejects authored/serialized plans before creating or verifying any bundle", () => {
    const plan = { targets: ["darwin-arm64", "darwin-x64"], sourceFiles: 222, archiveBytes: 0 } as DarwinPythonResourcePlan;
    expect(() => stageDarwinPythonResources(root(), plan)).toThrow("verified original"); expect(() => verifyDarwinPythonResources(root(), plan)).toThrow("verified original");
    expect(fs.readdirSync(root())).toEqual([]);
  });
  it("missing source originals cannot be replaced with a candidate index or receipt", async () => {
    fs.writeFileSync(path.join(root(), "SOURCE-INDEX.json"), JSON.stringify({ sourceBytesVerified: true }));
    await expect(readDarwinPythonResourcePlan(root())).rejects.toThrow(); expect(fs.readdirSync(root())).toEqual(["SOURCE-INDEX.json"]);
  });
  const downloads = path.resolve(".python-build/downloads"), available = fs.existsSync(path.join(downloads, "darwin-source-downloads.json"));
  it.skipIf(!available)("assembles real original archives plus exact corresponding source/notices, then rejects tampering without repair", async () => {
    const plan = await readDarwinPythonResourcePlan(downloads);
    expect(Object.isFrozen(plan)).toBe(true); expect(Object.isFrozen(plan.targets)).toBe(true); expect(plan.sourceFiles).toBe(222);
    const previous = process.umask(0o077); let bundle: string;
    try { bundle = stageDarwinPythonResources(root(), plan); } finally { process.umask(previous); }
    expect(() => verifyDarwinPythonResources(bundle, plan)).not.toThrow(); expect(stageDarwinPythonResources(root(), plan)).toBe(bundle);
    expect(() => stageDarwinPythonResources(root(), { ...plan })).toThrow("verified original");
    expect(fs.readdirSync(bundle).sort()).toEqual(["NOTICE.txt", "archives", "runtime-recipe.json", "source-delivery"]);
    const extra = path.join(bundle, "unexpected.txt"); fs.writeFileSync(extra, "fixture");
    expect(() => verifyDarwinPythonResources(bundle, plan)).toThrow("extra"); fs.unlinkSync(extra);
    const source = path.join(bundle, "source-delivery/SOURCE-INDEX.json"), original = fs.readFileSync(source);
    fs.chmodSync(source, 0o600); fs.writeFileSync(source, "forged receipt");
    expect(() => verifyDarwinPythonResources(bundle, plan)).toThrow("integrity"); expect(() => stageDarwinPythonResources(root(), plan)).toThrow("integrity");
    expect(fs.readFileSync(source, "utf8")).toBe("forged receipt"); fs.writeFileSync(source, original); fs.chmodSync(source, 0o444);
    const archive = path.join(bundle, "archives/darwin-arm64-20261124.tar.gz"), bytes = fs.readFileSync(archive);
    fs.chmodSync(archive, 0o600); const changed = Buffer.from(bytes); changed[200] ^= 1; fs.writeFileSync(archive, changed);
    expect(() => verifyDarwinPythonResources(bundle, plan)).toThrow("integrity"); fs.writeFileSync(archive, bytes); fs.chmodSync(archive, 0o444);
    const hardlink = path.join(root(), "notice-hardlink"), notice = path.join(bundle, "NOTICE.txt"); fs.linkSync(notice, hardlink);
    expect(() => verifyDarwinPythonResources(bundle, plan)).toThrow("integrity"); fs.unlinkSync(hardlink);
    const alias = path.join(root(), "bundle-alias"); fs.symlinkSync(bundle, alias, process.platform === "win32" ? "junction" : "dir");
    expect(() => verifyDarwinPythonResources(alias, plan)).toThrow("canonical");
    if (process.platform !== "win32") {
      expect(fs.statSync(path.join(bundle, "source-delivery")).mode & 0o777).toBe(0o755);
      expect(fs.statSync(source).mode & 0o777).toBe(0o444);
      fs.chmodSync(source, 0o400); expect(() => verifyDarwinPythonResources(bundle, plan)).toThrow("readable"); fs.chmodSync(source, 0o444);
    }
    verifyDarwinPythonResources(bundle, plan);
  }, 45000);
});

describe("before/after-pack branch into strict Mac resource verification without weakening Windows", () => {
  for (const stage of ["before", "after"]) {
    const load = (platform = "darwin", arch = 4) => {
      const plan = {}, read = vi.fn(async () => plan), verify = vi.fn(), windows = vi.fn(), module = { exports: undefined as unknown };
      const context = { electronPlatformName: platform, arch, appOutDir: path.resolve("fixture-output"), packager: { projectDir: path.resolve("fixture-project"), appInfo: { productFilename: "心影Pro" } } };
      runInNewContext(fs.readFileSync(`scripts/python/${stage}-pack.cjs`, "utf8"), { module, console: { warn: vi.fn() }, require: (name: string) => {
        if (name === "node:path") return path;
        if (name.endsWith("darwin-python-bundle.js")) return { readDarwinPythonResourcePlan: read, verifyDarwinPythonResources: verify, darwinPythonPackagingTarget };
        if (name.endsWith("python-runtime.js")) return { verifyAiPythonBundle: windows, aiPythonPackagingTarget: () => "win32-x64" };
        throw Error("unexpected require");
      } });
      return { context, read, verify, windows, plan, run: () => (module.exports as (context: unknown) => Promise<void>)(context) };
    };
    it(`${stage} verifies the exact actual input/copied Mac resource root`, async () => {
      const fixture = load(); await fixture.run();
      expect(fixture.read).toHaveBeenCalledWith(path.join(fixture.context.packager.projectDir, ".python-build/downloads"));
      expect(fixture.verify).toHaveBeenCalledWith(stage === "before"
        ? path.join(fixture.context.packager.projectDir, "vendor/python-runtime-darwin/darwin-universal")
        : path.join(fixture.context.appOutDir, "心影Pro.app/Contents/Resources/python-runtime-darwin"), fixture.plan);
      expect(fixture.windows).not.toHaveBeenCalled();
    });
    it(`${stage} rejects source failures, bad resources and unsupported Mac arches without fallback`, async () => {
      const missing = load(); missing.read.mockRejectedValue(Error("fixture sources missing")); await expect(missing.run()).rejects.toThrow("sources missing"); expect(missing.verify).not.toHaveBeenCalled();
      const corrupt = load(); corrupt.verify.mockImplementation(() => { throw Error("fixture corrupt resource"); }); await expect(corrupt.run()).rejects.toThrow("corrupt resource"); expect(corrupt.windows).not.toHaveBeenCalled();
      const unsupported = load("darwin", 0); await expect(unsupported.run()).rejects.toThrow("Unsupported"); expect(unsupported.read).not.toHaveBeenCalled();
    });
    it(`${stage} leaves the existing Windows gate in place`, async () => {
      const fixture = load("win32", 1); await fixture.run(); expect(fixture.windows).toHaveBeenCalledOnce(); expect(fixture.read).not.toHaveBeenCalled(); expect(fixture.verify).not.toHaveBeenCalled();
    });
  }
});
