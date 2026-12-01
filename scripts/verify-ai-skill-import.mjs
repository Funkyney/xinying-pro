import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AiSkillManager } from "../dist-electron/main/ai/skills.js";

const sourceArgument = process.argv[2];
if (!sourceArgument || !path.isAbsolute(sourceArgument)) throw new Error("用法：node scripts/verify-ai-skill-import.mjs <已授权的完整 Skill 绝对路径>");
const source = fs.realpathSync(sourceArgument);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-ai-skill-proof-"));
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), output = path.join(repo, "test-results/ai-skill-import/report.json");
function inventory(root) {
  const entries = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if ([".git", ".DS_Store", ".xinying-skill.json"].includes(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("验证源不允许链接");
      const relative = path.relative(root, file).split(path.sep).join("/"), stat = fs.lstatSync(file);
      if (stat.isDirectory()) { entries.push({ path: relative, kind: "directory", size: 0 }); walk(file); }
      else {
        assert.equal(stat.isFile(), true, "No special files");
        entries.push({ path: relative, kind: "file", size: stat.size, sha256: createHash("sha256").update(fs.readFileSync(file)).digest("hex") });
      }
    }
  };
  walk(root); return entries.sort((a, b) => a.path.localeCompare(b.path));
}
try {
  const before = inventory(source);
  const manager = new AiSkillManager(path.join(temporary, "pro"));
  const skill = manager.importDirectory(source);
  assert.deepEqual(inventory(path.dirname(skill.path)), before, "导入副本必须逐文件、逐字节一致");
  assert.deepEqual(inventory(source), before, "原 Skill 不得被改动");
  assert.equal(skill.missingReferences.length, 0, `缺失依赖：${skill.missingReferences.join(", ")}`);
  const repeated = manager.importDirectory(source);
  assert.equal(repeated.previousVersions.length, 1);
  manager.rollback(skill.name, repeated.previousVersions[0]);
  assert.deepEqual(inventory(path.dirname(manager.get(skill.name).path)), before);
  assert.deepEqual(inventory(source), before);
  const children = before.filter(item => item.kind === "file" && item.path.endsWith("/SKILL.md"));
  let nestedFailurePreservedActive = false;
  if (children.length) {
    const invalid = path.join(temporary, "invalid-source"); fs.cpSync(source, invalid, { recursive: true, errorOnExist: true });
    fs.writeFileSync(path.join(invalid, children[0].path), "Intentionally invalid subskill fixture; never execute.\n");
    const activeBefore = inventory(path.dirname(skill.path)), versionsBefore = manager.get(skill.name).previousVersions;
    assert.throws(() => manager.importDirectory(invalid));
    assert.deepEqual(inventory(path.dirname(skill.path)), activeBefore); assert.deepEqual(manager.get(skill.name).previousVersions, versionsBefore);
    nestedFailurePreservedActive = true;
  }
  manager.setEnabled(skill.name, false); assert.equal(manager.importDirectory(source).enabled, false);
  const installedRecord = fs.readFileSync(path.join(path.dirname(skill.path), ".xinying-skill.json"));
  const oldVersions = new Set(manager.get(skill.name).previousVersions); assert.deepEqual(manager.remove(skill.name), []);
  const retained = manager.listBackups().items.filter(item => item.name === skill.name && item.versionId && !oldVersions.has(item.versionId));
  assert.equal(retained.length, 1); const versionId = retained[0].versionId;
  const inspection = manager.inspectBackup(skill.name, versionId); assert.ok(inspection.token); assert.equal(inspection.current.installed, false); assert.equal(inspection.skill.enabled, false);
  manager.restoreBackup(skill.name, versionId, inspection.token);
  assert.equal(manager.get(skill.name).enabled, false); assert.deepEqual(inventory(path.dirname(skill.path)), before);
  assert.deepEqual(fs.readFileSync(path.join(path.dirname(skill.path), ".xinying-skill.json")), installedRecord);
  assert.deepEqual(inventory(source), before);
  const report = { name: skill.name, version: skill.version, license: skill.license, fileCount: before.filter(item => item.kind === "file").length,
    directoryCount: before.filter(item => item.kind === "directory").length, totalBytes: before.reduce((total, item) => total + item.size, 0), subskills: children.length,
    missingReferences: skill.missingReferences, exactHashMatch: true, sourceUnmodified: true, updateAndRollbackVerified: true, emptyDirectoriesIncludedInInventory: true,
    nestedFailurePreservedActive, disabledStatePreservedOnUpdate: true, uninstalledBackupDiscoveredInspectedAndRestored: true, restoredInstallRecordByteExact: true,
    scriptsExecuted: false, realModelRequests: 0, installedIntoUserApp: false,
    compiledManagerSha256: createHash("sha256").update(fs.readFileSync(path.join(repo, "dist-electron/main/ai/skills.js"))).digest("hex"), inventory: before };
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, inventory: undefined, report: output }, null, 2));
} finally {
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-ai-skill-proof-/); assert.equal(fs.realpathSync(temporary), temporary);
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
