// @vitest-environment jsdom
import { StrictMode, act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeCoverScene, type HomeCoverPlaybackState } from "../src/renderer/HomeCoverScene";
import { defaultHomeCoverState, type HomeCoverApi } from "../src/shared/home-cover";

let host: HTMLDivElement, root: Root, api: HomeCoverApi, nativeVisibility: ((visible: boolean) => void) | undefined;
let observers: { callback: IntersectionObserverCallback; disconnect: ReturnType<typeof vi.fn> }[];
let reduced: MediaQueryList, reducedListeners: Set<() => void>;
const play = () => vi.mocked(HTMLMediaElement.prototype.play);
const abort = () => new DOMException("Playback was interrupted", "AbortError");
const scene = (extra: Partial<Parameters<typeof HomeCoverScene>[0]> = {}) => createElement(HomeCoverScene, {
  api, theme: "light", state: defaultHomeCoverState(), builtinImage: "static.webp", builtinLoop: "loop.mp4", alt: "本地合成封面", ...extra,
});
const render = async (extra: Partial<Parameters<typeof HomeCoverScene>[0]> = {}, strict = false) => act(async () => root.render(strict ? createElement(StrictMode, null, scene(extra)) : scene(extra)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network in playback lifecycle regression"); }));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  reducedListeners = new Set();
  reduced = { matches: false, addEventListener: (_name: string, listener: () => void) => reducedListeners.add(listener), removeEventListener: (_name: string, listener: () => void) => reducedListeners.delete(listener) } as unknown as MediaQueryList;
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => reduced });
  observers = [];
  vi.stubGlobal("IntersectionObserver", class {
    disconnect = vi.fn(); observe = vi.fn();
    constructor(callback: IntersectionObserverCallback) { observers.push({ callback, disconnect: this.disconnect }); }
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(); vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined); vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  api = { get: vi.fn(), import: vi.fn(), update: vi.fn(), reset: vi.fn(), onVisibility: listener => { nativeVisibility = listener; return vi.fn(); } };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); nativeVisibility = undefined; });

describe("home cover React-owned src and interrupted playback", () => {
  it("retains src after StrictMode cleanup/setup replay and still pauses on actual unmount", async () => {
    await render({}, true); const video = host.querySelector("video")!;
    expect(video).not.toBeNull(); expect(video.getAttribute("src")).toBe("loop.mp4");
    expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();
    await act(async () => root.render(null)); expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });

  it("does not let an old source cleanup erase a newly rendered source on the same video element", async () => {
    await render(); await render({ builtinLoop: "updated-loop.mp4" });
    expect(host.querySelector("video")?.getAttribute("src")).toBe("updated-loop.mp4");
  });

  it("treats AbortError as an interruption, retries once without a loop and resumes on reactivation", async () => {
    vi.useFakeTimers(); play().mockRejectedValue(abort()); const fallback = vi.fn();
    await render({ onFallback: fallback });
    expect(host.querySelector("video")?.getAttribute("src")).toBe("loop.mp4"); expect(fallback).not.toHaveBeenCalled();
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    expect(play()).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0); expect(host.querySelector("img")).toBeNull();
    play().mockResolvedValue(); await render({ active: false, onFallback: fallback }); await render({ active: true, onFallback: fallback });
    expect(play()).toHaveBeenCalledTimes(3); expect(host.querySelector("video")?.getAttribute("src")).toBe("loop.mp4"); expect(fallback).not.toHaveBeenCalled();
  });

  it("ignores a late rejection from a hidden attempt and plays again after native/document visibility returns", async () => {
    let reject: (error: Error) => void = () => {};
    play().mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const fallback = vi.fn(); await render({ onFallback: fallback });
    await act(async () => nativeVisibility?.(false));
    await act(async () => reject(Error("late prior-attempt failure"))); expect(fallback).not.toHaveBeenCalled();
    await act(async () => nativeVisibility?.(true)); expect(play()).toHaveBeenCalledTimes(2); expect(host.querySelector("video")?.autoplay).toBe(true);
    await act(async () => { Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
    expect(play()).toHaveBeenCalledTimes(3); expect(host.querySelector("img")).toBeNull();
  });

  it("resumes after leaving/reentering the viewport and ignores a disconnected observer's queued callback", async () => {
    await render({}, true); const video = host.querySelector("video")!, old = observers[0], current = observers.at(-1)!;
    await act(async () => old.callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver)); expect(video.autoplay).toBe(true);
    await act(async () => current.callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver)); expect(video.autoplay).toBe(false);
    await act(async () => current.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)); expect(video.autoplay).toBe(true); expect(video.getAttribute("src")).toBe("loop.mp4");
  });

  it("preserves intentional reduced-motion static rendering and restores a fresh video when it is disabled", async () => {
    await render();
    await act(async () => { Object.defineProperty(reduced, "matches", { value: true, configurable: true }); for (const listener of reducedListeners) listener(); });
    expect(host.querySelector("video")).toBeNull(); expect(host.querySelector("img")?.getAttribute("src")).toBe("static.webp");
    await act(async () => { Object.defineProperty(reduced, "matches", { value: false, configurable: true }); for (const listener of reducedListeners) listener(); });
    expect(host.querySelector("video")?.getAttribute("src")).toBe("loop.mp4");
  });

  it("keeps real decode/policy failures as a static fallback instead of retrying indefinitely", async () => {
    const fallback = vi.fn(); play().mockRejectedValueOnce(new DOMException("Media not supported", "NotSupportedError"));
    await render({ onFallback: fallback }); expect(host.querySelector("video")).toBeNull(); expect(host.querySelector("img")?.getAttribute("src")).toBe("static.webp"); expect(fallback).toHaveBeenCalledOnce();
  });

  it("retries the same built-in video after an explicit reset changes only the configuration revision", async () => {
    const status = vi.fn(); await render({ onPlaybackState: status });
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("error")));
    expect(host.querySelector("video")).toBeNull(); expect(status.mock.lastCall?.[0].status).toBe("failed");
    const reset = defaultHomeCoverState(); reset.revision = 1;
    await render({ state: reset, onPlaybackState: status });
    expect(host.querySelector("video")?.getAttribute("src")).toBe("loop.mp4"); expect(status.mock.lastCall?.[0].status).toBe("loading");
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("playing"))); expect(status.mock.lastCall?.[0].status).toBe("playing");
  });

  it("reports playing only after a native media event, not after a resolved play promise", async () => {
    const status = vi.fn(); await render({ onPlaybackState: status });
    expect(status).toHaveBeenLastCalledWith({ status: "loading", reason: "正在载入动态封面" });
    expect(status.mock.calls.some(([value]) => value.status === "playing")).toBe(false);
    const video = host.querySelector("video")!;
    await act(async () => video.dispatchEvent(new Event("playing")));
    expect(status).toHaveBeenLastCalledWith({ status: "playing", reason: "动态封面正在播放" });
    await act(async () => video.dispatchEvent(new Event("waiting"))); expect(status.mock.lastCall?.[0].status).toBe("loading");
    Object.defineProperty(video, "paused", { configurable: true, value: false }); video.currentTime = .2;
    await act(async () => video.dispatchEvent(new Event("timeupdate"))); expect(status.mock.lastCall?.[0].status).toBe("playing");
  });

  it("distinguishes intentional static, reduced-motion and hidden states without calling them decode failures", async () => {
    const status = vi.fn(), fallback = vi.fn(); await render({ onPlaybackState: status, onFallback: fallback });
    await act(async () => nativeVisibility?.(false)); expect(status.mock.lastCall?.[0]).toEqual({ status: "paused", reason: "窗口不可见，已暂停" });
    await act(async () => nativeVisibility?.(true)); expect(status.mock.lastCall?.[0].status).toBe("loading");
    await act(async () => { Object.defineProperty(reduced, "matches", { value: true, configurable: true }); for (const listener of reducedListeners) listener(); });
    expect(status.mock.lastCall?.[0]).toEqual({ status: "reduced", reason: "系统已启用减少动态效果，显示静态画面" });
    const state = defaultHomeCoverState(); state.light.dynamic = false;
    await render({ state, onPlaybackState: status, onFallback: fallback }); expect(status.mock.lastCall?.[0]).toEqual({ status: "static", reason: "动态封面已关闭" });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("deduplicates status notifications when an inline parent listener rerenders the same scene", async () => {
    let notifications = 0;
    function Parent() {
      const [status, setStatus] = useState<HomeCoverPlaybackState | null>(null);
      return createElement("div", null, scene({ onPlaybackState: next => { notifications++; setStatus({ ...next }); } }), createElement("output", null, status?.status));
    }
    await act(async () => root.render(createElement(Parent))); expect(notifications).toBe(1); expect(host.querySelector("output")?.textContent).toBe("loading");
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("playing"))); expect(notifications).toBe(2); expect(host.querySelector("output")?.textContent).toBe("playing");
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("playing"))); expect(notifications).toBe(2);
  });

  it("cancels an interrupted-play retry when hidden and does not accept an old hidden playing event", async () => {
    vi.useFakeTimers(); play().mockRejectedValueOnce(abort()); const status = vi.fn(); await render({ onPlaybackState: status }); expect(vi.getTimerCount()).toBe(1);
    await render({ active: false, onPlaybackState: status }); expect(vi.getTimerCount()).toBe(0);
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("playing"))); expect(status.mock.lastCall?.[0].status).toBe("paused");
    await render({ active: true, onPlaybackState: status }); expect(status.mock.lastCall?.[0].status).toBe("loading"); expect(play()).toHaveBeenCalledTimes(2);
  });

  it("ignores MEDIA_ERR_ABORTED while genuine decode or synchronous policy errors retain a clear fallback", async () => {
    const status = vi.fn(), fallback = vi.fn(); await render({ onPlaybackState: status, onFallback: fallback }); const video = host.querySelector("video")!;
    Object.defineProperty(video, "error", { configurable: true, value: { code: 1 } });
    await act(async () => video.dispatchEvent(new Event("error"))); expect(fallback).not.toHaveBeenCalled(); expect(host.querySelector("video")).toBe(video); expect(status.mock.lastCall?.[0].status).toBe("paused");
    Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });
    await act(async () => video.dispatchEvent(new Event("error"))); expect(status.mock.lastCall?.[0].status).toBe("failed"); expect(fallback).toHaveBeenCalledOnce();
    play().mockImplementationOnce(() => { throw new DOMException("Blocked", "NotAllowedError"); });
    await render({ theme: "dark", onPlaybackState: status }); expect(status.mock.lastCall?.[0]).toEqual({ status: "failed", reason: "系统阻止自动播放，已显示静态封面" });
  });
});
