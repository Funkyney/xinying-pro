import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";

function zipFixture(entries: Array<{ name: string; text: string; symlink?: boolean }>): Buffer {
  const records: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name); const bytes = Buffer.from(entry.text); const checksum = crc32(bytes);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46); header.writeUInt32LE(0x02014b50); header.writeUInt16LE((3 << 8) | 20, 4); header.writeUInt16LE(20, 6);
    header.writeUInt32LE(checksum, 16); header.writeUInt32LE(bytes.length, 20); header.writeUInt32LE(bytes.length, 24); header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(((entry.symlink ? 0o120777 : 0o100644) << 16) >>> 0, 38); header.writeUInt32LE(offset, 42);
    records.push(local, name, bytes); central.push(header, name); offset += local.length + name.length + bytes.length;
  }
  const directory = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, directory, end]);
}
const main = (version: string) => `---\nname: seedance-fixture\ndescription: A complete director skill\nlicense: MIT\nmetadata:\n  version: "${version}"\n---\nRead [skill:camera-fixture] and [ref:guide].\n`;
describe("complete, versioned Skill imports", () => {
  let root: string; let source: string; let manager: AiSkillManager;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-skill-test-")); source = path.join(root, "source");
    fs.mkdirSync(path.join(source, "skills", "camera"), { recursive: true }); fs.mkdirSync(path.join(source, "references")); fs.mkdirSync(path.join(source, "scripts"));
    fs.writeFileSync(path.join(source, "SKILL.md"), main("1.0"));
    fs.writeFileSync(path.join(source, "skills", "camera", "SKILL.md"), "---\nname: camera-fixture\ndescription: Camera\n---\nCamera detail");
    fs.writeFileSync(path.join(source, "references", "guide.md"), "Preserve ordered references.");
    fs.writeFileSync(path.join(source, "scripts", "helper.py"), "raise RuntimeError('must never execute during import')");
    manager = new AiSkillManager(path.join(root, "pro"));
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
  it("preserves the complete relative tree, scripts, license and reference dependencies", () => {
    const installed = manager.importDirectory(source);
    expect(installed).toMatchObject({ name: "seedance-fixture", version: "1.0", fileCount: 4, license: "MIT", missingReferences: [], hasScripts: true, enabled: true });
    expect(fs.readFileSync(path.join(path.dirname(installed.path), "scripts", "helper.py"), "utf8")).toContain("must never execute");
    expect(fs.readFileSync(path.join(source, "SKILL.md"), "utf8")).toBe(main("1.0"));
  });
  it("backs up updates, rolls back atomically, and uninstalls without deleting sources", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), main("2.0"));
    const updated = manager.importDirectory(source); expect(updated.previousVersions).toHaveLength(1);
    expect(manager.rollback(updated.name, updated.previousVersions[0])[0].version).toBe("1.0");
    expect(manager.setEnabled(updated.name, false)[0].enabled).toBe(false);
    expect(manager.remove(updated.name)).toEqual([]); expect(fs.existsSync(path.join(source, "SKILL.md"))).toBe(true);
  });
  it("reports runtime, dependency manifests and unsupported scripts without executing or installing them", () => {
    fs.writeFileSync(path.join(source, "requirements.txt"), "fixture-never-install");
    fs.writeFileSync(path.join(source, "scripts", "helper.mjs"), "throw Error('NEVER')");
    fs.writeFileSync(path.join(source, "scripts", "helper.ps1"), "throw 'NEVER'");
    manager = new AiSkillManager(path.join(root, "pro"), () => ({ executable: "fixture-only", source: "bundled", version: "3.14.10" }));
    const installed = manager.importDirectory(source);
    expect(installed.runtimeDependencies).toEqual(expect.arrayContaining([
      expect.objectContaining({ runtime: "python", files: 1, state: "bundled", version: "3.14.10" }),
      expect.objectContaining({ runtime: "node", files: 1 }),
    ]));
    expect(installed.runtimeDependencies!.find(item => item.runtime === "python")!.detail).toContain("不代表每个脚本");
    expect(installed.dependencyFiles).toEqual(["requirements.txt"]); expect(installed.unsupportedScripts).toEqual([path.join("scripts", "helper.ps1")]);
  });
  it("distinguishes a missing managed interpreter from an unverified development PATH", () => {
    manager = new AiSkillManager(path.join(root, "pro"), () => { throw Error("fixture Python 损坏，未自动安装"); });
    const missing = manager.importDirectory(source);
    expect(missing.runtimeDependencies).toContainEqual(expect.objectContaining({ runtime: "python", state: "missing", version: null, detail: "fixture Python 损坏，未自动安装" }));
    manager = new AiSkillManager(path.join(root, "pro"), () => ({ executable: "fixture", source: "development-path", version: null }));
    expect(manager.get(missing.name).runtimeDependencies).toContainEqual(expect.objectContaining({ runtime: "python", state: "development", version: null }));
  });
  it("preserves parsed dependency declarations through installation, update previews and backup inspection", async () => {
    fs.writeFileSync(path.join(source, "requirements.txt"), "Pillow>=11\n");
    fs.writeFileSync(path.join(source, "pyproject.toml"), '[project]\nrequires-python = ">=3.10,<3.14"\n');
    manager = new AiSkillManager(path.join(root, "pro"), () => ({ executable: "fixture-only", source: "bundled", version: "3.14.10" }));
    const installed = manager.importDirectory(source);
    expect(installed.dependencyInspection).toMatchObject({ checkedManifests: 2, packageCount: 1, runtimeCount: 1 });
    expect(installed.dependencyInspection!.runtimes[0].state).toBe("incompatible");
    expect(installed.enabled).toBe(true);
    fs.writeFileSync(path.join(source, "pyproject.toml"), '[project]\nrequires-python = ">=3.10,<4"\n');
    const preview = await manager.prepareUpdate(installed.name, source, "folder");
    expect(preview.candidate.dependencyInspection!.runtimes[0].state).toBe("compatible");
    const updated = manager.applyUpdate(preview.token);
    const backup = manager.inspectBackup(updated.name, updated.previousVersions[0]);
    expect(backup.skill!.dependencyInspection!.runtimes[0].state).toBe("incompatible");
    expect(new AiSkillManager(path.join(root, "pro"), () => ({ executable: "fixture-only", source: "bundled", version: "3.14.10" })).get(installed.name).dependencyInspection!.runtimes[0].state).toBe("compatible");
    expect(fs.readFileSync(path.join(source, "requirements.txt"), "utf8")).toBe("Pillow>=11\n");
  });
  it("compares the actual Pro Node version even when a manifest has no .js scripts", () => {
    fs.writeFileSync(path.join(source, "package.json"), '{"engines":{"node":">=22"}}');
    expect(manager.importDirectory(source).dependencyInspection!.runtimes[0]).toMatchObject({ runtime: "node", version: process.versions.node, state: "compatible" });
  });
  it("reports a previously verified private Mac cache without claiming packaged or native acceptance", () => {
    manager = new AiSkillManager(path.join(root, "pro"), () => ({ executable: "fixture-only", source: "managed-cache", version: "3.14.10" }));
    const dependency = manager.importDirectory(source).runtimeDependencies!.find(item => item.runtime === "python")!;
    expect(dependency.state).toBe("managed"); expect(dependency.detail).toContain("确认后"); expect(dependency.detail).toContain("不代表 Mac 实机");
  });
  it("reports missing dependencies and preserves the installed version on invalid update", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), main("2.0") + "[ref:missing]");
    expect(manager.importDirectory(source).missingReferences).toContain("[ref:missing]");
    fs.writeFileSync(path.join(source, "SKILL.md"), "invalid update"); expect(() => manager.importDirectory(source)).toThrow("元信息");
    expect(manager.get("seedance-fixture").version).toBe("2.0");
  });
  it("inspects ordinary package links and tool metadata without changing legacy explicit dependency gates", () => {
    fs.appendFileSync(path.join(source, "SKILL.md"), "\n[Unavailable image](assets/missing.png) [Outside](../private.md)\n");
    fs.mkdirSync(path.join(source, "agents")); fs.writeFileSync(path.join(source, "agents/openai.yaml"), "dependencies:\n  tools:\n    - type: mcp\n      value: external_docs\n      url: https://example.invalid/mcp?key=SECRET\n");
    const installed = manager.importDirectory(source);
    expect(installed).toMatchObject({ enabled: true, missingReferences: [], resourceInspection: { issueCount: 2, toolCount: 1 } });
    expect(installed.resourceInspection!.issues.map(issue => issue.kind)).toEqual(["missing", "outside"]);
    expect(JSON.stringify(installed.resourceInspection)).not.toContain("SECRET");
    expect(fs.readFileSync(path.join(source, "agents/openai.yaml"), "utf8")).toContain("SECRET");
  });
  it("imports a ZIP with a single nested skill root", async () => {
    const zip = path.join(root, "skill.zip"); fs.writeFileSync(zip, zipFixture([{ name: "my-skill/SKILL.md", text: main("3.0") }]));
    expect(await manager.importZip(zip)).toMatchObject({ name: "seedance-fixture", version: "3.0", source: zip });
  });
  it("preserves source-specific SKILL.json declarations through update previews, backups and reopening", async () => {
    const declaration = (name: string) => JSON.stringify({ dependencies: { tools: [{ type: "env_var", value: name, description: "SECRET" }] } });
    fs.writeFileSync(path.join(source, "SKILL.json"), declaration("OLD_TOKEN"));
    const installed = manager.importDirectory(source);
    expect(installed.resourceInspection!.tools).toEqual([{ document: "SKILL.json", type: "env_var", name: "OLD_TOKEN", transport: null }]);
    fs.writeFileSync(path.join(source, "SKILL.json"), declaration("NEW_TOKEN"));
    fs.mkdirSync(path.join(source, "agents")); fs.writeFileSync(path.join(source, "agents/openai.yaml"), "dependencies:\n  tools:\n    - {type: mcp, value: docs}\n");
    const preview = await manager.prepareUpdate(installed.name, source, "folder");
    expect(preview.candidate.resourceInspection!.tools.map(tool => tool.name)).toEqual(["NEW_TOKEN", "docs"]);
    const updated = manager.applyUpdate(preview.token), backup = manager.inspectBackup(updated.name, updated.previousVersions[0]);
    expect(backup.skill!.resourceInspection!.tools.map(tool => tool.name)).toEqual(["OLD_TOKEN"]);
    expect(new AiSkillManager(path.join(root, "pro")).get(installed.name).resourceInspection!.tools.map(tool => tool.name)).toEqual(["NEW_TOKEN", "docs"]);
    expect(JSON.stringify(updated.resourceInspection)).not.toContain("SECRET");
    expect(fs.readFileSync(path.join(source, "SKILL.json"), "utf8")).toBe(declaration("NEW_TOKEN"));
  });
  it("does not publish a ZIP update if writing its staged provenance fails", async () => {
    const original = manager.importDirectory(source), before = fs.readFileSync(path.join(path.dirname(original.path), ".xinying-skill.json"));
    const zip = path.join(root, "skill.zip"); fs.writeFileSync(zip, zipFixture([{ name: "SKILL.md", text: main("3.0") }]));
    const write = fs.writeFileSync.bind(fs);
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, value, ...options) => {
      if (String(file).includes("skill-import-") && String(file).endsWith(".xinying-skill.json")) throw Error("fixture provenance write failure");
      return write(file, value, ...options);
    });
    await expect(manager.importZip(zip)).rejects.toThrow("provenance write failure");
    expect(manager.get(original.name)).toMatchObject({ version: "1.0", previousVersions: [] });
    expect(fs.readFileSync(path.join(path.dirname(original.path), ".xinying-skill.json"))).toEqual(before);
  });
  it("preserves ZIP empty resource directories and never writes provenance after publication", async () => {
    const zip = path.join(root, "skill.zip"); fs.writeFileSync(zip, zipFixture([{ name: "SKILL.md", text: main("3.0") }, { name: "assets/empty/", text: "" }]));
    const recordWrites: string[] = [], write = fs.writeFileSync.bind(fs);
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, value, ...options) => {
      if (String(file).endsWith(".xinying-skill.json")) recordWrites.push(String(file)); return write(file, value, ...options);
    });
    const imported = await manager.importZip(zip); expect(imported.source).toBe(zip);
    expect(fs.statSync(path.join(path.dirname(imported.path), "assets/empty")).isDirectory()).toBe(true);
    expect(recordWrites).toHaveLength(1); expect(recordWrites[0]).toContain("skill-import-");
  });
  it.each(["../escape.txt", "C:/escape.txt", "/escape.txt", "dir/../../escape.txt"])("refuses ZIP path traversal: %s", async name => {
    const zip = path.join(root, "unsafe.zip"); fs.writeFileSync(zip, zipFixture([{ name, text: "unsafe" }]));
    await expect(manager.importZip(zip)).rejects.toThrow(); expect(manager.list()).toEqual([]);
  });
  it("refuses symbolic links, duplicate names and invalid skill slugs", async () => {
    const linkZip = path.join(root, "link.zip"); fs.writeFileSync(linkZip, zipFixture([{ name: "SKILL.md", text: "../../secret", symlink: true }]));
    await expect(manager.importZip(linkZip)).rejects.toThrow("链接");
    const duplicate = path.join(root, "duplicate.zip"); fs.writeFileSync(duplicate, zipFixture([{ name: "SKILL.md", text: main("1") }, { name: "skill.md", text: "other" }]));
    await expect(manager.importZip(duplicate)).rejects.toThrow("重复");
    fs.writeFileSync(path.join(source, "SKILL.md"), main("1").replace("name: seedance-fixture", "name: ../../escape"));
    expect(() => manager.importDirectory(source)).toThrow("名称");
  });
});
