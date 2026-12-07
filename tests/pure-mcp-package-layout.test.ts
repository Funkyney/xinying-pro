import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPackage } from "@electron/asar";
// @ts-expect-error Test-only CommonJS fixture helper, not application code.
import isolation from "../scripts/fixtures/pure-mcp-isolation-paths.cjs";
// @ts-expect-error Local packaging tooling is ESM JavaScript, not app code.
import { assertPreviewBundleLink, copyPureMcpPreviewHost, pureMcpPreviewLayout } from "../scripts/packaging/pure-mcp-preview-layout.mjs";

const roots: string[] = [];
const temporary = () => { const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-preview-startup-layout-")); roots.push(root); return root; };
afterEach(() => {
  for (const root of roots.splice(0)) {
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(root)).toMatch(/^xinying-preview-startup-layout-/);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

async function fixture(platform: "win32" | "darwin", metadata = { version: "1.0.0", xinyingLocalPreview: "pure-mcp-local-v1" }) {
  const repo = temporary(), output = path.join(repo, "test-results/pure-mcp-preview-fixture");
  const directory = path.join(output, platform === "darwin" ? "mac-universal/心影Pro MCP 体验版.app" : "win-unpacked");
  const resources = path.join(directory, platform === "darwin" ? "Contents/Resources" : "resources");
  const executable = path.join(directory, platform === "darwin" ? "Contents/MacOS/心影Pro MCP 体验版" : "心影Pro MCP 体验版.exe");
  fs.mkdirSync(resources, { recursive: true }); fs.mkdirSync(path.dirname(executable), { recursive: true });
  fs.writeFileSync(executable, "inert fixture bytes; never execute");
  fs.writeFileSync(path.join(resources, "excluded-app-data.txt"), "not a native host resource");
  const app = path.join(repo, "source"); fs.mkdirSync(app); fs.writeFileSync(path.join(app, "package.json"), JSON.stringify(metadata));
  await createPackage(app, path.join(resources, "app.asar"));
  return { repo, output, directory, resources, executable };
}

describe("pure MCP preview package isolation on Windows and Mac", () => {
  it("gives Mac CLI/MCP children an isolated HOME matching the redirected Electron appData", () => {
    const root = temporary(), inherited = { HOME: "/real-user-home", APPDATA: "real-app-data", SystemRoot: "C:\\Windows",
      OPENAI_API_KEY: "fixture-do-not-inherit", NODE_OPTIONS: "fixture-do-not-inherit", HTTPS_PROXY: "fixture-do-not-inherit" };
    const before = { ...inherited }, paths = isolation.previewFixturePaths(root, "darwin");
    const env = isolation.previewChildEnvironment(root, inherited, "darwin");
    expect(paths.appData).toBe(path.join(paths.home, "Library/Application Support"));
    expect(paths.dataDir).toBe(path.join(paths.appData, "xinying-pro-pure-mcp-local-preview/data"));
    expect(env.HOME).toBe(paths.home); expect(env.APPDATA).toBe(paths.appData); expect(env.PATH).toBe("/usr/bin:/bin");
    expect(env).not.toHaveProperty("OPENAI_API_KEY"); expect(env).not.toHaveProperty("NODE_OPTIONS"); expect(env).not.toHaveProperty("HTTPS_PROXY");
    expect(inherited).toEqual(before); expect(fs.existsSync(paths.home)).toBe(false);
  });
  it("keeps Windows fixture appData unchanged without inheriting a real HOME or credentials", () => {
    const root = temporary(), inherited = { SystemRoot: "C:\\Windows", HOME: "real-home", USERPROFILE: "real-user", SECRET: "fixture" };
    const paths = isolation.previewFixturePaths(root, "win32"), env = isolation.previewChildEnvironment(root, inherited, "win32");
    expect(paths.appData).toBe(path.join(root, "app-data")); expect(env.APPDATA).toBe(paths.appData);
    expect(env.PATH).toBe(path.join(inherited.SystemRoot, "System32"));
    expect(env).not.toHaveProperty("HOME"); expect(env).not.toHaveProperty("USERPROFILE"); expect(env).not.toHaveProperty("SECRET");
  });
  it("does not prepare an isolated HOME for unsupported hosts or arbitrary directories", () => {
    expect(() => isolation.previewFixturePaths(temporary(), "linux")).toThrow();
    expect(() => isolation.previewFixturePaths("relative", "darwin")).toThrow();
    expect(() => isolation.previewFixturePaths(path.join(temporary(), "other"), "darwin")).toThrow();
  });
  it.each(["win32", "darwin"] as const)("resolves the embedded %s preview identity without starting it", async platform => {
    const source = await fixture(platform), value = pureMcpPreviewLayout(source.directory, source.repo, platform);
    expect(value).toMatchObject({ directory: source.directory, resources: source.resources, executable: source.executable,
      outputRoot: source.output, platform, localPreview: true });
  });
  it.each(["win32", "darwin"] as const)("does not accept a stable, unknown or different-version %s build", async platform => {
    for (const metadata of [{ version: "1.0.0", xinyingLocalPreview: "" }, { version: "1.0.0", xinyingLocalPreview: "other" },
      { version: "1.0.1", xinyingLocalPreview: "pure-mcp-local-v1" }]) {
      const source = await fixture(platform, metadata);
      expect(() => pureMcpPreviewLayout(source.directory, source.repo, platform)).toThrow();
    }
  });
  it("does not permit a package from another checkout or a release directory", async () => {
    const source = await fixture("win32");
    expect(() => pureMcpPreviewLayout(source.directory, temporary(), "win32")).toThrow();
    // The ASAR reader can retain a Windows directory handle. A new inert copy
    // exercises the forbidden location without renaming an open archive.
    const outside = path.join(source.repo, "release"); fs.cpSync(source.output, outside, { recursive: true });
    expect(() => pureMcpPreviewLayout(path.join(outside, "win-unpacked"), source.repo, "win32")).toThrow();
  });
  it("does not guess an unsupported platform or Mac bundle name", async () => {
    const source = await fixture("darwin");
    expect(() => pureMcpPreviewLayout(source.directory, source.repo, "linux")).toThrow();
    const other = path.join(path.dirname(source.directory), "心影Pro.app"); fs.cpSync(source.directory, other, { recursive: true });
    expect(() => pureMcpPreviewLayout(other, source.repo, "darwin")).toThrow();
  });
  it.each(["win32", "darwin"] as const)("copies the %s native host but not the original app resources", async platform => {
    const source = await fixture(platform), layout = pureMcpPreviewLayout(source.directory, source.repo, platform);
    const nativeFile = platform === "darwin" ? "Contents/Frameworks/Fake.framework/native" : "locales/fixture.pak";
    fs.mkdirSync(path.dirname(path.join(source.directory, nativeFile)), { recursive: true });
    fs.writeFileSync(path.join(source.directory, nativeFile), "native dependency fixture");
    const isolated = temporary(), copied = copyPureMcpPreviewHost(layout, isolated);
    expect(fs.readFileSync(copied.executable, "utf8")).toBe(fs.readFileSync(source.executable, "utf8"));
    expect(fs.existsSync(copied.fixtureApp)).toBe(false);
    const copiedResources = path.dirname(copied.fixtureApp);
    expect(fs.existsSync(path.join(copiedResources, "app.asar"))).toBe(false);
    expect(fs.existsSync(path.join(copiedResources, "excluded-app-data.txt"))).toBe(false);
    const bundle = platform === "darwin" ? path.join(isolated, "host", path.basename(source.directory)) : path.join(isolated, "host");
    expect(fs.readFileSync(path.join(bundle, nativeFile), "utf8")).toBe("native dependency fixture");
    expect(() => copyPureMcpPreviewHost(layout, isolated)).toThrow(/existing fixture host/);
  });
  it("keeps internal relative framework links but refuses escaping and absolute links", () => {
    const root = path.join(temporary(), "Fixture.app"), link = path.join(root, "Contents/Frameworks/Fake.framework/Versions/Current");
    const target = path.join(path.dirname(link), "A");
    expect(() => assertPreviewBundleLink(root, link, "A", target)).not.toThrow();
    expect(() => assertPreviewBundleLink(root, link, target, target)).toThrow(/Absolute/);
    expect(() => assertPreviewBundleLink(root, link, "../../../../../../outside", target)).toThrow(/escapes/);
    expect(() => assertPreviewBundleLink(root, link, "A", path.join(root + "-other", "private"))).toThrow(/resolves outside/);
  });
});
