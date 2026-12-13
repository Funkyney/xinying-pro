// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

const initialWidth = window.innerWidth;
const resize = (width: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
};

afterEach(() => resize(initialWidth));

describe("test-only matchMedia preserves responsive product behavior", () => {
  it("reads min/max width against the live innerWidth without inventing preferences", () => {
    const mobile = window.matchMedia("(max-width: 768px)");
    const desktop = window.matchMedia("(min-width: 1024px)");
    const middle = window.matchMedia("(min-width: 600px) and (max-width: 900px)");
    resize(1440);
    expect(mobile.matches).toBe(false); expect(desktop.matches).toBe(true); expect(middle.matches).toBe(false);
    resize(768);
    expect(mobile.matches).toBe(true); expect(desktop.matches).toBe(false); expect(middle.matches).toBe(true);
    resize(430);
    expect(mobile.matches).toBe(true); expect(middle.matches).toBe(false);
    expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);
    expect(window.matchMedia("(prefers-color-scheme: dark)").matches).toBe(false);
  });

  it("notifies modern, legacy and onchange listeners only when a boundary changes", () => {
    resize(1440);
    const query = window.matchMedia("(max-width: 768px)"), modern = vi.fn(), legacy = vi.fn(), onchange = vi.fn();
    query.addEventListener("change", modern); query.addListener(legacy); query.onchange = onchange;
    resize(900); resize(800);
    expect(modern).not.toHaveBeenCalled();
    resize(430);
    expect(modern).toHaveBeenCalledOnce(); expect(legacy).toHaveBeenCalledOnce(); expect(onchange).toHaveBeenCalledOnce();
    expect(modern.mock.calls[0][0]).toMatchObject({ matches: true, media: "(max-width: 768px)" });
    resize(500);
    expect(modern).toHaveBeenCalledOnce();
    resize(1024);
    expect(modern).toHaveBeenCalledTimes(2);
    expect(modern.mock.calls[1][0].matches).toBe(false);
    query.removeEventListener("change", modern); query.removeListener(legacy); query.onchange = null;
    resize(430);
    expect(modern).toHaveBeenCalledTimes(2); expect(legacy).toHaveBeenCalledTimes(2); expect(onchange).toHaveBeenCalledTimes(2);
  });
});
