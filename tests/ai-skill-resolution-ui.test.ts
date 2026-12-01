// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillDependencyCheck } from "../src/renderer/AiSkillDependencyCheck";
import type { AiApi, AiSkill, AiSkillDependencyResolution } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

describe("explicit and cancellable Skill dependency lookup UI", () => {
  let root: Root, host: HTMLDivElement, skill: AiSkill, api: AiApi;
  const acquire = vi.fn(() => true), release = vi.fn();
  const report = (): AiSkillDependencyResolution => ({ name: "fixture", script: "scripts/main.cjs", token: "a".repeat(64), checkedAt: new Date().toISOString(), runtime: "node", runtimeVersion: "24.18.1", runtimeSource: "development", status: "completed", packageCount: 1, truncated: false, warnings: [],
    packages: [{ name: "fixture-package", document: "package.json", group: "dependencies", state: "located", version: "1.2.3", evidence: "node-resolution", commonjs: "missing", esm: "located" }] });
  const render = () => act(async () => root.render(createElement(AiSkillDependencyCheck, { skill, disabled: false, acquire, release })));
  const select = (value = "scripts/main.cjs") => act(async () => { const node = host.querySelector("select")!; node.value = value; node.dispatchEvent(new Event("change", { bubbles: true })); });
  const check = () => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "检查依赖位置")!.click());
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); acquire.mockClear().mockReturnValue(true); release.mockClear();
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    skill = { name: "fixture", scriptFiles: ["scripts/main.cjs", "scripts/main.py"], scriptFileCount: 2 } as AiSkill;
    api = { resolveSkillDependencies: vi.fn(async () => report()), stopSkillDependencyResolution: vi.fn(async () => {}) } as unknown as AiApi;
    window.xinying = { ai: api } as XinyingApi;
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  it("starts collapsed and does not run or choose a script automatically", async () => {
    await render(); expect(host.querySelector("details")!.open).toBe(false); expect(host.querySelector("select")!.value).toBe("");
    expect(host.querySelector("button")!.disabled).toBe(true); expect(api.resolveSkillDependencies).not.toHaveBeenCalled();
    await select(); await check(); expect(api.resolveSkillDependencies).toHaveBeenCalledWith("fixture", "scripts/main.cjs", expect.stringMatching(/^[a-f0-9-]{36}$/));
    expect(host.textContent).toContain("不是运行验收"); expect(host.textContent).toContain("开发环境，不代表同事安装版"); expect(host.textContent).toContain("require: missing / import: located");
    expect(host.textContent).toContain("条件未求值"); expect(release).toHaveBeenCalledOnce();
  });
  it("holds a synchronous gate against double-click and stops only its own request", async () => {
    let finish!: (value: AiSkillDependencyResolution) => void; vi.mocked(api.resolveSkillDependencies).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await select(); await act(async () => { const button = host.querySelector("button")!; button.click(); button.click(); });
    expect(api.resolveSkillDependencies).toHaveBeenCalledOnce(); expect(acquire).toHaveBeenCalledOnce(); expect(host.querySelector("select")!.disabled).toBe(true);
    const id = vi.mocked(api.resolveSkillDependencies).mock.calls[0][2];
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "停止检查")!.click());
    expect(api.stopSkillDependencyResolution).toHaveBeenCalledWith(id); expect(release).not.toHaveBeenCalled();
    await act(async () => finish(report())); expect(release).toHaveBeenCalledOnce();
  });
  it("cancels on leaving and does not apply an old result after the Skill object changes", async () => {
    let finish!: (value: AiSkillDependencyResolution) => void; vi.mocked(api.resolveSkillDependencies).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await select(); await check(); const id = vi.mocked(api.resolveSkillDependencies).mock.calls[0][2];
    skill = { ...skill, version: "new version" }; await render(); expect(api.stopSkillDependencyResolution).toHaveBeenCalledWith(id);
    await act(async () => finish(report())); expect(host.textContent).not.toContain("定位检查完成"); expect(host.querySelector("select")!.value).toBe(""); expect(release).toHaveBeenCalledOnce();
  });
  it("rejects a wrong-script receipt and clears previous results when the user chooses another script", async () => {
    await render(); await select(); await check(); expect(host.textContent).toContain("定位检查完成");
    await select("scripts/main.py"); expect(host.textContent).not.toContain("定位检查完成"); await check();
    expect(host.textContent).toContain("回执不属于所选脚本"); expect(host.textContent).not.toContain("定位检查完成");
  });
  it("distinguishes missing interpreter and incomplete coverage without claiming Skill readiness", async () => {
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), status: "unavailable", runtimeVersion: null, runtimeSource: "unavailable", truncated: true, packages: [], warnings: ["未下载或改用其他环境"] });
    await render(); await select(); await check(); expect(host.textContent).toContain("解释器不可用，未检查"); expect(host.textContent).toContain("不能据此认定全部依赖就绪"); expect(host.textContent).toContain("不代表脚本没有依赖");
  });
  it("honors the parent maintenance gate without starting or releasing someone else's operation", async () => {
    acquire.mockReturnValue(false); await render(); await select(); await check(); expect(api.resolveSkillDependencies).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
  });
  it("distinguishes version mismatch, version match and an unchecked conditional without claiming import success", async () => {
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), packageCount: 3, packages: [
      { ...report().packages[0], requirement: "^2", conditional: false, versionState: "incompatible" },
      { ...report().packages[0], requirement: "^1", conditional: false, versionState: "compatible" },
      { ...report().packages[0], requirement: ">=1", conditional: true, versionState: "unknown" },
    ] });
    await render(); await select(); await check();
    expect(host.textContent).toContain("要求 ^2"); expect(host.textContent).toContain("包版本不符合");
    expect(host.textContent).toContain("包版本符合（非运行验收）"); expect(host.textContent).toContain("条件未求值");
    expect(host.textContent).toContain("包版本未核验"); expect(host.textContent).toContain("定位到不等于可导入");
  });
  it("shows Python undeclared candidates and missing imports separately from distribution versions", async () => {
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), script: "scripts/main.py", runtime: "python", pythonImports: {
      status: "parsed", moduleCount: 3, relativeImportCount: 1, dynamicImportCount: 2, truncated: false, modules: [
        { name: "json", lines: [1, 8], context: "mixed", state: "located", location: "runtime" },
        { name: "fixture_local", lines: [2], context: "top-level", state: "located", location: "adjacent" },
        { name: "fixture_optional", lines: [4], context: "conditional-or-deferred", state: "missing", location: "none" },
      ],
    } });
    await render(); await select("scripts/main.py"); await check();
    const text = host.querySelector('[aria-label="fixture Python 静态导入检查"]')!.textContent;
    expect(text).toContain("3 个绝对导入顶层模块"); expect(text).toContain("1 处相对导入、2 处疑似动态导入未定位");
    expect(text).toContain("定位到顶层候选（Pro 运行环境）"); expect(text).toContain("第 1、8 行"); expect(text).toContain("含顶层和条件／延迟导入");
    expect(text).toContain("脚本相邻目录"); expect(text).toContain("当前隔离路径未定位到"); expect(text).toContain("不代表本次必需");
    expect(text).toContain("模块名不一定是 pip 软件包名"); expect(text).toContain("原生 ABI 未核验");
  });
  it.each([
    ["syntax-error", "无法按当前 Python 语法解析"], ["too-large", "超过256 KB"],
    ["too-complex", "语法树过于复杂"], ["unavailable", "未能稳定读取"],
  ] as const)("does not call %s a zero-dependency script", async (status, label) => {
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), script: "scripts/main.py", runtime: "python", truncated: true,
      pythonImports: { status, moduleCount: 0, relativeImportCount: 0, dynamicImportCount: 0, modules: [], truncated: false } });
    await render(); await select("scripts/main.py"); await check(); expect(host.textContent).toContain(label);
    expect(host.textContent).not.toContain("未发现可定位的静态绝对导入"); expect(host.textContent).toContain("不能据此认定全部依赖就绪");
  });
  it("distinguishes legacy Python receipts without AST evidence from Node-only resolution", async () => {
    await render(); await select(); await check(); expect(host.textContent).not.toContain("没有 Python 静态导入证据");
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), script: "scripts/main.py", runtime: "python" });
    await select("scripts/main.py"); await check(); expect(host.textContent).toContain("没有 Python 静态导入证据");
  });
  it("shows JS exact subpaths and only the routes found in source, separately from declared versions", async () => {
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), nodeImports: {
      status: "parsed", moduleCount: 3, relativeImportCount: 1, dynamicImportCount: 2, unsupportedImportCount: 3, truncated: false, modules: [
        { name: "fixture/sub", lines: [1, 8], context: "mixed", commonjs: "missing", esm: "located" },
        { name: "node:fs", lines: [2], context: "top-level", commonjs: "located", esm: null },
        { name: "fixture-optional", lines: [4], context: "conditional-or-deferred", commonjs: null, esm: "unknown" },
      ],
    } });
    await render(); await select(); await check();
    const region = host.querySelector('[aria-label="fixture Node.js 静态引用检查"]')!, text = region.textContent;
    expect(text).toContain("3 个字面量模块引用"); expect(text).toContain("1 处相对引用、2 处动态／自定义查找、3 处其他引用未定位");
    expect(text).toContain("fixture/sub"); expect(text).toContain("require：当前包内路径未定位到 · import：定位到入口"); expect(text).toContain("第 1、8 行");
    expect(text).toContain("含顶层和条件／延迟引用"); expect(text).toContain("不代表本次必需");
    const builtin = [...region.querySelectorAll("li")].find(item => item.textContent?.includes("node:fs"))!;
    expect(builtin.textContent).not.toContain("import："); expect(text).toContain("未做绑定分析"); expect(text).toContain("不据此自动安装");
  });
  it.each([
    ["syntax-error", "无法按当前 JavaScript 检查语法解析"], ["too-large", "超过256 KB"],
    ["too-complex", "语法树过于复杂"], ["unavailable", "解析组件不可用"],
  ] as const)("does not call JS %s a zero-dependency script", async (status, label) => {
    vi.mocked(api.resolveSkillDependencies).mockResolvedValueOnce({ ...report(), truncated: true,
      nodeImports: { status, moduleCount: 0, relativeImportCount: 0, dynamicImportCount: 0, unsupportedImportCount: 0, modules: [], truncated: false } });
    await render(); await select(); await check(); expect(host.textContent).toContain(label);
    expect(host.textContent).not.toContain("未发现可定位的字面量模块引用"); expect(host.textContent).toContain("不能据此认定全部依赖就绪");
  });
  it("does not infer undeclared JS dependencies from legacy receipts", async () => {
    await render(); await select(); await check(); expect(host.textContent).toContain("没有 Node.js 静态引用证据");
    expect(host.textContent).not.toContain("没有 Python 静态导入证据");
  });
});
