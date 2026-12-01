// Actual approved imports, not a new product execution path. Entirely isolated
// synthetic Skill; native dependency is copied from this repo's existing package.
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const cp = require("node:child_process"), { createHash, randomUUID } = require("node:crypto");
const [repo, temporary] = process.argv.slice(2), actualSpawn = cp.spawn;
assert.equal(process.platform, "win32"); assert.equal(process.arch, "x64"); assert.equal(process.env.PATH, "");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const inventory = root => {
  const result = []; const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name); assert.equal(entry.isSymbolicLink(), false);
      if (entry.isDirectory()) visit(file); else { assert.ok(entry.isFile()); result.push([path.relative(root, file).split(path.sep).join("/"), sha(fs.readFileSync(file))]); }
    }
  }; visit(root); return result.sort((a, b) => a[0].localeCompare(b[0]));
};
let networkCalls = 0, forbiddenProcesses = 0;
const noNetwork = () => { networkCalls++; throw Error("No external network in synthetic runtime verification"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const mod = require(name); mod.request = noNetwork; mod.get = noNetwork; }
for (const name of ["exec", "execFile", "execSync", "execFileSync", "spawnSync", "fork"]) cp[name] = () => { forbiddenProcesses++; throw Error("No shell, installer or unknown child"); };
const modules = path.join(repo, "dist-electron"), load = name => require(path.join(modules, name));
const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
const { AiSkillManager } = load("main/ai/skills.js"), { AiWorkspaceService } = load("main/ai/workspace.js");
const { AiWorkspaceScripts } = load("main/ai/workspace-scripts.js"), { AiToolServer } = load("main/ai/tool-server.js");
const { resolveAiPythonRuntime } = load("main/ai/python-runtime.js");
const resolution = load("main/ai/skill-dependency-resolution.js");
const { aiScriptTools } = load("main/ai/script-tools.js");

(async () => {
  const source = path.join(temporary, "synthetic-source"), project = path.join(temporary, "授权工作区"); fs.mkdirSync(project);
  const write = (relative, text) => { const file = path.join(source, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { flag: "wx" }); };
  write("SKILL.md", "---\nname: runtime-fixture\ndescription: Synthetic confirmed dependency import verification\nlicense: MIT\n---\nRead and independently confirm every script before running.\n");
  write("package.json", JSON.stringify({ dependencies: { "fixture-dual": "^1.0.0", "fixture-broken": "^1.0.0", "fixture-broken-esm": "^1.0.0", "fixture-native-broken": "^1.0.0", "better-sqlite3": "13.0.3" }, scripts: { postinstall: "NEVER_EXECUTE_INSTALL_HOOK" } }));
  const pkg = (name, exports, files) => {
    write(`node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", exports }));
    for (const [file, text] of Object.entries(files)) write(`node_modules/${name}/${file}`, text);
  };
  pkg("fixture-dual", { require: "./index.cjs", import: "./index.mjs" }, { "index.cjs": 'exports.flavor="CJS 相邻依赖";', "index.mjs": 'export const flavor="ESM 相邻依赖";' });
  pkg("fixture-broken", "./index.cjs", { "index.cjs": 'require("fixture-transitive-never-installed");' });
  pkg("fixture-broken-esm", "./index.mjs", { "index.mjs": 'import "fixture-transitive-never-installed";' });
  pkg("fixture-native-broken", "./index.cjs", { "index.cjs": 'require("./invalid.node");', "invalid.node": "SYNTHETIC INVALID NATIVE FILE, NOT AN EXECUTABLE" });
  // Copy only the currently used native package's fixed library/prebuild plus
  // metadata/license. No npm install, build hook, global lookup or new download.
  const nativeRoot = path.join(repo, "node_modules/better-sqlite3"), nativeBinary = path.join(nativeRoot, "prebuilds/win32-x64.node");
  const nativeBefore = inventory(nativeRoot), nativeHash = sha(fs.readFileSync(nativeBinary));
  const copyFile = relative => { const target = `node_modules/better-sqlite3/${relative}`; write(target, fs.readFileSync(path.join(nativeRoot, relative))); };
  for (const [relative] of nativeBefore) if (relative.startsWith("lib/") || ["package.json", "LICENSE", "prebuilds/win32-x64.node"].includes(relative)) copyFile(relative);
  assert.ok(fs.existsSync(path.join(source, "node_modules/better-sqlite3/LICENSE")));
  write("requirements.txt", "fixture-python==1.0.0\nfixture-python-broken==1.0.0\nfixture-py-native==1.0.0\n");
  for (const name of ["fixture_python", "fixture_python_broken", "fixture_py_native"]) write(`scripts/${name}-1.0.0.dist-info/METADATA`, `Metadata-Version: 2.1\nName: ${name.replaceAll("_", "-")}\nVersion: 1.0.0\n\nSynthetic local package.\n`);
  write("scripts/fixture_python/__init__.py", 'value="Python 相邻依赖"\n');
  write("scripts/fixture_python_broken/__init__.py", "import fixture_transitive_never_installed\n");
  write("scripts/fixture_py_native.pyd", "SYNTHETIC INVALID PYTHON EXTENSION, NOT AN EXECUTABLE");
  write("scripts/resource.txt", "相邻参考资料保持");
  const scripts = {
    "good.cjs": 'const {flavor}=require("fixture-dual"), Database=require("better-sqlite3");const db=new Database(":memory:");console.log(JSON.stringify({flavor,value:db.prepare("SELECT 42 AS value").get().value,resource:require("node:fs").readFileSync(require("node:path").join(__dirname,"resource.txt"),"utf8"),path:process.env.PATH,hasKey:!!process.env.OPENAI_API_KEY}));db.close();',
    "good.mjs": 'import {flavor} from "fixture-dual";import Database from "better-sqlite3";const db=new Database(":memory:");console.log(JSON.stringify({flavor,value:db.prepare("SELECT 43 AS value").get().value}));db.close();',
    "broken.cjs": 'require("fixture-broken");',
    "broken.mjs": 'import "fixture-broken-esm";',
    "native.cjs": 'require("fixture-native-broken");',
    "interface.mjs": 'import {notExported} from "fixture-dual";console.log(notExported);',
    "good.py": 'import json,sys,sqlite3,ssl,pathlib\nfrom fixture_python import value\ndb=sqlite3.connect(":memory:")\nprint(json.dumps({"value":value,"nativeSqlite":db.execute("SELECT 44").fetchone()[0],"ssl":bool(ssl.OPENSSL_VERSION),"isolated":sys.flags.isolated,"noSite":sys.flags.no_site,"resource":pathlib.Path(__file__).with_name("resource.txt").read_text(encoding="utf-8")},ensure_ascii=False))\ndb.close()\n',
    "broken.py": 'import fixture_python_broken\n',
    "native.py": 'import fixture_py_native\n',
  };
  for (const [name, text] of Object.entries(scripts)) write(`scripts/${name}`, text);
  const sourceBefore = inventory(source), databasePath = path.join(temporary, "fixture.sqlite3"), db = new XinyingDatabase(databasePath);
  const secretStore = { available: () => false, encrypt: value => value, decrypt: value => value }, store = new AiStore(db, secretStore);
  // RunAsNode has no defaultApp flag. Explicitly select this repo's verified
  // development resources, never installed profiles or a PATH interpreter.
  const python = resolveAiPythonRuntime({ packaged: false, developmentRoot: path.join(repo, "vendor/python-runtime"), pathValue: "" }), skills = new AiSkillManager(path.join(temporary, "skill-state"), () => python);
  const installed = skills.importDirectory(source), skillRoot = path.dirname(installed.path), installedBefore = inventory(skillRoot);
  const id = store.create().conversation.id; store.update(id, { draft: "下一条导演提示词保持", skillName: null });
  const workspace = new AiWorkspaceService(store, db, undefined, undefined, new AiWorkspaceScripts(db, () => ["FIXTURE_ONLY_NEVER_A_REAL_API_KEY"], process.execPath, () => python.executable));
  workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
  const conversationBefore = store.getConversation(id);
  let context = { conversationId: id, skillName: installed.name, turnToken: randomUUID() }, sequence = 0, confirmations = 0, expectedScript;
  const children = new Set(), processes = [];
  cp.spawn = (executable, args, options) => {
    const nodeProbe = executable === process.execPath && JSON.stringify(args) === JSON.stringify(["--input-type=module", "--experimental-import-meta-resolve", "-e", resolution.AI_SKILL_NODE_RESOLUTION_PROBE]);
    const pythonProbe = executable === python.executable && JSON.stringify(args) === JSON.stringify(["-I", "-S", "-B", "-X", "utf8", "-c", resolution.AI_SKILL_PYTHON_RESOLUTION_PROBE]);
    const snapshot = args.find(arg => typeof arg === "string" && path.basename(arg).startsWith(".xinying-script-"));
    const script = expectedScript && snapshot && path.dirname(snapshot) === path.join(skillRoot, "scripts") && fs.readFileSync(snapshot, "utf8") === scripts[expectedScript]
      && (expectedScript.endsWith(".py") ? executable === python.executable && args[0] === "-I" && args[1] === "-S" : executable === process.execPath && args.length === 1);
    if (!nodeProbe && !pythonProbe && !script) { forbiddenProcesses++; throw Error("Unexpected process blocked"); }
    assert.equal(options.shell, false); assert.equal(options.windowsHide, true); assert.equal(options.env.PATH, "");
    assert.ok(!Object.keys(options.env).some(key => /KEY|TOKEN|PROXY|NODE_OPTIONS|PYTHONPATH/i.test(key)));
    const child = actualSpawn(executable, args, options), row = { kind: nodeProbe || pythonProbe ? "read-only-resolution" : "confirmed-script", runtime: executable === python.executable ? "python" : "node", closed: false, code: null, signal: null };
    processes.push(row); children.add(child); child.once("close", (code, signal) => { row.closed = true; row.code = code; row.signal = signal; children.delete(child); }); return child;
  };
  const server = new AiToolServer(workspace, skills, () => context, undefined, undefined, undefined, () => aiScriptTools());
  const rawCall = async (name, input) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name, arguments: input } }) }));
    assert.equal(response.status, 200); return (await response.json()).result;
  };
  const call = async (name, input) => { const result = await rawCall(name, input); assert.notEqual(result.isError, true, JSON.stringify(result)); return JSON.parse(result.content[0].text); };
  const lookups = [], receipts = [];
  try {
    // Same package metadata/entrypoint can be located while transitive/native
    // imports fail. Probes MUST NOT start any of these Skill scripts.
    for (const name of ["good.cjs", "good.mjs", "broken.cjs", "native.cjs", "interface.mjs", "broken.py", "native.py"]) {
      const target = skills.dependencyResolutionTarget(installed.name, `scripts/${name}`), result = await resolution.resolveSkillDependencies(target, { python: () => python });
      skills.assertDependencyResolutionTarget(target); assert.equal(result.status, "completed");
      const direct = result.packages.filter(item => item.document === (name.endsWith(".py") ? "requirements.txt" : "package.json"));
      assert.equal(direct.length, name.endsWith(".py") ? 3 : 5); assert.ok(direct.every(item => item.state === "located"), JSON.stringify(result));
      if (name.endsWith(".py")) {
        assert.equal(result.pythonImports.status, "parsed");
        const moduleName = name === "native.py" ? "fixture_py_native" : "fixture_python_broken";
        assert.ok(result.pythonImports.modules.some(item => item.name === moduleName && item.state === "located" && item.location === "adjacent"));
      } else {
        assert.equal(result.nodeImports.status, "parsed");
        assert.ok(result.nodeImports.modules.length > 0);
        assert.ok(result.nodeImports.modules.every(item => [item.commonjs, item.esm].every(route => route === null || route === "located")));
      }
      // Preserve (rather than install or hide) the copied native package's
      // declared build/dev dependencies. They need not be imported at runtime.
      lookups.push({ script: name, directLocated: direct.length, packages: result.packages.map(item => ({ document: item.document, group: item.group, name: item.name, state: item.state, version: item.version })), ...(result.pythonImports ? { pythonImports: result.pythonImports } : {}), ...(result.nodeImports ? { nodeImports: result.nodeImports } : {}) });
    }
    assert.equal(processes.filter(item => item.kind === "confirmed-script").length, 0); assert.equal(confirmations, 0);
    for (const [name, text] of Object.entries(scripts)) {
      expectedScript = name; context = { ...context, turnToken: randomUUID() };
      const snapshot = await call("read_file", { path: `scripts/${name}` }); assert.equal(snapshot.text, text); assert.equal(snapshot.readyForEdit, true);
      const input = { requestId: randomUUID(), path: snapshot.path, expectedVersion: snapshot.version, args: [], timeoutMs: 10000 };
      workspace.setScriptConfirmation(async record => { confirmations++; assert.equal(record.sha256, sha(text)); assert.equal(record.sourcePreview, text.slice(0, 1600)); return true; });
      const before = confirmations, receipt = await call("run_script", input);
      assert.equal(confirmations, before + 1); assert.notEqual(receipt.startedAt, null); assert.notEqual(receipt.finishedAt, null);
      assert.equal(receipt.status, name.startsWith("good.") ? "completed" : "failed", receipt.stderr + receipt.message);
      assert.equal(receipt.exitCode, name.startsWith("good.") ? 0 : 1);
      if (name.startsWith("good.")) assert.equal(receipt.failureHint, undefined);
      else { assert.equal(receipt.failureHint.kind, name.startsWith("native.") ? "native-load" : name.startsWith("interface.") ? "module-interface" : "missing-module"); assert.equal(receipt.failureHint.basis, "stderr-hint"); assert.match(receipt.message, /不会自动/); }
      const processCount = processes.length;
      assert.deepEqual(await call("run_script", input), receipt); assert.equal(confirmations, before + 1); assert.equal(processes.length, processCount);
      assert.deepEqual(await call("script_runs", { requestId: input.requestId }), [receipt]);
      receipts.push({ name, input, receipt });
    }
    const byName = name => JSON.parse(receipts.find(row => row.name === name).receipt.stdout);
    assert.deepEqual(byName("good.cjs"), { flavor: "CJS 相邻依赖", value: 42, resource: "相邻参考资料保持", path: "", hasKey: false });
    assert.deepEqual(byName("good.mjs"), { flavor: "ESM 相邻依赖", value: 43 });
    assert.deepEqual(byName("good.py"), { value: "Python 相邻依赖", nativeSqlite: 44, ssl: true, isolated: 1, noSite: 1, resource: "相邻参考资料保持" });
    assert.deepEqual(store.getConversation(id), conversationBefore);
    const missing = receipts.find(row => row.name === "broken.cjs"); context = { ...context, turnToken: randomUUID() };
    assert.equal((await rawCall("run_script", missing.input)).isError, true); assert.equal(confirmations, 9);
    workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    assert.equal((await rawCall("script_runs", { requestId: missing.input.requestId })).isError, true);
    workspace.grant(id, conversationBefore.workspace);
    server.close(); await workspace.drainPending(); assert.equal(children.size, 0); assert.ok(processes.every(row => row.closed));
    assert.deepEqual(inventory(source), sourceBefore); assert.deepEqual(inventory(skillRoot), installedBefore); assert.deepEqual(inventory(nativeRoot), nativeBefore);
    // Only the explicit permission toggle above changes updatedAt; preserve
    // every creative field and restore exactly the original semantic grant.
    const conversationAfter = store.getConversation(id); assert.deepEqual({ ...conversationAfter, updatedAt: conversationBefore.updatedAt }, conversationBefore);
    assert.equal(db.db.prepare("SELECT count(*) AS count FROM jobs").get().count, 0);
    const persisted = workspace.scriptRuns(id); assert.equal(persisted.length, 9); db.close();
    const reopened = new XinyingDatabase(databasePath), reopenedStore = new AiStore(reopened, secretStore), reopenedRunner = new AiWorkspaceScripts(reopened);
    assert.deepEqual(reopenedStore.getConversation(id), conversationAfter); assert.deepEqual(reopenedRunner.list(id), persisted); reopened.close();
    process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node, python: python.version },
      lookups, imports: receipts.map(({ name, receipt }) => ({ name, status: receipt.status, exitCode: receipt.exitCode, kind: receipt.failureHint?.kind ?? null, stderr: receipt.stderr, message: receipt.message, sha256: receipt.sha256 })),
      existingNativePackage: { name: "better-sqlite3", version: "13.0.3", binarySha256: nativeHash, actualSqlQueries: [42, 43] },
      processes, confirmations, liveProcesses: children.size, sourcePreserved: true, installedSkillPreserved: true, repoNativePackagePreserved: true,
      sameRequestNotReplayed: true, sqliteReopened: true, draftPreserved: true, cloudPermissionEnforced: true, currentTurnReadEnforced: true,
      networkCalls, forbiddenProcesses, installCommands: 0, engineStarts: 0, realModelCalls: 0, platformCalls: 0, paidGeneration: false, confirmationsAreFixtures: true,
      pythonTopLevelCandidatesCanStillFailActualImports: true, nodeReferencesCanStillFailActualImports: true, invalidNativeFixturesProveOnlyLoaderFailure: true, allPackagesOrPlatformsVerified: false }) + "\n");
  } finally { server.close(); await workspace.drainPending(); if (db.db.open) db.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
