import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, type TestContext } from "vitest";

const require = createRequire(import.meta.url);
const hookSource = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/dsh-mobile/after-pack.cjs"), "utf8");
const temporaryParent = fs.realpathSync(os.tmpdir()), roots: string[] = [];
const dependencies = ["@deepseek-ai/cordis", "@deepseek-ai/dsh-llm", "ws", "qrcode", "selfsigned"];

function fixture(platform: "win32" | "darwin" = "darwin") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(temporaryParent, "xinying-mobile-portable-package-"))); roots.push(root);
  const source = path.join(root, "vendor/dsh-mobile"), output = path.join(root, "output");
  const resources = platform === "darwin" ? path.join(output, "心影Pro.app/Contents/Resources") : path.join(output, "resources");
  fs.mkdirSync(resources, { recursive: true });
  fs.mkdirSync(path.join(source, "node_modules/.bin"), { recursive: true });
  fs.writeFileSync(path.join(source, "package.json"), JSON.stringify({ name: "synthetic-mobile-only", version: "0.0.0" }));
  for (const name of dependencies) {
    const directory = path.join(source, "node_modules", name); fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name, version: "0.0.0" }));
  }
  const executable = path.join(source, "node_modules/qrcode/bin/qrcode");
  fs.mkdirSync(path.dirname(executable)); fs.writeFileSync(executable, "synthetic CLI: never executed");
  const module = { exports: undefined as unknown };
  // Evaluate the actual hook against a new synthetic project root. Never read,
  // modify or copy the real vendor tree or any existing application/profile.
  runInNewContext(hookSource, { module, require, __dirname: path.join(root, "scripts/dsh-mobile") });
  const target = path.join(resources, "dsh-mobile");
  const run = () => (module.exports as (context: unknown) => Promise<void>)({ electronPlatformName: platform, appOutDir: output,
    packager: { appInfo: { productFilename: "心影Pro" } } });
  return { root, source, output, resources, target, executable, link: path.join(source, "node_modules/.bin/qrcode"), run };
}

function symlinkOrSkip(context: TestContext, target: string, file: string) {
  try { fs.symlinkSync(target, file, "file"); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform === "win32" && ["EPERM", "EACCES", "ENOTSUP", "UNKNOWN"].includes(code ?? "")) {
      context.skip("Windows file-symlink privilege unavailable; this case is mandatory on macOS CI");
    }
    throw error;
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    expect(path.dirname(root)).toBe(temporaryParent);
    expect(path.basename(root)).toMatch(/^xinying-mobile-portable-package-[A-Za-z0-9]+$/);
    expect(fs.lstatSync(root).isSymbolicLink()).toBe(false); expect(fs.realpathSync(root)).toBe(root);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("portable mobile runtime packaging without build-host symlink leakage", () => {
  it.each(["darwin", "win32"] as const)("keeps runtime files and required dependencies in the actual %s resources layout", async platform => {
    const f = fixture(platform); await f.run();
    expect(fs.readFileSync(path.join(f.target, "node_modules/qrcode/bin/qrcode"), "utf8")).toBe("synthetic CLI: never executed");
    for (const name of dependencies) expect(fs.existsSync(path.join(f.target, "node_modules", name, "package.json"))).toBe(true);
    expect(fs.existsSync(f.executable)).toBe(true);
  });

  it("preserves an npm-style relative internal symlink after relocation", async context => {
    const f = fixture(), relative = path.join("..", "qrcode/bin/qrcode");
    symlinkOrSkip(context, relative, f.link); await f.run();
    const copied = path.join(f.target, "node_modules/.bin/qrcode");
    expect(fs.lstatSync(copied).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(copied)).toBe(relative); expect(path.isAbsolute(fs.readlinkSync(copied))).toBe(false);
    expect(fs.realpathSync(copied)).toBe(fs.realpathSync(path.join(f.target, "node_modules/qrcode/bin/qrcode")));
    expect(fs.readFileSync(copied, "utf8")).toBe("synthetic CLI: never executed");
    expect(fs.readlinkSync(f.link)).toBe(relative);
  });

  it.each(["relative-escape", "absolute-internal", "dangling"] as const)("rejects %s links before changing an existing build target", async (kind, context) => {
    const f = fixture(); fs.mkdirSync(f.target); fs.writeFileSync(path.join(f.target, "keep.txt"), "existing build remains intact");
    const outside = path.join(f.root, "outside.txt"); fs.writeFileSync(outside, "must never be copied");
    const target = kind === "relative-escape" ? path.relative(path.dirname(f.link), outside)
      : kind === "absolute-internal" ? f.executable : "missing-cli";
    symlinkOrSkip(context, target, f.link);
    await expect(f.run()).rejects.toThrow(/symlink (?:escapes|is not portable|is dangling)/);
    expect(fs.readFileSync(path.join(f.target, "keep.txt"), "utf8")).toBe("existing build remains intact");
    expect(fs.readFileSync(outside, "utf8")).toBe("must never be copied");
  });
});
