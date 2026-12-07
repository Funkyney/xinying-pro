// @vitest-environment jsdom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { DirectorResizeHandle, savedDirectorWidths } from "../src/renderer/DirectorResizeHandle";

let root: Root, host: HTMLDivElement;
const container = createRef<HTMLDivElement>();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const mount = (side: "history" | "dock") => {
  act(() => root.render(createElement("div", { ref: container }, createElement(DirectorResizeHandle, { side, container }))));
  vi.spyOn(container.current!, "getBoundingClientRect").mockReturnValue({ width: 1440 } as DOMRect);
  return host.querySelector<HTMLElement>('[role="separator"]')!;
};
const press = (separator: HTMLElement, key: string) => act(() => { separator.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
it("supports keyboard sizing, bounded values, persistence and Home reset", () => {
  const separator = mount("history");
  press(separator, "ArrowRight"); expect(container.current!.style.getPropertyValue("--director-history-width")).toBe("224px");
  expect(separator.getAttribute("aria-valuenow")).toBe("224"); expect(savedDirectorWidths()).toMatchObject({ "--director-history-width": "224px" });
  for (let count = 0; count < 30; count++) press(separator, "ArrowLeft");
  expect(separator.getAttribute("aria-valuenow")).toBe("180");
  press(separator, "Home"); expect(separator.getAttribute("aria-valuenow")).toBe("208");
});
it("shrinks the right panel on ArrowRight and does not require storage access to resize", () => {
  const separator = mount("dock");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("full"); });
  press(separator, "ArrowRight"); expect(container.current!.style.getPropertyValue("--director-dock-width")).toBe("36%");
  press(separator, "Home"); expect(container.current!.style.getPropertyValue("--director-dock-width")).toBe("38%");
});
it("ignores corrupt or out-of-range saved widths", () => {
  localStorage.setItem("xinying:director-column-widths:v1", '{"history":999,"dock":3}'); expect(savedDirectorWidths()).toEqual({});
  localStorage.setItem("xinying:director-column-widths:v1", 'broken'); expect(savedDirectorWidths()).toEqual({});
});
