// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfficialMcpSettings } from "../src/renderer/OfficialMcpSettings";
import type { OfficialMcpStatus, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, status: OfficialMcpStatus;
let capabilities: ReturnType<typeof vi.fn>, inspect: ReturnType<typeof vi.fn>, test: ReturnType<typeof vi.fn>, disconnect: ReturnType<typeof vi.fn>;
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const catalog = () => ({ checkedAt: new Date(Date.now() - 100).toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(), projectId: "original-project", sessionId: "original-session", items: [{ apiCode: "video_create", selectionId: "opaque-selection" }] });
const contract = () => ({ projectId: "original-project", sessionId: "original-session", apiCode: "video_create", operation: "create", requestProjection: { status: "resolved", fields: ["prompt", "tools"], omittedFieldCount: 0 } });
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === name)!;
const render = () => act(async () => { root.render(createElement(OfficialMcpSettings, { projects: [], selectedProjectId: "", onChanged: async () => undefined })); });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  status = { connected: true, connecting: false, enabled: true, secureStorageAvailable: true, runtimeAvailable: true, busy: false, accountLabel: "", projectName: "Original", remoteProjectId: "original-project", sessionId: "original-session", lastRoute: "" };
  capabilities = vi.fn(async () => catalog()); inspect = vi.fn(async () => contract()); test = vi.fn(async () => status);
  disconnect = vi.fn(async () => { status = { ...status, connected: false }; return status; });
  window.xinying = { officialMcp: { status: vi.fn(async () => status), capabilities, inspectCapability: inspect, test, disconnect,
    projects: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 25, hasMore: false })) } } as unknown as XinyingApi;
});
afterEach(() => { if (root) act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("explicit readonly capability inspector", () => {
  it("shows request and response material declarations separately without additional requests", async () => {
    inspect.mockResolvedValue({ ...contract(), mediaDeclarations: {
      request: { status: "inspected", fields: [{ path: "image[].cdn_url", locations: ["nested"], types: ["string"], booleanSchemas: [] }] },
      response: { status: "inspected", fields: [{ path: "data.material_id", locations: ["branch"], types: ["integer"], booleanSchemas: [] }] },
    } } as any);
    await render(); await act(async () => button("读取当前能力目录").click()); await act(async () => button("video_create").click());
    const panel = host.querySelector(".official-media-declarations")!;
    expect(panel.hasAttribute("open")).toBe(false);
    act(() => panel.querySelector("summary")!.click());
    expect(panel.querySelector('[aria-label="请求中的素材与历史声明"]')?.textContent).toContain("image[].cdn_url");
    expect(panel.querySelector('[aria-label="响应中的素材声明"]')?.textContent).toContain("分支或局部声明");
    expect(panel.textContent).toContain("不能作为提交入口"); expect(capabilities).toHaveBeenCalledOnce(); expect(inspect).toHaveBeenCalledOnce(); expect(test).not.toHaveBeenCalled();
  });
  it.each(["not-declared", "unresolved"])("does not turn %s response metadata into a no-support claim", async state => {
    inspect.mockResolvedValue({ ...contract(), mediaDeclarations: { request: { status: "inspected", fields: [] }, response: { status: state } } } as any);
    await render(); await act(async () => button("读取当前能力目录").click()); await act(async () => button("video_create").click());
    expect(host.querySelector('[aria-label="响应中的素材声明"]')?.textContent).toContain(state === "not-declared" ? "不代表运行时不会返回" : "未猜测素材结构或地址");
    expect(inspect).toHaveBeenCalledOnce(); expect(test).not.toHaveBeenCalled();
  });
  it("is collapsed and performs no metadata calls until clicked; passes only the opaque selection", async () => {
    await render(); expect(host.querySelector(".official-capability-inspector")?.hasAttribute("open")).toBe(false);
    expect(capabilities).not.toHaveBeenCalled(); expect(inspect).not.toHaveBeenCalled();
    await act(async () => button("读取当前能力目录").click());
    expect(capabilities).toHaveBeenCalledExactlyOnceWith(); expect(inspect).not.toHaveBeenCalled();
    await act(async () => button("video_create").click());
    expect(inspect).toHaveBeenCalledExactlyOnceWith("opaque-selection");
    const report = host.querySelector('[aria-label="选中接口的公开请求字段"]');
    expect(report?.textContent).toContain("prompt · tools"); expect(report?.textContent).toContain("未执行该接口");
    expect(report?.textContent).toContain("不改变正式生成路由或参数");
  });
  it.each(["disconnected", "connecting", "no-project", "no-session", "busy"])("does not query when %s", async reason => {
    if (reason === "disconnected") status.connected = false;
    if (reason === "connecting") status.connecting = true;
    if (reason === "no-project") status.remoteProjectId = "";
    if (reason === "no-session") status.sessionId = "";
    if (reason === "busy") status.busy = true;
    await render(); expect(button("读取当前能力目录").disabled).toBe(true); expect(capabilities).not.toHaveBeenCalled();
  });
  it("shares a synchronous gate with other settings actions in both directions", async () => {
    const pending = deferred<any>(); capabilities.mockReturnValue(pending.promise); await render(); const read = button("读取当前能力目录");
    act(() => { read.click(); read.click(); button("检查连接与接口").click(); });
    expect(capabilities).toHaveBeenCalledTimes(1); expect(test).not.toHaveBeenCalled();
    await act(async () => pending.resolve(catalog()));
    const checking = deferred<any>(); test.mockReturnValue(checking.promise);
    act(() => { button("检查连接与接口").click(); button("读取当前能力目录").click(); });
    expect(test).toHaveBeenCalledTimes(1); expect(capabilities).toHaveBeenCalledTimes(1);
    await act(async () => checking.resolve(status));
  });
  it("clears old results on a connection action even if public project IDs remain the same", async () => {
    await render(); await act(async () => button("读取当前能力目录").click());
    expect(button("video_create")).toBeTruthy(); await act(async () => button("检查连接与接口").click());
    expect(button("video_create")).toBeUndefined(); expect(inspect).not.toHaveBeenCalled();
  });
  it.each(["catalogue", "document"])("ignores late %s results after unmount", async kind => {
    const pending = deferred<any>(); await render();
    if (kind === "catalogue") { capabilities.mockReturnValue(pending.promise); act(() => button("读取当前能力目录").click()); }
    else { await act(async () => button("读取当前能力目录").click()); inspect.mockReturnValue(pending.promise); act(() => button("video_create").click()); }
    act(() => root.unmount()); root = null as unknown as Root;
    await act(async () => pending.resolve(kind === "catalogue" ? catalog() : contract())); expect(host.textContent).toBe("");
  });
  it.each(["catalogue", "document"])("rejects a returned %s with a different target", async kind => {
    if (kind === "catalogue") capabilities.mockResolvedValue({ ...catalog(), sessionId: "other" });
    else inspect.mockResolvedValue({ ...contract(), apiCode: "different" });
    await render(); await act(async () => button("读取当前能力目录").click());
    if (kind === "document") await act(async () => button("video_create").click());
    expect(host.querySelector('.official-capability-inspector [role="alert"]')?.textContent).toContain("不一致");
    expect(host.querySelector('[aria-label="选中接口的公开请求字段"]')).toBeNull();
  });
  it("does not query stale catalogues or retry failed requests automatically", async () => {
    capabilities.mockResolvedValue({ ...catalog(), expiresAt: new Date(Date.now() - 1).toISOString() }); await render();
    await act(async () => button("读取当前能力目录").click()); await act(async () => button("video_create").click());
    expect(inspect).not.toHaveBeenCalled(); expect(host.textContent).toContain("能力目录已过期");
    capabilities.mockRejectedValue(Error("仅合成网络错误")); await act(async () => button("读取当前能力目录").click());
    expect(host.textContent).toContain("仅合成网络错误"); expect(capabilities).toHaveBeenCalledTimes(2);
  });
});
