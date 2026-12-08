import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";
import { prepareBundledSkills, verifyBundledSkill } from "../src/main/ai/bundled-skills";
import manifest from "../src/shared/bundled-skills.json";

const roots: string[] = [];
const manager = () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-bundled-skill-")); roots.push(root);
  return new AiSkillManager(root);
};
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) {
  if (!path.basename(root).startsWith("xinying-bundled-skill-")) throw Error("Not our fixture");
  fs.rmSync(root, { recursive: true, force: true });
} });

describe("complete, consent-preserving bundled Seedance20 initialization", () => {
  it("verifies all 202 upstream files and ships the MIT copyright/license unchanged", () => {
    const source = path.resolve("bundled-skills/seedance-20");
    expect(() => verifyBundledSkill(source, manifest.skills[0])).not.toThrow();
    expect(fs.readFileSync(path.join(source, "LICENSE"), "utf8")).toContain("Copyright (c) 2026 Iamemily2050");
    expect(JSON.parse(fs.readFileSync("package.json", "utf8")).build.extraResources).toContainEqual(expect.objectContaining({ from: "bundled-skills", to: "bundled-skills" }));
  });
  it("installs the complete package enabled into a clean Pro-only profile with working nested references", () => {
    const skills = manager(); prepareBundledSkills(skills, process.cwd());
    const skill = skills.get("seedance-20");
    expect(skill).toMatchObject({ enabled: true, version: "6.6.0", fileCount: 202, license: "MIT", missingReferences: [] });
    expect(skill.path.startsWith(skills.skillRoot + path.sep)).toBe(true);
    expect(skills.readReference([skill.name], "[skill:seedance-prompt]").text).toContain("seedance-prompt");
    expect(skills.readReference([skill.name], "[ref:capability-map]").text.length).toBeGreaterThan(100);
    const importer = vi.spyOn(skills, "importDirectory"); prepareBundledSkills(skills, process.cwd()); expect(importer).not.toHaveBeenCalled();
  });
  it("never overwrites edits, re-enables a disabled skill or removes other user skills", () => {
    const skills = manager(); prepareBundledSkills(skills, process.cwd()); skills.setEnabled("seedance-20", false);
    const file = skills.get("seedance-20").path; fs.appendFileSync(file, "\nUser customization\n");
    const before = fs.readFileSync(file); prepareBundledSkills(skills, process.cwd());
    expect(fs.readFileSync(file)).toEqual(before); expect(skills.get("seedance-20").enabled).toBe(false);
  });
  it("preserves pre-existing packages even without a prior initialization receipt", () => {
    const skills = manager(); skills.importDirectory(path.resolve("bundled-skills/seedance-20"));
    skills.setEnabled("seedance-20", false); const before = fs.readFileSync(skills.get("seedance-20").path);
    const importer = vi.spyOn(skills, "importDirectory"); prepareBundledSkills(skills, path.resolve("missing-resources"));
    expect(importer).not.toHaveBeenCalled(); expect(fs.readFileSync(skills.get("seedance-20").path)).toEqual(before);
    expect(skills.get("seedance-20").enabled).toBe(false);
  });
  it("respects deliberate uninstall on subsequent starts and upgrades", () => {
    const skills = manager(); prepareBundledSkills(skills, process.cwd()); skills.remove("seedance-20");
    prepareBundledSkills(skills, process.cwd()); expect(skills.list()).toEqual([]);
  });
  it("does not persist success after missing/corrupt resources and can recover on next start", () => {
    const skills = manager(); expect(() => prepareBundledSkills(skills, path.resolve("missing-resources"))).toThrow();
    expect(skills.list()).toEqual([]); prepareBundledSkills(skills, process.cwd()); expect(skills.get("seedance-20").enabled).toBe(true);
    expect(() => verifyBundledSkill(path.resolve("bundled-skills/seedance-20"), { ...manifest.skills[0], treeSha256: "0".repeat(64) })).toThrow("完整性");
  });
  it("does not follow a corrupt receipt or turn corruption into permission to overwrite", () => {
    const skills = manager(), root = path.dirname(path.dirname(skills.skillRoot));
    fs.writeFileSync(path.join(root, "bundled-skills-v1.json"), "invalid");
    const importer = vi.spyOn(skills, "importDirectory"); expect(() => prepareBundledSkills(skills, process.cwd())).toThrow();
    expect(importer).not.toHaveBeenCalled();
  });
});
