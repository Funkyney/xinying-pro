import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService, isSensitiveAiPath } from "../src/main/ai/workspace";
import { AiWorkspaceScripts } from "../src/main/ai/workspace-scripts";
import { resolveAiPythonBinary } from "../src/main/ai/python-runtime";
import type { AiScriptInput, AiWorkspaceGrant } from "../src/shared/ai-contracts";

const hasPython = (() => { try { resolveAiPythonBinary(); return true; } catch { return false; } })();

describe("explicit full-access local script execution (fixture code only, no network)", () => {
  let root: string, project: string, file: string, id: string;
  let db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService;
  let confirm: ReturnType<typeof vi.fn>;
  const grant = (mode: AiWorkspaceGrant["mode"] = "full-access", cloudAnalysis = false) => workspace.grant(id, { root: project, mode, cloudAnalysis, platformUpload: false });
  const source = (text: string) => fs.writeFileSync(file, text);
  const input = (extra: Partial<AiScriptInput> = {}): AiScriptInput => ({ requestId: randomUUID(), path: file, expectedVersion: workspace.read(id, file).version!, args: [], timeoutMs: 5000, ...extra });
  const run = (request = input(), cloud = false, signal?: AbortSignal, current?: () => void) => workspace.runScript(id, request, cloud, signal, current);
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-script-fixture-")); project = path.join(root, "content"); fs.mkdirSync(project);
    file = path.join(project, "素材工具.cjs"); source('console.log("fixture执行完成");');
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db); grant();
    confirm = vi.fn(async () => true); workspace.setScriptConfirmation(confirm);
  });
  afterEach(async () => {
    await workspace.drainPending(); db.close(); vi.restoreAllMocks(); vi.unstubAllEnvs();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-script-fixture-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  it("runs approved bytes, retains original/argv/cwd and private source receipt, without cloud/upload", async () => {
    const text = 'const fs=require("node:fs"); console.log(JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),file:__filename})); fs.writeFileSync("fixture-output.txt","done");'; source(text);
    const args = ['a b', '"quoted"', 'x; echo NEVER', '$(NEVER)', '中文']; const request = input({ args });
    const result = await run(request); expect(result.status).toBe("completed"); expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout); expect(output.args).toEqual(args); expect(output.cwd).toBe(project);
    expect(path.basename(output.file)).toMatch(/^\.xinying-script-/); expect(fs.existsSync(output.file)).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe(text); expect(fs.readFileSync(path.join(project, "fixture-output.txt"), "utf8")).toBe("done");
    expect(fs.readFileSync(path.join(root, "ai-script-runs", request.requestId, "source.cjs"), "utf8")).toBe(text);
    expect(result.sha256).toBe(createHash("sha256").update(text).digest("hex"));
    expect(confirm).toHaveBeenCalledOnce(); expect(store.getConversation(id).workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
    expect(workspace.scriptRuns(id, request.requestId)).toEqual([result]);
  });
  it.each(["read-only", "workspace-write"] as const)("requires full access, not %s", async mode => {
    const request = input(); grant(mode); await expect(run(request)).rejects.toThrow(mode === "read-only" ? "只读" : "完全访问"); expect(confirm).not.toHaveBeenCalled();
  });
  it("model calls separately require cloud permission; manual execution does not", async () => {
    await expect(run(input(), true)).rejects.toThrow("云端"); expect(confirm).not.toHaveBeenCalled(); expect((await run()).status).toBe("completed");
  });
  it("cancelled confirmation creates no execution snapshots and no effects", async () => {
    confirm.mockResolvedValue(false); const request = input();
    expect((await run(request)).status).toBe("cancelled"); expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
    expect(fs.readdirSync(project)).toEqual([path.basename(file)]);
    expect((await run(request)).status).toBe("cancelled"); expect(confirm).toHaveBeenCalledOnce();
  });
  it("script maintenance rejects active confirmation and blocks new tasks until maintenance actually ends", async () => {
    let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const pending = run(); const maintenance = vi.fn(async () => {});
    await expect(workspace.withScriptsIdle(maintenance)).rejects.toThrow("准备、确认或运行"); expect(maintenance).not.toHaveBeenCalled();
    approve(false); await pending; await Promise.resolve();
    let finish!: () => void, entered = false;
    const maintaining = workspace.withScriptsIdle(async () => { entered = true; await new Promise<void>(resolve => { finish = resolve; }); });
    expect(entered).toBe(true);
    await expect(run()).rejects.toThrow("维护"); await expect(workspace.withScriptsIdle(maintenance)).rejects.toThrow("维护");
    expect(workspace.scriptRuns(id)).toHaveLength(1); finish(); await maintaining;
    confirm.mockResolvedValue(false); expect((await run()).status).toBe("cancelled");
  });
  it("retains ESM relative imports and adjacent resources without changing the original file", async () => {
    fs.writeFileSync(path.join(project, "fixture-helper.mjs"), 'export const value="relative helper";');
    fs.writeFileSync(path.join(project, "fixture-data.txt"), "adjacent resource");
    file = path.join(project, "fixture.mjs");
    const text = 'import {value} from "./fixture-helper.mjs"; import fs from "node:fs"; console.log(value+":"+fs.readFileSync(new URL("./fixture-data.txt",import.meta.url),"utf8"));'; source(text);
    const result = await run(); expect(result.status).toBe("completed"); expect(result.stdout.trim()).toBe("relative helper:adjacent resource"); expect(fs.readFileSync(file, "utf8")).toBe(text);
  });
  it.each(["cjs", "mjs"])("explains a real %s missing import without installing or replaying it", async extension => {
    file = path.join(project, `missing.${extension}`);
    source(extension === "cjs" ? 'require("./fixture-missing.cjs");' : 'import "./fixture-missing.mjs";');
    const request = input(), result = await run(request);
    expect(result).toMatchObject({ status: "failed", exitCode: 1, failureHint: { kind: "missing-module", basis: "stderr-hint" } });
    expect(result.message).toContain("错误输出提示"); expect(result.message).toContain("不会自动安装");
    expect(result.startedAt).not.toBeNull(); expect(result.stderr).toMatch(/MODULE_NOT_FOUND/);
    expect(await run(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
    expect(workspace.scriptRuns(id, request.requestId)).toEqual([result]);
    expect(fs.readdirSync(project).sort()).toEqual([path.basename(file), "素材工具.cjs"].sort());
  });
  it("distinguishes a real invalid native module from a missing package", async () => {
    fs.writeFileSync(path.join(project, "fixture-invalid.node"), "Synthetic invalid native binary; never a real executable");
    source('require("./fixture-invalid.node");');
    const result = await run();
    expect(result).toMatchObject({ status: "failed", failureHint: { kind: "native-load", basis: "stderr-hint" } });
    expect(result.message).toContain("不能仅凭此确定是 ABI"); expect(result.stderr).toMatch(/ERR_DLOPEN_FAILED/);
  });
  it.skipIf(!hasPython)("explains a real Python missing import through the existing confirmed runner", async () => {
    file = path.join(project, "missing.py"); source("import fixture_missing_module_never_installed\n");
    const request = input(), result = await run(request);
    expect(result).toMatchObject({ status: "failed", exitCode: 1, runtime: "python", failureHint: { kind: "missing-module", basis: "stderr-hint" } });
    expect(result.stderr).toContain("ModuleNotFoundError"); expect(result.message).toContain("模块名不一定等于安装包名");
    expect(await run(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
  });
  it("does not treat printed/caught dependency errors as failed imports when the process exits zero", async () => {
    source('try{require("./fixture-missing.cjs")}catch(error){console.error(error)}');
    const result = await run(); expect(result.status).toBe("completed"); expect(result).not.toHaveProperty("failureHint");
    expect(result.message).not.toContain("错误输出提示");
  });
  it.skipIf(!hasPython)("runs managed or development Python 3.10+ with relative imports/resources, stdlib, UTF-8 output and literal args", async () => {
    fs.writeFileSync(path.join(project, "fixture_helper.py"), 'value="相对依赖"\n'); fs.writeFileSync(path.join(project, "fixture-data.txt"), "参考资料");
    file = path.join(project, "工具.py"); source('import json,sys,pathlib,argparse,sqlite3,ssl,asyncio,hashlib,zipfile\nfrom fixture_helper import value\nprint(json.dumps({"helper":value,"resource":pathlib.Path(__file__).with_name("fixture-data.txt").read_text(encoding="utf-8"),"args":sys.argv[1:],"version":list(sys.version_info[:2]),"isolated":sys.flags.isolated,"noSite":sys.flags.no_site,"path":sys.path},ensure_ascii=False))\n');
    const result = await run(input({ args: ["a b", "$(NEVER)", "中文"] }));
    expect(result.status, result.stderr).toBe("completed"); expect(result.runtime).toBe("python");
    expect(JSON.parse(result.stdout)).toMatchObject({ helper: "相对依赖", resource: "参考资料", args: ["a b", "$(NEVER)", "中文"] });
    expect(JSON.parse(result.stdout)).toMatchObject({ isolated: 1, noSite: 1 });
    expect(JSON.parse(result.stdout).version[0]).toBeGreaterThanOrEqual(3); expect(fs.existsSync(path.join(project, "__pycache__"))).toBe(false);
  });
  it("rechecks an explicitly selected interpreter after native approval", async () => {
    const first = path.join(root, "interpreter-before.exe"), second = path.join(root, "interpreter-after.exe");
    fs.writeFileSync(first, "never execute"); fs.writeFileSync(second, "never execute either");
    let interpreter = first;
    workspace = new AiWorkspaceService(store, db, undefined, undefined, new AiWorkspaceScripts(db, () => [], process.execPath, () => interpreter));
    grant(); workspace.setScriptConfirmation(async () => { interpreter = second; return true; });
    file = path.join(project, "fixture.py"); source("raise Exception('NEVER')");
    const result = await run(); expect(result.status).toBe("failed"); expect(result.message).toContain("解释器发生变化");
    expect(result.startedAt).toBeNull(); expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it.each(["edit", "revoke", "mode", "cloud", "owner", "handler"] as const)("rechecks %s after native confirmation", async change => {
    const request = input(); grant("full-access", true);
    let current = true;
    confirm.mockImplementation(async () => {
      if (change === "edit") source('throw Error("changed");');
      if (change === "revoke") workspace.revoke(id);
      if (change === "mode") grant("workspace-write", true);
      if (change === "cloud") grant("full-access", false);
      if (change === "owner") current = false;
      if (change === "handler") workspace.setScriptConfirmation(async () => true);
      return true;
    });
    const result = await run(request, true, undefined, () => { if (!current) throw Error("turn changed"); });
    expect(["cancelled", "failed"]).toContain(result.status); expect(result.startedAt).toBeNull();
    expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it("records pending duplicates without another confirmation, and rejects reusing an ID for other args/conversation", async () => {
    let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const request = input(); const pending = run(request);
    expect((await run(request)).status).toBe("awaiting-confirmation"); expect(confirm).toHaveBeenCalledOnce();
    await expect(run({ ...request, args: ["different"] })).rejects.toThrow("不同操作");
    const other = store.create().conversation.id; workspace.grant(other, { root: project, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.runScript(other, request)).rejects.toThrow("不同操作"); expect(workspace.scriptRuns(other)).toEqual([]);
    approve(true); const finished = await pending; expect(finished.status).toBe("completed");
    expect(await run(request)).toEqual(finished); expect(confirm).toHaveBeenCalledOnce();
  });
  it("requires native readiness and rejects Shell, unknown fields, stale versions and sensitive source", async () => {
    workspace.setScriptConfirmation(confirm)(); await expect(run()).rejects.toThrow("原生确认"); workspace.setScriptConfirmation(confirm);
    await expect(run({ ...input(), approved: true } as any)).rejects.toThrow();
    const shellFile = path.join(project, "danger.ps1"); fs.writeFileSync(shellFile, "throw 'NEVER'");
    await expect(run({ ...input(), path: shellFile, expectedVersion: workspace.read(id, shellFile).version! })).rejects.toThrow("不执行Shell");
    const request = input(); source("// changed"); await expect(run(request)).rejects.toThrow("脚本已变化");
    const sensitive = path.join(project, ".ssh"); fs.mkdirSync(sensitive); const hidden = path.join(sensitive, "helper.cjs"); fs.writeFileSync(hidden, "throw Error('NEVER');");
    await expect(run({ ...input(), path: hidden })).rejects.toThrow("凭据"); expect(confirm).not.toHaveBeenCalled();
  });
  it("isolates environment, profiles and credentials (not an OS sandbox)", async () => {
    vi.stubEnv("OPENAI_API_KEY", "fixture-secret-never-pass"); vi.stubEnv("XINYING_AI_SESSION_KEY", "fixture-session-never-pass");
    vi.stubEnv("NODE_OPTIONS", "--this-flag-must-not-reach-child"); vi.stubEnv("PYTHONPATH", "fixture-forbidden");
    source('console.log(JSON.stringify({keys:Object.keys(process.env),home:process.env.HOME,temp:process.env.TEMP,options:process.env.NODE_OPTIONS,path:process.env.PATH}));');
    const request = input(); const result = await run(request); expect(result.status).toBe("completed");
    const output = JSON.parse(result.stdout); expect(output.keys).not.toEqual(expect.arrayContaining(["OPENAI_API_KEY", "NODE_OPTIONS", "PYTHONPATH", "XINYING_AI_SESSION_KEY"]));
    expect(output.path).toBe("");
    expect(output.home).toBe(path.join(root, "ai-script-runs", request.requestId, "profile")); expect(output.temp).toBe(output.home);
  });
  it("limits output, keeps stderr and nonzero exits without automatic reruns", async () => {
    source('process.stdout.write("界".repeat(40000)); process.stderr.write("error"); process.exitCode=7;');
    const request = input(); const result = await run(request);
    expect(result.status).toBe("failed"); expect(result.exitCode).toBe(7); expect(result.outputTruncated).toBe(true); expect(result).not.toHaveProperty("failureHint");
    expect(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(48 * 1024);
    expect(result.stdout).not.toContain("�"); expect(await run(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
  });
  it.each(["stop", "revoke", "drain", "timeout"] as const)("%s waits for actual process close and does not rerun", async reason => {
    source('console.error("ERR_MODULE_NOT_FOUND"); console.log("started"); setInterval(()=>{},100);'); const request = input({ timeoutMs: reason === "timeout" ? 1000 : 5000 });
    const pending = run(request); await vi.waitFor(() => expect(workspace.scriptRuns(id)[0]?.stdout).toContain("started"));
    if (reason === "stop") await workspace.stopScript(id, request.requestId);
    if (reason === "revoke") workspace.revoke(id);
    if (reason === "drain") await workspace.drainPending();
    const result = await pending; expect(result.status).toBe(reason === "timeout" ? "timed-out" : "stopped"); expect(result.finishedAt).not.toBeNull();
    expect(result.stderr).toContain("ERR_MODULE_NOT_FOUND"); expect(result).not.toHaveProperty("failureHint");
    expect(fs.readdirSync(project).some(name => name.startsWith(".xinying-script-"))).toBe(false);
    if (reason !== "revoke") { expect(await run(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce(); }
  }, 12000);
  it("stops an awaiting native confirmation even if its Promise never settles", async () => {
    confirm.mockImplementation(() => new Promise(() => {})); const request = input(); const pending = run(request);
    expect((await workspace.stopScript(id, request.requestId)).status).toBe("cancelled"); expect((await pending).startedAt).toBeNull();
  });
  it("keeps interrupted receipts unknown across restart, never autoruns or borrows another conversation", async () => {
    const request = input(); await run(request);
    const existing = workspace.scriptRuns(id, request.requestId)[0]; existing.status = "running";
    db.db.prepare("UPDATE ai_script_runs SET record=? WHERE request_id=?").run(JSON.stringify(existing), request.requestId);
    workspace = new AiWorkspaceService(store, db); confirm.mockClear(); workspace.setScriptConfirmation(confirm);
    expect(workspace.scriptRuns(id, request.requestId)[0].status).toBe("unknown"); expect((await run(request)).status).toBe("unknown"); expect(confirm).not.toHaveBeenCalled();
    await expect(workspace.stopScript(store.create().conversation.id, request.requestId)).rejects.toThrow("不属于");
  });
  it("redacts known credentials across output chunks and rejects passing its own credential in source/argv", async () => {
    const secret = "fixture-private-pro-key";
    workspace = new AiWorkspaceService(store, db, undefined, undefined, new AiWorkspaceScripts(db, () => [secret])); grant(); workspace.setScriptConfirmation(confirm);
    source('process.stdout.write("fixture-private-"); setTimeout(()=>console.log("pro-key"),30);');
    const result = await run(); expect(result.stdout).toContain("[已隐藏]");
    expect(JSON.stringify(workspace.scriptRuns(id))).not.toContain(secret);
    expect((db.db.prepare("SELECT record FROM ai_script_runs").all() as any[]).every(row => !row.record.includes(secret))).toBe(true);
    source(`console.log(${JSON.stringify(secret)})`); await expect(run()).rejects.toThrow("私有凭据");
    source("console.log('safe')"); await expect(run(input({ args: [secret] }))).rejects.toThrow("私有凭据");
  });
  it("explicitly reports missing Python without installing dependencies", async () => {
    workspace = new AiWorkspaceService(store, db, undefined, undefined, new AiWorkspaceScripts(db, () => [], process.execPath, () => { throw Error("未找到已安装的 Python"); })); grant(); workspace.setScriptConfirmation(confirm);
    file = path.join(project, "fixture.py"); source("print('fixture')"); await expect(run()).rejects.toThrow("Python"); expect(confirm).not.toHaveBeenCalled();
  });
  const managedPython = (prepare: (signal: AbortSignal) => Promise<void>, find = () => process.execPath) => {
    workspace = new AiWorkspaceService(store, db, undefined, undefined, new AiWorkspaceScripts(db, () => [], process.execPath, find, prepare));
    grant(); workspace.setScriptConfirmation(confirm); file = path.join(project, "fixture.py"); source("raise Exception('NEVER')");
  };
  it("persists ownership before async preparation, cancels only after preparation drains, and never replays the UUID", async () => {
    let finish!: () => void; let preparationSignal!: AbortSignal;
    const prepare = vi.fn((signal: AbortSignal) => { preparationSignal = signal; return new Promise<void>(resolve => { finish = resolve; }); });
    managedPython(prepare); const request = input(), pending = run(request);
    const preparing = workspace.scriptRuns(id, request.requestId)[0];
    expect(preparing).toMatchObject({ status: "preparing-runtime", runtime: "python", startedAt: null, finishedAt: null });
    expect(confirm).not.toHaveBeenCalled(); expect((await run(request)).status).toBe("preparing-runtime"); expect(prepare).toHaveBeenCalledOnce();
    let stopped = false; const stopping = workspace.stopScript(id, request.requestId).then(value => { stopped = true; return value; });
    expect(preparationSignal.aborted).toBe(true); await Promise.resolve(); expect(stopped).toBe(false);
    finish(); const result = await pending; expect((await stopping).status).toBe("cancelled"); expect(result.startedAt).toBeNull();
    expect(await run(request)).toEqual(result); expect(prepare).toHaveBeenCalledOnce(); expect(confirm).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it.each(["source", "permission", "owner", "handler"] as const)("rechecks %s before even opening approval after preparation", async change => {
    let owner = true;
    managedPython(async () => {
      if (change === "source") source("# changed while preparing");
      if (change === "permission") workspace.revoke(id);
      if (change === "owner") owner = false;
      if (change === "handler") workspace.setScriptConfirmation(async () => true);
    });
    const result = await run(input(), false, undefined, () => { if (!owner) throw Error("fixture owner changed"); });
    expect(["failed", "cancelled"]).toContain(result.status); expect(result.startedAt).toBeNull(); expect(confirm).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it("records preparation errors without approval, execution copies or automatic retries", async () => {
    const prepare = vi.fn(async () => { throw Error("fixture pinned runtime rejected"); }); managedPython(prepare);
    const request = input(), result = await run(request);
    expect(result.status).toBe("failed"); expect(result.message).toContain("pinned runtime rejected");
    expect(await run(request)).toEqual(result); expect(prepare).toHaveBeenCalledOnce(); expect(confirm).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it.each(["runtime", "source", "cwd", "handler", "owner"] as const)("rechecks %s after post-approval whole-runtime verification", async change => {
    let owner = true, calls = 0; const working = path.join(project, "cwd"); fs.mkdirSync(working);
    const prepare = vi.fn(async () => {
      if (++calls !== 2) return;
      expect(workspace.scriptRuns(id)[0]).toMatchObject({ status: "preparing-runtime", startedAt: null });
      if (change === "runtime") throw Error("fixture stdlib integrity changed");
      if (change === "source") source("# changed after approval");
      if (change === "cwd") { fs.renameSync(working, path.join(project, "old-cwd")); fs.mkdirSync(working); }
      if (change === "handler") workspace.setScriptConfirmation(async () => true);
      if (change === "owner") owner = false;
    });
    managedPython(prepare); const request = input({ cwd: working });
    const result = await run(request, false, undefined, () => { if (!owner) throw Error("fixture owner changed"); });
    expect(result.status).toBe("failed"); expect(result.startedAt).toBeNull(); expect(prepare).toHaveBeenCalledTimes(2); expect(confirm).toHaveBeenCalledOnce();
    expect(await run(request)).toEqual(result); expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it("cancelled native approval never runs a second preparation or a script", async () => {
    const prepare = vi.fn(async () => {}); managedPython(prepare); confirm.mockResolvedValue(false);
    expect((await run()).status).toBe("cancelled"); expect(prepare).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(root, "ai-script-runs"))).toBe(false);
  });
  it.skipIf(!hasPython)("executes real isolated Python only after preparation, native approval and a second full check", async () => {
    const events: string[] = [];
    managedPython(async () => { events.push("prepare"); }, resolveAiPythonBinary); source("print('managed fixture only')");
    confirm.mockImplementation(async () => { events.push("approval"); return true; });
    const result = await run(); expect(result.status, result.stderr).toBe("completed"); expect(result.stdout.trim()).toBe("managed fixture only");
    expect(events).toEqual(["prepare", "approval", "prepare"]); expect(result.interpreter).toBe(resolveAiPythonBinary());
  });
  it("does not prepare Python for Node scripts, and recovers interrupted preparation as unexecuted without replay", async () => {
    const prepare = vi.fn(async () => {}); managedPython(prepare); file = path.join(project, "node-fixture.cjs"); source("console.log('node fixture')");
    const request = input(); expect((await run(request)).status).toBe("completed"); expect(prepare).not.toHaveBeenCalled();
    const previous = workspace.scriptRuns(id, request.requestId)[0]; previous.status = "preparing-runtime"; previous.startedAt = null; previous.finishedAt = null;
    db.db.prepare("UPDATE ai_script_runs SET record=? WHERE request_id=?").run(JSON.stringify(previous), request.requestId);
    workspace = new AiWorkspaceService(store, db); workspace.setScriptConfirmation(confirm); confirm.mockClear();
    const restored = await run(request); expect(restored.status).toBe("cancelled"); expect(restored.message).toContain("没有自动继续"); expect(confirm).not.toHaveBeenCalled();
  });
  it("excludes internal source archives and execution copies from ordinary file tools", () => {
    expect(isSensitiveAiPath(path.join(root, "ai-script-runs", "source.cjs"))).toBe(true);
    expect(isSensitiveAiPath(path.join(project, ".xinying-script-private.py"))).toBe(true);
    expect(isSensitiveAiPath(path.join(root, "python-runtime-cache", "python3.14"))).toBe(true);
  });
});
