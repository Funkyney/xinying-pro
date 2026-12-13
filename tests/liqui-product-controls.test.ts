// @vitest-environment jsdom
import { act, createElement as h, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductButton, ProductInput } from "../src/renderer/liqui/ProductControls";

let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const render = (node: ReturnType<typeof h>) => act(() => root.render(h(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } }, node)));

describe("real Liqui controls retain the existing native form contract", () => {
  it("keeps native button refs, omitted submit type and exactly one original submit callback", () => {
    const submit = vi.fn((event: { preventDefault(): void }) => event.preventDefault()), click = vi.fn(), ref = createRef<HTMLButtonElement>();
    render(h("form", { onSubmit: submit }, h(ProductButton, { ref, onClick: click, name: "action", value: "save" }, "保存")));
    const button = host.querySelector("button")!;
    expect(ref.current).toBe(button); expect(button.type).toBe("submit"); expect(button.name).toBe("action"); expect(button.value).toBe("save");
    act(() => button.click()); expect(click).toHaveBeenCalledOnce(); expect(submit).toHaveBeenCalledOnce();
  });
  it("keeps explicit non-submit buttons and disabled fieldset behavior", () => {
    const click = vi.fn(), submit = vi.fn();
    render(h("form", { onSubmit: submit }, h("fieldset", { disabled: true }, h(ProductButton, { type: "button", onClick: click }, "操作"))));
    const button = host.querySelector("button")!; expect(button.matches(":disabled")).toBe(true);
    act(() => button.click()); expect(click).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
  });
  it.each(["search", "password", "number", "text"])("uses actual Liqui glass around one native %s input and retains its ref and constraints", type => {
    const ref = createRef<HTMLInputElement>();
    render(h("label", { htmlFor: "field" }, "原标签", h(ProductInput, { ref, id: "field", type, name: "setting", required: true, readOnly: true, defaultValue: type === "number" ? "12" : "原设置", min: 1, max: 20, step: 1 })));
    const input = host.querySelector("input")!;
    expect(host.querySelectorAll("input")).toHaveLength(1); expect(input.closest(".liqui-glass")).not.toBeNull(); expect(ref.current).toBe(input);
    expect(input.labels?.[0].textContent).toContain("原标签"); expect(input.required).toBe(true); expect(input.readOnly).toBe(true); expect(input.name).toBe("setting");
    expect(input.min).toBe("1"); expect(input.max).toBe("20"); expect(input.step).toBe("1");
  });
  it("delivers the original actual input event and retains controlled edits, focus, selection and draft DOM on re-render", () => {
    const changed = vi.fn();
    function Harness({ theme }: { theme: string }) { const [value, setValue] = useState("原草稿"); return h("div", { "data-theme": theme }, h(ProductInput, { value, onChange: event => { changed(event); setValue(event.currentTarget.value); } })); }
    render(h(Harness, { theme: "light" })); const input = host.querySelector("input")!; input.focus();
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "更新后的草稿"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(changed).toHaveBeenCalledOnce(); expect(changed.mock.calls[0][0].target).toBe(input); expect(input.value).toBe("更新后的草稿");
    input.setSelectionRange(2, 4); render(h(Harness, { theme: "dark" }));
    expect(host.querySelector("input")).toBe(input); expect(document.activeElement).toBe(input); expect(input.selectionStart).toBe(2); expect(input.selectionEnd).toBe(4); expect(input.value).toBe("更新后的草稿");
  });
  it.each(["file", "checkbox", "radio", "hidden", "range", "color"])("does not wrap or substitute the specialized native %s input", type => {
    const ref = createRef<HTMLInputElement>(); render(h(ProductInput, { type, ref, "aria-label": "原控件" }));
    const input = host.querySelector("input")!; expect(input.type).toBe(type); expect(input.parentElement).toBe(host.querySelector("[data-liqui-theme]") ?? host); expect(input.closest(".liqui-glass")).toBeNull(); expect(ref.current).toBe(input);
  });
});
