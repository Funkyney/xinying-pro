// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiScriptRunner } from "../src/renderer/AiScriptRunner";
import type { AiApi, AiScriptRun } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

const file = "C:\\fixture\\helper.cjs";
const record = (status: AiScriptRun["status"] = "completed"): AiScriptRun => ({ requestId: "8842d157-206b-48bb-b5a9-b9dadc74a9c7", path: file, sha256: "b".repeat(64), runtime: "node", interpreter: "C:\\fixture\\node.exe", args: [], cwd: "C:\\fixture", timeoutMs: 5000, sourcePreview: "console.log('fixture');", status, stdout: "fixture", stderr: "", outputTruncated: false, exitCode: status === "completed" ? 0 : null, message: "fixture receipt", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), startedAt: null, finishedAt: null });
let host: HTMLDivElement, root: Root, api: AiApi;
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === name)!;
const render = async (fullAccess = true, working = false) => {
  await act(async () => root.render(createElement(AiScriptRunner, { conversationId: "conversation-fixture", selectedPath: file, fullAccess, working })));
  await act(async () => { const details = host.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { scriptRuns: vi.fn(async () => []), readFile: vi.fn(async () => ({ path: file, text: "console.log('fixture');", version: "a".repeat(64) })), runScript: vi.fn(async () => record()), stopScript: vi.fn(async () => record("stopped")) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("collapsed local script controls and independent cancellation", () => {
  it("does not query or run before expansion and explicitly requires full access", async () => {
    await act(async () => root.render(createElement(AiScriptRunner, { conversationId: "fixture", selectedPath: file, fullAccess: false, working: false })));
    expect(api.scriptRuns).not.toHaveBeenCalled(); expect(host.querySelector("details")!.open).toBe(false);
    await render(false); expect(button("检查并确认运行").disabled).toBe(true); expect(host.textContent).toContain("非沙箱"); expect(api.runScript).not.toHaveBeenCalled();
  });
  it("passes independent argv and read version, with no renderer approval flag", async () => {
    await render(); await act(async () => button("检查并确认运行").click());
    expect(api.runScript).toHaveBeenCalledOnce(); expect(vi.mocked(api.runScript).mock.calls[0][1]).toMatchObject({ path: file, expectedVersion: "a".repeat(64), args: [], timeoutMs: 60_000 });
    expect(vi.mocked(api.runScript).mock.calls[0][1]).not.toHaveProperty("confirm"); expect(host.textContent).toContain("已正常退出");
  });
  it("offers stop while the run call is unresolved, independently of another file operation lock", async () => {
    let finish!: (run: AiScriptRun) => void;
    vi.mocked(api.runScript).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await render(); await act(async () => button("检查并确认运行").click());
    expect(button("停止本次脚本").disabled).toBe(false);
    await render(true, true);
    expect(button("停止本次脚本").disabled).toBe(false);
    await act(async () => button("停止本次脚本").click()); expect(api.stopScript).toHaveBeenCalledOnce();
    await act(async () => finish(record("stopped"))); expect(host.textContent).toContain("已停止，需核对");
  });
  it("locks new runs after a lost reply until a successful read-only check of the original request", async () => {
    vi.mocked(api.runScript).mockRejectedValue(Error("fixture reply lost"));
    await render(); await act(async () => button("检查并确认运行").click());
    expect(button("检查并确认运行").disabled).toBe(true); expect(host.textContent).toContain("执行回复未确认"); expect(api.runScript).toHaveBeenCalledOnce();
    await act(async () => button("刷新运行记录").click());
    expect(api.scriptRuns).toHaveBeenCalledWith("conversation-fixture", expect.any(String));
    expect(button("检查并确认运行").disabled).toBe(false); expect(api.runScript).toHaveBeenCalledOnce();
  });
  it("loads in-flight records after remount and disables new execution", async () => {
    vi.mocked(api.scriptRuns).mockResolvedValue([record("running")]); await render();
    expect(button("检查并确认运行").disabled).toBe(true); expect(button("停止此脚本").disabled).toBe(false); expect(api.runScript).not.toHaveBeenCalled();
  });
  it("shows the persisted loader hint without automatically repairing or rerunning", async () => {
    const hint = { kind: "missing-module" as const, basis: "stderr-hint" as const, summary: "错误输出提示模块无法导入；模块名不一定等于安装包名。", nextAction: "请核对，不会自动安装或重跑。" };
    vi.mocked(api.scriptRuns).mockResolvedValue([{ ...record("failed"), exitCode: 1, failureHint: hint, message: `脚本退出码 1；${hint.summary}${hint.nextAction}`, stderr: "MODULE_NOT_FOUND" }]);
    await render(); expect(host.textContent).toContain(hint.summary); expect(host.textContent).toContain(hint.nextAction);
    expect(host.textContent).toContain("执行失败，需核对"); expect(api.runScript).not.toHaveBeenCalled(); expect(api.readFile).not.toHaveBeenCalled();
    expect([...host.querySelectorAll("button")].some(node => /安装依赖|自动修复|重跑/.test(node.textContent ?? ""))).toBe(false);
  });
  it("shows stoppable preparation records and never treats runtime preparation as script completion", async () => {
    vi.mocked(api.scriptRuns).mockResolvedValue([{ ...record("preparing-runtime"), interpreter: "准备后显示", message: "正在核验，尚未启动脚本" }]);
    await render(); expect(host.textContent).toContain("准备运行环境"); expect(host.textContent).toContain("尚未启动脚本");
    expect(button("检查并确认运行").disabled).toBe(true); expect(button("停止此脚本").disabled).toBe(false);
    await act(async () => button("停止此脚本").click()); expect(api.stopScript).toHaveBeenCalledOnce(); expect(api.runScript).not.toHaveBeenCalled();
  });
});
