import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";

const skill = (name = "director-fixture", version = "1") => `---\nname: ${name}\ndescription: Isolated complete skill\nmetadata:\n  version: '${version}'\nlicense: MIT\n---\nFixture instructions only.\n`;
describe("transactional complete Skill updates and damaged-install recovery", () => {
  let root: string, source: string, state: string, manager: AiSkillManager;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-transaction-")); source = path.join(root, "source"); state = path.join(root, "pro");
    fs.mkdirSync(path.join(source, "skills/camera"), { recursive: true }); fs.mkdirSync(path.join(source, "scripts"));
    fs.writeFileSync(path.join(source, "SKILL.md"), skill()); fs.writeFileSync(path.join(source, "skills/camera/SKILL.md"), skill("camera-fixture"));
    fs.writeFileSync(path.join(source, "scripts/check.py"), "raise RuntimeError('NEVER execute during import')\n");
    manager = new AiSkillManager(state, () => { throw Error("No interpreter is required to inspect or copy a Skill"); });
  });
  afterEach(() => {
    vi.restoreAllMocks(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-transaction-/);
    expect(fs.realpathSync(root)).toBe(root); fs.rmSync(root, { recursive: true, force: true });
  });
  const installed = () => path.join(state, "engine/skills/director-fixture");
  const tree = (directory: string): unknown[] => {
    const entries: unknown[] = [];
    const visit = (base: string) => {
      for (const entry of fs.readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const file = path.join(base, entry.name), relative = path.relative(directory, file);
        if (entry.isDirectory()) { entries.push([relative, "directory"]); visit(file); }
        else entries.push([relative, createHash("sha256").update(fs.readFileSync(file)).digest("hex")]);
      }
    }; visit(directory); return entries;
  };
  const activeTree = () => tree(installed());
  it("validates every subskill before moving the current version or creating a backup", () => {
    manager.importDirectory(source); const original = activeTree();
    fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2")); fs.writeFileSync(path.join(source, "skills/camera/SKILL.md"), "broken nested metadata");
    expect(() => manager.importDirectory(source)).toThrow("元信息"); expect(activeTree()).toEqual(original);
    expect(manager.get("director-fixture").version).toBe("1"); expect(manager.get("director-fixture").previousVersions).toEqual([]);
    expect(fs.readdirSync(state).some(name => name.startsWith("skill-import-"))).toBe(false);
  });
  it("rejects duplicate subskill identities rather than allowing ambiguous reference loading", () => {
    manager.importDirectory(source); const before = activeTree(); fs.mkdirSync(path.join(source, "skills/duplicate"));
    fs.writeFileSync(path.join(source, "skills/duplicate/SKILL.md"), skill("camera-fixture"));
    expect(() => manager.importDirectory(source)).toThrow("重名"); expect(activeTree()).toEqual(before);
  });
  it("preserves empty resource directories and byte-exact scripts without executing them", () => {
    fs.mkdirSync(path.join(source, "assets/empty-output"), { recursive: true }); const before = tree(source);
    const imported = manager.importDirectory(source); expect(fs.statSync(path.join(installed(), "assets/empty-output")).isDirectory()).toBe(true);
    expect(tree(source)).toEqual(before); expect(imported.runtimeDependencies![0].state).toBe("missing");
  });
  it("keeps an intentionally disabled Skill disabled after an update", () => {
    manager.importDirectory(source); manager.setEnabled("director-fixture", false); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2"));
    expect(manager.importDirectory(source)).toMatchObject({ enabled: false, version: "2" });
  });
  it.each(["metadata", "nested", "missing-root"])("lists a %s damaged Skill as unavailable without hiding healthy Skills", action => {
    manager.importDirectory(source); const second = path.join(root, "other"); fs.mkdirSync(second); fs.writeFileSync(path.join(second, "SKILL.md"), skill("healthy-fixture")); manager.importDirectory(second);
    if (action === "metadata") fs.writeFileSync(path.join(installed(), "SKILL.md"), "broken");
    if (action === "nested") fs.writeFileSync(path.join(installed(), "skills/camera/SKILL.md"), "broken");
    if (action === "missing-root") fs.unlinkSync(path.join(installed(), "SKILL.md"));
    const listing = manager.list(); expect(listing).toHaveLength(2); expect(listing.find(item => item.name === "healthy-fixture")).toMatchObject({ enabled: true });
    expect(listing.find(item => item.name === "director-fixture")).toMatchObject({ enabled: false, loadError: expect.any(String) });
    expect(() => manager.get("director-fixture")).toThrow(); expect(() => manager.setEnabled("director-fixture", true)).toThrow();
  });
  it("can preserve and uninstall a damaged Skill without first trying to execute or parse its payload", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(installed(), "SKILL.md"), "damaged but preserve this"); const before = activeTree();
    expect(manager.remove("director-fixture")).toEqual([]); const parent = path.join(state, "skill-versions/director-fixture"), versions = fs.readdirSync(parent);
    expect(versions).toHaveLength(1); expect(tree(path.join(parent, versions[0]))).toEqual(before); expect(fs.existsSync(path.join(source, "SKILL.md"))).toBe(true);
  });
  it("rejects a rollback whose root identity differs, before moving either version", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2")); const updated = manager.importDirectory(source);
    const backup = path.join(state, "skill-versions/director-fixture", updated.previousVersions[0]); fs.writeFileSync(path.join(backup, "SKILL.md"), skill("foreign-fixture"));
    const before = activeTree(), old = tree(backup); expect(() => manager.rollback("director-fixture", updated.previousVersions[0])).toThrow("名称");
    expect(activeTree()).toEqual(before); expect(tree(backup)).toEqual(old);
  });
  it("rejects malformed rollback children without sacrificing the current version", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2")); const updated = manager.importDirectory(source);
    const backup = path.join(state, "skill-versions/director-fixture", updated.previousVersions[0]); fs.writeFileSync(path.join(backup, "skills/camera/SKILL.md"), "broken child");
    const before = activeTree(), old = tree(backup); expect(() => manager.rollback("director-fixture", updated.previousVersions[0])).toThrow();
    expect(activeTree()).toEqual(before); expect(tree(backup)).toEqual(old);
  });
  it("restores the old version when publication fails", () => {
    manager.importDirectory(source); const before = activeTree(), rename = fs.renameSync.bind(fs); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2"));
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { if (String(from).includes("skill-import-") && String(to) === installed()) throw Error("fixture publish failure"); return rename(from, to); });
    expect(() => manager.importDirectory(source)).toThrow("publish failure"); expect(activeTree()).toEqual(before); expect(manager.get("director-fixture").previousVersions).toEqual([]);
  });
  it("also rolls back a post-publication verification failure", () => {
    manager.importDirectory(source); const before = activeTree(); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2"));
    vi.spyOn(manager, "get").mockImplementationOnce(() => { throw Error("fixture final verification failure"); });
    expect(() => manager.importDirectory(source)).toThrow("final verification"); expect(activeTree()).toEqual(before); expect(manager.get("director-fixture").version).toBe("1");
  });
  it("removes an unpublished first install after final verification fails", () => {
    vi.spyOn(manager, "get").mockImplementationOnce(() => { throw Error("first-install verification failure"); });
    expect(() => manager.importDirectory(source)).toThrow("first-install verification"); expect(manager.list()).toEqual([]);
    expect(fs.readdirSync(state).some(name => name.startsWith("skill-import-"))).toBe(false);
  });
  it("restores both active and rollback source when final rollback verification fails", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2")); const updated = manager.importDirectory(source);
    const backup = path.join(state, "skill-versions/director-fixture", updated.previousVersions[0]), before = activeTree(), old = tree(backup);
    vi.spyOn(manager, "get").mockImplementationOnce(() => { throw Error("rollback verification failure"); });
    expect(() => manager.rollback("director-fixture", updated.previousVersions[0])).toThrow("rollback verification");
    expect(activeTree()).toEqual(before); expect(tree(backup)).toEqual(old); expect(manager.get("director-fixture").previousVersions).toEqual(updated.previousVersions);
  });
  it("preserves all versions when restoration itself fails instead of deleting evidence", () => {
    manager.importDirectory(source); const before = activeTree(), rename = fs.renameSync.bind(fs);
    fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2"));
    vi.spyOn(manager, "get").mockImplementationOnce(() => { throw Error("verify then fail restore"); });
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from).includes("skill-versions") && String(to) === installed()) throw Error("fixture old-version restore failure");
      return rename(from, to);
    });
    expect(() => manager.importDirectory(source)).toThrow("已保留"); expect(fs.existsSync(installed())).toBe(false);
    const stage = fs.readdirSync(state).filter(name => name.startsWith("skill-import-")); expect(stage).toHaveLength(1);
    expect(fs.readFileSync(path.join(state, stage[0], "SKILL.md"), "utf8")).toBe(skill("director-fixture", "2"));
    const parent = path.join(state, "skill-versions/director-fixture"), versions = fs.readdirSync(parent); expect(versions).toHaveLength(1);
    expect(tree(path.join(parent, versions[0]))).toEqual(before);
  });
  it("never removes or replaces an unrelated directory that appears during publication failure", () => {
    manager.importDirectory(source); const before = activeTree(), rename = fs.renameSync.bind(fs); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2"));
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from).includes("skill-import-") && String(to) === installed()) {
        fs.mkdirSync(installed()); fs.writeFileSync(path.join(installed(), "leave-this.txt"), "unrelated replacement"); throw Error("fixture competing directory");
      }
      return rename(from, to);
    });
    expect(() => manager.importDirectory(source)).toThrow("已保留"); expect(fs.readFileSync(path.join(installed(), "leave-this.txt"), "utf8")).toBe("unrelated replacement");
    const parent = path.join(state, "skill-versions/director-fixture"); expect(tree(path.join(parent, fs.readdirSync(parent)[0]))).toEqual(before);
    expect(fs.readdirSync(state).filter(name => name.startsWith("skill-import-"))).toHaveLength(1);
  });
  it("does not let unknown record fields override verified package identity or enable a Skill", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(installed(), ".xinying-skill.json"), JSON.stringify({ source, enabled: "true", installedAt: "fixture", name: "foreign-fixture", path: "external" }));
    expect(manager.get("director-fixture")).toMatchObject({ name: "director-fixture", enabled: false, path: path.join(installed(), "SKILL.md") });
  });
  it("can repair a damaged active package by explicitly rolling back a valid complete backup", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2")); const updated = manager.importDirectory(source);
    fs.writeFileSync(path.join(installed(), "skills/camera/SKILL.md"), "damaged active child"); const broken = activeTree();
    expect(manager.list()[0].loadError).toBeTruthy(); const repaired = manager.rollback("director-fixture", updated.previousVersions[0])[0];
    expect(repaired).toMatchObject({ version: "1", enabled: true }); expect(repaired.loadError).toBeUndefined();
    expect(tree(path.join(state, "skill-versions/director-fixture", repaired.previousVersions[0]))).toEqual(broken);
  });
  it("refuses linked source resources without touching active or external fixture files", () => {
    manager.importDirectory(source); const before = activeTree(), external = path.join(root, "external"); fs.mkdirSync(external); fs.writeFileSync(path.join(external, "keep.txt"), "keep fixture");
    fs.symlinkSync(external, path.join(source, "linked-resource"), "junction");
    expect(() => manager.importDirectory(source)).toThrow("链接"); expect(activeTree()).toEqual(before); expect(fs.readFileSync(path.join(external, "keep.txt"), "utf8")).toBe("keep fixture");
  });
  it("does not traverse a redirected backup parent during rollback", () => {
    manager.importDirectory(source); fs.writeFileSync(path.join(source, "SKILL.md"), skill("director-fixture", "2")); const updated = manager.importDirectory(source);
    const parent = path.join(state, "skill-versions/director-fixture"), moved = path.join(root, "moved-backups"), before = activeTree();
    fs.renameSync(parent, moved); fs.symlinkSync(moved, parent, "junction"); const saved = tree(moved);
    expect(() => manager.rollback("director-fixture", updated.previousVersions[0])).toThrow("链接"); expect(activeTree()).toEqual(before); expect(tree(moved)).toEqual(saved);
    expect(manager.list()[0]).toMatchObject({ version: "2", enabled: true, previousVersions: [] });
  });
  it("refuses hardlinked install records instead of modifying their other path", () => {
    manager.importDirectory(source); const record = path.join(installed(), ".xinying-skill.json"), external = path.join(root, "saved-record.json"); fs.linkSync(record, external);
    const before = fs.readFileSync(external); expect(() => manager.setEnabled("director-fixture", true)).toThrow("独立普通文件"); expect(fs.readFileSync(external)).toEqual(before);
  });
  it("preserves the old enabled state if atomic record publication fails", () => {
    manager.importDirectory(source); const record = path.join(installed(), ".xinying-skill.json"), before = fs.readFileSync(record), rename = fs.renameSync.bind(fs);
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { if (String(to) === record) throw Error("fixture atomic record publish failure"); return rename(from, to); });
    expect(() => manager.setEnabled("director-fixture", false)).toThrow("atomic record"); expect(fs.readFileSync(record)).toEqual(before); expect(manager.get("director-fixture").enabled).toBe(true);
    expect(fs.readdirSync(installed()).filter(name => name.startsWith(".xinying-skill-"))).toEqual([]);
  });
  it("cleans only its newly created record when writing is interrupted, without changing the active tree", () => {
    manager.importDirectory(source); const before = activeTree(), write = fs.writeFileSync.bind(fs);
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, value, ...options) => { if (typeof file === "number") throw Error("fixture interrupted record write"); return write(file, value, ...options); });
    expect(() => manager.setEnabled("director-fixture", false)).toThrow("interrupted record"); expect(activeTree()).toEqual(before);
  });
});
