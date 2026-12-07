// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HistoryResultCover, LibraryVideoPreview } from "../src/renderer/components/HistoryResultPreview";
import type { ConversationHistoryEntry } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root;
const entry: ConversationHistoryEntry = { eventId: "1", prompt: "成片", status: "completed", createdAt: "", mediaKind: "video",
  outputUrl: "https://example.com/result.mp4", previewUrl: null, settings: {}, editUnavailableReason: "",
  source: { remoteProjectId: "project", sessionId: "session", eventId: "1", prompt: "成片", materials: [] } };
const view = vi.fn(), focus = vi.fn(), blur = vi.fn();
const render = (patch: Partial<ConversationHistoryEntry> = {}, active = false) => act(() => root.render(createElement(HistoryResultCover,
  { entry: { ...entry, ...patch }, active, onView: view, onFocus: focus, onBlur: blur })));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  view.mockClear(); focus.mockClear(); blur.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("decodes an idle cover frame silently, without calling play or fetching a guessed snapshot URL", () => {
  render(); const video = host.querySelector("video")!;
  expect(video.src).toBe(entry.outputUrl); expect(video.preload).toBe("metadata");
  expect(video.muted).toBe(true); expect(video.autoplay).toBe(false); expect(video.style.opacity).toBe("0");
  Object.defineProperties(video, { readyState: { value: 2 }, duration: { value: 12 } });
  act(() => video.dispatchEvent(new Event("loadedmetadata"))); expect(video.currentTime).toBe(.1);
  act(() => video.dispatchEvent(new Event("seeked"))); expect(video.style.opacity).toBe("1");
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  expect(host.querySelector("img")).toBeNull();
  act(() => host.querySelector("button")!.click()); expect(view).toHaveBeenCalledOnce();
});

it("library cards show an idle decoded frame, report actual dimensions and fall back from broken posters", () => {
  const onSize = vi.fn();
  act(() => root.render(createElement(LibraryVideoPreview, { src: entry.outputUrl!, poster: "https://example.com/cover.jpg", active: false, onSize })));
  expect(host.querySelector("video")).toBeNull();
  act(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
  const video = host.querySelector("video")!;
  Object.defineProperties(video, { readyState: { value: 2 }, duration: { value: 12 }, videoWidth: { value: 3840 }, videoHeight: { value: 2160 } });
  act(() => video.dispatchEvent(new Event("loadedmetadata")));
  expect(onSize).toHaveBeenCalledWith(3840, 2160); expect(video.currentTime).toBe(.1);
  act(() => video.dispatchEvent(new Event("seeked"))); expect(video.style.opacity).toBe("1");
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  act(() => root.render(createElement(LibraryVideoPreview, { src: entry.outputUrl!, active: true, onSize })));
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
});

it("prefers the real poster and allocates a video only during hover, then releases it", () => {
  const patch = { previewUrl: "https://example.com/real-cover.jpg" };
  render(patch); expect(host.querySelector("video")).toBeNull(); expect(host.querySelector("img")!.src).toBe(patch.previewUrl);
  render(patch, true); const video = host.querySelector("video")!;
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
  render(patch); expect(host.querySelector("video")).toBeNull(); expect(video.getAttribute("src")).toBeNull();
  expect(host.querySelector("img")!.src).toBe(patch.previewUrl); expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
});

it("falls back to the paused video when the real poster is broken, without disabling full preview", () => {
  render({ previewUrl: "https://example.com/expired.jpg" });
  act(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(host.querySelector("img")).toBeNull(); expect(host.querySelector("video")!.src).toBe(entry.outputUrl);
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  act(() => host.querySelector("video")!.dispatchEvent(new Event("error")));
  expect(host.querySelector("video")).toBeNull(); expect(host.textContent).toContain("封面暂不可用");
  expect(host.querySelector("button")!.disabled).toBe(false);
  act(() => host.querySelector("button")!.click()); expect(view).toHaveBeenCalledOnce();
  render({ previewUrl: "https://example.com/new-cover.jpg" });
  expect(host.querySelector("img")!.src).toBe("https://example.com/new-cover.jpg");
});

it("does not load offscreen media, releases it offscreen, and disconnects on collapse/unmount", () => {
  let intersect!: (entries: Array<{ isIntersecting: boolean }>) => void;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof intersect) { intersect = callback; } observe() {} disconnect = disconnect; });
  render(); expect(host.querySelector("video")).toBeNull();
  act(() => intersect([{ isIntersecting: true }])); const video = host.querySelector("video")!;
  expect(video.src).toBe(entry.outputUrl); expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  act(() => intersect([{ isIntersecting: false }])); expect(host.querySelector("video")).toBeNull(); expect(video.getAttribute("src")).toBeNull();
  act(() => root.render(null)); expect(disconnect).toHaveBeenCalledOnce();
});

it("never carries old decoded frames or failures into refreshed video URLs", () => {
  render(); const oldVideo = host.querySelector("video")!;
  act(() => oldVideo.dispatchEvent(new Event("loadeddata"))); expect(oldVideo.style.opacity).toBe("1");
  render({ outputUrl: "https://example.com/new-result.mp4" }); const next = host.querySelector("video")!;
  expect(next).not.toBe(oldVideo); expect(next.style.opacity).toBe("0"); expect(oldVideo.getAttribute("src")).toBeNull();
  act(() => oldVideo.dispatchEvent(new Event("error"))); expect(host.querySelector("video")).toBe(next);
  act(() => next.dispatchEvent(new Event("error"))); expect(host.querySelector("video")).toBeNull();
  render({ outputUrl: "https://example.com/refreshed.mp4" }); expect(host.querySelector("video")!.src).toBe("https://example.com/refreshed.mp4");
});

it("keeps an unavailable output non-clickable and never treats an image as video", () => {
  render({ outputUrl: null }); expect(host.querySelector("video")).toBeNull(); expect(host.querySelector("button")!.disabled).toBe(true);
  render({ mediaKind: "image", outputUrl: "https://example.com/result.png" });
  expect(host.querySelector("video")).toBeNull(); expect(host.querySelector("img")!.src).toBe("https://example.com/result.png");
});
