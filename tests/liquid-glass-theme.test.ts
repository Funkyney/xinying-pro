// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiquidGlassLayer } from "../src/renderer/liquid-presentation";

// Genuine Liqui DOM, in the supported clear/no-specular test theme. JSDOM has
// no optical renderer; the native verifier owns browser appearance acceptance.
let host: HTMLDivElement, root: Root | null;
function mediaFixture(initial = false) {
  let matches = initial;
  const listeners = new Set<() => void>();
  const media = { get matches() { return matches; }, addEventListener: vi.fn((_name: string, listener: () => void) => { listeners.add(listener); }),
    removeEventListener: vi.fn((_name: string, listener: () => void) => { listeners.delete(listener); }) };
  return { media, listeners, matchMedia: vi.fn(() => media), change(value: boolean) { matches = value; for (const listener of listeners) listener(); } };
}
function Harness() {
  return createElement(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } },
    createElement("form", { "data-glass-host": "", onSubmit: event => event.preventDefault() },
      createElement(LiquidGlassLayer), createElement("textarea", { "aria-label": "未提交草稿", defaultValue: "原草稿" })));
}
const input = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
const decoration = () => host.querySelector<HTMLDivElement>(".liqui-glass.product-composer-glass");
const theme = async (value: string) => { await act(async () => { document.documentElement.dataset.theme = value; await Promise.resolve(); }); };
const unmount = () => { if (root) { const instance = root; root = null; act(() => instance.unmount()); } };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", mediaFixture().matchMedia);
  document.documentElement.dataset.theme = "light";
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => {
  unmount(); host.remove(); delete document.documentElement.dataset.theme; delete document.documentElement.dataset.uiInput;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("real Liqui material changes theme without replacing editable content", () => {
  it("retains the same decorator, form, input, draft and focus across light/dark/light", async () => {
    act(() => root!.render(createElement(Harness)));
    const form = host.querySelector("form"), originalInput = input(), first = decoration();
    originalInput.value = "尚未发送的完整草稿"; originalInput.focus(); originalInput.setSelectionRange(2, 6);
    expect(first).not.toBeNull(); expect(first!.querySelector(".liqui-glass__content")).not.toBeNull();
    expect(first!.getAttribute("aria-hidden")).toBe("true"); expect(first!.hasAttribute("inert")).toBe(true);
    for (const value of ["dark", "light"]) {
      await theme(value);
      // Liqui uses CSS token/specular appearance variants, not a screenshot
      // snapshot keyed on theme. Neither decoration nor content needs remounting.
      expect(decoration()).toBe(first); expect(host.querySelector("form")).toBe(form); expect(input()).toBe(originalInput);
      expect(originalInput.value).toBe("尚未发送的完整草稿"); expect(document.activeElement).toBe(originalInput);
      expect([originalInput.selectionStart, originalInput.selectionEnd]).toEqual([2, 6]);
    }
  });

  it("does not rebuild for repeated themes, unrelated root attributes or ordinary rerenders", async () => {
    act(() => root!.render(createElement(Harness))); const original = decoration();
    await theme("light");
    await act(async () => { document.documentElement.dataset.uiInput = "keyboard"; await Promise.resolve(); });
    act(() => root!.render(createElement(Harness)));
    expect(decoration()).toBe(original); expect(host.querySelectorAll(".product-composer-glass")).toHaveLength(1);
    expect(host.querySelector("canvas")).toBeNull();
  });

  it("needs no root mutation/snapshot observer and cleans the real preference listener on unmount", async () => {
    const preferences = mediaFixture(); vi.stubGlobal("matchMedia", preferences.matchMedia);
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    act(() => root!.render(createElement(Harness)));
    expect(observe).not.toHaveBeenCalled(); expect(preferences.listeners.size).toBe(1);
    const original = decoration(); unmount(); expect(original!.isConnected).toBe(false);
    expect(preferences.listeners.size).toBe(0); expect(preferences.media.removeEventListener).toHaveBeenCalledOnce();
    await theme("dark"); expect(decoration()).toBeNull();
  });

  it("removes only decorative glass for reduced transparency and restores it without touching the draft", async () => {
    const preferences = mediaFixture(true); vi.stubGlobal("matchMedia", preferences.matchMedia);
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    act(() => root!.render(createElement(Harness)));
    const originalInput = input(); originalInput.value = "减少透明度下的草稿"; originalInput.focus();
    expect(decoration()).toBeNull(); expect(observe).not.toHaveBeenCalled();
    await theme("dark"); expect(decoration()).toBeNull();
    act(() => preferences.change(false)); expect(decoration()).not.toBeNull();
    expect(input()).toBe(originalInput); expect(input().value).toBe("减少透明度下的草稿"); expect(document.activeElement).toBe(originalInput);
    act(() => preferences.change(true)); expect(decoration()).toBeNull();
    await theme("light"); expect(decoration()).toBeNull(); expect(host.querySelector("canvas")).toBeNull();
    unmount(); expect(preferences.listeners.size).toBe(0);
  });

  it.each(["WebGL2RenderingContext", "matchMedia"])("keeps the real fallback usable without %s", async capability => {
    vi.stubGlobal(capability, undefined);
    expect(() => act(() => root!.render(createElement(Harness)))).not.toThrow();
    const originalInput = input(), original = decoration(); originalInput.focus();
    await theme("dark");
    expect(original).not.toBeNull(); expect(decoration()).toBe(original);
    expect(input()).toBe(originalInput); expect(document.activeElement).toBe(originalInput);
  });
});
