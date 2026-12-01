const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, generationAttempts = 0, pickers = 0, accept = false, approve = false;
const confirmations = [];
globalThis.fetch = async () => { network++; throw Error("No external network"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("No external network"); }; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("No subprocesses"); };
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js"), { AiSkillManager } = load("main/ai/skills.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { network++; callback({ cancel: true }); } else callback({}); });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const secrets = { available: () => false, encrypt() { throw Error("No key"); }, decrypt() { throw Error("No key"); } }, store = new AiStore(db, secrets), privateRoot = path.join(temporary, "private-engine");
  const ai = new AiDirectorService(store, new AiRuntime(privateRoot, () => path.join(temporary, "NO-ENGINE")), () => { throw Error("NO MODEL"); }, core, null);
  const project = core.createProject({ name: "技能更新隔离验收", prompt: "工作台原稿不得改变" }), projectBefore = core.getProject(project.id);
  const id = store.create(project.id).conversation.id; store.update(id, { draft: "下一条导演草稿保留", skillName: null }); const conversationBefore = store.getConversation(id);
  const source = path.join(temporary, "source"), candidate = path.join(temporary, "new-source");
  const main = version => `---\nname: director-fixture\ndescription: 完整导演技能 · 隔离更新验收\nversion: '${version}'\nlicense: MIT\n---\nNever run code while updating.\n`;
  fs.mkdirSync(path.join(source, "scripts"), { recursive: true }); fs.writeFileSync(path.join(source, "SKILL.md"), main("1"));
  fs.writeFileSync(path.join(source, "scripts/never.cjs"), 'throw Error("MUST NOT RUN");');
  ai.skillManager.importDirectory(source); ai.skillManager.setEnabled("director-fixture", false); fs.cpSync(source, candidate, { recursive: true });
  fs.writeFileSync(path.join(candidate, "SKILL.md"), main("2") + "\n[Existing](assets/new.bin) [Missing](assets/missing.png) [Outside](../not-authorized.txt)\n");
  fs.mkdirSync(path.join(candidate, "assets/empty"), { recursive: true }); fs.writeFileSync(path.join(candidate, "assets/new.bin"), Buffer.from([0, 255, 7]));
  fs.mkdirSync(path.join(candidate, "agents")); fs.writeFileSync(path.join(candidate, "agents/openai.yaml"), "dependencies:\n  tools:\n    - type: mcp\n      value: fixture_docs\n      transport: streamable_http\n      url: https://user:FIXTURE_SECRET@example.invalid/mcp?key=FIXTURE_SECRET\n");
  fs.writeFileSync(path.join(candidate, "SKILL.json"), JSON.stringify({ interface: { displayName: "FIXTURE_SECRET" }, dependencies: { tools: [{ type: "env_var", value: "FIXTURE_ACCESS_KEY", description: "FIXTURE_SECRET" }] } }));
  fs.writeFileSync(path.join(candidate, "package.json"), JSON.stringify({ engines: { node: ">=22 <25" }, dependencies: { "fixture-never-installed": "https://user:FIXTURE_SECRET@example.invalid/pkg.tgz" }, scripts: { postinstall: 'throw Error("NEVER RUN")' } }));
  fs.writeFileSync(path.join(candidate, "requirements.txt"), "Pillow>=11\n--index-url https://user:FIXTURE_SECRET@example.invalid/simple\n");
  const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"), sourceHash = hash(path.join(source, "SKILL.md"));
  dialog.showOpenDialog = async (_window, options) => { assert.equal(options.title, "选择 director-fixture 的新版完整文件夹（先预览）"); pickers++; return { canceled: !accept, filePaths: accept ? [candidate] : [] }; };
  dialog.showMessageBox = async (_window, options) => {
    if (options.title !== "确认更新完整 Skill") { generationAttempts++; throw Error("No generation or script confirmations"); }
    assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0); assert.ok(options.signal instanceof AbortSignal);
    confirmations.push({ title: options.title, detail: options.detail, response: approve ? 1 : 0 }); return { response: approve ? 1 : 0 };
  };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: new Date().toISOString() }) }, {}, { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" })); ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const check = () => {
    assert.deepEqual(core.getProject(project.id), projectBefore); assert.deepEqual(store.getConversation(id), conversationBefore); assert.equal(hash(path.join(source, "SKILL.md")), sourceHash);
    const skill = ai.skillManager.get("director-fixture");
    return { network, subprocesses, generationAttempts, pickers, confirmations, jobs: core.listJobs().length, version: skill.version, enabled: skill.enabled, backups: skill.previousVersions.length,
      draftPreserved: true, sourcePreserved: true, projectPreserved: true, resourceInspection: skill.resourceInspection, dependencyInspection: skill.dependencyInspection,
      candidateVersion: fs.readFileSync(path.join(candidate, "SKILL.md"), "utf8").includes("version: '9'") ? "9" : "2" };
  };
  globalThis.skillUpdateFixture = {
    accept: value => { accept = value; }, approve: value => { approve = value; }, enable: value => ai.skillManager.setEnabled("director-fixture", value),
    mutateSource: () => fs.writeFileSync(path.join(candidate, "SKILL.md"), main("9")), stats: check,
    shutdown: async () => {
      const before = check(); dispose(); await ai.shutdown(); db.close(); const reopened = new XinyingDatabase(paths.databasePath);
      assert.deepEqual(new AiStore(reopened, secrets).getConversation(id), conversationBefore); reopened.close();
      const skill = new AiSkillManager(privateRoot).get("director-fixture"); assert.equal(skill.version, "2"); assert.equal(skill.enabled, false); assert.equal(skill.previousVersions.length, 1);
      assert.equal(skill.resourceInspection.issueCount, 2); assert.equal(skill.resourceInspection.toolCount, 2); assert.equal(JSON.stringify(skill.resourceInspection).includes("FIXTURE_SECRET"), false);
      assert.deepEqual(skill.resourceInspection.tools.map(tool => [tool.document, tool.name]), [["SKILL.json", "FIXTURE_ACCESS_KEY"], ["agents/openai.yaml", "fixture_docs"]]);
      assert.equal(skill.dependencyInspection.packageCount, 2); assert.equal(skill.dependencyInspection.checkedManifests, 2); assert.equal(skill.dependencyInspection.runtimes[0].state, "compatible"); assert.equal(JSON.stringify(skill.dependencyInspection).includes("FIXTURE_SECRET"), false);
      assert.equal(fs.readFileSync(path.join(privateRoot, "engine/skills/director-fixture/assets/new.bin")).equals(Buffer.from([0, 255, 7])), true);
      assert.ok(fs.statSync(path.join(privateRoot, "engine/skills/director-fixture/assets/empty")).isDirectory());
      assert.equal(fs.readdirSync(privateRoot).some(name => name.startsWith("skill-import-")), false);
      return { ...before, sqliteReopened: true, skillReopened: true, exactBinaryAndEmptyDirectory: true, noPendingCandidate: true };
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
