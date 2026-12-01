const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
(async () => {
  assert.ok(process.versions.electron);
  const [resources, temporary, skillSource] = process.argv.slice(2);
  const app = path.join(resources, "app.asar"), modules = path.join(app, "dist-electron");
  const { bundledCodexBinary } = require(path.join(modules, "main/ai/security.js"));
  assert.ok(fs.statSync(bundledCodexBinary()).isFile());
  assert.ok(fs.statSync(path.join(resources, "codex-skills/xinying-pro-generate/SKILL.md")).isFile());
  const result = await require("./probe.cjs")({ modules, resources, temporary, skillSource });
  process.stdout.write(JSON.stringify({ ...result, actualPackagedExecutable: true, asarModules: true, bundledDirectorEnginePresent: true, existingSkillResourcesPreserved: true }) + "\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
