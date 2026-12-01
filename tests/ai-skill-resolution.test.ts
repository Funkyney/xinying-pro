import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";
import { resolveSkillDependencies } from "../src/main/ai/skill-dependency-resolution";
import { resolveAiPythonRuntime } from "../src/main/ai/python-runtime";

describe("explicit script-scoped Skill dependency resolution", () => {
  let root: string, source: string, manager: AiSkillManager;
  const write = (relative: string, text: string) => { const file = path.join(source, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-resolution-")); source = path.join(root, "source"); fs.mkdirSync(source);
    write("SKILL.md", "---\nname: resolution-fixture\ndescription: Synthetic dependency check\n---\nNo execution.\n");
    write("scripts/main.py", "raise RuntimeError('MUST NEVER EXECUTE')\n"); write("scripts/main.cjs", "throw Error('MUST NEVER EXECUTE');\n");
    write("package.json", '{"dependencies":{"fixture-package":"*"}}'); write("requirements.txt", "fixture-python>=1\n");
    manager = new AiSkillManager(path.join(root, "private")); manager.importDirectory(source);
  });
  afterEach(() => { vi.unstubAllEnvs(); expect(fs.realpathSync(root)).toBe(root); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-resolution-/); fs.rmSync(root, { recursive: true, force: true }); });
  it("exposes bounded relative script choices, not arbitrary executable input", () => {
    expect(manager.get("resolution-fixture")).toMatchObject({ scriptFiles: ["scripts/main.cjs", "scripts/main.py"], scriptFileCount: 2 });
  });
  it("binds a resolution target to the installed tree and selected script", () => {
    const snapshot = (manager as any).dependencyResolutionTarget("resolution-fixture", "scripts/main.cjs");
    expect(snapshot).toMatchObject({ name: "resolution-fixture", script: "scripts/main.cjs", runtime: "node", packageCount: 1, truncated: false });
    expect(snapshot.packages.map((item: any) => item.name)).toEqual(["fixture-package"]);
    expect(snapshot.root).toBe(path.join(manager.skillRoot, "resolution-fixture")); expect(snapshot.token).toMatch(/^[a-f0-9]{64}$/);
    expect(() => (manager as any).assertDependencyResolutionTarget(snapshot)).not.toThrow();
  });
  it("keeps Python declarations separate and rejects arbitrary, missing, traversal and unsupported targets", () => {
    const snapshot = (manager as any).dependencyResolutionTarget("resolution-fixture", "scripts/main.py");
    expect(snapshot.packages.map((item: any) => item.name)).toEqual(["fixture-python"]); expect(snapshot.runtime).toBe("python");
    for (const file of ["../source/scripts/main.py", "scripts/../scripts/main.py", "C:/outside.py", "scripts/missing.py", "SKILL.md"]) expect(() => (manager as any).dependencyResolutionTarget("resolution-fixture", file)).toThrow();
  });
  it("rejects results after a dependency or enabled state changes", () => {
    const snapshot = (manager as any).dependencyResolutionTarget("resolution-fixture", "scripts/main.py");
    fs.appendFileSync(path.join(snapshot.root, "requirements.txt"), "changed-package\n");
    expect(() => (manager as any).assertDependencyResolutionTarget(snapshot)).toThrow("变化");
    const next = (manager as any).dependencyResolutionTarget("resolution-fixture", "scripts/main.py"); manager.setEnabled("resolution-fixture", false);
    expect(() => (manager as any).assertDependencyResolutionTarget(next)).toThrow("变化");
  });
  const reinstall = () => manager.importDirectory(source);
  const locate = (script: string, options: Parameters<typeof resolveSkillDependencies>[1] = {}) => resolveSkillDependencies(manager.dependencyResolutionTarget("resolution-fixture", script), options);
  it("caps sorted script choices and excludes dependency environments and unsupported interpreters", () => {
    for (let index = 0; index < 105; index++) write(`scripts/entry-${String(index).padStart(3, "0")}.cjs`, "throw Error('NEVER');\n");
    for (const environment of ["node_modules", ".venv", "venv", "site-packages", "__pycache__"]) write(`scripts/${environment}/hidden.py`, "raise RuntimeError('NEVER')\n");
    write("scripts/unsupported.ps1", "throw 'NEVER'\n"); reinstall();
    const skill = manager.get("resolution-fixture");
    expect(skill.scriptFileCount).toBe(107); expect(skill.scriptFiles).toHaveLength(100);
    expect(skill.scriptFiles?.[0]).toBe("scripts/entry-000.cjs"); expect(skill.scriptFiles?.at(-1)).toBe("scripts/entry-099.cjs");
    for (const file of ["scripts/entry-100.cjs", "scripts/node_modules/hidden.py", "scripts/.venv/hidden.py", "scripts/unsupported.ps1"]) {
      expect(() => manager.dependencyResolutionTarget("resolution-fixture", file)).toThrow("列出的");
    }
  });
  it("uses the real Node resolver without executing the selected script, package code or inherited startup hooks", async () => {
    const marker = path.join(root, "EXECUTED");
    const untrusted = `require('node:fs').writeFileSync(${JSON.stringify(marker)},'bad');throw Error('MUST NEVER EXECUTE');`;
    write("node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"1.2.3","exports":{"require":"./require.cjs","import":"./import.mjs"}}');
    write("node_modules/fixture-package/require.cjs", untrusted); write("node_modules/fixture-package/import.mjs", untrusted);
    write("startup.cjs", untrusted); vi.stubEnv("NODE_OPTIONS", "--require " + path.join(source, "startup.cjs")); vi.stubEnv("API_KEY", "SHOULD_NOT_INHERIT"); reinstall();
    const result = await locate("scripts/main.cjs");
    expect(result).toMatchObject({ status: "completed", runtime: "node", runtimeVersion: process.versions.node });
    expect(result.packages[0]).toMatchObject({ name: "fixture-package", state: "located", evidence: "node-resolution", version: "1.2.3", commonjs: "located", esm: "located" });
    expect(fs.existsSync(marker)).toBe(false); expect(JSON.stringify(result)).not.toMatch(/SHOULD_NOT_INHERIT|MUST NEVER EXECUTE/);
  });
  it("separates import-only exports, absent private dependencies and unreadable metadata", async () => {
    write("package.json", '{"dependencies":{"fixture-package":"*","fixture-missing":"*","fixture-broken":"*"}}');
    write("node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"2.0.0","exports":{"import":"./index.mjs"}}'); write("node_modules/fixture-package/index.mjs", "throw Error('NEVER');");
    write("node_modules/fixture-broken/package.json", "{DO_NOT_EXPOSE"); reinstall();
    const result = await locate("scripts/main.cjs"); expect(result.status).toBe("completed");
    expect(result.packages.find(item => item.name === "fixture-package")).toMatchObject({ state: "located", commonjs: "missing", esm: "located" });
    expect(result.packages.find(item => item.name === "fixture-missing")).toMatchObject({ state: "missing", evidence: "none" });
    expect(result.packages.find(item => item.name === "fixture-broken")).toMatchObject({ state: "unknown", version: null });
    expect(JSON.stringify(result)).not.toContain("DO_NOT_EXPOSE");
  });
  it("uses the chosen script location rather than a different nested dependency environment", async () => {
    write("scripts/nested/main.cjs", "throw Error('NEVER');");
    write("scripts/nested/node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"3.0.0","main":"index.cjs"}'); write("scripts/nested/node_modules/fixture-package/index.cjs", "throw Error('NEVER');"); reinstall();
    expect((await locate("scripts/main.cjs")).packages[0].state).toBe("missing");
    expect((await locate("scripts/nested/main.cjs")).packages[0]).toMatchObject({ state: "located", version: "3.0.0" });
    expect(manager.get("resolution-fixture").scriptFiles).not.toContain("scripts/nested/node_modules/fixture-package/index.cjs");
  });
  it("queries real isolated Python paths for distribution metadata without importing packages or site hooks", async () => {
    const marker = path.join(root, "PYTHON_EXECUTED"), untrusted = `open(${JSON.stringify(marker)},'w').write('bad')\nraise RuntimeError('NEVER')\n`;
    write("scripts/fixture_python-1.2.3.dist-info/METADATA", "Metadata-Version: 2.1\nName: fixture-python\nVersion: 1.2.3\n\nNever import.\n");
    write("scripts/fixture_python/__init__.py", untrusted); write("scripts/sitecustomize.py", untrusted); write("scripts/usercustomize.py", untrusted);
    write("sitecustomize.py", untrusted); vi.stubEnv("PYTHONPATH", source); vi.stubEnv("PYTHONINSPECT", "1"); reinstall();
    const runtime = resolveAiPythonRuntime();
    const version = execFileSync(runtime.executable, ["-I", "-S", "-c", "import sys; print('.'.join(map(str, sys.version_info[:3])))"], { encoding: "utf8", windowsHide: true }).trim();
    const result = await locate("scripts/main.py");
    expect(result).toMatchObject({ status: "completed", runtime: "python", runtimeSource: runtime.source === "bundled" ? "bundled" : "development", runtimeVersion: version });
    if (runtime.version) expect(version).toBe(runtime.version);
    expect(result.packages[0]).toMatchObject({ name: "fixture-python", state: "located", evidence: "python-distribution", version: "1.2.3" });
    expect(fs.existsSync(marker)).toBe(false);
  });
  it("does not count Python metadata outside the actual adjacent search path as installed", async () => {
    write("fixture_python-1.2.3.dist-info/METADATA", "Name: fixture-python\nVersion: 1.2.3\n"); reinstall();
    const result = await locate("scripts/main.py"); expect(result.status).toBe("completed"); expect(result.packages[0]).toMatchObject({ state: "missing", version: null });
  });
  it("marks oversized Python metadata incomplete instead of missing or ready, without exposing contents", async () => {
    write("scripts/fixture_python-1.2.3.dist-info/METADATA", "SECRET".repeat(50000)); reinstall();
    const result = await locate("scripts/main.py"); expect(result).toMatchObject({ status: "completed", truncated: true }); expect(result.packages[0].state).toBe("unknown"); expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("never falls back from an unavailable configured Python", async () => {
    const result = await locate("scripts/main.py", { python: () => { throw Error("PRIVATE_ENDPOINT_SECRET"); } });
    expect(result).toMatchObject({ status: "unavailable", runtimeVersion: null }); expect(result.packages[0]).toMatchObject({ state: "unknown", evidence: "none" }); expect(JSON.stringify(result)).not.toContain("PRIVATE_ENDPOINT_SECRET");
  });
  it("rejects real Python output whose version differs from the selected runtime declaration", async () => {
    const runtime = resolveAiPythonRuntime();
    const result = await locate("scripts/main.py", { python: () => ({ ...runtime, version: "0.0.1" }) });
    expect(result).toMatchObject({ status: "failed", runtimeVersion: null });
    expect(result.packages[0]).toMatchObject({ state: "unknown", evidence: "none" });
    expect(result.warnings).toContain("解释器定位未完整完成或环境已变化，未采纳部分结果；不自动重试。");
  });
  it("fails a timed-out lookup and waits for close on cancellation without running Skill code", async () => {
    expect((await locate("scripts/main.cjs", { timeoutMs: 1 })).status).toBe("failed");
    const abort = new AbortController(), pending = locate("scripts/main.cjs", { signal: abort.signal }); abort.abort();
    await expect(pending).rejects.toThrow("停止");
    await expect(locate("scripts/main.cjs", { signal: abort.signal })).rejects.toThrow("停止");
  });
  it("compares real Node package versions independently for every safe declaration", async () => {
    write("package.json", '{"dependencies":{"fixture-package":"^2.0.0"},"peerDependencies":{"fixture-package":"<2"},"optionalDependencies":{"fixture-package":"latest"}}');
    write("node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"2.1.0","main":"index.cjs"}');
    write("node_modules/fixture-package/index.cjs", "throw Error('MUST NEVER EXECUTE');"); reinstall();
    const result = await locate("scripts/main.cjs");
    expect(result.packages).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: "dependencies", version: "2.1.0", requirement: "^2.0.0", versionState: "compatible" }),
      expect.objectContaining({ group: "peerDependencies", version: "2.1.0", requirement: "<2", versionState: "incompatible" }),
      expect.objectContaining({ group: "optionalDependencies", version: "2.1.0", requirement: null, versionState: "unknown" }),
    ]));
  });
  it("preserves npm prerelease versions and applies semver prerelease rules", async () => {
    write("package.json", '{"dependencies":{"fixture-package":">=2.0.0-beta.1 <3"},"peerDependencies":{"fixture-package":"^2.0.0"}}');
    write("node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"2.0.0-beta.2+fixture.1","main":"index.cjs"}');
    write("node_modules/fixture-package/index.cjs", "throw Error('NEVER');"); reinstall();
    const result = await locate("scripts/main.cjs"); expect(result.status).toBe("completed");
    expect(result.packages).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: "dependencies", version: "2.0.0-beta.2+fixture.1", versionState: "compatible" }),
      expect.objectContaining({ group: "peerDependencies", versionState: "incompatible" }),
    ]));
  });
  it("compares real Python metadata against separate constraints and leaves conditional declarations unknown", async () => {
    write("requirements.txt", "fixture-python>=1\nfixture-python<1\nfixture-python>=1; sys_platform == 'win32'\nfixture-python @ https://SECRET@example.invalid/a.whl\n");
    write("scripts/fixture_python-1.2.3.dist-info/METADATA", "Name: fixture-python\nVersion: 1.2.3\n"); reinstall();
    const result = await locate("scripts/main.py"); expect(result.status).toBe("completed");
    expect(result.packageCount).toBe(4); expect(result.packages).toEqual([
      expect.objectContaining({ requirement: ">=1", versionState: "compatible" }),
      expect.objectContaining({ requirement: "<1", versionState: "incompatible" }),
      expect.objectContaining({ requirement: ">=1", conditional: true, versionState: "unknown" }),
      expect.objectContaining({ requirement: null, versionState: "unknown" }),
    ]);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("finds undeclared absolute Python imports without executing source, package initializers or startup hooks", async () => {
    const marker = path.join(root, "IMPORT_EXECUTED");
    const hostile = `open(${JSON.stringify(marker)},'w').write('BAD')\nraise RuntimeError('NEVER EXECUTE')\n`;
    write("requirements.txt", "");
    write("scripts/main.py", "import sys, json, sqlite3, ssl\nimport fixture_local\nfrom fixture_parent.child_missing import missing_member\nimport fixture_not_installed\n" + hostile);
    write("scripts/fixture_local.py", hostile); write("scripts/fixture_parent/__init__.py", hostile);
    write("scripts/sitecustomize.py", hostile); write("scripts/usercustomize.py", hostile); reinstall();
    const result = await locate("scripts/main.py");
    expect(result).toMatchObject({ status: "completed", packageCount: 0, packages: [], pythonImports: { status: "parsed", moduleCount: 7, relativeImportCount: 0, dynamicImportCount: 0, truncated: false } });
    expect(result.pythonImports?.modules).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "sys", state: "located", location: "runtime", lines: [1], context: "top-level" }),
      expect.objectContaining({ name: "json", state: "located", location: "runtime" }),
      expect.objectContaining({ name: "sqlite3", state: "located", location: "runtime" }),
      expect.objectContaining({ name: "ssl", state: "located", location: "runtime" }),
      expect.objectContaining({ name: "fixture_local", state: "located", location: "adjacent", lines: [2] }),
      expect.objectContaining({ name: "fixture_parent", state: "located", location: "adjacent", lines: [3] }),
      expect.objectContaining({ name: "fixture_not_installed", state: "missing", location: "none", lines: [4] }),
    ]));
    expect(fs.existsSync(marker)).toBe(false); expect(JSON.stringify(result.pythonImports)).not.toMatch(/NEVER EXECUTE|IMPORT_EXECUTED|child_missing|missing_member/);
  });
  it("does not mistake distribution metadata for an importable top-level module or load invalid native modules", async () => {
    write("scripts/main.py", "import fixture_python\nimport fixture_bad_native\n");
    write("scripts/fixture_python-1.2.3.dist-info/METADATA", "Name: fixture-python\nVersion: 1.2.3\n");
    write(`scripts/fixture_bad_native${process.platform === "win32" ? ".pyd" : ".so"}`, "NOT A REAL NATIVE MODULE"); reinstall();
    const result = await locate("scripts/main.py");
    expect(result.packages[0]).toMatchObject({ state: "located", evidence: "python-distribution" });
    expect(result.pythonImports?.modules).toEqual([
      expect.objectContaining({ name: "fixture_bad_native", state: "located", location: "adjacent" }),
      expect.objectContaining({ name: "fixture_python", state: "missing" }),
    ]);
  });
  it("keeps conditional/deferred imports distinct and reports only hints for relative and dynamic imports", async () => {
    write("scripts/main.py", "import json\nif False:\n import fixture_optional\ntry:\n import json\nexcept ImportError:\n pass\ndef later():\n import fixture_later\nfrom . import relative_one\nfrom ..parent import relative_two\n__import__('SECRET_DYNAMIC')\nimportlib.import_module('SECRET_DYNAMIC')\n"); reinstall();
    const result = await locate("scripts/main.py");
    expect(result.pythonImports).toMatchObject({ status: "parsed", moduleCount: 3, relativeImportCount: 2, dynamicImportCount: 2 });
    expect(result.pythonImports?.modules).toEqual([
      expect.objectContaining({ name: "fixture_later", context: "conditional-or-deferred", lines: [9] }),
      expect.objectContaining({ name: "fixture_optional", context: "conditional-or-deferred", lines: [3] }),
      expect.objectContaining({ name: "json", context: "mixed", lines: [1, 5] }),
    ]);
    expect(JSON.stringify(result.pythonImports)).not.toContain("SECRET_DYNAMIC");
  });
  it("uses only the selected Python script's adjacent directory, without scanning root or a different nested script", async () => {
    write("scripts/main.py", "import fixture_scope\n"); write("fixture_scope.py", "raise RuntimeError('NEVER')");
    write("scripts/nested/main.py", "import fixture_scope\n"); write("scripts/nested/fixture_scope.py", "raise RuntimeError('NEVER')"); reinstall();
    expect((await locate("scripts/main.py")).pythonImports?.modules[0]).toMatchObject({ name: "fixture_scope", state: "missing" });
    expect((await locate("scripts/nested/main.py")).pythonImports?.modules[0]).toMatchObject({ name: "fixture_scope", state: "located", location: "adjacent" });
  });
  it("recognizes namespace candidates without importing descendants or exposing private paths", async () => {
    write("scripts/main.py", "from fixture_namespace.child import value\n"); write("scripts/fixture_namespace/child.py", "raise RuntimeError('NEVER')"); reinstall();
    const result = await locate("scripts/main.py");
    expect(result.pythonImports?.modules[0]).toMatchObject({ name: "fixture_namespace", state: "located", location: "namespace" });
    expect(JSON.stringify(result.pythonImports)).not.toContain(root);
  });
  it("does not turn syntax errors into a claim that the script has no dependencies or expose source fragments", async () => {
    write("scripts/main.py", "import fixture_not_installed\nSECRET_SOURCE = (\n"); reinstall();
    const result = await locate("scripts/main.py");
    expect(result).toMatchObject({ status: "completed", truncated: true, pythonImports: { status: "syntax-error", moduleCount: 0, modules: [] } });
    expect(JSON.stringify(result)).not.toContain("SECRET_SOURCE");
  });
  it("bounds source/AST/module/line coverage and keeps declared-package lookup independent", async () => {
    write("scripts/main.py", "#".repeat(262145)); reinstall();
    expect(await locate("scripts/main.py")).toMatchObject({ status: "completed", truncated: true, pythonImports: { status: "too-large", modules: [] }, packages: [expect.objectContaining({ state: "missing" })] });
    write("scripts/main.py", "x=0\n".repeat(13000)); reinstall();
    expect(await locate("scripts/main.py")).toMatchObject({ status: "completed", truncated: true, pythonImports: { status: "too-complex", modules: [] } });
    write("scripts/main.py", Array.from({ length: 105 }, (_, index) => `import fixture_${String(index).padStart(3, "0")}`).join("\n") + "\n" + "import json\n".repeat(10)); reinstall();
    const result = await locate("scripts/main.py");
    expect(result).toMatchObject({ status: "completed", truncated: true, pythonImports: { status: "parsed", moduleCount: 106, truncated: true } });
    expect(result.pythonImports?.modules).toHaveLength(100);
    write("scripts/main.py", "import json\n".repeat(10)); reinstall();
    expect((await locate("scripts/main.py")).pythonImports?.modules[0].lines).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("keeps Unicode module names and ignores import-looking comments, strings and member expressions", async () => {
    write("scripts/main.py", '# import SECRET_COMMENT\nx="import SECRET_STRING"\nimport 导演模块\nobject.import_name\n');
    write("scripts/导演模块.py", "raise RuntimeError('NEVER')\n"); reinstall();
    const result = await locate("scripts/main.py");
    expect(result.pythonImports).toMatchObject({ status: "parsed", moduleCount: 1, modules: [{ name: "导演模块", state: "located", location: "adjacent" }] });
    expect(JSON.stringify(result.pythonImports)).not.toMatch(/SECRET_COMMENT|SECRET_STRING/);
    expect((await locate("scripts/main.cjs")).pythonImports).toBeUndefined();
  });
  it("reads rewritten Python distribution metadata without confusing Windows handle/path ctime semantics", async () => {
    write("scripts/fixture_python-1.2.3.dist-info/METADATA", "Name: fixture-python\nVersion: 1.2.3\n"); reinstall();
    expect((await locate("scripts/main.py")).packages[0]).toMatchObject({ state: "located", version: "1.2.3" });
    write("scripts/fixture_python-1.2.3.dist-info/METADATA", "Name: fixture-python\nVersion: 1.2.4\n"); reinstall();
    expect((await locate("scripts/main.py")).packages[0]).toMatchObject({ state: "located", version: "1.2.4" });
  });
  it("finds undeclared JS literal references using Pro's own parser, never a Skill parser or target code", async () => {
    const marker = path.join(root, "JS_IMPORT_EXECUTED"), hostile = `require('node:fs').writeFileSync(${JSON.stringify(marker)},'BAD');throw Error('NEVER EXECUTE');`;
    write("package.json", "{}");
    write("scripts/main.cjs", "const fs = require('node:fs');\nrequire('fixture-private');\nrequire.resolve('fixture-private/sub');\nimport('fixture-missing');\n" + hostile);
    write("node_modules/fixture-private/package.json", '{"name":"fixture-private","version":"1.0.0","main":"index.cjs"}');
    write("node_modules/fixture-private/index.cjs", hostile); write("node_modules/fixture-private/sub.js", hostile);
    write("node_modules/@babel/parser/package.json", '{"name":"@babel/parser","version":"99.0.0","main":"index.cjs"}'); write("node_modules/@babel/parser/index.cjs", hostile);
    reinstall(); const result = await locate("scripts/main.cjs");
    expect(result).toMatchObject({ status: "completed", packageCount: 0, packages: [], nodeImports: { status: "parsed", moduleCount: 4, relativeImportCount: 0, dynamicImportCount: 0, unsupportedImportCount: 0, truncated: false } });
    expect(result.nodeImports?.modules).toEqual([
      expect.objectContaining({ name: "fixture-missing", commonjs: null, esm: "missing", lines: [4], context: "top-level" }),
      expect.objectContaining({ name: "fixture-private", commonjs: "located", esm: null, lines: [2] }),
      expect.objectContaining({ name: "fixture-private/sub", commonjs: "located", esm: null, lines: [3] }),
      expect.objectContaining({ name: "node:fs", commonjs: "located", esm: null, lines: [1, 5] }),
    ]);
    expect(fs.existsSync(marker)).toBe(false); expect(JSON.stringify(result.nodeImports)).not.toMatch(/JS_IMPORT_EXECUTED|NEVER EXECUTE/);
  });
  it("resolves the complete JS subpath in its actual require or import mode, not just the package root", async () => {
    write("scripts/main.mjs", "import 'fixture-package';\nexport * from 'fixture-package/sub';\nrequire('fixture-package/sub');\nimport('fixture-package/blocked');\nimport.meta.resolve('fixture-package/sub');\n");
    write("node_modules/fixture-package/package.json", '{"name":"fixture-package","version":"1.0.0","exports":{".":{"require":"./require.cjs","import":"./import.mjs"},"./sub":{"import":"./sub.mjs"}}}');
    for (const file of ["require.cjs", "import.mjs", "sub.mjs"]) write("node_modules/fixture-package/" + file, "throw Error('NEVER');");
    reinstall(); const result = await locate("scripts/main.mjs");
    expect(result.nodeImports).toMatchObject({ status: "parsed", moduleCount: 3 });
    expect(result.nodeImports?.modules).toEqual([
      expect.objectContaining({ name: "fixture-package", commonjs: null, esm: "located" }),
      expect.objectContaining({ name: "fixture-package/blocked", commonjs: null, esm: "missing" }),
      expect.objectContaining({ name: "fixture-package/sub", commonjs: "missing", esm: "located", lines: [2, 3, 5] }),
    ]);
  });
  it("retains JS conditional/deferred and shadowed-call evidence without claiming binding analysis", async () => {
    write("scripts/main.cjs", "require('node:fs');\nif(false) require('fixture-optional');\nconst later=()=>require('fixture-later');\ntry{require('node:fs')}catch{}\nfunction f(require){require('fixture-shadowed')}\n"); reinstall();
    const result = await locate("scripts/main.cjs");
    expect(result.nodeImports?.modules).toEqual([
      expect.objectContaining({ name: "fixture-later", context: "conditional-or-deferred", lines: [3] }),
      expect.objectContaining({ name: "fixture-optional", context: "conditional-or-deferred", lines: [2] }),
      expect.objectContaining({ name: "fixture-shadowed", context: "conditional-or-deferred", lines: [5] }),
      expect.objectContaining({ name: "node:fs", context: "mixed", lines: [1, 4] }),
    ]);
  });
  it("counts JS relative, computed/custom and unsupported references without returning their literals", async () => {
    write("scripts/main.mjs", "import './SECRET_RELATIVE.js';\nrequire('../SECRET_PARENT');\nrequire(SECRET_EXPRESSION);\nimport(`SECRET_TEMPLATE`);\nrequire.resolve('SECRET_CUSTOM',{paths:['/SECRET_PATH']});\nimport.meta.resolve('SECRET_PARENT_URL','file:///SECRET_BASE');\nimport('https://SECRET@example.invalid/a.mjs');\nrequire('/SECRET_ABSOLUTE');\nimport('#SECRET_ALIAS');\nrequire('fixture/../SECRET_TRAVERSAL');\n"); reinstall();
    const result = await locate("scripts/main.mjs");
    expect(result.nodeImports).toEqual({ status: "parsed", moduleCount: 0, relativeImportCount: 2, dynamicImportCount: 4, unsupportedImportCount: 4, truncated: false, modules: [] });
    expect(JSON.stringify(result.nodeImports)).not.toContain("SECRET");
  });
  it("ignores import-looking JS comments, strings, regexes and other object's require methods", async () => {
    write("scripts/main.cjs", '// require("SECRET_COMMENT")\nconst a="import SECRET_STRING";const b=/require(SECRET_REGEX)/;\nobject.require("SECRET_MEMBER");\nrequire["resolve"]("node:fs/promises");\n'); reinstall();
    const result = await locate("scripts/main.cjs");
    expect(result.nodeImports).toMatchObject({ status: "parsed", moduleCount: 1, modules: [{ name: "node:fs/promises", commonjs: "located", esm: null, lines: [4] }] });
    expect(JSON.stringify(result.nodeImports)).not.toContain("SECRET");
  });
  it("uses JS script-relative package environments without counting external or damaged-native candidates as run evidence", async () => {
    write("scripts/main.cjs", "require('fixture-scoped');require('fixture-outside');require('fixture-native');");
    write("scripts/nested/main.cjs", "require('fixture-scoped');");
    write("scripts/nested/node_modules/fixture-scoped/package.json", '{"name":"fixture-scoped","version":"1.0.0","main":"index.cjs"}');
    write("scripts/nested/node_modules/fixture-scoped/index.cjs", "throw Error('NEVER');");
    write("node_modules/fixture-native/package.json", '{"name":"fixture-native","version":"1.0.0","main":"index.node"}'); write("node_modules/fixture-native/index.node", "INVALID NATIVE FILE");
    const outside = path.join(manager.skillRoot, "node_modules/fixture-outside"); fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, "package.json"), '{"name":"fixture-outside","version":"1.0.0","main":"index.cjs"}'); fs.writeFileSync(path.join(outside, "index.cjs"), "throw Error('NEVER');");
    reinstall(); const result = await locate("scripts/main.cjs");
    expect(result.nodeImports?.modules).toEqual([
      expect.objectContaining({ name: "fixture-native", commonjs: "located" }), expect.objectContaining({ name: "fixture-outside", commonjs: "missing" }), expect.objectContaining({ name: "fixture-scoped", commonjs: "missing" }),
    ]);
    expect((await locate("scripts/nested/main.cjs")).nodeImports?.modules[0]).toMatchObject({ name: "fixture-scoped", commonjs: "located" });
  });
  it("does not turn JS syntax errors, unsupported text encoding or source bounds into zero-dependency evidence", async () => {
    for (const source of ["require('fixture-missing');const SECRET_SOURCE=(", "import 'fixture-missing';"]) {
      write("scripts/main.cjs", source); reinstall();
      const result = await locate("scripts/main.cjs"); expect(result).toMatchObject({ status: "completed", truncated: true, nodeImports: { status: "syntax-error", moduleCount: 0, modules: [] } }); expect(JSON.stringify(result)).not.toContain("SECRET_SOURCE");
    }
    fs.writeFileSync(path.join(source, "scripts/main.cjs"), Buffer.from([0xff, 0xfe, 0x61])); reinstall();
    expect((await locate("scripts/main.cjs")).nodeImports?.status).toBe("syntax-error");
    write("scripts/main.cjs", "//" + "x".repeat(262144)); reinstall();
    expect(await locate("scripts/main.cjs")).toMatchObject({ status: "completed", truncated: true, nodeImports: { status: "too-large", modules: [] }, packages: [expect.objectContaining({ state: "missing" })] });
    write("scripts/main.cjs", "x=0;\n".repeat(13000)); reinstall();
    expect(await locate("scripts/main.cjs")).toMatchObject({ status: "completed", truncated: true, nodeImports: { status: "too-complex", modules: [] } });
  });
  it("bounds JS module/line details and supports ordinary .js syntax without a package manifest", async () => {
    fs.unlinkSync(path.join(source, "package.json"));
    write("scripts/main.js", Array.from({ length: 105 }, (_, index) => `import 'fixture-${String(index).padStart(3, "0")}';`).join("\n")); reinstall();
    const result = await locate("scripts/main.js");
    expect(result).toMatchObject({ status: "completed", truncated: true, nodeImports: { status: "parsed", moduleCount: 105, truncated: true } }); expect(result.nodeImports?.modules).toHaveLength(100);
    write("scripts/main.js", "require('node:fs');\n".repeat(10)); reinstall();
    expect((await locate("scripts/main.js")).nodeImports?.modules[0]).toMatchObject({ lines: [1, 2, 3, 4, 5, 6, 7, 8] });
    expect((await locate("scripts/main.py")).nodeImports).toBeUndefined();
  });
});
