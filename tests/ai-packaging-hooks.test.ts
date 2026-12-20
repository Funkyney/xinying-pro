import fs from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
describe("composed packaging integrity gates", () => {
  for (const stage of ["before", "after"]) {
    const file = "scripts/packaging/" + stage + "-pack.cjs";
    const media = "../media/" + stage + "-pack.cjs", python = "../python/" + stage + "-pack.cjs", engine = "../ai-engine/" + stage + "-pack.cjs", mobile = "../dsh-mobile/" + stage + "-pack.cjs";
    const security = "../qa/release-video-authorization-legacy-security-guard-20261220.mjs";
    const load = (fail?: string) => {
      const calls: string[] = [], context = { fixture: true }, module = { exports: undefined as unknown };
      const hook = (name: string) => async (received: unknown) => {
        expect(received).toBe(context); calls.push(name);
        if (name === fail) throw new Error("fixture integrity failure");
      };
      runInNewContext(fs.readFileSync(file, "utf8"), { module, require: (name: string) => name === security
        ? { guardBeforePack: hook(security), guardAfterPack: hook(security) } : hook(name) });
      return { calls, run: () => (module.exports as (context: unknown) => Promise<void>)(context) };
    };
    it(stage + " preserves media, Python, AI engine and mobile gates, in order", async () => {
      const fixture = load(); await fixture.run(); expect(fixture.calls).toEqual(stage === "before" ? [security, media, python, engine, mobile] : [media, python, engine, mobile, security]);
    });
    it(stage + " fails closed on either gate, without swallowing integrity failures", async () => {
      const prefix = stage === "before" ? [security] : [];
      const first = load(media); await expect(first.run()).rejects.toThrow("integrity"); expect(first.calls).toEqual([...prefix, media]);
      const second = load(python); await expect(second.run()).rejects.toThrow("integrity"); expect(second.calls).toEqual([...prefix, media, python]);
      const third = load(engine); await expect(third.run()).rejects.toThrow("integrity"); expect(third.calls).toEqual([...prefix, media, python, engine]);
      const fourth = load(mobile); await expect(fourth.run()).rejects.toThrow("integrity"); expect(fourth.calls).toEqual([...prefix, media, python, engine, mobile]);
      const guard = load(security); await expect(guard.run()).rejects.toThrow("integrity");
      expect(guard.calls).toEqual(stage === "before" ? [security] : [media, python, engine, mobile, security]);
    });
  }
  it("ships Python outside ASAR without replacing existing media, Codex engine or Skill resources", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    expect(pkg.build.win.extraResources).toContainEqual({ from: "vendor/python-runtime/win32-x64", to: "python-runtime/win32-x64" });
    // Keep the upstream-signed CPython files byte-for-byte; do not disable
    // signing of the main app or installer in order to preserve their hashes.
    expect(pkg.build.win.signExts).toEqual(["!python.exe", "!pythonw.exe"]);
    expect(pkg.build.win.signExecutable).not.toBe(false);
    expect(pkg.build.win.extraResources).toContainEqual({ from: "vendor/media-tools/win32-x64", to: "media-tools/win32-x64" });
    expect(pkg.build.mac.extraResources).toContainEqual({ from: "vendor/media-tools/darwin-universal", to: "media-tools/darwin-universal" });
    expect(pkg.build.mac.extraResources).toContainEqual({ from: "vendor/python-runtime-darwin/darwin-universal", to: "python-runtime-darwin" });
    expect(pkg.build.mac.hardenedRuntime).toBe(true);
    expect(pkg.build.mac.extraResources).toContainEqual({ from: "vendor/ai-engine/darwin-universal", to: "ai-engine" });
    expect(pkg.build.mac.files).toContain("!node_modules/@openai/codex-darwin-{x64,arm64}{,/**/*}");
    expect(pkg.build.extraResources.some((value: any) => value.to === "codex-skills")).toBe(true);
    expect(pkg.build.asarUnpack).toContain("node_modules/@openai/codex*/**/*");
  });
  it("builds and verifies fixed Mac sources/resources before packaging, without enabling publication or changing signing", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const command = pkg.scripts["pack:mac"];
    expect(command.indexOf("prepare:ai-engine-mac")).toBeLessThan(command.indexOf("electron-builder"));
    expect(command.indexOf("build:python-darwin-sources")).toBeLessThan(command.indexOf("build:python-darwin-bundle"));
    expect(command.indexOf("verify:python-darwin-bundle")).toBeLessThan(command.indexOf("electron-builder"));
    expect(command).not.toMatch(/publish always|identity=null|disable.*sign/i);
    const workflow = fs.readFileSync(".github/workflows/release.yml", "utf8");
    const mac = workflow.slice(workflow.indexOf("  macos:"), workflow.indexOf("  release:"));
    expect(mac).toContain("npm run build:python-darwin-sources"); expect(mac).toContain("npm run verify:python-darwin-bundle");
    expect(mac).toContain("npm run prepare:ai-engine-mac");
  });
  it("keeps the explicit production allowlist when Mac platform options override common files", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    // A negative-only platform files list causes electron-builder to insert
    // **/*, accidentally shipping source trees, build caches and vendor twice.
    const positive = (patterns: string[]) => patterns.filter(pattern => !pattern.startsWith("!"));
    expect(positive(pkg.build.mac.files)).toEqual(positive(pkg.build.files));
    expect(positive(pkg.build.mac.files)).toEqual(["dist/**/*", "dist-electron/**/*", "config/**/*", "package.json"]);
    const probe = fs.readFileSync("scripts/macos/probe-packaged.cjs", "utf8");
    expect(probe).toContain("Unexpected development payload in production ASAR");
    expect(probe).toContain("fs.readdirSync(archive)");
  });
});
