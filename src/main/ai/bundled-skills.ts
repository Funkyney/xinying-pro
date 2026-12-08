import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import manifest from "../../shared/bundled-skills.json";
import type { AiSkillManager } from "./skills";

/** Fixed application resources only; never discover or import host Skills.
 * Hash every file, including scripts, nested Skills, assets and the license.
 * Importing instructions grants no script, file, network or generation rights. */
export function verifyBundledSkill(root: string, expected: { name: string; version: string; fileCount: number; treeSha256: string }): void {
  const files: string[] = [];
  const visit = (directory: string, depth = 0) => {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || depth > 24) throw Error("内置技能目录无法核验");
    for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name), entry = fs.lstatSync(file);
      if (entry.isSymbolicLink()) throw Error("内置技能包含链接，未导入");
      if (entry.isDirectory()) visit(file, depth + 1);
      else if (entry.isFile() && entry.size <= 50 * 1024 * 1024 && files.length < 5000) files.push(path.relative(root, file).replace(/\\/g, "/"));
      else throw Error("内置技能文件无法核验");
    }
  };
  visit(root);
  const hash = createHash("sha256");
  for (const relative of files.sort()) {
    const digest = createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");
    hash.update(`${relative}\0${digest}\n`);
  }
  if (files.length !== expected.fileCount || hash.digest("hex") !== expected.treeSha256) throw Error("内置技能完整性校验失败，未导入；可在技能库手动导入完整包");
}

export function prepareBundledSkills(manager: AiSkillManager, resources: string): void {
  if (manifest.schema !== 1) throw Error("内置技能清单版本无效");
  for (const entry of manifest.skills) {
    const source = path.join(resources, "bundled-skills", entry.name);
    manager.initializeBundled(entry.name, () => {
      verifyBundledSkill(source, entry);
      const installed = manager.importDirectory(source);
      if (installed.name !== entry.name || installed.version !== entry.version) throw Error("内置技能身份不一致");
    });
  }
}
