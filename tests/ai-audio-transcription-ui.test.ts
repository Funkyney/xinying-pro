// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiAudioTranscript, AiAudioTranscriptionSettings } from "../src/renderer/AiAudioTranscription";
import type { AiApi } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import type { AiTranscriptionView } from "../src/shared/audio-transcription";
const id = "5fc8dfaa-7610-48ec-aeec-2c8ae368a24d", requestId = "912fdad8-3959-43af-9a73-3ed47893ddae", file = "C:\\fixture\\audio.wav";
const status = { enabled: true, configured: true, model: "gpt-transcribe" as const, baseUrl: "https://fixture.invalid/v1", busy: false };
const view: AiTranscriptionView = { requestId, conversationId: id, path: file, model: "gpt-transcribe", baseUrl: status.baseUrl, status: "completed", createdAt: "2026-11-28T00:00:00Z", updatedAt: "2026-11-28T00:00:00Z", segments: [], text: "第一段测试。", totalCharacters: 6, offset: 0, nextOffset: null, warnings: ["这是替身文字，未实际转写。"] };
let host: HTMLDivElement, root: Root, api: AiApi;
const click = (label: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent!.includes(label))!.click());
const expand = () => act(async () => { const details = host.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { transcriptionStatus: vi.fn(async () => ({ ...status })), configureTranscription: vi.fn(async enabled => ({ ...status, enabled })), audioTranscriptions: vi.fn(async () => []), audioTranscription: vi.fn(async () => ({ ...view })),
    transcribeAudio: vi.fn(async () => ({ ...view })), stopAudioTranscription: vi.fn(async () => ({ ...view, status: "unknown", error: "回执未知，可能收费" })) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("optional low-interruption audio settings and receipts", () => {
  it("keeps settings collapsed without scanning or calling a paid service, and enables only the explicit boolean option", async () => {
    await act(async () => root.render(createElement(AiAudioTranscriptionSettings))); expect(host.querySelector("details")!.open).toBe(false);
    expect(api.transcriptionStatus).not.toHaveBeenCalled(); await expand();
    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!; await act(async () => checkbox.click());
    expect(api.configureTranscription).toHaveBeenCalledExactlyOnceWith(false); expect(api.transcribeAudio).not.toHaveBeenCalled();
    expect(host.textContent).toContain("金额以服务商账单为准"); expect(host.textContent).toContain("每次上传前仍需原生确认");
  });
  it("requires cloud permission but still permits reading locally authorized previous receipts", async () => {
    vi.mocked(api.audioTranscriptions).mockResolvedValue([{ requestId, path: file, status: "completed", updatedAt: view.updatedAt, completedSegments: 2, segments: 2 }]);
    await act(async () => root.render(createElement(AiAudioTranscript, { conversationId: id, path: file, cloudAllowed: false, working: false }))); await expand();
    expect([...host.querySelectorAll("button")].find(button => button.textContent!.includes("准备转写"))!.disabled).toBe(true);
    await click("2/2"); expect(api.audioTranscription).toHaveBeenCalledExactlyOnceWith(id, requestId, 0); expect(host.textContent).toContain(view.text);
    expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("shows unknown as incomplete, retains one UUID and provides a stop action outside the upload lock", async () => {
    let complete!: (value: AiTranscriptionView) => void; vi.mocked(api.transcribeAudio).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    await act(async () => root.render(createElement(AiAudioTranscript, { conversationId: id, path: file, cloudAllowed: true, working: false }))); await expand();
    await click("准备转写"); const sent = vi.mocked(api.transcribeAudio).mock.calls[0]; expect(sent[0]).toBe(id);
    expect(sent[1]).toEqual({ requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), path: file }); expect(sent[1]).not.toHaveProperty("approved");
    expect([...host.querySelectorAll("button")].find(button => button.textContent === "停止转写")!.disabled).toBe(false);
    await click("停止转写"); expect(api.stopAudioTranscription).toHaveBeenCalledExactlyOnceWith(id, sent[1].requestId);
    await act(async () => complete({ ...view, requestId: sent[1].requestId, status: "unknown", error: "回执未知，请勿重发" }));
    expect(host.textContent).toContain("回执未知，请勿重发"); expect(api.transcribeAudio).toHaveBeenCalledOnce();
  });
  it("loads transcript pages without re-uploading or replacing previous text", async () => {
    vi.mocked(api.audioTranscriptions).mockResolvedValue([{ requestId, path: file, status: "completed", updatedAt: view.updatedAt, completedSegments: 1, segments: 1 }]);
    vi.mocked(api.audioTranscription).mockResolvedValueOnce({ ...view, text: "第一段", nextOffset: 3 }).mockResolvedValueOnce({ ...view, text: "第二段", offset: 3 });
    await act(async () => root.render(createElement(AiAudioTranscript, { conversationId: id, path: file, cloudAllowed: true, working: false }))); await expand();
    await click("1/1"); await click("继续读取"); expect(host.querySelector("pre")!.textContent).toBe("第一段第二段");
    expect(api.audioTranscription).toHaveBeenLastCalledWith(id, requestId, 3); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("distinguishes an archived same-path receipt from the current file without preparing or uploading again", async () => {
    const archive = { messageId: id, attachmentId: requestId, createdAt: view.createdAt, sourceVersion: "a".repeat(64) };
    vi.mocked(api.audioTranscriptions).mockResolvedValue([{ requestId, path: file, archive, status: "completed", updatedAt: view.updatedAt, completedSegments: 1, segments: 1 }]);
    vi.mocked(api.audioTranscription).mockResolvedValue({ ...view, archive, warnings: ["发送时保存的副本，不是当前同名文件"] });
    await act(async () => root.render(createElement(AiAudioTranscript, { conversationId: id, path: file, cloudAllowed: true, working: false }))); await expand();
    await click("历史附件"); expect(host.textContent).toContain("不是当前同名文件"); expect(host.querySelector("pre")!.textContent).toBe(view.text);
    expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("offers stop when a still-running receipt is reopened, without starting a fresh request", async () => {
    vi.mocked(api.audioTranscriptions).mockResolvedValue([{ requestId, path: file, status: "transcribing", updatedAt: view.updatedAt, completedSegments: 0, segments: 2 }]);
    vi.mocked(api.audioTranscription).mockResolvedValueOnce({ ...view, status: "transcribing", text: "" });
    await act(async () => root.render(createElement(AiAudioTranscript, { conversationId: id, path: file, cloudAllowed: true, working: false }))); await expand(); await click("0/2");
    await click("停止转写"); expect(api.stopAudioTranscription).toHaveBeenCalledExactlyOnceWith(id, requestId); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
});
