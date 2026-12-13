// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDragMultiSelect, withSelectionState } from "../src/renderer/use-drag-multi-select";

const cardIds = ["one", "two", "three"];

function DragHarness({ initial = [] }: { initial?: string[] }) {
  const [selected, setSelected] = useState(() => new Set(initial));
  const [opened, setOpened] = useState(0);
  const drag = useDragMultiSelect({
    isSelected: (id) => selected.has(id),
    setSelected: (id, value) => setSelected((current) => withSelectionState(current, id, value)),
  });
  return createElement("div", { "data-testid": "grid", ...drag.dragProps },
    ...cardIds.map((id) => createElement("article", {
      key: id,
      "data-drag-select-id": id,
      "data-selected": selected.has(id) ? "true" : "false",
      onClick: () => { if (!drag.consumeSuppressedClick()) setOpened((count) => count + 1); },
    }, id)),
    createElement("output", { "data-testid": "opened" }, String(opened)),
  );
}

function dispatchPointer(target: Element, type: string, clientX: number, clientY = 20) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "mouse" },
  });
  target.dispatchEvent(event);
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: vi.fn((clientX: number) => host.querySelector(`[data-drag-select-id="${clientX < 50 ? "one" : clientX < 100 ? "two" : "three"}"]`)),
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("drag multi-selection", () => {
  function ControlHarness({ kind }: { kind: "summary" | "menu" | "button" | "preview" | "blank" }) {
    const [selected, setSelected] = useState(false);
    const drag = useDragMultiSelect({ isSelected: () => selected, setSelected: (_id, value) => setSelected(value) });
    const target = kind === "summary" ? createElement("details", null, createElement("summary", { "data-control": true }, createElement("span", null, "菜单")))
      : kind === "menu" ? createElement("div", { "data-drag-select-ignore": "" }, createElement("span", { "data-control": true }, "菜单留白"))
      : kind === "blank" ? createElement("span", { "data-control": true }, "普通卡片留白")
      : createElement("button", { type: "button", "data-control": true, ...(kind === "preview" ? { "data-drag-select-preview": "" } : {}) }, "操作");
    return createElement("div", { "data-testid": "grid", ...drag.dragProps }, createElement("article", { "data-drag-select-id": "one", "data-selected": String(selected) }, target));
  }

  it.each(["summary", "menu", "button"] as const)("does not start a sweep on %s controls", kind => {
    act(() => root.render(createElement(ControlHarness, { kind })));
    const control = host.querySelector<HTMLElement>("[data-control]")!, grid = host.querySelector<HTMLElement>("[data-testid='grid']")!;
    act(() => { dispatchPointer(control, "pointerdown", 10); dispatchPointer(grid, "pointermove", 24); dispatchPointer(grid, "pointerup", 24); });
    expect(host.querySelector("[data-selected]")?.getAttribute("data-selected")).toBe("false");
    expect(HTMLElement.prototype.setPointerCapture).not.toHaveBeenCalled();
  });

  it.each(["preview", "blank"] as const)("preserves sweeps starting on the explicit %s surface", kind => {
    act(() => root.render(createElement(ControlHarness, { kind })));
    const control = host.querySelector<HTMLElement>("[data-control]")!, grid = host.querySelector<HTMLElement>("[data-testid='grid']")!;
    act(() => { dispatchPointer(control, "pointerdown", 10); dispatchPointer(grid, "pointermove", 24); dispatchPointer(grid, "pointerup", 24); });
    expect(host.querySelector("[data-selected]")?.getAttribute("data-selected")).toBe("true");
    expect(HTMLElement.prototype.setPointerCapture).toHaveBeenCalledOnce();
  });

  it("adds every brushed card without mutating the previous selection", () => {
    const original = new Set(["one"]);
    const afterTwo = withSelectionState(original, "two", true);
    const afterThree = withSelectionState(afterTwo, "three", true);

    expect([...original]).toEqual(["one"]);
    expect([...afterThree]).toEqual(["one", "two", "three"]);
  });

  it("can brush across selected cards to remove them", () => {
    const original = new Set(["one", "two", "three"]);
    const afterOne = withSelectionState(original, "one", false);
    const afterTwo = withSelectionState(afterOne, "two", false);

    expect([...afterTwo]).toEqual(["three"]);
  });

  it("reuses the current set when the requested state is already applied", () => {
    const selected = new Set(["one"]);
    expect(withSelectionState(selected, "one", true)).toBe(selected);
    expect(withSelectionState(selected, "two", false)).toBe(selected);
  });

  it("selects every card crossed by a left-button drag and suppresses the preview click", () => {
    act(() => root.render(createElement(DragHarness)));
    const grid = host.querySelector<HTMLElement>("[data-testid='grid']")!;
    const first = host.querySelector<HTMLElement>("[data-drag-select-id='one']")!;

    act(() => {
      dispatchPointer(first, "pointerdown", 10);
      dispatchPointer(grid, "pointermove", 135);
      dispatchPointer(grid, "pointerup", 135);
      first.click();
    });

    expect(cardIds.map((id) => host.querySelector(`[data-drag-select-id='${id}']`)?.getAttribute("data-selected"))).toEqual(["true", "true", "true"]);
    expect(host.querySelector("[data-testid='opened']")?.textContent).toBe("0");
  });

  it("does not capture an ordinary click before the pointer becomes a drag", () => {
    act(() => root.render(createElement(DragHarness)));
    const first = host.querySelector<HTMLElement>("[data-drag-select-id='one']")!;

    act(() => {
      dispatchPointer(first, "pointerdown", 10);
      dispatchPointer(first, "pointerup", 10);
      first.click();
    });

    expect(HTMLElement.prototype.setPointerCapture).not.toHaveBeenCalled();
    expect(host.querySelector("[data-testid='opened']")?.textContent).toBe("1");
  });

  it("deselects every crossed card when the drag begins on a selected card", () => {
    act(() => root.render(createElement(DragHarness, { initial: cardIds })));
    const grid = host.querySelector<HTMLElement>("[data-testid='grid']")!;
    const first = host.querySelector<HTMLElement>("[data-drag-select-id='one']")!;

    act(() => {
      dispatchPointer(first, "pointerdown", 10);
      dispatchPointer(grid, "pointermove", 135);
      dispatchPointer(grid, "pointerup", 135);
    });

    expect(cardIds.map((id) => host.querySelector(`[data-drag-select-id='${id}']`)?.getAttribute("data-selected"))).toEqual(["false", "false", "false"]);
  });
});
