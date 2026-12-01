import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";

describe("retained Skill backup discovery, inspection and explicit restore", () => {
  let root: string, state: string, source: string, manager: AiSkillManager;
  const metadata = (version: string, name = "director-fixture") => `---\nname: ${name}\ndescription: Isolated backup fixture\nversion: '${version}'\n---\nNever execute scripts while restoring.\n`;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-backups-"));
    source = path.join(root, "source"); state = path.join(root, "private"); fs.mkdirSync(path.join(source, "assets/empty"), { recursive: true });
    fs.mkdirSync(path.join(source, "scripts")); fs.writeFileSync(path.join(source, "SKILL.md"), metadata("1"));
    fs.writeFileSync(path.join(source, "scripts/never.cjs"), 'throw Error("MUST NOT EXECUTE");');
    manager = new AiSkillManager(state); manager.importDirectory(source);
  });
  afterEach(() => {
    vi.restoreAllMocks(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-backups-/);
    expect(fs.realpathSync(root)).toBe(root); fs.rmSync(root, { recursive: true, force: true });
  });
  const active = () => path.join(manager.skillRoot, "director-fixture");
  const backup = (id: string) => path.join(state, "skill-versions/director-fixture", id);
  const uninstall = () => { manager.remove("director-fixture"); return manager.listBackups().items[0].versionId!; };
  it("discovers uninstalled backups without redefining the active-only Skill catalog or reading their contents", () => {
    manager.remove("director-fixture"); const read = vi.spyOn(fs, "readFileSync"); const page = manager.listBackups();
    expect(page.items).toHaveLength(1); expect(page.items[0]).toMatchObject({ name: "director-fixture", installed: false });
    expect(page.nextCursor).toBeNull(); expect(read).not.toHaveBeenCalled(); expect(manager.list()).toEqual([]);
  });
  it("inspects and restores an uninstalled disabled complete Skill without the original source", () => {
    manager.setEnabled("director-fixture", false); const id = uninstall(); fs.renameSync(source, path.join(root, "source-moved"));
    const inspected = manager.inspectBackup("director-fixture", id);
    expect(inspected).toMatchObject({ current: { installed: false }, skill: { version: "1", enabled: false, fileCount: 2 }, token: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(manager.restoreBackup("director-fixture", id, inspected.token!)[0]).toMatchObject({ version: "1", enabled: false });
    expect(fs.statSync(path.join(active(), "assets/empty")).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(active(), "scripts/never.cjs"), "utf8")).toContain("MUST NOT EXECUTE"); expect(fs.existsSync(backup(id))).toBe(false);
  });
  it("binds inspection to backup bytes, not just metadata or file sizes", () => {
    const id = uninstall(), inspected = manager.inspectBackup("director-fixture", id), file = path.join(backup(id), "scripts/never.cjs"), before = fs.statSync(file);
    const changed = fs.readFileSync(file, "utf8").replace("MUST", "WONT"); fs.writeFileSync(file, changed); fs.utimesSync(file, before.atime, before.mtime);
    expect(() => manager.restoreBackup("director-fixture", id, inspected.token!)).toThrow("变化"); expect(manager.list()).toEqual([]);
    expect(fs.readFileSync(file, "utf8")).toBe(changed);
  });
  it("rejects a stale inspection if another Skill version is installed before confirmation", () => {
    const id = uninstall(), inspected = manager.inspectBackup("director-fixture", id);
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata("2")); manager.importDirectory(source);
    expect(() => manager.restoreBackup("director-fixture", id, inspected.token!)).toThrow("变化"); expect(manager.get("director-fixture").version).toBe("2");
  });
  it("binds restore to the current version and enable state, preserving both when they change", () => {
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata("2")); const id = manager.importDirectory(source).previousVersions[0];
    const inspected = manager.inspectBackup("director-fixture", id); expect(inspected.current).toMatchObject({ installed: true, version: "2", enabled: true });
    manager.setEnabled("director-fixture", false);
    expect(() => manager.restoreBackup("director-fixture", id, inspected.token!)).toThrow("变化"); expect(manager.get("director-fixture")).toMatchObject({ version: "2", enabled: false });
  });
  it("permits repairing malformed current metadata and snapshots the damaged bytes", () => {
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata("2")); const id = manager.importDirectory(source).previousVersions[0];
    fs.writeFileSync(path.join(active(), "SKILL.md"), "damaged current metadata"); const inspected = manager.inspectBackup("director-fixture", id);
    expect(inspected.current).toMatchObject({ installed: true, version: null });
    const restored = manager.restoreBackup("director-fixture", id, inspected.token!)[0]; expect(restored.version).toBe("1");
    expect(fs.readFileSync(path.join(backup(restored.previousVersions[0]), "SKILL.md"), "utf8")).toBe("damaged current metadata");
  });
  it("reports damaged backup inspection without making other backups undiscoverable or mutating it", () => {
    const id = uninstall(); fs.writeFileSync(path.join(backup(id), "SKILL.md"), "damaged");
    expect(manager.listBackups().items).toHaveLength(1); expect(manager.inspectBackup("director-fixture", id)).toMatchObject({ token: null, skill: null, error: expect.any(String) });
    expect(() => manager.restoreBackup("director-fixture", id, "a".repeat(64))).toThrow(); expect(fs.readFileSync(path.join(backup(id), "SKILL.md"), "utf8")).toBe("damaged");
  });
  it("uses bounded stable pages with opaque identifiers, including after a prior page was restored", () => {
    const id = uninstall(); for (let index = 0; index < 24; index++) fs.cpSync(backup(id), backup(randomUUID()), { recursive: true });
    const first = manager.listBackups(); expect(first.items).toHaveLength(20); expect(first.nextCursor).toBeTruthy();
    const selected = first.items[0]; manager.restoreBackup(selected.name, selected.versionId!, manager.inspectBackup(selected.name, selected.versionId!).token!);
    const second = manager.listBackups(first.nextCursor!); expect(second.items).toHaveLength(5); expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map(item => item.versionId)).size).toBe(25);
  });
  it("reports a redirected backup parent without following it and still lists healthy backup names", () => {
    const id = uninstall(), parent = path.dirname(backup(id)), moved = path.join(root, "external-backups"); fs.renameSync(parent, moved); fs.symlinkSync(moved, parent, "junction");
    const other = path.join(state, "skill-versions/healthy-fixture", randomUUID()); fs.mkdirSync(other, { recursive: true });
    const read = vi.spyOn(fs, "readFileSync"); expect(manager.listBackups().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "director-fixture", versionId: null, loadError: expect.any(String) }), expect.objectContaining({ name: "healthy-fixture" })]));
    expect(read).not.toHaveBeenCalled(); expect(manager.inspectBackup("director-fixture", id).token).toBeNull();
    expect(fs.readFileSync(path.join(moved, id, "SKILL.md"), "utf8")).toBe(metadata("1"));
  });
  it("refuses redirected individual versions and hardlinked files without reading external content", () => {
    const id = uninstall(), directory = backup(id), moved = path.join(root, "external-version"); fs.renameSync(directory, moved); fs.symlinkSync(moved, directory, "junction");
    expect(manager.listBackups().items[0].loadError).toBeTruthy(); expect(manager.inspectBackup("director-fixture", id).token).toBeNull();
    fs.unlinkSync(directory); fs.renameSync(moved, directory); fs.linkSync(path.join(directory, "scripts/never.cjs"), path.join(root, "linked.cjs"));
    expect(manager.inspectBackup("director-fixture", id)).toMatchObject({ token: null, error: expect.stringContaining("独立普通文件") });
  });
  it.each(["../escape", "director-fixture/../../escape", "CON", ""]) ("rejects path-like backup identifiers: %s", name => {
    expect(() => manager.inspectBackup(name, randomUUID())).toThrow(); expect(() => manager.listBackups(name)).toThrow();
  });
  it("restores candidate backup and leaves no active install after failed first publication", () => {
    const id = uninstall(), inspected = manager.inspectBackup("director-fixture", id);
    vi.spyOn(manager, "get").mockImplementationOnce(() => { throw Error("fixture final verification failure"); });
    expect(() => manager.restoreBackup("director-fixture", id, inspected.token!)).toThrow("final verification");
    expect(manager.list()).toEqual([]); expect(fs.readFileSync(path.join(backup(id), "SKILL.md"), "utf8")).toBe(metadata("1"));
  });
});
