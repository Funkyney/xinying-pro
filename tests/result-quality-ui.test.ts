// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlatformResult } from "../src/shared/contracts";
import { ResultQualityBadges } from "../src/renderer/components/ResultQualityBadges";
import { ResultQualityFilters } from "../src/renderer/components/ResultQualityFilters";
let root: Root, host: HTMLDivElement;
beforeEach(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const result = (parameters?: Record<string, unknown>, mediaKind = "video") => ({ mediaKind, parameters }) as PlatformResult;
it.each([[{ draftMode: true, resolution: "4k" }, "样片"], [{ resolution: "720p" }, "720P"], [{ resolution: "1080p" }, "1080P"], [{ resolution: "4k" }, "4K"], [{}, "未标注"]])("renders a clear original-quality badge %j", async (parameters, label) => {
  await act(async () => root.render(createElement(ResultQualityBadges, { result: result(parameters) })));
  expect(host.textContent).toBe(label);
  expect(host.querySelector("span")?.getAttribute("aria-label")).toBe(`视频画质：${label}`);
});
it("does not add a video quality badge to photos", async () => {
  await act(async () => root.render(createElement(ResultQualityBadges, { result: result({ resolution: "4k" }, "image") })));
  expect(host.textContent).toBe("");
});
it("renders exact decoded original image dimensions in the same badge style as videos", async () => {
  await act(async () => root.render(createElement(ResultQualityBadges, { result: result({ resolution: "4k" }, "image"), originalImageSize: { width: 1536, height: 2752 } })));
  expect(host.textContent).toBe("1536 × 2752");
  expect(host.querySelector(".result-quality-badge")?.getAttribute("aria-label")).toBe("图片尺寸：1536 × 2752 像素");
});
it("shows counts, supports keyboard-operable toggles, and adds less common qualities only when needed", async () => {
  const onChange = vi.fn();
  const results = [result({ draftMode: true, resolution: "4k" }), result({ resolution: "4k" }), result({ resolution: "480p" }), result(), result({}, "image")];
  await act(async () => root.render(createElement(ResultQualityFilters, { results, value: "draft", onChange })));
  const button = (label: string) => Array.from(host.querySelectorAll("button")).find(node => node.querySelector("span")?.textContent === label)!;
  expect(button("样片").getAttribute("aria-pressed")).toBe("true"); expect(button("样片").querySelector("b")?.textContent).toBe("1");
  expect(button("4K").querySelector("b")?.textContent).toBe("1"); expect(button("未标注").querySelector("b")?.textContent).toBe("1");
  expect(button("全部画质").querySelector("b")?.textContent).toBe("5"); expect(button("480P")).toBeTruthy();
  expect(button("2K")).toBeUndefined(); expect(button("8K")).toBeUndefined();
  expect(button("720P").querySelector("b")?.textContent).toBe("0");
  await act(async () => button("4K").click()); expect(onChange).toHaveBeenCalledExactlyOnceWith("4k");
});
