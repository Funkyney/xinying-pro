// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManualGenerationSubmission } from "../src/renderer/components/ManualGenerationSubmission";
import { ResultCardTools } from "../src/renderer/components/ResultCardTools";

let host: HTMLDivElement, root: Root, previousDesign: string | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousDesign = document.documentElement.dataset.design;
  document.documentElement.dataset.design = "floating";
  localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals();
  if (previousDesign === undefined) delete document.documentElement.dataset.design;
  else document.documentElement.dataset.design = previousDesign;
});

describe.each(["count", "result"] as const)("Floating %s disclosure", kind => {
  function mount() {
    const noBusinessAction = vi.fn();
    act(() => root.render(h("div", {},
      kind === "count" ? h(ManualGenerationSubmission, {
        projectId: "ui-count-dismiss-only", preview: null, count: 1, onCount: noBusinessAction,
        onClose: noBusinessAction, beforeSubmit: noBusinessAction, run: noBusinessAction, onDetails: noBusinessAction,
      }) : h(ResultCardTools, {}, h("button", { onClick: noBusinessAction }, "原操作")),
      h("button", { id: "outside" }, "页面其他位置"))));
    const details = host.querySelector("details")!;
    act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    return { details, noBusinessAction };
  }
  it("closes on Escape and returns focus without changing count or invoking an action", () => {
    const { details, noBusinessAction } = mount();
    const input = details.querySelector<HTMLElement>("input,button")!; input.focus();
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(details.querySelector("summary"));
    expect(noBusinessAction).not.toHaveBeenCalled();
  });
  it("closes outside but does not consume another top-layer dialog's Escape", () => {
    const { details, noBusinessAction } = mount();
    const dialog = document.createElement("dialog"); dialog.open = true; document.body.append(dialog);
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => dialog.dispatchEvent(key));
    expect(key.defaultPrevented).toBe(false); expect(details.open).toBe(true); dialog.remove();
    act(() => host.querySelector("#outside")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    expect(details.open).toBe(false); expect(noBusinessAction).not.toHaveBeenCalled();
  });
});
