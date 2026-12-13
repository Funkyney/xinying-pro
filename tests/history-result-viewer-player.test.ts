// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConversationHistoryEntry } from "../src/shared/contracts";
import { HistoryResultViewer } from "../src/renderer/components/HistoryResultPreview";

const entry: ConversationHistoryEntry = { eventId: "event", prompt: "原提示词", status: "completed", createdAt: "", mediaKind: "video",
  outputUrl: "https://media.example.test/original.mp4?signature=exact", previewUrl: "https://media.example.test/poster.jpg", settings: { modelName: "Seedance 2.5 全能参考", resolution: "1080p" }, editUnavailableReason: "",
  source: { remoteProjectId: "project", sessionId: "session", eventId: "event", prompt: "原提示词", materials: [] } };
let root: Root, host: HTMLDivElement;
Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, writable: true, value() { this.open = true; } },
  close: { configurable: true, writable: true, value() { this.open = false; } },
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", vi.fn(() => { throw Error("No model, download or SDK"); }));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {}); vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("renders the real history video through ReactPlayer with the original source/poster and edit action", async () => {
  const close = vi.fn(), edit = vi.fn();
  await act(async () => root.render(createElement(HistoryResultViewer, { entry, onClose: close, onEdit: edit })));
  const video = document.querySelector("video")!;
  expect(video.dataset.mediaEngine).toBe("react-player"); expect(video.src).toBe(entry.outputUrl); expect(video.poster).toBe(entry.previewUrl);
  expect(video.controls).toBe(true); expect(video.autoplay).toBe(true); expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
  act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "重新编辑")!.click());
  expect(edit).toHaveBeenCalledOnce(); expect(close).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
});

it("keeps the exact original failure/close behavior and releases playback without changing history", async () => {
  const close = vi.fn();
  await act(async () => root.render(createElement(HistoryResultViewer, { entry, onClose: close, onEdit: vi.fn() })));
  const video = document.querySelector("video")!;
  await act(async () => video.dispatchEvent(new Event("error")));
  expect(document.querySelector("video")).toBeNull(); expect(video.getAttribute("src")).toBeNull();
  expect(document.body.textContent).toContain("视频暂时无法播放"); expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  const event = new Event("cancel", { cancelable: true }); act(() => document.querySelector("dialog")!.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true); expect(close).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
});
