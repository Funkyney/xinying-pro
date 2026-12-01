const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) { if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden"); return originalLoad.call(this, request, parent, isMain); };
let network = 0, generationAttempts = 0, confirmations = 0, prohibitedProcesses = 0, holdNext = false;
const probes = [], releases = new Map(), children = new Set();
globalThis.fetch = async () => { network++; throw Error("No network"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("No network"); }; }
const cp = require("node:child_process"), actualSpawn = cp.spawn;
for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) cp[name] = () => { prohibitedProcesses++; throw Error("Only the two fixed built-in probes are permitted"); };
const load = file => require(path.join(repo, "dist-electron", file));
const resolution = load("main/ai/skill-dependency-resolution.js"), { resolveAiPythonRuntime } = load("main/ai/python-runtime.js");
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
const hashTree = root => {
  const files = []; const visit = folder => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.isDirectory()) visit(file); else files.push([path.relative(root, file), crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")]); } }; visit(root); return files.sort();
};
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { network++; callback({ cancel: true }); } else callback({}); });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const secrets = { available: () => false, encrypt() { throw Error("No key"); }, decrypt() { throw Error("No key"); } }, store = new AiStore(db, secrets);
  const ai = new AiDirectorService(store, new AiRuntime(path.join(temporary, "private"), () => path.join(temporary, "NO-ENGINE")), () => { throw Error("No model"); }, core, null);
  const project = core.createProject({ name: "技能依赖定位验收", prompt: "工作台草稿保持" }), projectBefore = core.getProject(project.id), id = store.create(project.id).conversation.id;
  store.update(id, { draft: "导演下一条草稿保持", skillName: null }); const conversationBefore = store.getConversation(id);
  const source = path.join(temporary, "source"), marker = path.join(temporary, "UNTRUSTED_EXECUTED");
  const write = (relative, text) => { const file = path.join(source, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  write("SKILL.md", "---\nname: resolution-fixture\ndescription: 按具体脚本检查真实运行路径，不执行技能或依赖代码\nversion: '1'\n---\n");
  const evilNode = `require('node:fs').writeFileSync(${JSON.stringify(marker)},'BAD');throw Error('NEVER RUN');`, evilPython = `open(${JSON.stringify(marker)},'w').write('BAD')\nraise RuntimeError('NEVER RUN')\n`;
  write("scripts/main.cjs", "require('fixture-package');\nimport('fixture-package/sub');\nrequire('fixture-package/sub');\nrequire.resolve('fixture-node-missing');\nif(false)require('fixture-optional-missing');\nimport('@fixture/scoped/entry');\nrequire('./relative_ignored');\nimport(SECRET_DYNAMIC);\nimport('https://SECRET_ADDRESS@example.invalid/a');\n" + evilNode);
  write("scripts/main.py", "import sys, json\nimport fixture_python\nfrom fixture_parent.child_missing import not_a_member\nimport fixture_python_missing\nif False:\n import fixture_optional_missing\nfrom . import relative_ignored\n__import__('SECRET_DYNAMIC')\n" + evilPython);
  write("scripts/fixture_parent/__init__.py", evilPython);
  write("startup.cjs", evilNode); write("sitecustomize.py", evilPython);
  write("package.json", JSON.stringify({ dependencies: { "fixture-package": "^1.0.0", "fixture-absent": "*", "fixture-prerelease": ">=2.0.0-beta.1 <3" }, peerDependencies: { "fixture-package": ">=2" }, optionalDependencies: { "fixture-package": "latest" }, scripts: { postinstall: evilNode } }));
  write("node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"1.2.3","exports":{".":{"require":"./main.cjs","import":"./main.mjs"},"./sub":{"import":"./sub.mjs"}}}'); write("node_modules/fixture-package/main.cjs", evilNode); write("node_modules/fixture-package/main.mjs", evilNode); write("node_modules/fixture-package/sub.mjs", evilNode);
  write("node_modules/@fixture/scoped/package.json", '{"name":"@fixture/scoped","version":"1.0.0","exports":{"./entry":"./entry.mjs"}}'); write("node_modules/@fixture/scoped/entry.mjs", evilNode);
  write("node_modules/@babel/parser/package.json", '{"name":"@babel/parser","version":"99.0.0","main":"index.cjs"}'); write("node_modules/@babel/parser/index.cjs", evilNode);
  write("node_modules/fixture-prerelease/package.json", '{"name":"fixture-prerelease","version":"2.0.0-beta.2+fixture.1","exports":{"import":"./main.mjs"}}'); write("node_modules/fixture-prerelease/main.mjs", evilNode);
  const pythonRequirements = "fixture-python>=2\nfixture-python<2\nfixture-python>=2; sys_platform == 'SECRET_MARKER'\nfixture-python @ https://SECRET_ADDRESS@example.invalid/a.whl\nfixture-python-missing\n";
  write("requirements.txt", pythonRequirements); write("scripts/fixture_python-2.3.4.dist-info/METADATA", "Metadata-Version: 2.1\nName: fixture-python\nVersion: 2.3.4\n\nNo import performed.\n"); write("scripts/fixture_python/__init__.py", evilPython);
  ai.skillManager.importDirectory(source); const sourceBefore = hashTree(source), skillBefore = hashTree(path.join(ai.skillManager.skillRoot, "resolution-fixture"));
  process.env.OPENAI_API_KEY = "FIXTURE_SECRET_MUST_NOT_INHERIT"; process.env.NODE_OPTIONS = "--require " + path.join(source, "startup.cjs"); process.env.PYTHONPATH = source;
  const python = resolveAiPythonRuntime().executable;
  cp.spawn = (executable, args, options) => {
    const node = executable === process.execPath && JSON.stringify(args) === JSON.stringify(["--input-type=module", "--experimental-import-meta-resolve", "-e", resolution.AI_SKILL_NODE_RESOLUTION_PROBE]);
    const py = executable === python && JSON.stringify(args) === JSON.stringify(["-I", "-S", "-B", "-X", "utf8", "-c", resolution.AI_SKILL_PYTHON_RESOLUTION_PROBE]);
    if (!node && !py) { prohibitedProcesses++; throw Error("Unknown subprocess forbidden"); }
    assert.equal(options.shell, false); assert.equal(options.windowsHide, true); assert.equal(options.env.PATH, "");
    assert.ok(!Object.keys(options.env).some(key => /KEY|TOKEN|PROXY|NODE_OPTIONS|PYTHONPATH|USERPROFILE|APPDATA/i.test(key)));
    assert.equal(options.cwd, path.join(ai.skillManager.skillRoot, "resolution-fixture"));
    const child = actualSpawn(executable, args, options), row = { runtime: node ? "node" : "python", closed: false, code: null, signal: null, held: holdNext };
    let output = ""; child.stdout.on("data", chunk => { output = (output + chunk).slice(0, 128 * 1024); });
    const index = probes.push(row) - 1; children.add(child);
    if (holdNext) { holdNext = false; const end = child.stdin.end.bind(child.stdin); child.stdin.end = (...values) => { releases.set(index, () => end(...values)); return child.stdin; }; }
    child.once("close", (code, signal) => { row.closed = true; row.code = code; row.signal = signal; if (code === 0) { try { const receipt = JSON.parse(output); row[py ? 'pythonImports' : 'nodeImports'] = receipt[py ? 'pythonImports' : 'nodeImports']; } catch { row.invalidReceipt = true; } } children.delete(child); releases.delete(index); }); return child;
  };
  dialog.showOpenDialog = async () => { throw Error("No file picker needed"); }; dialog.showMessageBox = async () => { confirmations++; throw Error("No script execution or generation approval allowed"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: new Date().toISOString() }) }, {}, { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" })); ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const check = () => {
    assert.deepEqual(core.getProject(project.id), projectBefore); assert.deepEqual(store.getConversation(id), conversationBefore); assert.deepEqual(hashTree(source), sourceBefore); assert.equal(fs.existsSync(marker), false);
    assert.equal(core.listJobs().length, 0); assert.equal(db.db.prepare("SELECT count(*) AS count FROM ai_script_runs").get().count, 0);
    return { network, generationAttempts, confirmations, prohibitedProcesses, probes: structuredClone(probes), liveProbeProcesses: children.size, jobs: 0, scriptRuns: 0, originalSourcePreserved: true, projectPreserved: true, draftPreserved: true, untrustedCodeExecuted: false };
  };
  globalThis.skillResolutionFixture = { stats: check, hold: () => { holdNext = true; }, release: index => { const action = releases.get(index); assert.ok(action); releases.delete(index); action(); },
    drain: async () => { await Promise.all([...children].map(child => new Promise(resolve => child.once("close", resolve)))); },
    change: () => fs.appendFileSync(path.join(ai.skillManager.skillRoot, "resolution-fixture/requirements.txt"), "\n"),
    restore: () => fs.writeFileSync(path.join(ai.skillManager.skillRoot, "resolution-fixture/requirements.txt"), pythonRequirements),
    shutdown: async () => { dispose(); await ai.shutdown(); const before = check(); assert.equal(children.size, 0); assert.deepEqual(hashTree(path.join(ai.skillManager.skillRoot, "resolution-fixture")), skillBefore); db.close();
      const reopened = new XinyingDatabase(paths.databasePath); assert.deepEqual(new AiStore(reopened, secrets).getConversation(id), conversationBefore); reopened.close(); return { ...before, sqliteReopened: true, installedSkillContentPreserved: true }; },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
