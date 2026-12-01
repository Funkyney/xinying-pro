// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiProjectMediaPicker } from "../src/renderer/AiProjectMediaPicker";
import type { AiApi, AiConversation, AiProjectMediaEntry, AiProjectMediaPage, AiProjectMediaSelection } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, api: AiApi;
const conversation: AiConversation = { id: "chat", title: "导演", projectId: "local-project", engineThreadId: null, draft: "保持原稿", createdAt: "", updatedAt: "",
  workspace: { root: "C:\\workspace", mode: "workspace-write", cloudAnalysis: false, platformUpload: false } };
const entry = (id: string, kind: "workbench" | "result" = "workbench"): AiProjectMediaEntry => ({ kind, id, name: `${id}.png`, mediaKind: "image", size: 1024, token: "a".repeat(64), issue: null, createdAt: "" });
const page = (items: AiProjectMediaEntry[]): AiProjectMediaPage => ({ projectId: "local-project", projectName: "宣传片", items, total: items.length, nextPage: null });
const click = async (name: string) => act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === name)!.click(); });
const check = async (name: string) => act(async () => host.querySelector<HTMLInputElement>(`[aria-label="选择${name}.png"]`)!.click());
const settle = async () => act(async () => { await Promise.resolve(); });
let onReference: (selection: AiProjectMediaSelection[]) => Promise<boolean>, onClose: () => void, onDownload: NonNullable<Parameters<typeof AiProjectMediaPicker>[0]["onDownload"]>;
const render = async (record = conversation, busy = false) => { act(() => root.render(createElement(AiProjectMediaPicker, { conversation: record, busy, onReference, onDownload, onClose }))); await settle(); };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { projectMedia: vi.fn(async (_id, kind) => page([entry(kind === "result" ? "成片" : "参考", kind)])), cancelProjectMedia: vi.fn(async () => {}) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi; onReference = vi.fn(async () => true); onDownload = vi.fn(async () => true); onClose = vi.fn();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("local project media picker", () => {
  it("opens a local list only and focuses the search without auto-copying or loading remote previews", async () => {
    await render(); expect(api.projectMedia).toHaveBeenCalledWith("chat", "workbench", "", 1);
    expect(document.activeElement).toBe(host.querySelector("input[type=text], #ai-project-media-search"));
    expect(host.querySelector("img, video, iframe")).toBeNull(); expect(onReference).not.toHaveBeenCalled(); expect(host.textContent).toContain("不自动下载");
  });
  it("keeps cross-source click order and clears selection after a single successful copy, without sending", async () => {
    await render(); await check("参考"); await click("已有结果"); await check("成片"); await click("复制并引用 2 项");
    expect(onReference).toHaveBeenCalledTimes(1); expect(onReference).toHaveBeenCalledWith([{ kind: "workbench", id: "参考", token: "a".repeat(64) }, { kind: "result", id: "成片", token: "a".repeat(64) }]);
    expect(host.textContent).toContain("尚未发送给模型"); expect(host.querySelector("ol")).toBeNull();
  });
  it("retains selection when the native chooser is cancelled and exposes read-only permission", async () => {
    onReference = vi.fn(async () => false); await render(); await check("参考"); await click("复制并引用 1 项");
    expect(host.querySelector("ol")!.textContent).toContain("参考.png"); expect(host.textContent).not.toContain("已复制原件");
    await render({ ...conversation, workspace: { ...conversation.workspace!, mode: "read-only" } });
    const copy = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "复制并引用 1 项")!;
    expect(copy.disabled).toBe(true); expect(host.textContent).toContain("项目读写权限");
  });
  it("disables missing originals and shows a specific reason rather than pretending the preview is usable", async () => {
    vi.mocked(api.projectMedia).mockResolvedValue(page([{ ...entry("未下载"), token: null, issue: "尚无本机原件，请先在结果库下载" }]));
    await render(); expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true); expect(host.textContent).toContain("先在结果库下载");
  });
  it("ignores a stale list from the previous source", async () => {
    let finish!: (value: AiProjectMediaPage) => void;
    vi.mocked(api.projectMedia).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await click("已有结果"); expect(host.textContent).toContain("成片.png");
    await act(async () => finish(page([entry("旧列表")]))); expect(host.textContent).not.toContain("旧列表.png"); expect(host.textContent).toContain("成片.png");
  });
  it("searches only on explicit submit, paginates locally, and refresh clears stale selection", async () => {
    vi.mocked(api.projectMedia).mockResolvedValueOnce({ ...page([entry("参考")]), total: 25, nextPage: 2 }); await render();
    await check("参考"); await click("下一页"); expect(api.projectMedia).toHaveBeenLastCalledWith("chat", "workbench", "", 2);
    const input = host.querySelector<HTMLInputElement>("#ai-project-media-search")!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "产品"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(api.projectMedia).toHaveBeenCalledTimes(2);
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.projectMedia).toHaveBeenLastCalledWith("chat", "workbench", "产品", 1);
    await click("刷新本机列表"); expect(host.querySelector("ol")).toBeNull(); expect(onReference).not.toHaveBeenCalled();
  });
  it("gates double clicks, reports copy errors and permits a later explicit retry", async () => {
    let fail!: (error: Error) => void; onReference = vi.fn(() => new Promise((_yes, no) => { fail = no; })); await render(); await check("参考");
    await act(async () => { const copy = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "复制并引用 1 项")!; copy.click(); copy.click(); });
    expect(onReference).toHaveBeenCalledTimes(1); expect(host.textContent).toContain("正在复制并引用");
    await act(async () => fail(Error("源文件已变化"))); expect(host.querySelector('[role="alert"]')!.textContent).toContain("源文件已变化");
    expect(host.querySelector("ol")).not.toBeNull();
  });
  it("requests dismissal on Escape without importing", async () => {
    await render(); act(() => host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))); expect(onClose).toHaveBeenCalledOnce();
    await click("已有结果"); expect(onReference).not.toHaveBeenCalled();
  });
  it("offers an explicit download for a missing original, without auto-downloading or accepting URLs", async () => {
    vi.mocked(api.projectMedia).mockResolvedValue(page([{ ...entry("未下载", "result"), token: null, downloadToken: "b".repeat(64), issue: "尚无本机原件" }]));
    await render(); expect(onDownload).not.toHaveBeenCalled(); expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
    await click("下载并引用"); expect(onDownload).toHaveBeenCalledExactlyOnceWith({ id: "未下载", token: "b".repeat(64) }); expect(onReference).not.toHaveBeenCalled();
    expect(host.textContent).toContain("已下载原件并加入对话附件"); expect(host.textContent).toContain("结果库原记录未修改");
  });
  it("keeps local selections and messages unchanged when download chooser is cancelled", async () => {
    vi.mocked(api.projectMedia).mockResolvedValue(page([entry("参考"), { ...entry("远端", "result"), token: null, downloadToken: "b".repeat(64), issue: "未下载" }]));
    onDownload = vi.fn(async () => false); await render(); await check("参考"); await click("下载并引用");
    expect(host.querySelector("ol")!.textContent).toContain("参考.png"); expect(host.textContent).not.toContain("已下载原件并加入");
  });
  it("gates duplicate downloads and permits stop while the composer is otherwise busy", async () => {
    vi.mocked(api.projectMedia).mockResolvedValue(page([{ ...entry("远端", "result"), token: null, downloadToken: "b".repeat(64) }]));
    let fail!: (error: Error) => void; onDownload = vi.fn(() => new Promise((_resolve, reject) => { fail = reject; })); await render();
    await act(async () => { const download = host.querySelector<HTMLButtonElement>('[aria-label="下载并引用远端.png"]')!; download.click(); download.click(); });
    expect(onDownload).toHaveBeenCalledOnce(); expect(host.textContent).toContain("正在选择位置或下载原件");
    await render(conversation, true); await click("停止下载"); expect(api.cancelProjectMedia).toHaveBeenCalledExactlyOnceWith("chat"); expect(host.textContent).toContain("正在停止下载");
    await act(async () => fail(Error("已停止，没有完成的原件副本"))); expect(host.querySelector('[role="alert"]')!.textContent).toContain("没有完成的原件副本");
    expect(host.textContent).not.toContain("已下载原件并加入");
  });
  it("disables download when no write grant or another operation is active", async () => {
    vi.mocked(api.projectMedia).mockResolvedValue(page([{ ...entry("远端", "result"), token: null, downloadToken: "b".repeat(64) }]));
    await render({ ...conversation, workspace: { ...conversation.workspace!, mode: "read-only" } });
    const button = () => host.querySelector<HTMLButtonElement>('[aria-label="下载并引用远端.png"]')!; expect(button().disabled).toBe(true);
    await render(conversation, true); expect(button().disabled).toBe(true); expect(onDownload).not.toHaveBeenCalled();
  });
});
