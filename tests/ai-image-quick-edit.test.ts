// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiImageQuickEdit } from "../src/renderer/AiImageQuickEdit";
import fs from "node:fs";
import path from "node:path";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { OFFICIAL_IMAGE_UPSCALE_VARIANT } from "../src/main/official-mcp/image-upscale";
import { publishGenerationModels } from "../src/renderer/generation-model-store";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";

let host: HTMLDivElement, root: Root, api: Record<string, ReturnType<typeof vi.fn>>;
const identity = { conversationId: "chat", submissionId: "submission", resultId: "job:original" };
const button = (text: string) => [...host.querySelectorAll("button")].find(node => node.textContent === text)!;
const field = (label: string) => host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
async function input(label: string, value: string) {
  await act(async () => {
    const target = field(label), prototype = target.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(target, value);
    target.dispatchEvent(new Event(target.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { editChatGenerationResult: vi.fn(async () => ({ result: { mediaKind: "image", name: "original.png", outputUrl: "https://example.invalid/original.png", previewUrl: null }, initial: { modelName: "Seedream 5.5", aspectRatio: "1:1", resolution: "2K" } })),
    quickEditChatImageState: vi.fn(async () => ({ pending: false, submitted: false })), quickEditChatImage: vi.fn(async () => ({ pending: false, submitted: true, deliveryId: "new" })) };
  (window as any).xinying = { ai: api, generationCapabilities: vi.fn(async () => ({ models: [{ name: "Seedream 5.5", autoPortraitAudit: false }, { name: "Nanobanana 2.1 稳定版", autoPortraitAudit: false }] })) };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); replaceDynamicModelProfiles(null, []); vi.restoreAllMocks(); });
const mount = () => act(async () => root.render(createElement(AiImageQuickEdit, identity)));
it("offers an explicit no-prompt upscale action and blocks clothing edits instead of ignoring them", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
  const row = fixture.models.find((item: any) => item.model_variant === OFFICIAL_IMAGE_UPSCALE_VARIANT);
  const item = fixture.catalog.find((item: any) => item.id === OFFICIAL_IMAGE_UPSCALE_VARIANT);
  const model = { ...row, __catalog: { id: item.id, use: item.use, access: item.access, category: item.category } };
  const entry = inspectGenerationModelCatalog([model], fixture.createDocument)[0];
  publishGenerationModels({ source: "official-mcp", scopeKey: "a".repeat(64), target: { projectId: "project", sessionId: "session" },
    autoCheck: false, checkedAt: "2026-12-23T00:00:00Z", checking: false, stale: false, items: [entry] });
  api.editChatGenerationResult.mockResolvedValue({ result: { mediaKind: "image", name: "original.png", outputUrl: "https://example.invalid/original.png", previewUrl: null },
    initial: { modelName: entry.name, aspectRatio: "1:1", resolution: "2K" } });
  (window as any).xinying.generationCapabilities.mockResolvedValue({ models: [{ name: entry.name, imageConstraints: entry.profile!.imageConstraints }] });
  await mount();
  expect(field("图片修改要求").value).toBe(""); expect(button("提升清晰度").disabled).toBe(false);
  await input("图片修改要求", "衣服改为西装");
  expect(button("提升清晰度").disabled).toBe(true); expect(host.textContent).toContain("不接受换衣"); expect(api.quickEditChatImage).not.toHaveBeenCalled();
  await input("图片修改要求", ""); await act(async () => button("提升清晰度").click());
  expect(api.quickEditChatImage).toHaveBeenCalledOnce(); expect(api.quickEditChatImage.mock.calls[0][3].prompt).toBe("");
});
it.each(["missing", "reference-limit"])("explains %s model restrictions before uploading and never changes the selected model", async kind => {
  (window as any).xinying.generationCapabilities.mockResolvedValue({ models: kind === "missing" ? [] : [{ name: "Seedream 5.5", autoPortraitAudit: false, localReferenceIssue: "无法核实官方上传大小限制" }] });
  await mount(); await input("图片修改要求", "更改为西装");
  expect(field("改图模型").value).toBe("Seedream 5.5"); expect(button("生成修改版").disabled).toBe(true);
  expect(host.textContent).toContain(kind === "missing" ? "当前官方目录未提供" : "无法核实官方上传大小限制");
  expect(api.quickEditChatImage).not.toHaveBeenCalled();
});
it("shows a compact explicit original-image editor without uploading, changing chat models or submitting on mount", async () => {
  await mount(); expect(host.textContent).toContain("自动引用当前原图"); expect(host.textContent).toContain("不需要先注册视频角色库");
  expect(host.textContent).not.toContain("未声明自动人像审核"); expect(host.textContent).not.toContain("自动人像审核开启");
  expect(field("改图模型").value).toBe("Seedream 5.5"); expect(button("生成修改版").disabled).toBe(true); expect(api.quickEditChatImage).not.toHaveBeenCalled();
  await input("图片修改要求", "衣服改为黑色西装，其他不变"); await input("改图模型", "Nanobanana 2.1 稳定版");
  await act(async () => { button("生成修改版").click(); button("生成修改版")?.click(); });
  expect(api.quickEditChatImage).toHaveBeenCalledOnce(); expect(api.quickEditChatImage.mock.calls[0]).toEqual(["chat", "submission", "job:original",
    { requestId: expect.any(String), prompt: "衣服改为黑色西装，其他不变", modelName: "Nanobanana 2.1 稳定版", aspectRatio: "1:1", resolution: "2K", imageOutputFormat: "default" }]);
  expect(host.textContent).toContain("已提交"); expect(button("开始新的改图")).toBeTruthy();
});
it("keeps one durable request after IPC failure and checks the original instead of resubmitting", async () => {
  await mount(); await input("图片修改要求", "改为西装"); api.quickEditChatImage.mockRejectedValueOnce(Error("IPC lost response"));
  await act(async () => button("生成修改版").click());
  const originalRequest = api.quickEditChatImage.mock.calls[0][3].requestId;
  expect(field("图片修改要求").disabled).toBe(true); expect(host.textContent).toContain("IPC lost response");
  api.quickEditChatImageState.mockResolvedValueOnce({ pending: false, submitted: true, deliveryId: originalRequest });
  await act(async () => button("核对原提交（不重提）").click());
  expect(api.quickEditChatImage).toHaveBeenCalledOnce(); expect(api.quickEditChatImageState.mock.calls.at(-1)![3]).toBe(originalRequest);
  await act(async () => button("开始新的改图").click());
  expect(field("图片修改要求").value).toBe("改为西装"); expect(field("图片修改要求").disabled).toBe(false);
  await act(async () => button("生成修改版").click());
  expect(api.quickEditChatImage.mock.calls[1][3].requestId).not.toBe(originalRequest);
});
it("preserves prompt, selected model and request across closing/reopening without touching full re-edit drafts", async () => {
  localStorage.setItem("xinying:result-image-edit:v1:job:original", "original independent editor draft");
  await mount(); await input("图片修改要求", "白色西装，保留构图"); await input("改图模型", "GPT Image 2.5 Sunburst");
  const before = localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith("xinying:chat-image-quick-edit:"))!)!;
  await act(async () => root.render(null)); await mount();
  expect(field("图片修改要求").value).toBe("白色西装，保留构图"); expect(field("改图模型").value).toBe("GPT Image 2.5 Sunburst");
  expect(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith("xinying:chat-image-quick-edit:"))!)).toBe(before);
  expect(localStorage.getItem("xinying:result-image-edit:v1:job:original")).toBe("original independent editor draft"); expect(api.quickEditChatImage).not.toHaveBeenCalled();
});
it("adapts incompatible resolution only on an explicit new-model selection without changing the prompt or durable request", async () => {
  await mount(); await input("改图模型", "Nanobanana 2.1 稳定版"); await input("改图分辨率", "4K"); await input("图片修改要求", "西装");
  const key = Object.keys(localStorage).find(key => key.startsWith("xinying:chat-image-quick-edit:"))!;
  const before = JSON.parse(localStorage.getItem(key)!);
  await input("改图模型", "Nanobanana 2.1 稳定版");
  expect(field("改图分辨率").value).toBe("4K"); expect(JSON.parse(localStorage.getItem(key)!)).toEqual(before);
  await input("改图模型", "Seedream 5.5");
  const adapted = JSON.parse(localStorage.getItem(key)!);
  expect(field("改图分辨率").value).toBe("2K"); expect(button("生成修改版").disabled).toBe(false);
  expect(field("图片修改要求").value).toBe("西装"); expect(adapted).toMatchObject({ requestId: before.requestId, prompt: before.prompt, attempted: false, modelName: "Seedream 5.5", resolution: "2K" });
  expect(Object.keys(adapted).sort()).toEqual(["requestId", "prompt", "modelName", "aspectRatio", "resolution", "attempted", "imageOutputFormat"].sort());
  expect(host.textContent).toContain("已按新模型适配"); expect(host.textContent).toContain("未提交生成");
  expect(api.quickEditChatImage).not.toHaveBeenCalled();
});
it("does not invent a new request or unlock if the original state cannot be verified", async () => {
  await mount(); await input("图片修改要求", "西装"); api.quickEditChatImage.mockRejectedValue(Error("uncertain"));
  await act(async () => button("生成修改版").click()); api.quickEditChatImageState.mockRejectedValueOnce(Error("still disconnected"));
  await act(async () => button("核对原提交（不重提）").click()); expect(field("图片修改要求").disabled).toBe(true); expect(api.quickEditChatImage).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("still disconnected");
});
it("explains a GIF source before import/submission, without flattening it or disabling full task re-edit", async () => {
  api.editChatGenerationResult.mockResolvedValue({ result: { mediaKind: "image", name: "original.gif", outputUrl: "https://example.invalid/original.gif?signature=keep", previewUrl: null },
    initial: { modelName: "Seedream 5.5", aspectRatio: "1:1", resolution: "2K" } });
  await mount();
  expect(host.textContent).toContain("GIF 可查看和下载"); expect(host.textContent).toContain("重新编辑"); expect(host.textContent).toContain("不会自动提取首帧");
  expect(field("图片修改要求").disabled).toBe(true); expect(button("生成修改版").disabled).toBe(true);
  expect(api.quickEditChatImage).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("请为所选模型明确选择");
});
