const assert = require("node:assert/strict"), path = require("node:path"), fs = require("node:fs");
(async () => {
  assert.ok(process.versions.electron);
  const [resources, temporary] = process.argv.slice(2);
  const load = name => require(path.join(resources, "app.asar/dist-electron", name));
  const { AiSkillManager } = load("main/ai/skills.js");
  const { prepareBundledSkills, verifyBundledSkill } = load("main/ai/bundled-skills.js");
  const manifest = load("shared/bundled-skills.json");
  const skills = new AiSkillManager(path.join(temporary, "ai-director"));
  prepareBundledSkills(skills, resources);
  const skill = skills.get("seedance-20");
  assert.equal(skill.enabled, true); assert.equal(skill.fileCount, 202); assert.equal(skill.missingReferences.length, 0);
  assert.equal(skill.version, "6.6.0"); assert.equal(skill.license, "MIT");
  assert.ok(skills.readReference([skill.name], "[skill:seedance-prompt]").text.includes("seedance-prompt"));
  verifyBundledSkill(path.join(resources, "bundled-skills", skill.name), manifest.skills[0]);
  skills.setEnabled(skill.name, false); prepareBundledSkills(skills, resources); assert.equal(skills.get(skill.name).enabled, false);
  const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
  const { OfficialMcpService } = load("main/official-mcp/service.js");
  const { OfficialRuntime } = load("main/official-mcp/runtime.js");
  const paths = createAppPaths(path.join(temporary, "business")), database = new XinyingDatabase(paths.databasePath);
  const core = new XinyingService(database, paths), runtime = new OfficialRuntime(paths.dataDir);
  let platformCalls = 0, authCalls = 0;
  const oauth = { connecting: false, store: { read: () => null, available: () => true },
    connect: async () => { authCalls++; throw Error("Unexpected OAuth"); }, disconnect: () => {}, accessToken: async () => { throw Error("Unexpected credentials"); } };
  const official = new OfficialMcpService(core, oauth, runtime, { callTool: async () => { platformCalls++; throw Error("Unexpected platform mutation/read"); }, reset: () => {} });
  try {
    const setup = official.prepareRuntime(); assert.equal(official.prepareRuntime(), setup);
    const pendingStatus = await official.status(); assert.equal(pendingStatus.busy, false); assert.equal(pendingStatus.runtimeSetup.phase, "checking");
    await setup;
    const ready = await official.status(); assert.equal(ready.runtimeAvailable, true); assert.equal(ready.runtimeSetup.phase, "ready"); assert.equal(ready.connected, false);
    const reused = fs.statSync(runtime.installation.binary).mtimeMs;
    await official.prepareRuntime(); assert.equal(fs.statSync(runtime.installation.binary).mtimeMs, reused);
    assert.deepEqual(core.listJobs(), []); assert.equal(platformCalls, 0); assert.equal(authCalls, 0);
    console.log(JSON.stringify({ ok: true, arch: process.arch, completeSkillFiles: skill.fileCount, skillVersion: skill.version,
      officialRuntimeDownloadedAndExecuted: true, existingRuntimeReused: true, platformCalls, authCalls, realModelCalls: 0,
      productionProfileAccessed: false, noSystemNodeOrNpmRequired: true }));
  } finally { await official.drain(); database.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
