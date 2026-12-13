// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeCoverScene } from "../src/renderer/HomeCoverScene";
import { HomeCoverSettings } from "../src/renderer/HomeCoverSettings";
import { defaultHomeCoverState, type HomeCoverApi, type HomeCoverState } from "../src/shared/home-cover";

vi.mock("../src/renderer/liqui/ProductControls", () => ({
  ProductButton: ({ children, ...props }: any) => createElement("button", props, children),
  ProductInput: (props: any) => createElement("input", props),
}));
let host: HTMLDivElement, root: Root, api: HomeCoverApi, state: HomeCoverState;
let changed: ((value: HomeCoverState) => void) | undefined, visibility: ((value: boolean) => void) | undefined;
let reduce: { matches: boolean; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
const id = "12345678-1234-4234-8234-123456789abc";
const asset = (kind: "image" | "video" = "image") => ({ id, name: "本地封面".repeat(40), kind, mimeType: kind === "image" ? "image/png" as const : "video/mp4" as const,
  bytes: 512, width: 640, height: 360, url: `xinying-home-cover://asset/${id}`, posterUrl: `xinying-home-cover://asset/${id}/poster`, ...(kind === "video" ? { durationSeconds: 8 } : {}) });
const renderScene = (props: Partial<Parameters<typeof HomeCoverScene>[0]> = {}) => act(async () => root.render(createElement(HomeCoverScene, { theme: "light", state, api, builtinImage: "day.webp", builtinLoop: "day.mp4", alt: "湖面封面", ...props })));
const settings = (active = true) => act(async () => root.render(createElement(HomeCoverSettings, { api, theme: "light", builtinImages: { light: "day.webp", dark: "night.webp" }, builtinLoops: { light: "day.mp4", dark: "night.mp4" }, active })));
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === text)!;
const click = async (text: string) => act(async () => button(text).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  reduce = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn(() => reduce) });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(); vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined); vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); state = defaultHomeCoverState();
  api = { get: vi.fn(async () => structuredClone(state)), import: vi.fn(async () => null), reset: vi.fn(async () => ({ ...defaultHomeCoverState(), revision: state.revision + 1 })),
    update: vi.fn(async input => { const next = structuredClone(state); next.revision++; for (const theme of input.theme === "both" ? ["light", "dark"] as const : [input.theme]) Object.assign(next[theme], { ...input, theme: undefined, expectedRevision: undefined }); return next; }),
    onChanged: vi.fn(listener => { changed = listener; return vi.fn(); }), onVisibility: vi.fn(listener => { visibility = listener; return vi.fn(); }) };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); changed = undefined; visibility = undefined; });

describe("home scene playback and resilient fallback", () => {
  it("preserves the original scene geometry, mutes/loops video, and pauses when hidden, minimized or inactive", async () => {
    await renderScene(); const video = host.querySelector("video")!;
    expect(video.className).toBe("floating-home-scene"); expect(video.getAttribute("width")).toBe("2400"); expect(video.getAttribute("height")).toBe("1000");
    expect(video.muted).toBe(true); expect(video.loop).toBe(true); expect(video.hasAttribute("playsinline")).toBe(true); expect(video.autoplay).toBe(true);
    await act(async () => visibility?.(false)); expect(video.autoplay).toBe(false); expect(video.pause).toHaveBeenCalled();
    await act(async () => visibility?.(true)); expect(video.autoplay).toBe(true);
    await act(async () => { Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }); document.dispatchEvent(new Event("visibilitychange")); }); expect(video.autoplay).toBe(false);
    await renderScene({ active: false }); expect(host.querySelector("video")?.autoplay).toBe(false);
  });

  it("uses built-in static images for reduced motion and the selected custom video's first-frame poster", async () => {
    reduce.matches = true; await renderScene(); expect(host.querySelector("video")).toBeNull(); expect(host.querySelector("img")?.getAttribute("src")).toBe("day.webp");
    state.light = { ...state.light, mode: "custom", asset: asset("video") }; await renderScene(); expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().posterUrl);
    state.light.dynamic = false; await renderScene(); expect(host.querySelector("video")).toBeNull();
    await act(async () => host.querySelector("img")!.dispatchEvent(new Event("error"))); expect(host.querySelector("img")?.getAttribute("src")).toBe("day.webp");
  });

  it("falls back on decode/autoplay failure and never renders a custom remote or arbitrary-file URL", async () => {
    state.light = { ...state.light, mode: "custom", asset: asset("video") }; await renderScene();
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("error"))); expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().posterUrl);
    state.light = { ...state.light, asset: { ...asset(), url: "https://untrusted.invalid/image", posterUrl: "file:///C:/private" } }; await renderScene();
    expect(host.querySelector("img")?.getAttribute("src")).toBe("day.webp");
  });

  it("does not replace a newer configuration event with an older asynchronous get result", async () => {
    let resolve: (state: HomeCoverState) => void = () => {};
    vi.mocked(api.get).mockImplementation(() => new Promise(done => { resolve = done; }));
    await renderScene({ state: undefined }); const newer = defaultHomeCoverState(); newer.revision = 2; newer.light = { ...newer.light, mode: "custom", asset: asset() };
    await act(async () => changed?.(newer)); expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().url);
    await act(async () => resolve(defaultHomeCoverState())); expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().url);
  });

  it("freezes potentially animated image imports to the decoded poster while hidden or inactive", async () => {
    state.light = { ...state.light, mode: "custom", asset: asset() }; await renderScene();
    expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().url);
    await act(async () => visibility?.(false));
    expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().posterUrl);
    await act(async () => visibility?.(true));
    expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().url);
    await renderScene({ active: false });
    expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().posterUrl);
  });
});

describe("cover settings real state and keyboard controls", () => {
  it("preserves each theme's unsaved position while tabs switch and saves the chosen scope/revision", async () => {
    await settings(); const x = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(x, "77"); x.dispatchEvent(new Event("change", { bubbles: true })); x.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("夜间"); await click("日间"); expect(host.querySelector<HTMLInputElement>('input[type="range"]')!.value).toBe("77");
    await click("保存设置"); expect(api.update).toHaveBeenCalledExactlyOnceWith({ theme: "light", expectedRevision: 0, mode: "builtin-motion", dynamic: true, position: { x: 77, y: 50 } });
    expect(host.querySelector('[role="status"]')?.textContent).toContain("已保存"); expect(api.import).not.toHaveBeenCalled();
  });

  it("uses a single native import, keeps cancellation quiet and exposes import failures without discarding valid cover", async () => {
    state.light = { ...state.light, mode: "custom", asset: asset() }; await settings();
    await click("选择图片或视频"); expect(api.import).toHaveBeenCalledExactlyOnceWith({ theme: "light" }); expect(host.querySelector('[role="status"]')).toBeNull();
    vi.mocked(api.import).mockRejectedValueOnce(Error("视频格式不支持")); await click("选择图片或视频");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("当前有效封面未更改"); expect(host.querySelector("img")?.getAttribute("src")).toBe(asset().url);
  });

  it("supports arrow/Home/End keyboard selection, retained panel, and inactive previews without autoplay", async () => {
    await settings(false); const first = host.querySelector<HTMLButtonElement>('[role="tab"]')!;
    act(() => first.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("日夜共用"); expect(document.activeElement?.textContent).toBe("日夜共用");
    expect(host.querySelector("video")?.autoplay).toBe(false); expect(host.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    await click("恢复默认"); expect(api.reset).toHaveBeenCalledExactlyOnceWith({ theme: "both", expectedRevision: 0 });
  });

  it("explains playback failure without blocking settings or changing the saved selection", async () => {
    state.light = { ...state.light, mode: "custom", asset: asset("video") }; await settings();
    await act(async () => host.querySelector("video")!.dispatchEvent(new Event("error")));
    expect(host.textContent).toContain("当前画面已回退为静态封面");
    expect(api.update).not.toHaveBeenCalled(); expect(api.reset).not.toHaveBeenCalled();
    expect(button("选择图片或视频").disabled).toBe(false);
  });
});
