// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageResultEditor } from "../src/renderer/components/ImageResultEditor";
import { imageEditDraftKey } from "../src/renderer/image-result-edit-draft";
import { AI_CHAT_RESULT_MIME, type AiChatImageReference } from "../src/shared/ai-chat-references";
import type { PlatformResult, ReferenceAsset, ResultReuseInput, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, api: XinyingApi["results"], closed: ReturnType<typeof vi.fn>, submitted: ReturnType<typeof vi.fn>;
const reference = (id: string): ReferenceAsset => ({ id, name: `${id}.png`, filePath: `C:/fixture/${id}.png`, projectId: "project", sourceSharedMediaId: null, mimeType: "image/png", fileSize: 20, position: 0, role: "other", sha256: id, createdAt: "" });
const result = { id: "result", mediaKind: "image", jobId: "original-job", platformTaskId: "official:1", projectId: "project", references: [reference("a"), reference("b")], parameters: { materialOrder: ["reference:b", "reference:a"] } } as PlatformResult;
const initial: ResultReuseInput = { prompt: " 原始 @图1 提示词\n", count: 2, mode: "image-generation", modelName: "GPT Image 2 稳定版", aspectRatio: "16:9", resolution: "2K", duration: 5, videoFormat: "mp4", audioEnabled: false, networkEnabled: false,
  autoPortraitAudit: true, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: {} };
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label || item.getAttribute("aria-label") === label)!;
const saved = () => JSON.parse(localStorage.getItem(imageEditDraftKey(result.id))!);
let importChat: ((reference: AiChatImageReference, requestId: string) => Promise<ReferenceAsset[]>) | undefined;
const render = async () => { await act(async () => root.render(createElement(ImageResultEditor, { result, initial, onClose: closed, onSubmitted: submitted, onImportChatImage: importChat }))); };
const remount = async () => { await act(async () => root.unmount()); root = createRoot(host); await render(); };
const text = (value: string) => { const field = host.querySelector<HTMLTextAreaElement>("textarea")!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); };
const chatImage = { conversationId: "11111111-1111-4111-8111-111111111111", submissionId: "22222222-2222-4222-8222-222222222222", resultId: "job:source:artifact:2" };
const drag = (type = "drop", raw = JSON.stringify(chatImage), mime = AI_CHAT_RESULT_MIME) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: [mime], getData: () => raw, dropEffect: "" } });
  host.querySelector('[aria-label="重新编辑参考素材"]')!.dispatchEvent(event); return event;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); closed = vi.fn(); submitted = vi.fn(); importChat = undefined;
  api = { reuseState: vi.fn().mockResolvedValue({ batch: null, pending: false }), editReferences: vi.fn().mockResolvedValue([]), importEditReferences: vi.fn().mockResolvedValue([reference("new")]),
    discardEditReferences: vi.fn().mockResolvedValue(undefined), reuse: vi.fn().mockRejectedValue(Error("已取消图片重新编辑生成，未创建任务")) } as unknown as XinyingApi["results"];
  window.xinying = { results: api, references: { mediaUrl: (file: string) => file } } as unknown as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("image-result reference editor with persistent isolated drafts", () => {
  it("automatically adapts resolution/background on explicit model changes without changing content or submitting", async () => {
    await render();
    const before = saved();
    const select = (label: string, value: string) => { const field = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(async () => select("图片模型", "Nanobanana 2.1 稳定版")); await act(async () => select("分辨率", "4K"));
    await act(async () => select("图片模型", "GPT Image 2 稳定版"));
    expect(saved().input.resolution).toBe("2K"); expect(button("提交生成 2 条").disabled).toBe(false);
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="分辨率"]')!.selectedOptions[0].disabled).toBe(false);
    expect(host.textContent).toContain("已按新模型适配分辨率");
    await act(async () => select("图片模型", "GPT Image 2.5 Sunburst")); await act(async () => select("图片背景", "transparent"));
    await act(async () => select("图片模型", "GPT Image 2 稳定版")); expect(button("提交生成 2 条").disabled).toBe(false);
    expect(saved().input.imageBackground).toBe("default");
    expect(saved().input).toMatchObject({ prompt: before.input.prompt, requestId: before.input.requestId, referenceIds: before.input.referenceIds, count: 2 });
    expect(api.reuse).not.toHaveBeenCalled();
  });
  it("shows the model reference quota and prevents over-limit or wrong-format submissions", async () => {
    vi.mocked(api.importEditReferences).mockResolvedValue(Array.from({ length: 15 }, (_, index) => reference(`new${index}`)));
    await render(); await act(async () => button("添加参考图").click());
    const review = host.querySelector<HTMLInputElement>('[aria-label="确认素材引用"]'); if (review) await act(async () => review.click());
    expect(host.textContent).toContain("已选 17／最多 16 张"); expect(button("提交生成 2 条").disabled).toBe(true);
    expect(api.reuse).not.toHaveBeenCalled();
  });
  it("lets retained unsupported switches be turned off, but not newly turned on", async () => {
    await render();
    const optimizer = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(item => item.parentElement?.textContent?.includes("提示词优化"))!;
    const network = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(item => item.parentElement?.textContent?.includes("联网搜索"))!;
    expect(optimizer.disabled).toBe(true); expect(network.disabled).toBe(true);
    const draft = saved(); draft.input.networkEnabled = true; localStorage.setItem(imageEditDraftKey(result.id), JSON.stringify(draft));
    await remount(); const retained = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(item => item.parentElement?.textContent?.includes("联网搜索"))!;
    expect(retained.disabled).toBe(false); expect(button("提交生成 2 条").disabled).toBe(true);
    await act(async () => retained.click()); expect(saved().input.networkEnabled).toBe(false); expect(button("提交生成 2 条").disabled).toBe(false);
  });
  it("requires reference review only after a real ordered-selection change and invalidates it on prompt edits", async () => {
    await render();
    expect(host.querySelector('[aria-label="确认素材引用"]')).toBeNull(); expect(button("提交生成 2 条").disabled).toBe(false);
    await act(async () => button("下移参考图 1").click());
    expect(button("提交生成 2 条").disabled).toBe(true);
    await act(async () => host.querySelector<HTMLInputElement>('[aria-label="确认素材引用"]')!.click());
    expect(button("提交生成 2 条").disabled).toBe(false);
    await act(async () => text("@图1 新的指向")); expect(button("提交生成 2 条").disabled).toBe(true);
    expect(host.querySelector<HTMLInputElement>('[aria-label="确认素材引用"]')!.checked).toBe(false);
    expect(api.reuse).not.toHaveBeenCalled();
  });
  it("appends dragged chat originals in order and persists the same independent draft", async () => {
    const callback = vi.fn().mockResolvedValueOnce([reference("drop1")]).mockResolvedValueOnce([reference("drop2")]); importChat = callback;
    await render(); const before = saved();
    await act(async () => { expect(drag("dragover").defaultPrevented).toBe(true); });
    expect(host.querySelector('.image-edit-dropzone')!.getAttribute("data-dragging")).toBe("true");
    await act(async () => { drag(); }); await act(async () => { drag(); });
    expect(callback).toHaveBeenNthCalledWith(1, chatImage, before.input.requestId);
    expect(saved().input.referenceIds).toEqual(["b", "a", "drop1", "drop2"]);
    expect(saved().input.prompt).toBe(before.input.prompt); expect(saved().input.requestId).toBe(before.input.requestId);
    expect(result.references!.map(item => item.id)).toEqual(["a", "b"]);
    expect(api.importEditReferences).not.toHaveBeenCalled(); expect(api.reuse).not.toHaveBeenCalled();
    vi.mocked(api.editReferences).mockResolvedValue([reference("drop1"), reference("drop2")]); await remount();
    expect(saved().input.referenceIds).toEqual(["b", "a", "drop1", "drop2"]);
    await act(async () => button("上移参考图 4").click()); expect(saved().input.referenceIds).toEqual(["b", "a", "drop2", "drop1"]);
  });
  it("rejects malformed or URL-based drops and reports a recoverable original import error", async () => {
    const callback = vi.fn().mockRejectedValue(Error("原图下载失败")); importChat = callback; await render(); const before = saved();
    await act(async () => { drag("drop", JSON.stringify({ ...chatImage, url: "https://evil.invalid/a.png" })); });
    expect(callback).not.toHaveBeenCalled(); expect(saved()).toEqual(before);
    await act(async () => { drag("drop", "https://evil.invalid/a.png", "text/uri-list"); });
    expect(host.textContent).toContain("请拖入当前会话"); expect(callback).not.toHaveBeenCalled();
    await act(async () => { drag(); }); expect(host.textContent).toContain("原图下载失败"); expect(saved()).toEqual(before);
    expect(button("提交生成 2 条").disabled).toBe(false); expect(api.reuse).not.toHaveBeenCalled();
  });
  it("serializes drop against picker, second drop and generation, and ignores a reply after close", async () => {
    let finish!: (refs: ReferenceAsset[]) => void;
    const callback = vi.fn(() => new Promise<ReferenceAsset[]>(resolve => { finish = resolve; })); importChat = callback;
    await render(); await act(async () => { drag(); drag(); }); const before = saved();
    expect(callback).toHaveBeenCalledTimes(1); expect(button("添加参考图").disabled).toBe(true); expect(button("正在准备素材与提交…").disabled).toBe(true);
    await act(async () => button("正在准备素材与提交…").click()); expect(api.reuse).not.toHaveBeenCalled();
    await act(async () => root.unmount()); root = createRoot(host);
    await act(async () => finish([reference("late")])); expect(saved()).toEqual(before);
  });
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
  it("persists a same-model transparent background across remount and adapts it only on an explicit incompatible model selection", async () => {
    await render();
    const select = (label: string, value: string) => { const node = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; node.value = value; node.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(async () => select("图片模型", "GPT Image 2.5 Sunburst"));
    await act(async () => select("图片背景", "transparent"));
    expect(saved().input.imageBackground).toBe("transparent"); const request = saved().input.requestId;
    await remount(); expect(host.querySelector<HTMLSelectElement>('select[aria-label="图片背景"]')!.value).toBe("transparent");
    await act(async () => select("图片模型", "GPT Image 2 稳定版"));
    expect(host.querySelector('select[aria-label="图片背景"]')).toBeNull();
    expect(saved().input.imageBackground).toBe("default"); expect(saved().input.requestId).toBe(request); expect(api.reuse).not.toHaveBeenCalled();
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
  it("edits official video settings and mixed material order using the same persistent request", async () => {
    const video = { ...result, mediaKind: "video" as const, references: [reference("a"), { ...reference("b"), mimeType:"video/mp4", name:"motion.mp4" }, { ...reference("c"),mimeType:"audio/wav",name:"sound.wav" }],
      parameters: { materialOrder:["reference:b","reference:a","reference:c"] } };
    const settings = { ...initial, mode:"reference-to-video" as const, modelName:"Seedance 2.5 全能参考", resolution:"720p", duration:5, videoFormat:"mp4" as const };
    const mount = async()=>{ await act(async()=>root.render(createElement(ImageResultEditor,{result:video,initial:settings,onClose:closed,onSubmitted:submitted}))); };
    await mount(); const request = saved().input.requestId;
    expect([...host.querySelectorAll(".image-edit-reference-name b")].map(node=>node.textContent)).toEqual(["@视频1","@图1","@音频1"]);
    expect(host.querySelector('[aria-label="视频重新编辑"]')).not.toBeNull();
    await act(async()=>button("下移参考图 1").click()); expect(saved().input.referenceIds).toEqual(["a","b","c"]);
    const format=host.querySelector<HTMLSelectElement>('select[aria-label="视频格式"]')!;
    await act(async()=>{format.value="mov";format.dispatchEvent(new Event("change",{bubbles:true}));});
    expect(saved().input.videoFormat).toBe("mov");
    await act(async()=>root.unmount()); root=createRoot(host); await mount();
    expect(saved().input.requestId).toBe(request); expect(saved().input.referenceIds).toEqual(["a","b","c"]);
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="视频格式"]')!.value).toBe("mov");
    expect(button("提交生成 2 条").disabled).toBe(true);
    await act(async () => host.querySelector<HTMLInputElement>('[aria-label="确认素材引用"]')!.click());
    await act(async()=>button("提交生成 2 条").click());
    expect(api.reuse).toHaveBeenCalledExactlyOnceWith("result", expect.objectContaining({requestId:request,videoFormat:"mov",mode:"reference-to-video",referenceIds:["a","b","c"]}));
  });
});
