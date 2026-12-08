// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfficialMcpSettings } from "../src/renderer/OfficialMcpSettings";
import type { OfficialMcpStatus, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, status: OfficialMcpStatus;
let restore: ReturnType<typeof vi.fn>, changed: ReturnType<typeof vi.fn>, test: ReturnType<typeof vi.fn>, create: ReturnType<typeof vi.fn>;
let connect: ReturnType<typeof vi.fn>, disconnect: ReturnType<typeof vi.fn>, configure: ReturnType<typeof vi.fn>;
const button = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.includes("恢复原对话"))!;
const namedButton = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === name)!;
async function render() { await act(async () => { root.render(createElement(OfficialMcpSettings, { projects: [], selectedProjectId: "", onChanged: changed })); }); }
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  status = { connected: true, connecting: false, enabled: true, secureStorageAvailable: true, runtimeAvailable: true, busy: false,
    accountLabel: "", projectName: "原项目", remoteProjectId: "original-project", sessionId: "original-session", lastRoute: "" };
  restore = vi.fn().mockResolvedValue({ ...status, contextRestored: true }); changed = vi.fn().mockResolvedValue(undefined); test = vi.fn(); create = vi.fn();
  connect = vi.fn(); disconnect = vi.fn().mockImplementation(async () => { status = { ...status, connected: false }; return status; });
  configure = vi.fn().mockImplementation(async enabled => { status = { ...status, enabled }; return status; });
  window.xinying = { officialMcp: { status: vi.fn(async () => status), restoreContext: restore, test, createConversation: create, connect, disconnect, configure,
    projects: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25, hasMore: false }) } } as unknown as XinyingApi;
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("explicit original context recovery settings action", () => {
  it("shows automatic setup progress while leaving independent official authorization available", async () => {
    vi.useFakeTimers();
    try {
      status = { ...status, connected: false, runtimeAvailable: false, runtimeSetup: { phase: "downloading", downloadedBytes: 40, totalBytes: 100 } };
      await render();
      expect(host.querySelector('progress')?.value).toBe(40); expect(host.textContent).toContain("40%");
      expect(namedButton("正在准备上传组件…").disabled).toBe(true); expect(namedButton("连接官方心影").disabled).toBe(false);
      status = { ...status, runtimeAvailable: true, runtimeSetup: { phase: "ready" } };
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(namedButton("上传组件已就绪").disabled).toBe(true); expect(host.querySelector('progress')).toBeNull();
      expect(connect).not.toHaveBeenCalled(); expect(test).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it("offers a calm explicit retry after background setup failed, without automatic writes", async () => {
    status = { ...status, runtimeAvailable: false, runtimeSetup: { phase: "failed", message: "网络不可用，请重试" } };
    const install = vi.fn(async () => ({ ...status, runtimeAvailable: true, runtimeSetup: { phase: "ready" as const } }));
    window.xinying.officialMcp.installRuntime = install; await render();
    expect(host.textContent).toContain("网络不可用，请重试"); expect(namedButton("重试准备上传组件").disabled).toBe(false);
    expect(install).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => namedButton("重试准备上传组件").click()); expect(install).toHaveBeenCalledOnce();
  });
  it("describes an official-only channel without promising webpage fallback", async () => {
    await render();
    expect(host.textContent).toContain("生成只通过官方 MCP 与官方 Runtime 执行");
    expect(host.textContent).toContain("不会改走网页、关闭审核或切换身份");
    expect(host.textContent).toContain("停用后 Pro 不提交新生成");
    expect(host.textContent).not.toContain("未开放的参数在提交前走网页"); expect(host.textContent).not.toContain("优先使用官方 MCP");
    expect(configure).not.toHaveBeenCalled(); expect(connect).not.toHaveBeenCalled(); expect(test).not.toHaveBeenCalled();
  });
  it("keeps disable as an explicit channel stop rather than a preference to use a webpage", async () => {
    await render(); const toggle = host.querySelector<HTMLInputElement>(".official-mcp-toggle input")!;
    expect(toggle.closest("label")?.textContent).toContain("启用官方 MCP");
    await act(async () => toggle.click());
    expect(configure).toHaveBeenCalledExactlyOnceWith(false); expect(toggle.checked).toBe(false);
    expect(host.textContent).toContain("官方 MCP 通道状态已保存");
    expect(connect).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it("does not advertise automatic website execution when secure storage is unavailable", async () => {
    status = { ...status, secureStorageAvailable: false, connected: false }; await render();
    expect(host.textContent).toContain("Pro 无法提交生成；原网页模式仅供你手动操作，不会自动兜底");
    expect(namedButton("连接官方心影").disabled).toBe(true); expect(connect).not.toHaveBeenCalled();
  });
  it("distinguishes saved authorization with no official binding from a ready generation connection", async () => {
    status = { ...status, projectName: "", remoteProjectId: "", sessionId: "" };
    connect.mockResolvedValue(status);
    await render();
    expect(host.querySelector('[aria-label="官方会话尚未绑定"]')?.textContent).toContain("顶栏的网页项目不会自动成为官方 MCP 对话");
    expect(host.textContent).not.toContain("恢复上方原对话"); expect(button().disabled).toBe(true);
    await act(async () => namedButton("重新连接官方心影").click());
    expect(host.textContent).toContain("无需重复授权，尚未检查生成接口，未上传或生成");
    expect(host.textContent).not.toContain("官方授权和只读连接检查已完成");
    expect(test).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled();
  });
  it("does not equate a valid current binding after OAuth with inspected API fields", async () => {
    connect.mockResolvedValue(status); await render();
    await act(async () => namedButton("重新连接官方心影").click());
    expect(host.textContent).toContain("已回读当前项目和对话；生成接口字段仍需另行检查");
    expect(host.querySelector('[aria-label="官方会话尚未绑定"]')).toBeNull();
    expect(test).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it("does not show the unbound warning as authorization success on a disconnected client", async () => {
    status = { ...status, connected: false, projectName: "", remoteProjectId: "", sessionId: "" };
    await render(); expect(host.querySelector('[aria-label="官方会话尚未绑定"]')).toBeNull();
    expect(namedButton("连接官方心影")).toBeTruthy(); expect(connect).not.toHaveBeenCalled();
  });
  it("offers adoption only as a separate explicit same-project action, with exact target and no automatic requests", async () => {
    status.contextMismatch = { checkedAt: "2026-11-30T01:00:00Z", stage: "restore", differences: ["session"],
      expected: { projectId: "original-project", sessionId: "original-session", mode: "capability" },
      actual: { projectId: "original-project", sessionId: "returned-session", mode: "capability" } };
    const adopt = vi.fn().mockResolvedValue({ ...status, sessionId: "returned-session", contextAdopted: true });
    window.xinying.officialMcp.adoptContext = adopt;
    await render(); expect(adopt).not.toHaveBeenCalled();
    await act(async () => namedButton("采用返回的同项目对话…").click());
    expect(adopt).toHaveBeenCalledExactlyOnceWith("original-project", "returned-session", true);
    expect(host.textContent).toContain("已核对并采用指定的同项目会话");
    expect(restore).not.toHaveBeenCalled(); expect(test).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it.each(["other-project", "other-mode", "missing", "same-session"])("does not offer adoption for %s", async reason => {
    status.contextMismatch = { checkedAt: "2026-11-30T01:00:00Z", stage: "check", differences: ["session"],
      expected: { projectId: "original-project", sessionId: "original-session", mode: "capability" },
      actual: reason === "missing" ? null : { projectId: reason === "other-project" ? "different" : "original-project",
        sessionId: reason === "same-session" ? "original-session" : "returned-session", mode: reason === "other-mode" ? "skill" : "capability" } };
    await render(); expect(namedButton("采用返回的同项目对话…")).toBeUndefined();
  });
  it.each(["cancel", "failure"])("preserves the original after adoption %s, without fallback or retries", async outcome => {
    status.contextMismatch = { checkedAt: "2026-11-30T01:00:00Z", stage: "restore", differences: ["session"],
      expected: { projectId: "original-project", sessionId: "original-session", mode: "capability" },
      actual: { projectId: "original-project", sessionId: "returned-session", mode: "capability" } };
    const adopt = vi.fn(); window.xinying.officialMcp.adoptContext = adopt;
    if (outcome === "cancel") adopt.mockResolvedValue({ ...status, contextAdopted: false }); else adopt.mockRejectedValue(Error("目标未确认"));
    await render(); await act(async () => namedButton("采用返回的同项目对话…").click());
    expect(host.textContent).toContain(outcome === "cancel" ? "已取消采用" : "目标未确认");
    expect(host.textContent).not.toContain("已核对并采用指定的同项目会话");
    expect(adopt).toHaveBeenCalledTimes(1); expect(restore).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it("shows expected and returned identities without offering an automatic replacement", async () => {
    status.contextMismatch = { checkedAt: "2026-11-30T01:00:00Z", stage: "check", differences: ["session"],
      expected: { projectId: "original-project", sessionId: "original-session", mode: "capability" },
      actual: { projectId: "original-project", sessionId: "returned-session", mode: "capability" } };
    await render();
    const notice = host.querySelector('[aria-label="官方会话核对详情"]');
    expect(notice?.textContent).toContain("会话不同");
    expect(notice?.textContent).toContain("original-session"); expect(notice?.textContent).toContain("returned-session");
    expect(notice?.textContent).toContain("本地绑定保留"); expect(notice?.querySelector("button")).toBeNull();
    expect(test).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it("distinguishes a missing response and does not claim a restoration left the remote state unchanged", async () => {
    status.contextMismatch = { checkedAt: "2026-11-30T01:00:00Z", stage: "restore", differences: ["missing"],
      expected: { projectId: "original-project", sessionId: "original-session", mode: "capability" }, actual: null };
    await render(); const notice = host.querySelector('[aria-label="官方会话核对详情"]');
    expect(notice?.textContent).toContain("未返回活动会话"); expect(notice?.textContent).toContain("远端状态可能已变化");
    expect(notice?.textContent).not.toContain("远端未变化"); expect(restore).not.toHaveBeenCalled();
  });
  it("does not recover on mount or automatically inspect/generate after recovery", async () => {
    await render(); expect(button().disabled).toBe(false); expect(restore).not.toHaveBeenCalled();
    await act(async () => button().click());
    expect(restore).toHaveBeenCalledExactlyOnceWith(true); expect(host.textContent).toContain("已恢复原官方对话；未新建、上传或生成");
    expect(test).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled(); expect(changed).toHaveBeenCalledTimes(1);
  });
  it("does not claim success after native cancellation", async () => {
    restore.mockResolvedValue({ ...status, contextRestored: false }); await render(); await act(async () => button().click());
    expect(host.textContent).toContain("已取消恢复"); expect(host.textContent).not.toContain("已恢复原官方对话；"); expect(test).not.toHaveBeenCalled();
  });
  it.each(["disconnected", "missing-project", "missing-session", "busy"])("disables recovery for %s", async reason => {
    if (reason === "disconnected") status.connected = false;
    if (reason === "missing-project") status.remoteProjectId = "";
    if (reason === "missing-session") status.sessionId = "";
    if (reason === "busy") status.busy = true;
    await render(); expect(button().disabled).toBe(true); expect(restore).not.toHaveBeenCalled();
  });
  it("keeps a single in-flight action and surfaces failure without automatic retry", async () => {
    let reject!: (error: Error) => void; restore.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; })); await render();
    act(() => button().click()); expect(button().disabled).toBe(true);
    await act(async () => reject(Error("官方未确认原对话；未新建")));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("官方未确认原对话"); expect(button().disabled).toBe(false);
    expect(restore).toHaveBeenCalledTimes(1); expect(test).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it.each([true, false])("preserves the definitive recovery result %s when the parent refresh fails", async restored => {
    restore.mockResolvedValue({ ...status, contextRestored: restored }); changed.mockRejectedValue(Error("列表刷新失败"));
    await render(); await act(async () => button().click());
    expect(host.textContent).toContain(restored ? "已恢复原官方对话；未新建、上传或生成" : "已取消恢复");
    expect(host.textContent).toContain("页面刷新失败"); expect(host.textContent).toContain("不要重复新建或恢复对话");
    expect(host.querySelector('[role="alert"]')).toBeNull(); expect(restore).toHaveBeenCalledTimes(1);
    expect(button().closest(".official-mcp-copy")?.textContent).toContain("页面刷新失败");
    expect(test).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it("shows an actual operation failure beside its controls, without refreshing the parent", async () => {
    restore.mockRejectedValue(Error("官方未确认原对话；未新建")); await render(); await act(async () => button().click());
    expect(button().closest(".official-mcp-copy")?.querySelector('[role="alert"]')?.textContent).toContain("官方未确认原对话");
    expect(changed).not.toHaveBeenCalled(); expect(host.textContent).not.toContain("页面刷新失败");
  });
  it("synchronously blocks duplicate and competing actions before React renders the disabled state", async () => {
    let resolve!: (value: OfficialMcpStatus) => void;
    restore.mockReturnValue(new Promise(done => { resolve = done; })); await render();
    act(() => { button().click(); button().click(); namedButton("检查连接与接口").click(); });
    expect(restore).toHaveBeenCalledTimes(1); expect(test).not.toHaveBeenCalled();
    await act(async () => resolve({ ...status, contextRestored: true })); expect(changed).toHaveBeenCalledTimes(1);
  });
  it("keeps the synchronous guard until the parent refresh settles", async () => {
    let finish!: () => void; changed.mockReturnValue(new Promise<void>(done => { finish = done; })); await render();
    await act(async () => { button().click(); });
    expect(button().disabled).toBe(true); act(() => button().click()); expect(restore).toHaveBeenCalledTimes(1);
    await act(async () => finish()); expect(button().disabled).toBe(false);
  });
  it.each(["success", "failure"])("can cancel an in-flight connection and ignores its later %s", async outcome => {
    let resolve!: (value: OfficialMcpStatus) => void, reject!: (error: Error) => void;
    connect.mockReturnValue(new Promise((done, fail) => { resolve = done; reject = fail; })); await render();
    act(() => namedButton("重新连接官方心影").click()); expect(namedButton("取消授权").disabled).toBe(false);
    await act(async () => namedButton("取消授权").click()); expect(disconnect).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("已移除本机官方授权");
    await act(async () => { if (outcome === "success") resolve({ ...status, connected: true }); else reject(Error("已取消的旧连接失败")); });
    expect(host.textContent).toContain("已移除本机官方授权"); expect(host.textContent).not.toContain("官方授权和只读连接检查已完成");
    expect(host.textContent).not.toContain("已取消的旧连接失败");
    expect(namedButton("连接官方心影")).toBeTruthy(); expect(changed).toHaveBeenCalledTimes(1);
  });
  it("does not dispatch a second cancellation before the first one renders", async () => {
    connect.mockReturnValue(new Promise(() => {}));
    let resolve!: (value: OfficialMcpStatus) => void;
    disconnect.mockReturnValue(new Promise(done => { resolve = done; })); await render();
    act(() => namedButton("重新连接官方心影").click()); const cancel = namedButton("取消授权");
    act(() => { cancel.click(); cancel.click(); }); expect(disconnect).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ...status, connected: false }));
  });
  it("does not optimistically change the preference when dispatch is refused or fails", async () => {
    let resolve!: (value: OfficialMcpStatus) => void;
    restore.mockReturnValue(new Promise(done => { resolve = done; })); await render();
    const preference = host.querySelector<HTMLInputElement>('.official-mcp-toggle input')!;
    act(() => { button().click(); preference.click(); });
    expect(configure).not.toHaveBeenCalled(); expect(preference.checked).toBe(true);
    await act(async () => resolve({ ...status, contextRestored: true }));
    configure.mockRejectedValue(Error("偏好未保存")); await act(async () => preference.click());
    expect(configure).toHaveBeenCalledExactlyOnceWith(false); expect(preference.checked).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("偏好未保存");
  });
  it("updates an accepted preference immediately and rolls back even if status readback also fails", async () => {
    let reject!: (cause: Error) => void;
    configure.mockReturnValue(new Promise((_done, fail) => { reject = fail; })); await render();
    const preference = host.querySelector<HTMLInputElement>('.official-mcp-toggle input')!;
    act(() => preference.click()); expect(preference.checked).toBe(false);
    vi.mocked(window.xinying.officialMcp.status).mockRejectedValue(Error("状态读取失败"));
    await act(async () => reject(Error("偏好未保存")));
    expect(preference.checked).toBe(true); expect(preference.disabled).toBe(false);
    expect(changed).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')?.textContent).toContain("偏好未保存");
  });
  it("shows conversation completion next to the picker despite a failed page refresh, without replay", async () => {
    vi.mocked(window.xinying.officialMcp.projects).mockResolvedValue({ items: [{ contextRef: "directory-context", projectId: "remote-project", projectName: "目录项目", teamName: "团队" }], total: 1, page: 1, pageSize: 25, hasMore: false } as never);
    const createDirectory = vi.fn().mockResolvedValue(status);
    window.xinying.officialMcp.createDirectoryConversation = createDirectory;
    changed.mockRejectedValue(Error("列表刷新失败")); await render();
    await act(async () => host.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
    const createButton = namedButton("新建并绑定官方对话…");
    await act(async () => { createButton.click(); createButton.click(); });
    const area = host.querySelector('.official-project-picker')!.parentElement!;
    expect(area.textContent).toContain("对话操作结束，请核对上方工作区与当前对话");
    expect(area.textContent).toContain("页面刷新失败"); expect(area.querySelector('[role="alert"]')).toBeNull();
    expect(createDirectory).toHaveBeenCalledExactlyOnceWith("directory-context"); expect(test).not.toHaveBeenCalled();
  });
  it("shows a clean conversation rejection beside its picker without retrying or claiming the server did not create it", async () => {
    vi.mocked(window.xinying.officialMcp.projects).mockResolvedValue({ items: [{ contextRef: "directory-context", projectId: "remote-project", projectName: "目录项目", teamName: "团队" }], total: 1, page: 1, pageSize: 25, hasMore: false } as never);
    const createDirectory = vi.fn().mockRejectedValue(Error("Error invoking remote method 'official-mcp:create-directory-conversation': AppError: 绑定官方会话失败（官方错误码 10004）。新会话创建和绑定尚未确认，请先核对官网对话，不要连续新建；本地原绑定保留，本次未上传或生成。"));
    window.xinying.officialMcp.createDirectoryConversation = createDirectory;
    await render();
    await act(async () => host.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
    await act(async () => namedButton("新建并绑定官方对话…").click());
    const message = host.querySelector('.official-project-picker')!.parentElement!.querySelector('[role="alert"]')!.textContent!;
    expect(message).toContain("官方错误码 10004"); expect(message).toContain("尚未确认");
    expect(message).not.toMatch(/Error invoking|AppError:|创建成功|未创建/);
    expect(createDirectory).toHaveBeenCalledExactlyOnceWith("directory-context");
    expect(changed).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); expect(connect).not.toHaveBeenCalled(); expect(test).not.toHaveBeenCalled();
  });
  it("shows runtime feedback next to its installer without classifying a failed refresh as install failure", async () => {
    status.runtimeAvailable = false;
    const install = vi.fn().mockImplementation(async () => { status = { ...status, runtimeAvailable: true }; return status; });
    window.xinying.officialMcp.installRuntime = install; changed.mockRejectedValue(Error("列表刷新失败")); await render();
    await act(async () => namedButton("安装官方上传组件").click());
    const area = namedButton("上传组件已就绪").closest('.official-mcp-copy')!;
    expect(area.textContent).toContain("上传组件检查结束"); expect(area.textContent).toContain("页面刷新失败");
    expect(area.querySelector('[role="alert"]')).toBeNull(); expect(install).toHaveBeenCalledTimes(1);
  });
  it("does not refresh the parent after the settings component was unmounted", async () => {
    let resolve!: (value: OfficialMcpStatus) => void;
    restore.mockReturnValue(new Promise(done => { resolve = done; })); await render();
    act(() => button().click()); act(() => root.render(null));
    await act(async () => resolve({ ...status, contextRestored: true }));
    expect(changed).not.toHaveBeenCalled(); expect(test).not.toHaveBeenCalled();
  });
});
