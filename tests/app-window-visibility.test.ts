import { describe, expect, it, vi } from "vitest";
import { revealAppWindow } from "../src/main/app-window-visibility";

function fixture({ destroyed = false, minimized = false, visible = true, restoreShows = true } = {}) {
  const log: string[] = [];
  const window = {
    isDestroyed: vi.fn(() => destroyed),
    isMinimized: vi.fn(() => minimized),
    isVisible: vi.fn(() => visible),
    restore: vi.fn(() => { log.push("restore"); minimized = false; if (restoreShows) visible = true; }),
    show: vi.fn(() => { log.push("show"); visible = true; }),
    focus: vi.fn(() => { log.push("focus"); }),
  };
  return { window, log };
}

describe("existing app window visibility", () => {
  it.each([null, undefined])("does not create or activate a missing window (%s)", window => {
    expect(revealAppWindow(window)).toBe(false);
  });
  it("does not touch a destroyed native window", () => {
    const { window, log } = fixture({ destroyed: true });
    expect(revealAppWindow(window)).toBe(false); expect(log).toEqual([]);
    expect(window.isMinimized).not.toHaveBeenCalled(); expect(window.isVisible).not.toHaveBeenCalled();
  });
  it("shows an existing hidden window before focusing it", () => {
    const { window, log } = fixture({ visible: false });
    expect(revealAppWindow(window)).toBe(true); expect(log).toEqual(["show", "focus"]);
    expect(window.isVisible()).toBe(true); expect(window.restore).not.toHaveBeenCalled();
  });
  it("only focuses an already visible window", () => {
    const { window, log } = fixture();
    expect(revealAppWindow(window)).toBe(true); expect(log).toEqual(["focus"]);
  });
  it("restores a minimized window before focusing without redundant show", () => {
    const { window, log } = fixture({ minimized: true, visible: false });
    expect(revealAppWindow(window)).toBe(true); expect(log).toEqual(["restore", "focus"]);
  });
  it("explicitly shows if a restore did not make the native window visible", () => {
    const { window, log } = fixture({ minimized: true, visible: false, restoreShows: false });
    expect(revealAppWindow(window)).toBe(true); expect(log).toEqual(["restore", "show", "focus"]);
  });
  it("repeated activation reuses the same window and only shows once", () => {
    const { window, log } = fixture({ visible: false });
    expect(revealAppWindow(window)).toBe(true); expect(revealAppWindow(window)).toBe(true);
    expect(log).toEqual(["show", "focus", "focus"]); expect(window.show).toHaveBeenCalledOnce();
  });
  it("propagates an unsuccessful native show without claiming activation or focusing", () => {
    const { window } = fixture({ visible: false });
    window.show.mockImplementation(() => { throw Error("synthetic native show failure"); });
    expect(() => revealAppWindow(window)).toThrow("synthetic native show failure");
    expect(window.focus).not.toHaveBeenCalled();
  });
  it("propagates an unsuccessful restore without touching focus", () => {
    const { window } = fixture({ minimized: true });
    window.restore.mockImplementation(() => { throw Error("synthetic restore failure"); });
    expect(() => revealAppWindow(window)).toThrow("synthetic restore failure");
    expect(window.show).not.toHaveBeenCalled(); expect(window.focus).not.toHaveBeenCalled();
  });
});
