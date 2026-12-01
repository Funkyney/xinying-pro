// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiAudioTranscriptionStorage } from "../src/renderer/AiAudioTranscription";
import type { AiApi } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import type { AiTranscriptionStorageEntry, AiTranscriptionView } from "../src/shared/audio-transcription";
const requestId = "912fdad8-3959-43af-9a73-3ed47893ddae", otherId = "842aea83-cb71-4ab8-a0f6-750072da9207", id = "5fc8dfaa-7610-48ec-aeec-2c8ae368a24d";
const entry: AiTranscriptionStorageEntry = { requestId, conversationId: id, title: "旧宣传片", path: "C:\\fixture\\音轨.wav", status: "unknown", updatedAt: "2026-11-28T00:00:00Z", completedSegments: 1, segments: 2, textCharacters: 6, textBytes: 18, canClear: true };
const cleared = { ...entry, textCharacters: 0, textBytes: 0, canClear: false, textClearedAt: "2026-11-28T01:00:00Z" };
const snapshot = { entry, token: "a".repeat(64) };
const view: AiTranscriptionView = { requestId, conversationId: id, path: entry.path, model: "gpt-transcribe", baseUrl: "https://fixture.invalid/v1", status: "unknown", createdAt: entry.updatedAt, updatedAt: entry.updatedAt, segments: [], text: "隔离历史文字", totalCharacters: 6, offset: 0, nextOffset: null, warnings: ["回执未知，可能已经收费，不重传。"] };
let host: HTMLDivElement, root: Root, api: AiApi;
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
const click = (text: string) => act(async () => button(text).click());
const expand = () => act(async () => { const details = host.querySelector("details")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { audioTranscriptionStorage: vi.fn(async () => ({ items: [{ ...entry }], nextBefore: null })), inspectAudioTranscriptionStorage: vi.fn(async () => structuredClone(snapshot)),
    clearAudioTranscriptionText: vi.fn(async () => ({ cleared: true, entry: { ...cleared } })), audioTranscription: vi.fn(async () => ({ ...view })), transcribeAudio: vi.fn() } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi; await act(async () => root.render(createElement(AiAudioTranscriptionStorage)));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("human-only low-interruption transcript storage", () => {
  it("starts collapsed and reads only metadata on expansion, not text, sources or uploads", async () => {
    expect(host.querySelector("details")!.open).toBe(false); expect(api.audioTranscriptionStorage).not.toHaveBeenCalled(); await expand();
    expect(api.audioTranscriptionStorage).toHaveBeenCalledExactlyOnceWith(undefined); expect(host.textContent).toContain("UTF-8 18 字节");
    expect(host.textContent).toContain("不是数据库文件大小"); expect(host.textContent).not.toContain(view.text); expect(api.audioTranscription).not.toHaveBeenCalled(); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("checks the exact item before allowing native clearing and removes visible old text after success", async () => {
    await expand(); expect(button("清理文字（原生确认）")).toBeUndefined(); await click("查看文字"); expect(host.textContent).toContain(view.text);
    await click("检查清理"); expect(api.inspectAudioTranscriptionStorage).toHaveBeenCalledExactlyOnceWith(requestId); expect(host.textContent).toContain("本入口无法恢复");
    expect(host.querySelector("li")!.contains(host.querySelector('[aria-label="转写文字清理检查"]'))).toBe(true);
    await click("清理文字（原生确认）"); expect(api.clearAudioTranscriptionText).toHaveBeenCalledExactlyOnceWith(requestId, snapshot.token, true);
    expect(host.textContent).toContain("本机文字已清理，回执仍保留"); expect(host.textContent).toContain("防重复上传依据保留"); expect(host.textContent).not.toContain(view.text);
    expect(button("检查清理").disabled).toBe(true); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("reports native cancellation without pretending the transcript was deleted or reusing the inspection", async () => {
    vi.mocked(api.clearAudioTranscriptionText).mockResolvedValueOnce({ cleared: false, entry }); await expand(); await click("检查清理"); await click("清理文字（原生确认）");
    expect(host.textContent).toContain("已取消，转写文字未修改"); expect(host.textContent).not.toContain("本机文字已清理，回执仍保留"); expect(button("清理文字（原生确认）")).toBeUndefined(); expect(button("检查清理").disabled).toBe(false);
  });
  it("discards a stale/failed inspection and does not auto-retry or re-upload", async () => {
    vi.mocked(api.clearAudioTranscriptionText).mockRejectedValueOnce(Error("转写记录已变化，请重新检查")); await expand(); await click("检查清理"); await click("清理文字（原生确认）");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("已变化"); expect(button("清理文字（原生确认）")).toBeUndefined();
    expect(api.clearAudioTranscriptionText).toHaveBeenCalledOnce(); expect(api.inspectAudioTranscriptionStorage).toHaveBeenCalledOnce(); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("prevents double submit before React rerenders and keeps all other actions disabled during native confirmation", async () => {
    let release!: (value: { cleared: boolean; entry: AiTranscriptionStorageEntry }) => void;
    vi.mocked(api.clearAudioTranscriptionText).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await expand(); await click("检查清理"); const clear = button("清理文字（原生确认）"); await act(async () => { clear.click(); clear.click(); });
    expect(api.clearAudioTranscriptionText).toHaveBeenCalledOnce(); expect(button("刷新本机转写历史").disabled).toBe(true); expect(button("查看文字").disabled).toBe(true);
    await act(async () => release({ cleared: true, entry: cleared })); expect(button("刷新本机转写历史").disabled).toBe(false);
  });
  it("loads older pages without losing earlier rows, labels loaded totals and never fetches transcript text implicitly", async () => {
    vi.mocked(api.audioTranscriptionStorage).mockResolvedValueOnce({ items: [entry], nextBefore: 17 }).mockResolvedValueOnce({ items: [{ ...entry, requestId: otherId, path: "C:\\fixture\\更早.wav" }], nextBefore: null });
    await expand(); expect(host.textContent).toContain("还有更早记录"); await click("加载更早转写记录");
    expect(api.audioTranscriptionStorage).toHaveBeenLastCalledWith(17); expect(host.querySelectorAll("li")).toHaveLength(2); expect(host.textContent).toContain("已加载 2 条");
    expect(button("加载更早转写记录")).toBeUndefined(); expect(api.audioTranscription).not.toHaveBeenCalled();
  });
  it("paginates authorized local reads, but reports revoked access without falling back to uploading", async () => {
    vi.mocked(api.audioTranscription).mockResolvedValueOnce({ ...view, text: "第一", nextOffset: 2 }).mockResolvedValueOnce({ ...view, text: "第二", offset: 2 });
    await expand(); await click("查看文字"); await click("继续读取历史文字"); expect(host.querySelector("pre")!.textContent).toBe("第一第二");
    expect(api.audioTranscription).toHaveBeenLastCalledWith(id, requestId, 2); await click("收起文字");
    vi.mocked(api.audioTranscription).mockRejectedValueOnce(Error("原路径未授权")); await click("查看文字"); expect(host.textContent).toContain("原路径未授权"); expect(host.querySelector("pre")).toBeNull(); expect(api.transcribeAudio).not.toHaveBeenCalled();
  });
  it("does not expose clear for an active or empty receipt, and preserves successful mutation across a later refresh failure", async () => {
    await expand(); await click("检查清理"); await click("清理文字（原生确认）"); vi.mocked(api.audioTranscriptionStorage).mockRejectedValueOnce(Error("fixture catalog unavailable"));
    await click("刷新本机转写历史"); expect(host.textContent).toContain("fixture catalog unavailable"); expect(button("检查清理").disabled).toBe(true);
    expect(api.clearAudioTranscriptionText).toHaveBeenCalledOnce();
  });
});
