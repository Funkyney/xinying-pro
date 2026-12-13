// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeCoverSettings } from "../src/renderer/HomeCoverSettings";
import { defaultHomeCoverState, type HomeCoverApi } from "../src/shared/home-cover";

vi.mock("../src/renderer/liqui/ProductControls", () => ({
  ProductButton: ({ children, ...props }: any) => createElement("button", props, children),
  ProductInput: (props: any) => createElement("input", props),
}));

let host: HTMLDivElement, root: Root, api: HomeCoverApi;
let reduce: { matches: boolean; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
const renderSettings = () => act(async () => root.render(createElement(HomeCoverSettings, {
  api, theme: "light", builtinImages: { light: "day.webp", dark: "night.webp" },
  builtinLoops: { light: "day.mp4", dark: "night.mp4" },
})));
const status = () => host.querySelector(".home-cover-playback");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  reduce = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn(() => reduce) });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = {
    get: vi.fn(async () => defaultHomeCoverState()),
    update: vi.fn(), reset: vi.fn(), import: vi.fn(),
    onChanged: vi.fn(() => vi.fn()), onVisibility: vi.fn(() => vi.fn()),
  };
});

afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("cover settings observable playback", () => {
  it("does not claim playback until a native playing event, and explains pause and fallback without saving", async () => {
    await renderSettings();
    expect(status()?.getAttribute("data-playback")).toBe("loading");
    const video = host.querySelector("video")!;
    await act(async () => video.dispatchEvent(new Event("playing")));
    expect(status()?.textContent).toBe("正在播放 · 静音循环");
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(status()?.getAttribute("data-playback")).toBe("paused");
    await act(async () => video.dispatchEvent(new Event("error")));
    expect(status()?.textContent).toBe("播放失败 · 已回退静态封面");
    expect(api.update).not.toHaveBeenCalled(); expect(api.reset).not.toHaveBeenCalled();
    expect(api.import).not.toHaveBeenCalled();
  });

  it("explains system reduced motion even when the dynamic option remains enabled", async () => {
    reduce.matches = true; await renderSettings();
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(host.querySelector("video")).toBeNull();
    expect(status()?.textContent).toBe("系统已启用减少动态效果，当前显示静态封面");
    expect(api.update).not.toHaveBeenCalled();
  });
});
