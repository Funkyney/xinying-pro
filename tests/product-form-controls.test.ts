// @vitest-environment jsdom
import { act, createElement as h, createRef, useState, type ChangeEvent, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductSelect } from "../src/renderer/liqui/ProductSelect";
import { ProductSwitch } from "../src/renderer/liqui/ProductSwitch";
import { readFileSync } from "node:fs";
import postcss from "postcss";

// Real Liqui registry + Base UI, not mocked controls or an overlay select.
let host: HTMLDivElement, root: Root;
if (!HTMLElement.prototype.scrollIntoView) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value() {} });
const choices = [h("option", { key: "empty", value: "" }, "不使用"), h("option", { key: "0", value: 0 }, "自适应"), h("option", { key: "12", value: 12 }, "12 秒"), h("option", { key: "off", value: "off", disabled: true }, "不可用")];
const render = async (node: ReactNode) => { await act(async () => root.render(node)); };
const trigger = () => host.querySelector<HTMLElement>('[role="combobox"]')!;
const visibleSwitch = () => host.querySelector<HTMLElement>('[role="switch"]')!;
const option = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent === text)!;
const open = async () => {
  await act(async () => { trigger().focus(); trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("ProductSelect real native-event bridge", () => {
  it("keeps the real select popup above its owning reuse-editor modal", async () => {
    const style = document.createElement("style");
    const source = postcss.parse(readFileSync("src/renderer/liqui/product.css", "utf8"));
    let layerRule = "";
    source.walkRules(rule => { if (rule.selector === "body > [data-base-ui-portal]:has(.product-select-popup)") layerRule = rule.toString(); });
    expect(layerRule).toBeTruthy(); style.textContent = layerRule + ".modal-backdrop{position:fixed;z-index:200}"; document.head.append(style);
    try {
      await render(h("div", { className: "modal-backdrop" }, h(ProductSelect, { value: "0", onChange: vi.fn(), "aria-label": "弹窗参数" }, choices)));
      await open();
      const popup = document.querySelector(".product-select-popup")!, portal = popup.closest<HTMLElement>("body > [data-base-ui-portal]")!;
      expect(portal).not.toBeNull(); expect(host.contains(popup)).toBe(false);
      expect(Number(getComputedStyle(portal).zIndex)).toBeGreaterThan(Number(getComputedStyle(host.querySelector(".modal-backdrop")!).zIndex));
    } finally { style.remove(); }
  });
  it("uses the visible Liqui menu and fires one original native-select change with numeric strings", async () => {
    const ref = createRef<HTMLSelectElement>(), received: Array<{ target: EventTarget; current: EventTarget; value: string; native: Event }> = [];
    function Form() {
      const [value, setValue] = useState("0");
      return h("label", null, "时长", h(ProductSelect, { ref, name: "duration", value, onChange: event => { received.push({ target: event.target, current: event.currentTarget, value: event.target.value, native: event.nativeEvent }); setValue(event.target.value); } }, choices));
    }
    await render(h(Form)); expect(ref.current).toBeInstanceOf(HTMLSelectElement); expect(trigger().textContent).toContain("自适应");
    await open(); await act(async () => option("12 秒").click());
    expect(received).toHaveLength(1); expect(received[0].target).toBe(ref.current); expect(received[0].current).toBe(ref.current);
    expect(received[0].native).toBeInstanceOf(Event); expect(received[0].value).toBe("12"); expect(ref.current!.value).toBe("12"); expect(trigger().textContent).toContain("12 秒");
  });

  it("does not optimistically change a controlled value when the parent refuses the selection", async () => {
    const change = vi.fn();
    await render(h(ProductSelect, { value: "0", onChange: change, "aria-label": "时长" }, choices));
    await open(); await act(async () => option("12 秒").click());
    expect(change).toHaveBeenCalledOnce(); expect(host.querySelector("select")!.value).toBe("0"); expect(trigger().textContent).toContain("自适应");
  });
  it("lets the real library choose by keyboard while disabled options cannot commit", async () => {
    const change = vi.fn();
    function Form() { const [value, setValue] = useState("0"); return h(ProductSelect, { value, onChange: event => { change(event.target.value); setValue(event.target.value); } }, choices); }
    await render(h(Form)); await open();
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(change).not.toHaveBeenCalled();
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })));
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(change).toHaveBeenCalledExactlyOnceWith("12"); expect(trigger().textContent).toContain("12 秒");
  });

  it("supports empty values, labels and the original required/name/form identity without duplicate FormData", async () => {
    const ref = createRef<HTMLSelectElement>();
    function Form() { const [value, setValue] = useState(""); return h("form", { id: "fixture-form" }, h("label", { htmlFor: "fixture-select" }, "画面选项"), h(ProductSelect, { ref, id: "fixture-select", value, required: true, name: "quality", form: "fixture-form", onChange: event => setValue(event.target.value) }, choices)); }
    await render(h(Form)); expect(ref.current!.required).toBe(true); expect(ref.current!.form!.id).toBe("fixture-form"); expect(ref.current!.checkValidity()).toBe(false);
    expect(trigger().getAttribute("aria-label")).toBe("画面选项"); expect([...new FormData(ref.current!.form!).entries()]).toEqual([["quality", ""]]);
    await open(); await act(async () => option("自适应").click()); expect(ref.current!.checkValidity()).toBe(true);
    expect([...new FormData(ref.current!.form!).entries()]).toEqual([["quality", "0"]]);
    await open(); await act(async () => option("不使用").click()); expect(ref.current!.value).toBe("");
  });

  it("retains option and optgroup disabled rules without emitting a change", async () => {
    const change = vi.fn();
    await render(h(ProductSelect, { value: "0", onChange: change, "aria-label": "选项" }, choices, h("optgroup", { label: "受限分组", disabled: true }, h("option", { value: "blocked" }, "分组禁用"))));
    await open(); await act(async () => { option("不可用").click(); option("分组禁用").click(); });
    expect(change).not.toHaveBeenCalled(); expect(host.querySelector("select")!.value).toBe("0");
    expect(option("不可用").getAttribute("aria-disabled")).toBe("true"); expect(option("分组禁用").getAttribute("aria-disabled")).toBe("true");
  });
  it("checks native option capability again before the observer can update an open menu", async () => {
    const change = vi.fn(); await render(h(ProductSelect, { value: "0", onChange: change }, choices)); await open();
    const target = option("12 秒");
    await act(async () => { host.querySelector<HTMLOptionElement>('option[value="12"]')!.disabled = true; target.click(); });
    expect(change).not.toHaveBeenCalled(); expect(host.querySelector("select")!.value).toBe("0");
  });

  it("cannot cross a fieldset busy guard even if it changes while the portal is already open", async () => {
    const change = vi.fn();
    await render(h("fieldset", null, h(ProductSelect, { value: "0", onChange: change }, choices)));
    await open(); const target = option("12 秒");
    await act(async () => { host.querySelector("fieldset")!.disabled = true; target.click(); });
    expect(change).not.toHaveBeenCalled(); expect(host.querySelector("select")!.matches(":disabled")).toBe(true);
    expect(trigger().getAttribute("aria-disabled")).toBe("true"); expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("retains native fallback for multi-select, listbox sizes and duplicate option identities", async () => {
    const ref = createRef<HTMLSelectElement>();
    for (const props of [{ multiple: true, defaultValue: ["0"] }, { size: 4, defaultValue: "0" }]) {
      await render(h(ProductSelect, { ...props, ref }, choices)); expect(host.querySelector('[role="combobox"]')).toBeNull(); expect(host.querySelector("select")!.dataset.nativeFallback).toBeTruthy(); expect(ref.current).toBe(host.querySelector("select"));
    }
    await render(h(ProductSelect, { ref }, h("option", { value: "same" }, "first"), h("option", { value: "same" }, "second")));
    expect(host.querySelector('[role="combobox"]')).toBeNull(); expect(host.querySelector("select")!.dataset.nativeFallback).toBe("duplicate-values");
    expect(ref.current).toBe(host.querySelector("select"));
  });

  it("keeps native changes and uncontrolled form reset synchronized without inventing another change event", async () => {
    const change = vi.fn(), ref = createRef<HTMLSelectElement>();
    await render(h("form", null, h(ProductSelect, { ref, defaultValue: "0", onChange: change }, choices)));
    await act(async () => { ref.current!.value = "12"; ref.current!.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(trigger().textContent).toContain("12 秒"); expect(change).toHaveBeenCalledOnce();
    await act(async () => host.querySelector("form")!.reset()); expect(ref.current!.value).toBe("0"); expect(trigger().textContent).toContain("自适应"); expect(change).toHaveBeenCalledOnce();
  });
});

describe("ProductSwitch real native-input bridge", () => {
  it("lets the actual Liqui switch click the original checkbox exactly once and retains its form/ref", async () => {
    const ref = createRef<HTMLInputElement>(), events: Array<{ event: Event; target: EventTarget; current: EventTarget; checked: boolean }> = [];
    function Form() { const [checked, setChecked] = useState(false); return h("form", null, h("label", null, h("strong", null, "联网搜索"), h(ProductSwitch, { ref, checked, name: "network", value: "yes", required: true, onChange: event => { events.push({ event: event.nativeEvent, target: event.target, current: event.currentTarget, checked: event.target.checked }); setChecked(event.target.checked); } }))); }
    await render(h(Form)); expect(ref.current).toBeInstanceOf(HTMLInputElement); expect(visibleSwitch().getAttribute("aria-label")).toBe("联网搜索"); expect(ref.current!.checkValidity()).toBe(false);
    await act(async () => visibleSwitch().click());
    expect(events).toHaveLength(1); expect(events[0].target).toBe(ref.current); expect(events[0].current).toBe(ref.current); expect(events[0].event).toBeInstanceOf(MouseEvent);
    expect(events[0].checked).toBe(true); expect(ref.current!.checked).toBe(true); expect(visibleSwitch().getAttribute("aria-checked")).toBe("true");
    expect([...new FormData(host.querySelector("form")!).entries()]).toEqual([["network", "yes"]]); expect(ref.current!.checkValidity()).toBe(true);
  });

  it("does not change a controlled switch when the original onChange declines it", async () => {
    const change = vi.fn(); await render(h(ProductSwitch, { checked: false, onChange: change, "aria-label": "声音" }));
    await act(async () => visibleSwitch().click());
    expect(change).toHaveBeenCalledOnce(); expect(host.querySelector<HTMLInputElement>('[data-product-native-mirror="switch"]')!.checked).toBe(false); expect(visibleSwitch().getAttribute("aria-checked")).toBe("false");
  });
  it("handles keyboard Space through the real switch without a double native change", async () => {
    const change = vi.fn(); await render(h(ProductSwitch, { defaultChecked: false, onChange: change }));
    visibleSwitch().focus();
    await act(async () => { visibleSwitch().dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true })); visibleSwitch().dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true })); });
    expect(change).toHaveBeenCalledOnce(); expect(visibleSwitch().getAttribute("aria-checked")).toBe("true");
  });

  it("blocks disabled fieldset and read-only activation at event time", async () => {
    const change = vi.fn(); await render(h("fieldset", null, h(ProductSwitch, { checked: false, onChange: change })));
    await act(async () => { host.querySelector("fieldset")!.disabled = true; visibleSwitch().click(); });
    expect(change).not.toHaveBeenCalled(); expect(visibleSwitch().getAttribute("aria-disabled")).toBe("true");
    await render(h(ProductSwitch, { checked: false, readOnly: true, onChange: change })); await act(async () => visibleSwitch().click()); expect(change).not.toHaveBeenCalled();
  });

  it("keeps label activation and the old native checkbox entry point single, then resets uncontrolled state", async () => {
    const change = vi.fn(); await render(h("form", null, h("label", null, "开关", h(ProductSwitch, { defaultChecked: false, name: "toggle", onChange: change }))));
    await act(async () => host.querySelector("label")!.click()); expect(change).toHaveBeenCalledOnce(); expect(visibleSwitch().getAttribute("aria-checked")).toBe("true");
    const mirror = host.querySelector<HTMLInputElement>('[data-product-native-mirror="switch"]')!;
    await act(async () => mirror.click()); expect(change).toHaveBeenCalledTimes(2); expect(visibleSwitch().getAttribute("aria-checked")).toBe("false");
    await act(async () => visibleSwitch().click()); expect(change).toHaveBeenCalledTimes(3);
    await act(async () => host.querySelector("form")!.reset()); expect(mirror.checked).toBe(false); expect(visibleSwitch().getAttribute("aria-checked")).toBe("false"); expect(change).toHaveBeenCalledTimes(3);
  });
});
