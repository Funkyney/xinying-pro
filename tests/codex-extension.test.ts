import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodexExtensionManager } from "../src/main/codex-extension";

const temporaryRoots: string[] = [];

async function snapshot(root: string): Promise<unknown[]> {
  if (!fs.existsSync(root)) return [];
  const entries: unknown[] = [];
  async function visit(directory: string): Promise<void> {
    for (const name of (await fs.promises.readdir(directory)).sort()) {
      const target = path.join(directory, name);
      const stat = await fs.promises.lstat(target);
      entries.push([path.relative(root, target), stat.isDirectory() ? "directory" : (await fs.promises.readFile(target)).toString("hex"), stat.mtimeMs]);
      if (stat.isDirectory()) await visit(target);
    }
  }
  await visit(root);
  return entries;
}

async function fixture(version = "0.5.12", platform: NodeJS.Platform = "win32") {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "xinying-codex-extension-"));
  temporaryRoots.push(root);
  const source = path.join(root, "bundled", "xinying-pro-generate");
  const codexHome = path.join(root, "codex-home");
  await fs.promises.mkdir(path.join(source, "agents"), { recursive: true });
  await fs.promises.writeFile(path.join(source, "SKILL.md"), "---\nname: xinying-pro-generate\ndescription: test fixture\n---\n", "utf8");
  await fs.promises.writeFile(path.join(source, "agents", "openai.yaml"), "interface: {}\n", "utf8");
  const manager = new CodexExtensionManager({
    appVersion: version,
    appExecutable: platform === "win32" ? "C:\\Program Files\\心影Pro\\心影Pro.exe" : "/Applications/心影Pro.app/Contents/MacOS/心影Pro",
    cliEntry: platform === "win32" ? "C:\\Program Files\\心影Pro\\resources\\app.asar\\dist-electron\\cli\\index.js" : "/Applications/心影Pro.app/Contents/Resources/app.asar/dist-electron/cli/index.js",
    mcpEntry: platform === "win32" ? "C:\\Program Files\\心影Pro\\resources\\app.asar\\dist-electron\\mcp\\server.mjs" : "/Applications/心影Pro.app/Contents/Resources/app.asar/dist-electron/mcp/server.mjs",
    bundledSkillPath: source,
    codexHome,
    platform,
  });
  return { root, source, codexHome, manager };
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => fs.promises.rm(root, { recursive: true, force: true })));
});

describe("CodexExtensionManager", () => {
  it("disables all external integration operations in an isolated preview before filesystem access", async () => {
    const initial = await fixture();
    const manager = new CodexExtensionManager({ ...initial.manager.runtime, externalChangesDisabled: true });
    const read = vi.spyOn(fs.promises, "readFile"), access = vi.spyOn(fs.promises, "access"), mkdir = vi.spyOn(fs.promises, "mkdir");
    try {
      expect(await manager.status()).toMatchObject({ state: "disabled", available: false, installed: false, skillPath: "", codexHome: "" });
      await expect(manager.install()).rejects.toThrow("不安装外部"); await expect(manager.install(true)).rejects.toThrow("不安装外部");
      expect(await manager.updateManagedInstallation()).toBeNull();
      expect(read).not.toHaveBeenCalled(); expect(access).not.toHaveBeenCalled(); expect(mkdir).not.toHaveBeenCalled();
    } finally { read.mockRestore(); access.mockRestore(); mkdir.mockRestore(); }
  });
  it("constructs and reports missing external integration without creating a Codex home", async () => {
    const { manager, codexHome } = await fixture();
    expect(fs.existsSync(codexHome)).toBe(false);
    expect((await manager.status()).state).toBe("not-installed");
    expect((await manager.status()).state).toBe("not-installed");
    expect(fs.existsSync(codexHome)).toBe(false);
  });

  it("detects an old integration without updating or reading external account/history files", async () => {
    const initial = await fixture("0.5.12");
    await initial.manager.install();
    await fs.promises.mkdir(path.join(initial.codexHome, "sessions"));
    await fs.promises.mkdir(path.join(initial.manager.skillsRoot, "xinying-pro-generate.backup-legacy"));
    await fs.promises.writeFile(path.join(initial.codexHome, "auth.json"), '{"fixture":"not-a-real-credential"}');
    await fs.promises.writeFile(path.join(initial.codexHome, "sessions", "fixture.jsonl"), "synthetic history\n");
    const before = await snapshot(initial.codexHome);
    const read = vi.spyOn(fs.promises, "readFile");
    let paths: unknown[];
    try {
      const updated = new CodexExtensionManager({ ...initial.manager.runtime, appVersion: "0.5.13" });
      expect((await updated.status()).state).toBe("update-available");
      expect((await updated.status()).installedVersion).toBe("0.5.12");
      paths = read.mock.calls.map(call => call[0]);
    } finally {
      read.mockRestore();
    }
    const permittedReads = new Set([initial.manager.codexConfigPath, path.join(initial.manager.skillPath, ".xinying-pro-managed.json"),
      path.join(initial.source, "SKILL.md"), path.join(initial.source, "agents", "openai.yaml")]);
    expect(paths!.every(target => permittedReads.has(String(target)))).toBe(true);
    expect(await snapshot(initial.codexHome)).toEqual(before);
  });

  it("installs a managed Skill and a packaged-app Windows launcher", async () => {
    const { manager } = await fixture();
    expect((await manager.status()).state).toBe("not-installed");

    const installed = await manager.install();
    expect(installed.state).toBe("installed");
    expect(installed.installedVersion).toBe("0.5.12");
    expect(installed.backupPath).toBeNull();
    expect(installed.mcpConfigured).toBe(true);
    expect(await fs.promises.readFile(path.join(manager.skillPath, "SKILL.md"), "utf8")).toContain("xinying-pro-generate");
    const launcher = await fs.promises.readFile(manager.launcherPath, "utf8");
    expect(launcher).toContain("WindowsPowerShell");
    expect(launcher).toContain('"%~dp0xinying.ps1"');
    expect(launcher).toContain("%*");
    const powerShellLauncher = await fs.promises.readFile(path.join(path.dirname(manager.launcherPath), "xinying.ps1"), "utf8");
    expect(powerShellLauncher.charCodeAt(0)).toBe(0xfeff);
    expect(powerShellLauncher).toContain("System.Diagnostics.ProcessStartInfo");
    expect(powerShellLauncher).toContain("RedirectStandardOutput = $true");
    expect(powerShellLauncher).toContain("$process.WaitForExit()");
    expect(powerShellLauncher).toContain("'C:\\Program Files\\心影Pro\\心影Pro.exe'");
    const config = await fs.promises.readFile(path.join(manager.runtime.codexHome, "config.toml"), "utf8");
    expect(config).toContain("[mcp_servers.xinying_pro]");
    expect(config).toContain("dist-electron\\\\mcp\\\\server.mjs");
    expect(config).toContain("tool_timeout_sec = 3600");
  });

  it("detects and replaces an older managed version", async () => {
    const initial = await fixture("0.5.12");
    await initial.manager.install();
    const updated = new CodexExtensionManager({ ...initial.manager.runtime, appVersion: "0.5.13" });
    expect((await updated.status()).state).toBe("update-available");
    const result = await updated.install();
    expect(result.state).toBe("installed");
    expect(result.installedVersion).toBe("0.5.13");
    expect(result.backupPath).toBeNull();
  });

  it("detects changed bundled instructions at the same app version without updating the installed skill", async () => {
    const { manager, source, codexHome } = await fixture("1.0.0");
    await manager.install();
    const installed = await snapshot(codexHome);
    await fs.promises.writeFile(path.join(source, "SKILL.md"), "---\nname: xinying-pro-generate\ndescription: pure official MCP submission\n---\nUse the immutable request ID.\n");

    expect(await manager.status()).toMatchObject({ state: "update-available", needsUpdate: true, installedVersion: "1.0.0" });
    expect(await snapshot(codexHome)).toEqual(installed);

    await manager.updateManagedInstallation();
    expect(await fs.promises.readFile(path.join(manager.skillPath, "SKILL.md"), "utf8"))
      .toEqual(await fs.promises.readFile(path.join(source, "SKILL.md"), "utf8"));
    expect(await manager.status()).toMatchObject({ state: "installed", needsUpdate: false });
  });

  it("detects changed references and removed bundled files without relying on the app version", async () => {
    const { manager, source, codexHome } = await fixture("1.0.0");
    await fs.promises.mkdir(path.join(source, "references"));
    const reference = path.join(source, "references", "manifest-schema.md");
    await fs.promises.writeFile(reference, "old schema");
    await manager.install();
    await fs.promises.writeFile(reference, "new schema");
    const before = await snapshot(codexHome);
    expect((await manager.status()).needsUpdate).toBe(true);
    expect(await snapshot(codexHome)).toEqual(before);
    await manager.updateManagedInstallation();
    expect((await manager.status()).needsUpdate).toBe(false);
    await fs.promises.unlink(reference);
    expect((await manager.status()).needsUpdate).toBe(true);
  });

  it("requires explicit refresh of a legacy same-version marker without a bundle digest", async () => {
    const { manager, codexHome } = await fixture("1.0.0");
    await manager.install();
    const markerPath = path.join(manager.skillPath, ".xinying-pro-managed.json");
    const marker = JSON.parse(await fs.promises.readFile(markerPath, "utf8"));
    delete marker.bundleDigest;
    await fs.promises.writeFile(markerPath, JSON.stringify(marker));
    const before = await snapshot(codexHome);
    expect(await manager.status()).toMatchObject({ state: "update-available", needsUpdate: true });
    expect(await snapshot(codexHome)).toEqual(before);
    await manager.updateManagedInstallation();
    expect((await manager.status()).needsUpdate).toBe(false);
  });

  it("keeps the digest stable across source locations and directory enumeration order", async () => {
    const { manager, source, root } = await fixture("1.0.0");
    await fs.promises.writeFile(path.join(source, "z.md"), "last");
    await fs.promises.writeFile(path.join(source, "a.md"), "first");
    await manager.install();
    const movedSource = path.join(root, "same-bundle-another-location");
    await fs.promises.cp(source, movedSource, { recursive: true });
    const readDirectory = fs.promises.readdir.bind(fs.promises);
    const reverse = vi.spyOn(fs.promises, "readdir").mockImplementation(async (...args: any[]) => (await (readDirectory as any)(...args)).reverse());
    try {
      const moved = new CodexExtensionManager({ ...manager.runtime, bundledSkillPath: movedSource });
      expect(await moved.status()).toMatchObject({ state: "installed", needsUpdate: false });
    } finally { reverse.mockRestore(); }
    const marker = JSON.parse(await fs.promises.readFile(path.join(manager.skillPath, ".xinying-pro-managed.json"), "utf8"));
    expect(marker.bundleDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses a linked source directory without reading the linked files or changing external Codex", async () => {
    const { manager, source, root, codexHome } = await fixture("1.0.0");
    await manager.install();
    const outside = path.join(root, "outside-bundle");
    await fs.promises.mkdir(outside);
    const sentinel = path.join(outside, "synthetic-private.txt");
    await fs.promises.writeFile(sentinel, "must-not-be-read");
    await fs.promises.symlink(outside, path.join(source, "linked"), "junction");
    const before = await snapshot(codexHome);
    const read = vi.spyOn(fs.promises, "readFile");
    try {
      await expect(manager.status()).rejects.toThrow("符号链接");
      await expect(manager.install()).rejects.toThrow("符号链接");
      expect(read.mock.calls.some(call => String(call[0]).includes("synthetic-private"))).toBe(false);
    } finally { read.mockRestore(); }
    expect(await snapshot(codexHome)).toEqual(before);
  });

  it("preserves unrelated Codex config while replacing a confirmed unmanaged MCP table", async () => {
    const { manager } = await fixture();
    await fs.promises.mkdir(manager.runtime.codexHome, { recursive: true });
    await fs.promises.writeFile(manager.codexConfigPath, [
      'model = "gpt-5"',
      "",
      "[mcp_servers.xinying_pro]",
      'command = "old-command"',
      "",
      "[mcp_servers.xinying_pro.env]",
      'OLD_VALUE = "keep-out"',
      "",
      "[mcp_servers.another_service]",
      'command = "another-command"',
      "",
    ].join("\n"), "utf8");

    await expect(manager.install()).rejects.toThrow("MCP");
    const result = await manager.install(true);
    const config = await fs.promises.readFile(manager.codexConfigPath, "utf8");

    expect(result.state).toBe("installed");
    expect(config).toContain('model = "gpt-5"');
    expect(config).toContain("[mcp_servers.another_service]");
    expect(config).toContain('command = "another-command"');
    expect(config).not.toContain("old-command");
    expect(config).not.toContain("OLD_VALUE");
  });

  it("updates an older managed Skill only when explicitly requested", async () => {
    const initial = await fixture("0.5.12");
    await initial.manager.install();
    const updated = new CodexExtensionManager({ ...initial.manager.runtime, appVersion: "0.5.13" });

    const result = await updated.updateManagedInstallation();

    expect(result?.installedVersion).toBe("0.5.13");
    expect((await updated.status()).state).toBe("installed");
  });

  it("does not replace an unmanaged Skill through the managed-update helper", async () => {
    const { manager, codexHome } = await fixture();
    await fs.promises.mkdir(manager.skillPath, { recursive: true });
    await fs.promises.writeFile(path.join(manager.skillPath, "SKILL.md"), "my own skill\n");
    const before = await snapshot(codexHome);
    expect(await manager.updateManagedInstallation()).toBeNull();
    expect(await snapshot(codexHome)).toEqual(before);
  });

  it("preserves an unmanaged same-name Skill before confirmed replacement", async () => {
    const { manager } = await fixture();
    await fs.promises.mkdir(manager.skillPath, { recursive: true });
    await fs.promises.writeFile(path.join(manager.skillPath, "personal-note.txt"), "keep me", "utf8");
    expect((await manager.status()).state).toBe("conflict");
    await expect(manager.install()).rejects.toThrow("请确认备份");

    const result = await manager.install(true);
    expect(result.state).toBe("installed");
    expect(result.backupPath).toMatch(/xinying-pro-generate\.backup-/);
    expect(path.dirname(result.backupPath!)).toBe(manager.backupsRoot);
    expect(await fs.promises.readFile(path.join(result.backupPath!, "personal-note.txt"), "utf8")).toBe("keep me");
  });

  it("moves legacy backups outside the scanned Codex skills directory", async () => {
    const { manager } = await fixture();
    const legacy = path.join(manager.skillsRoot, "xinying-pro-generate.backup-legacy");
    await fs.promises.mkdir(legacy, { recursive: true });
    await fs.promises.writeFile(path.join(legacy, "SKILL.md"), "legacy", "utf8");

    await manager.install();
    expect(await fs.promises.readdir(manager.skillsRoot)).not.toContain("xinying-pro-generate.backup-legacy");
    expect(await fs.promises.readFile(path.join(manager.backupsRoot, "xinying-pro-generate.backup-legacy", "SKILL.md"), "utf8")).toBe("legacy");
  });

  it("creates an executable macOS launcher", async () => {
    const { manager } = await fixture("0.5.12", "darwin");
    await manager.install();
    const launcher = await fs.promises.readFile(manager.launcherPath, "utf8");
    const mode = (await fs.promises.stat(manager.launcherPath)).mode & 0o777;
    expect(launcher).toContain("ELECTRON_RUN_AS_NODE=1 exec");
    expect(launcher).toContain('"$@"');
    if (process.platform !== "win32") expect(mode).toBe(0o755);
  });
});
