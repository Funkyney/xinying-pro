// Shared by the relocated-resource and actual packaged-executable probes.
// No production main, user database, network, Skill installer, or model call.
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function inventory(root) {
  const result = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if ([".git", ".DS_Store", ".xinying-skill.json"].includes(entry.name)) continue;
      const file = path.join(directory, entry.name);
      assert.equal(entry.isSymbolicLink(), false);
      if (entry.isDirectory()) visit(file);
      else { assert.ok(entry.isFile()); const bytes = fs.readFileSync(file); result.push({ path: path.relative(root, file).split(path.sep).join("/"), bytes: bytes.length, sha256: digest(bytes) }); }
    }
  };
  visit(root); return result.sort((a, b) => a.path.localeCompare(b.path));
}
module.exports = async ({ modules, resources, temporary, skillSource }) => {
  assert.equal(process.platform, "win32", "This executable runtime acceptance is Windows-only; other platforms are not claimed verified");
  assert.equal(process.env.PATH, "");
  const { verifyAiPythonBundle, resolveAiPythonRuntime, AI_PYTHON_RECIPE } = require(path.join(modules, "main/ai/python-runtime.js"));
  const { XinyingDatabase } = require(path.join(modules, "core/database.js"));
  const { AiStore } = require(path.join(modules, "main/ai/store.js"));
  const { AiWorkspaceService } = require(path.join(modules, "main/ai/workspace.js"));
  const { AiWorkspaceScripts } = require(path.join(modules, "main/ai/workspace-scripts.js"));
  const { AiSkillManager } = require(path.join(modules, "main/ai/skills.js"));
  const { AiToolServer } = require(path.join(modules, "main/ai/tool-server.js"));
  verifyAiPythonBundle(path.join(resources, "python-runtime"), "win32-x64");
  const resolveRuntime = () => resolveAiPythonRuntime({ packaged: true, resourcesPath: resources, pathValue: "" });
  const runtime = resolveRuntime(); assert.equal(runtime.source, "bundled");
  assert.ok(runtime.executable.startsWith(path.join(resources, "python-runtime") + path.sep));
  const project = path.join(temporary, "授权工作区"); fs.mkdirSync(project);
  const file = path.join(project, "中文脚本.py"), helper = path.join(project, "fixture_helper.py");
  fs.writeFileSync(helper, 'value = "相对导入"\n', { flag: "wx" });
  fs.writeFileSync(path.join(project, "参考资料.txt"), "参考资料", { flag: "wx" });
  const code = [
    "import json,sys,os,pathlib,argparse,sqlite3,ssl,asyncio,hashlib,zipfile",
    "from fixture_helper import value",
    'print(json.dumps({"helper":value,"resource":pathlib.Path(__file__).with_name("参考资料.txt").read_text(encoding="utf-8"),"args":sys.argv[1:],"version":list(sys.version_info[:3]),"isolated":sys.flags.isolated,"noSite":sys.flags.no_site,"pathValue":os.environ.get("PATH"),"hasProKey":"XINYING_AI_SESSION_KEY" in os.environ,"stdlibZip":any(p.endswith("python314.zip") for p in sys.path)},ensure_ascii=False))',
    "",
  ].join("\n");
  fs.writeFileSync(file, code, { flag: "wx" });
  const databasePath = path.join(temporary, "isolated.sqlite3"), db = new XinyingDatabase(databasePath);
  const store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text });
  const workspace = new AiWorkspaceService(store, db, undefined, undefined,
    new AiWorkspaceScripts(db, () => ["fixture-pro-key-never-inherit"], process.execPath, () => resolveRuntime().executable));
  const id = store.create().conversation.id;
  workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: false, platformUpload: false });
  let confirmations = 0, server;
  try {
    const request = () => ({ requestId: randomUUID(), path: file, expectedVersion: workspace.read(id, file).version,
      args: ["a b", "$(NEVER)", "中文"], timeoutMs: 10000 });
    workspace.setScriptConfirmation(async () => { confirmations++; return false; });
    const cancelled = await workspace.runScript(id, request()); assert.equal(cancelled.status, "cancelled");
    assert.equal(fs.existsSync(path.join(temporary, "ai-script-runs")), false);
    workspace.setScriptConfirmation(async input => {
      confirmations++; assert.equal(input.interpreter, runtime.executable); assert.equal(input.sha256, digest(code)); return true;
    });
    const approved = request(), finished = await workspace.runScript(id, approved);
    assert.equal(finished.status, "completed", finished.stderr + finished.message);
    assert.equal(finished.exitCode, 0);
    const output = JSON.parse(finished.stdout);
    assert.deepEqual(output, { helper: "相对导入", resource: "参考资料", args: approved.args,
      version: AI_PYTHON_RECIPE.version.split(".").map(Number), isolated: 1, noSite: 1, pathValue: "", hasProKey: false, stdlibZip: true });
    assert.equal(fs.existsSync(path.join(project, "__pycache__")), false);
    assert.equal(fs.readFileSync(file, "utf8"), code);
    assert.deepEqual(await workspace.runScript(id, approved), finished); assert.equal(confirmations, 2);
    let skillResult = { verified: false, reason: "No explicitly selected Skill source was provided; only local fixture code executed" };
    if (skillSource) {
      assert.ok(path.isAbsolute(skillSource)); const source = fs.realpathSync(skillSource);
      const before = inventory(source), scriptHash = "6691c3698bc91294e4e7c645ea2000f682b764758b3cfd7b3e3c83e9f2251f5a";
      // Only this fully inspected, stdlib-only, read-only lint is approved here.
      // An updated script must be inspected again, never run under an old claim.
      assert.equal(digest(fs.readFileSync(path.join(source, "scripts/prompt_lint.py"))), scriptHash, "Seedance20 prompt lint changed; inspect it before updating this verifier");
      const skills = new AiSkillManager(path.join(temporary, "isolated-skills"), resolveRuntime);
      const installed = skills.importDirectory(source), skillRoot = path.dirname(installed.path);
      assert.equal(installed.name, "seedance-20"); assert.deepEqual(inventory(skillRoot), before);
      assert.equal(installed.missingReferences.length, 0);
      const pythonFiles = before.filter(item => /\.py$/i.test(item.path)).length;
      const scripts = before.filter(item => /^scripts\/.*\.py$/i.test(item.path)).length;
      assert.equal(pythonFiles, 21); assert.equal(scripts, 15);
      assert.ok(installed.runtimeDependencies.some(item => item.runtime === "python" && item.state === "bundled" && item.files === pythonFiles));
      workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
      const context = { conversationId: id, skillName: installed.name, turnToken: randomUUID() };
      server = new AiToolServer(workspace, skills, () => context);
      let sequence = 0;
      const call = async (name, args) => {
        const response = await server.handle(new Request("http://127.0.0.1/mcp", {
          method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name, arguments: args } }),
        }));
        assert.equal(response.status, 200); const result = (await response.json()).result;
        assert.notEqual(result.isError, true, JSON.stringify(result)); return JSON.parse(result.content[0].text);
      };
      const read = await call("read_file", { path: "scripts/prompt_lint.py" });
      assert.equal(read.readyForEdit, true); assert.equal(digest(read.text), scriptHash);
      const args = [skillRoot, "--strict", "--self-test"];
      workspace.setScriptConfirmation(async input => {
        confirmations++; assert.equal(input.interpreter, runtime.executable); assert.equal(input.sha256, scriptHash); assert.deepEqual(input.args, args); return true;
      });
      const input = { requestId: randomUUID(), path: read.path, expectedVersion: read.version, args, cwd: project, timeoutMs: 20000 };
      const lint = await call("run_script", input);
      assert.equal(lint.status, "completed", lint.stderr + lint.stdout + lint.message);
      assert.equal(lint.stdout.trim(), "Prompt lint passed.");
      assert.deepEqual(await call("run_script", input), lint); assert.equal(confirmations, 3);
      assert.deepEqual(inventory(skillRoot), before); assert.deepEqual(inventory(source), before);
      skillResult = { verified: true, name: installed.name, version: installed.version, files: before.length,
        pythonFilesDetected: pythonFiles, scriptsDirectoryFiles: scripts, exactCopy: true, selectedSkillReadThroughMcp: true, fullReadAndIndependentConfirmation: true,
        script: "scripts/prompt_lint.py", sha256: scriptHash, stdout: lint.stdout.trim(),
        sourceUnmodified: true, copiedResourcesUnmodified: true, installScriptExecuted: false,
        allSkillScriptsVerified: false, realModelCreativityVerified: false };
    }
    return { ok: true, platform: "win32-x64", python: AI_PYTHON_RECIPE.version, relocatedResources: true, cleanPath: true,
      stdlibAndNativeModules: true, unicodeAndRelativeImports: true, noPycache: true, cancellationAndNoReplay: true,
      confirmations, skill: skillResult, originalProductionMainStarted: false, userProfileAccessed: false, modelCalls: 0, platformCalls: 0, paidGeneration: false };
  } finally {
    server?.close(); await workspace.drainPending(); db.close();
  }
};
