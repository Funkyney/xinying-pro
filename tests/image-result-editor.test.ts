// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageResultEditor } from "../src/renderer/components/ImageResultEditor";
import { imageEditDraftKey } from "../src/renderer/image-result-edit-draft";
import type { PlatformResult, ReferenceAsset, ResultReuseInput, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, api: XinyingApi["results"], closed: ReturnType<typeof vi.fn>, submitted: ReturnType<typeof vi.fn>;
const reference = (id: string): ReferenceAsset => ({ id, name: `${id}.png`, filePath: `C:/fixture/${id}.png`, projectId: "project", sourceSharedMediaId: null, mimeType: "image/png", fileSize: 20, position: 0, role: "other", sha256: id, createdAt: "" });
const result = { id: "result", jobId: "original-job", platformTaskId: "official:1", projectId: "project", references: [reference("a"), reference("b")], parameters: { materialOrder: ["reference:b", "reference:a"] } } as PlatformResult;
const initial: ResultReuseInput = { prompt: " 原始 @图1 提示词\n", count: 2, mode: "image-generation", modelName: "GPT Image 2 稳定版", aspectRatio: "16:9", resolution: "2K", duration: 5, videoFormat: "mp4", audioEnabled: false, networkEnabled: false,
  autoPortraitAudit: true, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: {} };
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label || item.getAttribute("aria-label") === label)!;
const saved = () => JSON.parse(localStorage.getItem(imageEditDraftKey(result.id))!);
const render = async () => { await act(async () => root.render(createElement(ImageResultEditor, { result, initial, onClose: closed, onSubmitted: submitted }))); };
const remount = async () => { await act(async () => root.unmount()); root = createRoot(host); await render(); };
const text = (value: string) => { const field = host.querySelector<HTMLTextAreaElement>("textarea")!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); closed = vi.fn(); submitted = vi.fn();
  api = { reuseState: vi.fn().mockResolvedValue({ batch: null, pending: false }), editReferences: vi.fn().mockResolvedValue([]), importEditReferences: vi.fn().mockResolvedValue([reference("new")]),
    discardEditReferences: vi.fn().mockResolvedValue(undefined), reuse: vi.fn().mockRejectedValue(Error("已取消图片重新编辑生成，未创建任务")) } as unknown as XinyingApi["results"];
  window.xinying = { results: api, references: { mediaUrl: (file: string) => file } } as unknown as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("image-result reference editor with persistent isolated drafts", () => {
  it("keeps exact prompt, native-picked replacement position and mixed order across closing/reopening", async () => {
    await render(); const requestId = saved().input.requestId;
    expect(saved().input.referenceIds).toEqual(["b", "a"]);
    await act(async () => text(" 修改后的完整提示词 @图2\n"));
    await act(async () => button("替换参考图 2").click());
    expect(api.importEditReferences).toHaveBeenCalledWith("result", requestId, true);
    expect(saved().input.referenceIds).toEqual(["b", "new"]);
    await act(async () => button("上移参考图 2").click());
    expect(saved().input.referenceIds).toEqual(["new", "b"]);
    expect(saved().input.prompt).toBe(" 修改后的完整提示词 @图2\n");
    vi.mocked(api.editReferences).mockResolvedValue([reference("new"), reference("unused")]); await remount();
    expect(saved().input.requestId).toBe(requestId); expect(saved().input.referenceIds).toEqual(["new", "b"]);
    expect(host.querySelector("textarea")!.value).toBe(" 修改后的完整提示词 @图2\n");
    expect(host.querySelectorAll(".image-edit-reference")).toHaveLength(2); expect(host.textContent).not.toContain("unused.png");
    await act(async () => button("移除参考图 1").click()); expect(saved().input.referenceIds).toEqual(["b"]);
    expect(api.reuse).not.toHaveBeenCalled(); expect(api.discardEditReferences).not.toHaveBeenCalled();
  });
  it("keeps all edits and the same request after native cancellation", async () => {
    await render(); const before = saved();
    await act(async () => button("提交生成 2 条").click());
    expect(api.reuse).toHaveBeenCalledExactlyOnceWith("result", before.input);
    expect(saved()).toEqual(before); expect(host.querySelector('[role="alert"]')!.textContent).toContain("已取消");
    expect(button("提交生成 2 条").disabled).toBe(false); expect(submitted).not.toHaveBeenCalled();
  });
  it("persists the explicit transparent background across remount and retains it when an incompatible model is selected", async () => {
    await render();
    const select = (label: string, value: string) => { const node = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; node.value = value; node.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(async () => select("图片模型", "GPT Image 2.5 Sunburst"));
    await act(async () => select("图片背景", "transparent"));
    expect(saved().input.imageBackground).toBe("transparent"); const request = saved().input.requestId;
    await remount(); expect(host.querySelector<HTMLSelectElement>('select[aria-label="图片背景"]')!.value).toBe("transparent");
    await act(async () => select("图片模型", "GPT Image 2 稳定版"));
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="图片背景"]')!.selectedOptions[0].disabled).toBe(true);
    expect(saved().input.imageBackground).toBe("transparent"); expect(saved().input.requestId).toBe(request); expect(api.reuse).not.toHaveBeenCalled();
  });
  it("resolves a lost enqueue reply by reading the stable request rather than resubmitting", async () => {
    await render(); vi.mocked(api.reuse).mockImplementation(async () => {
      vi.mocked(api.reuseState).mockResolvedValue({ batch: { batchId: "batch", count: 2, jobs: [], deduplicated: true }, pending: false });
      throw Error("IPC reply lost");
    });
    await act(async () => button("提交生成 2 条").click());
    expect(api.reuse).toHaveBeenCalledTimes(1); expect(submitted).toHaveBeenCalledExactlyOnceWith(2);
    expect(localStorage.getItem(imageEditDraftKey(result.id))).toBeNull();
    expect(api.discardEditReferences).toHaveBeenCalledOnce();
  });
  it("restores an uncertain action without creating a new request, and freezes editing until lookup succeeds", async () => {
    await render(); const before = saved(); before.attempted = true; localStorage.setItem(imageEditDraftKey(result.id), JSON.stringify(before));
    vi.mocked(api.reuseState).mockRejectedValue(Error("暂时无法核对")); await remount();
    expect(saved().input.requestId).toBe(before.input.requestId); expect(button("提交生成 2 条").disabled).toBe(true);
    expect(host.querySelector("textarea")!.disabled).toBe(true); expect(api.reuse).not.toHaveBeenCalled();
    vi.mocked(api.reuseState).mockResolvedValue({ batch: null, pending: false }); await act(async () => button("核对本次提交").click());
    expect(button("提交生成 2 条").disabled).toBe(false); expect(saved().attempted).toBe(false);
  });
  it("never overwrites a corrupted or foreign source draft with a fresh request", async () => {
    const raw = '{"version":1,"input":{"prompt":"保留的输入"}}'; localStorage.setItem(imageEditDraftKey(result.id), raw); await render();
    expect(localStorage.getItem(imageEditDraftKey(result.id))).toBe(raw); expect(host.querySelector('[role="alert"]')!.textContent).toContain("异常");
    expect(api.reuseState).not.toHaveBeenCalled(); expect(api.reuse).not.toHaveBeenCalled();
  });
  it("does not silently omit a missing selected import", async () => {
    await render(); await act(async () => button("添加参考图").click()); await remount();
    expect(host.textContent).toContain("素材缓存不可用"); expect(saved().input.referenceIds).toEqual(["b", "a", "new"]);
    expect(button("提交生成 2 条").disabled).toBe(true);
    await act(async () => button("移除参考图 3").click()); expect(button("提交生成 2 条").disabled).toBe(false);
  });
  it("blocks generation when saving the submission intent fails", async () => {
    await render(); vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
    await act(async () => button("提交生成 2 条").click());
    expect(api.reuse).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')!.textContent).toContain("保存失败");
    expect(button("提交生成 2 条").disabled).toBe(true);
  });
  it("ignores a late native picker response after changing viewers", async () => {
    await render(); let finish!: (refs: ReferenceAsset[]) => void;
    vi.mocked(api.importEditReferences).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => button("添加参考图").click());
    const before = saved(); await act(async () => root.unmount()); root = createRoot(host);
    await act(async () => finish([reference("late")])); expect(saved()).toEqual(before); expect(api.reuse).not.toHaveBeenCalled();
  });
});
