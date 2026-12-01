import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";

describe("explicit complete Skill update preview", () => {
  let root: string, source: string, manager: AiSkillManager;
  const metadata = (version: string, name = "director-fixture") => `---\nname: ${name}\ndescription: An isolated Skill\nversion: '${version}'\n---\nNever execute scripts.\n`;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-update-")); source = path.join(root, "source");
    fs.mkdirSync(path.join(source, "assets/empty"), { recursive: true }); fs.mkdirSync(path.join(source, "scripts"));
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata("1")); fs.writeFileSync(path.join(source, "scripts/never.cjs"), 'throw Error("MUST NOT RUN");');
    manager = new AiSkillManager(path.join(root, "private")); manager.importDirectory(source); manager.setEnabled("director-fixture", false);
  });
  afterEach(() => {
    vi.restoreAllMocks(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-update-/);
    expect(fs.realpathSync(root)).toBe(root); fs.rmSync(root, { recursive: true, force: true });
  });
  const active = () => path.join(manager.skillRoot, "director-fixture");
  const change = () => { fs.writeFileSync(path.join(source, "SKILL.md"), metadata("2")); fs.writeFileSync(path.join(source, "assets/new.bin"), Buffer.from([0, 255, 7])); };
  it("previews complete content differences without updating or backing up the active Skill", async () => {
    change(); fs.rmSync(path.join(source, "scripts/never.cjs")); fs.mkdirSync(path.join(source, "new-empty"));
    const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    expect(preview).toMatchObject({ name: "director-fixture", currentVersion: "1", candidate: { version: "2", enabled: false }, changes: { added: 2, modified: 1, removed: 1 } });
    expect(preview.changes.items).toEqual(expect.arrayContaining([{ path: "SKILL.md", kind: "modified" }, { path: "assets/new.bin", kind: "added" }, { path: "new-empty/", kind: "added" }, { path: "scripts/never.cjs", kind: "removed" }]));
    expect(manager.get("director-fixture")).toMatchObject({ version: "1", enabled: false, previousVersions: [] });
  });
  it("publishes only the frozen preview, preserves disabled state and retains an exact old backup", async () => {
    change(); const oldRecord = fs.readFileSync(path.join(active(), ".xinying-skill.json"));
    const preview = await manager.prepareUpdate("director-fixture", source, "folder"); fs.writeFileSync(path.join(source, "SKILL.md"), metadata("9"));
    const updated = manager.applyUpdate(preview.token);
    expect(updated).toMatchObject({ version: "2", enabled: false, source }); expect(updated.previousVersions).toHaveLength(1);
    expect(fs.readFileSync(path.join(active(), "assets/new.bin"))).toEqual(Buffer.from([0, 255, 7])); expect(fs.statSync(path.join(active(), "assets/empty")).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(root, "private/skill-versions/director-fixture", updated.previousVersions[0], ".xinying-skill.json"))).toEqual(oldRecord);
    expect(fs.readFileSync(path.join(source, "SKILL.md"), "utf8")).toBe(metadata("9")); expect(() => manager.applyUpdate(preview.token)).toThrow();
  });
  it("detects byte changes even if the version label stays the same", async () => {
    fs.appendFileSync(path.join(source, "scripts/never.cjs"), "\n// changed resource\n");
    const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    expect(preview.currentVersion).toBe(preview.candidate.version); expect(preview.changes.modified).toBe(1);
  });
  it("does not create an empty update merely because install records or timestamps differ", async () => {
    const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    expect(preview.changes).toMatchObject({ added: 0, modified: 0, removed: 0, items: [] });
    expect(() => manager.applyUpdate(preview.token)).toThrow("没有文件变化"); expect(manager.get("director-fixture").previousVersions).toEqual([]);
  });
  it.each(["enabled", "content", "uninstalled"])("rejects stale current %s after preview without touching either version", async kind => {
    change(); const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    if (kind === "enabled") manager.setEnabled("director-fixture", true);
    if (kind === "content") fs.appendFileSync(path.join(active(), "scripts/never.cjs"), "\n// keep newer edit");
    if (kind === "uninstalled") manager.remove("director-fixture");
    expect(() => manager.applyUpdate(preview.token)).toThrow("变化");
    if (kind === "enabled") expect(manager.get("director-fixture").enabled).toBe(true);
    if (kind === "content") expect(fs.readFileSync(path.join(active(), "scripts/never.cjs"), "utf8")).toContain("keep newer edit");
  });
  it("rejects changed frozen bytes before publication and never removes unknown replacement directories", async () => {
    change(); const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    const staged = path.dirname(preview.candidate.path); fs.appendFileSync(path.join(staged, "SKILL.md"), "\nchanged");
    expect(() => manager.applyUpdate(preview.token)).toThrow("变化"); expect(manager.get("director-fixture").version).toBe("1");
    const moved = path.join(root, "moved-preview"); fs.renameSync(staged, moved); fs.mkdirSync(staged); fs.writeFileSync(path.join(staged, "unrelated.txt"), "preserve");
    expect(() => manager.discardUpdate(preview.token)).toThrow(); expect(fs.readFileSync(path.join(staged, "unrelated.txt"), "utf8")).toBe("preserve");
  });
  it("expires, explicitly discards and supersedes previews without changing the installed Skill", async () => {
    change(); const first = await manager.prepareUpdate("director-fixture", source, "folder"), firstPath = path.dirname(first.candidate.path);
    const second = await manager.prepareUpdate("director-fixture", source, "folder"); expect(fs.existsSync(firstPath)).toBe(false);
    expect(() => manager.applyUpdate(first.token)).toThrow();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(second.expiresAt) + 1); expect(() => manager.applyUpdate(second.token)).toThrow("过期");
    manager.discardUpdate(second.token); expect(fs.existsSync(path.dirname(second.candidate.path))).toBe(false); expect(manager.get("director-fixture").version).toBe("1");
  });
  it("rejects different Skill identities and invalid child metadata before retaining a preview", async () => {
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata("2", "other-fixture")); await expect(manager.prepareUpdate("director-fixture", source, "folder")).rejects.toThrow("名称");
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata("2")); fs.mkdirSync(path.join(source, "skills/broken"), { recursive: true }); fs.writeFileSync(path.join(source, "skills/broken/SKILL.md"), "broken");
    await expect(manager.prepareUpdate("director-fixture", source, "folder")).rejects.toThrow("元信息"); expect(manager.get("director-fixture").previousVersions).toEqual([]);
    expect(fs.readdirSync(path.join(root, "private")).filter(name => name.startsWith("skill-import-"))).toEqual([]);
  });
  it("caps the displayed change list while preserving exact full counts", async () => {
    for (let index = 0; index < 110; index++) fs.writeFileSync(path.join(source, `assets/item-${index}.txt`), "fixture");
    const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    expect(preview.changes).toMatchObject({ added: 110, modified: 0, removed: 0, truncated: true }); expect(preview.changes.items).toHaveLength(100);
  });
  it("freezes a ZIP candidate and retains its original provenance, even if the ZIP is later removed", async () => {
    const zip = path.join(root, "new.zip"), name = Buffer.from("director/SKILL.md"), bytes = Buffer.from(metadata("3")), checksum = crc32(bytes);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(checksum, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(checksum, 16); central.writeUInt32LE(bytes.length, 20); central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(local.length + name.length + bytes.length, 16);
    fs.writeFileSync(zip, Buffer.concat([local, name, bytes, central, name, end])); const preview = await manager.prepareUpdate("director-fixture", zip, "zip");
    expect(preview.source).toBe(zip); expect(preview.candidate.version).toBe("3"); fs.unlinkSync(zip);
    expect(manager.applyUpdate(preview.token)).toMatchObject({ version: "3", source: zip, enabled: false });
  });
  it("restores the active version after failed final publication and consumes the failed preview", async () => {
    change(); const preview = await manager.prepareUpdate("director-fixture", source, "folder");
    vi.spyOn(manager, "get").mockImplementationOnce(() => { throw Error("fixture final publication failure"); });
    expect(() => manager.applyUpdate(preview.token)).toThrow("publication failure"); expect(manager.get("director-fixture")).toMatchObject({ version: "1", enabled: false });
    expect(() => manager.applyUpdate(preview.token)).toThrow("失效"); expect(fs.existsSync(path.dirname(preview.candidate.path))).toBe(false);
  });
});
