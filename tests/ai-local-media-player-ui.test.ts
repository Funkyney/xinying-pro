// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { AiLocalMediaPlayer } from "../src/renderer/AiLocalMediaPlayer";
import type { XinyingApi } from "../src/shared/contracts";
import type { AiMediaPlayback } from "../src/shared/ai-contracts";

describe("director preview playback lifecycle", () => {
  let host: HTMLDivElement, root: Root;
  const open = vi.fn(), close = vi.fn();
  const receipt: AiMediaPlayback = { token: "12345678-1234-4234-8234-123456789abc", url: "xinying-media://ai-preview/12345678-1234-4234-8234-123456789abc", type: "audio/wav" };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    open.mockReset().mockResolvedValue(receipt); close.mockReset().mockResolvedValue(undefined);
    window.xinying = { ai: { openMediaPlayback: open, closeMediaPlayback: close } } as unknown as XinyingApi;
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined); vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const render = (conversationId = "one") => act(async () => root.render(createElement(AiLocalMediaPlayer, { conversationId, kind: "audio", name: "歌曲.wav", source: { source: "archive", messageId: "message", attachmentId: "attachment" } })));
  it("has native controls and metadata preload, never autoplays or uses raw file URLs", async () => {
    await render(); const audio = host.querySelector("audio")!; expect(audio.controls).toBe(true); expect(audio.autoplay).toBe(false); expect(audio.preload).toBe("metadata"); expect(audio.src).toBe(receipt.url);
    expect(open).toHaveBeenCalledExactlyOnceWith("one", { source: "archive", messageId: "message", attachmentId: "attachment" });
  });
  it("pauses, unloads and revokes the old lease when conversation changes", async () => {
    await render(); await render("two"); expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledExactlyOnceWith("one", receipt.token); expect(open).toHaveBeenLastCalledWith("two", expect.anything());
  });
  it("immediately closes a late lease after a panel is hidden/unmounted", async () => {
    let finish!: (value: AiMediaPlayback) => void; open.mockImplementationOnce(() => new Promise<AiMediaPlayback>(resolve => { finish = resolve; }));
    await render(); await act(async () => root.render(null)); await act(async () => finish(receipt)); expect(close).toHaveBeenCalledExactlyOnceWith("one", receipt.token); expect(host.querySelector("audio")).toBeNull();
  });
  it("rejects remote URLs and reports unsupported media without uploading or transcoding", async () => {
    open.mockResolvedValueOnce({ ...receipt, url: "https://untrusted.invalid/track.mp3" }); await render(); expect(host.querySelector("[role=alert]")?.textContent).toContain("播放地址无效"); expect(host.querySelector("audio")).toBeNull();
  });
});
