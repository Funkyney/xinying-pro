// @vitest-environment jsdom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductMediaPlayer } from "../src/renderer/components/ProductMediaPlayer";

// Deliberately use the installed ReactPlayer engine, not a mock component.
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No SDK/provider/network request is permitted"); }));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("real ReactPlayer HTML-only product adapter", () => {
  it("plays an opaque local audio lease as audio without appending an extension or acquiring another URL", async () => {
    const src = "xinying-media://ai-preview/12345678-1234-4234-8234-123456789abc", ready = vi.fn();
    await act(async () => root.render(createElement(ProductMediaPlayer, { src, kind: "audio", controls: true, preload: "metadata", "aria-label": "试听 歌曲.wav", onReady: ready })));
    const audio = host.querySelector("audio")!;
    expect(audio.src).toBe(src); expect(host.querySelector("video")).toBeNull();
    expect(audio.controls).toBe(true); expect(audio.preload).toBe("metadata"); expect(audio.autoplay).toBe(false);
    expect(audio.getAttribute("aria-label")).toBe("试听 歌曲.wav"); expect(audio.dataset.mediaEngine).toBe("react-player");
    act(() => audio.dispatchEvent(new Event("loadstart"))); expect(ready).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled(); expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it("preserves exact signed source, poster and accessibility attributes on the real video", async () => {
    const src = "https://media.example.test/original.mp4?signature=exact&format=original", poster = "https://media.example.test/cover.jpg?signature=poster";
    const onSize = vi.fn();
    await act(async () => root.render(createElement(ProductMediaPlayer, { src, kind: "video", poster, controls: true, playsInline: true, loop: true, preload: "metadata", "aria-label": "真实原片", onLoadedMetadata: event => onSize(event.currentTarget.videoWidth, event.currentTarget.videoHeight) })));
    const video = host.querySelector("video")!;
    expect(video.src).toBe(src); expect(video.poster).toBe(poster); expect(video.getAttribute("aria-label")).toBe("真实原片");
    expect(video.controls).toBe(true); expect(video.loop).toBe(true); expect(video.playsInline).toBe(true);
    Object.defineProperties(video, { videoWidth: { value: 3840 }, videoHeight: { value: 2160 } });
    act(() => video.dispatchEvent(new Event("loadedmetadata"))); expect(onSize).toHaveBeenCalledExactlyOnceWith(3840, 2160);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("exposes the actual media ref for seeking and timestamp markers, not an opaque wrapper instance", async () => {
    const ref = createRef<HTMLMediaElement>(), marker = vi.fn();
    await act(async () => root.render(createElement(ProductMediaPlayer, { ref, src: "https://media.example.test/original.mov", kind: "video", onTimeUpdate: event => marker(Math.round(event.currentTarget.currentTime * 1000)) })));
    const video = host.querySelector("video")!;
    expect(ref.current).toBe(video); ref.current!.currentTime = 4.375;
    act(() => video.dispatchEvent(new Event("timeupdate"))); expect(marker).toHaveBeenCalledExactlyOnceWith(4375);
  });

  it("uses ReactPlayer playing/volume/rate behavior and start-event lifecycle", async () => {
    const start = vi.fn(), play = vi.fn();
    const render = (playing: boolean) => act(async () => root.render(createElement(ProductMediaPlayer, { src: "https://media.example.test/clip.webm", kind: "video", playing, volume: .35, playbackRate: .75, onStart: start, onPlay: play })));
    await render(true); const video = host.querySelector("video")!;
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled(); expect(video.volume).toBe(.35); expect(video.playbackRate).toBe(.75);
    act(() => { video.dispatchEvent(new Event("play")); video.dispatchEvent(new Event("play")); });
    expect(start).toHaveBeenCalledOnce(); expect(play).toHaveBeenCalledTimes(2);
    Object.defineProperty(video, "paused", { configurable: true, value: false });
    await render(false); expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });

  it("does not reset a user's native volume, playback speed or seek position on unrelated renders", async () => {
    const render = (title: string) => act(async () => root.render(createElement(ProductMediaPlayer, { src: "https://media.example.test/clip.mp4", kind: "video", title })));
    await render("first"); const video = host.querySelector("video")!;
    video.volume = .2; video.playbackRate = 1.5; video.currentTime = 9;
    act(() => { video.dispatchEvent(new Event("volumechange")); video.dispatchEvent(new Event("ratechange")); });
    await render("second"); expect(host.querySelector("video")).toBe(video);
    expect(video.volume).toBe(.2); expect(video.playbackRate).toBe(1.5); expect(video.currentTime).toBe(9);
  });

  it("releases the old decoder/source on identity changes and unmount", async () => {
    const render = (src: string) => act(async () => root.render(createElement(ProductMediaPlayer, { src, kind: "video" })));
    await render("https://media.example.test/one.mp4"); const old = host.querySelector("video")!;
    await render("https://media.example.test/two.mp4");
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled(); expect(HTMLMediaElement.prototype.load).toHaveBeenCalled();
    expect(old.getAttribute("src")).toBeNull();
    expect(host.querySelector("video")!.src).toBe("https://media.example.test/two.mp4");
    const current = host.querySelector("video")!; await act(async () => root.render(null));
    expect(current.getAttribute("src")).toBeNull();
  });

  it("forwards actual media errors and never delegates a URL to remote provider SDKs", async () => {
    const error = vi.fn();
    await act(async () => root.render(createElement(ProductMediaPlayer, { src: "https://www.youtube.com/watch?v=not-an-sdk-request", kind: "video", onError: error })));
    const video = host.querySelector("video")!; expect(video.src).toContain("youtube.com");
    act(() => video.dispatchEvent(new Event("error"))); expect(error).toHaveBeenCalledOnce();
    expect(host.querySelector("iframe")).toBeNull(); expect(fetch).not.toHaveBeenCalled();
  });
});
