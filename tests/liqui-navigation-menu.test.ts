// @vitest-environment jsdom
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalTabBar, type GlobalTabBarProps } from "../src/renderer/components/AppNavigation";
import { ProductButton } from "../src/renderer/liqui/ProductControls";
import { Popover, PopoverTrigger } from "../src/renderer/liqui/ui/popover";
import { readFileSync } from "node:fs";
import postcss from "postcss";

let host: HTMLDivElement, root: Root, props: GlobalTabBarProps;
const menu = () => document.querySelector<HTMLElement>(".product-menu");
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.getAttribute("aria-label") === label || node.textContent === label)!;
const settle = async () => { await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); }); };
function Harness() {
  const [open, setOpen] = useState(false);
  return h(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } },
    h(Popover, { open, onOpenChange: setOpen },
      h(PopoverTrigger, { render: h(ProductButton, { type: "button", "aria-label": "更多功能" }) }, "更多功能"),
      h(GlobalTabBar, { ...props, liquiMenu: true, moreOpen: open, onNavigate: page => { props.onNavigate(page); setOpen(false); } }),
      h("textarea", { "aria-label": "未发送草稿", defaultValue: "保留这份草稿" })));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { page: "studio", moreOpen: false, theme: "light", busy: false, updateState: { status: "idle", currentVersion: "1.0.6" }, onNavigate: vi.fn(), onToggleMore: vi.fn(), onToggleTheme: vi.fn(), onUpdate: vi.fn(), onRefresh: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render() { await act(async () => root.render(h(Harness))); }
async function open(label = "更多功能") { button(label).focus(); await act(async () => button(label).click()); await settle(); }
describe("live navigation uses the real Liqui popover", () => {
  it("does not let legacy menu rules turn Liqui's optical layers into in-flow children", async () => {
    await render(); await open();
    const styles = document.createElement("style");
    const kernel = readFileSync("node_modules/@liqui-design/glass/dist/glass.css", "utf8");
    const legacy = postcss.parse(readFileSync("src/renderer/ios27-shell.css", "utf8"));
    const retained: string[] = [];
    legacy.walkRules(rule => { if (rule.selector.includes("global-nav-popover") && rule.selector.includes("> *")) retained.push(rule.toString()); });
    styles.textContent = kernel + "\n" + retained.join("\n"); document.head.append(styles);
    try {
      const tint = menu()!.querySelector<HTMLElement>(":scope > .liqui-glass__tint")!;
      expect(tint).not.toBeNull(); expect(getComputedStyle(tint).position).toBe("absolute");
      expect(menu()!.matches(".global-nav-popover:not(.liqui-glass)")).toBe(false);
      expect(getComputedStyle(menu()!.querySelector(":scope > .liqui-glass__content")!).position).toBe("relative");
    } finally { styles.remove(); }
  });
  it.each(["更多功能", "更多"])("opens once from %s, portals one real glass menu, and toggles closed without a duplicate legacy toggle", async label => {
    await render(); expect(menu()).toBeNull(); await open(label);
    expect(document.querySelectorAll(".product-menu")).toHaveLength(1); expect(menu()!.classList.contains("liqui-glass")).toBe(true);
    expect(host.contains(menu())).toBe(false); expect(menu()!.getAttribute("role")).toBe("dialog"); expect(button(label).getAttribute("aria-expanded")).toBe("true");
    await act(async () => button(label).click()); await settle(); expect(menu()).toBeNull(); expect(props.onToggleMore).not.toHaveBeenCalled();
  });
  it("preserves all four secondary routes and closes after the original route callback once", async () => {
    await render();
    for (const [label, route] of [["空间与项目", "projects"], ["任务队列", "jobs"], ["扩展", "codex"], ["设置", "settings"]]) {
      await open(); await act(async () => button(label).click()); await settle(); expect(props.onNavigate).toHaveBeenLastCalledWith(route); expect(menu()).toBeNull();
    }
    expect(props.onNavigate).toHaveBeenCalledTimes(4);
  });
  it("preserves theme, update and refresh actions without changing draft or calling route/generation", async () => {
    await render(); const input = host.querySelector("textarea")!; await open();
    await act(async () => { button("夜间模式").click(); button("刷新工作台").click(); document.querySelector<HTMLButtonElement>(".product-menu .update-button")!.click(); });
    expect(props.onToggleTheme).toHaveBeenCalledOnce(); expect(props.onRefresh).toHaveBeenCalledOnce(); expect(props.onUpdate).toHaveBeenCalledOnce(); expect(props.onNavigate).not.toHaveBeenCalled();
    expect(host.querySelector("textarea")).toBe(input); expect(input.value).toBe("保留这份草稿");
  });
  it("dismisses on Escape and restores focus to the actual triggering button", async () => {
    await render(); await open();
    await act(async () => menu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))); await settle();
    expect(menu()).toBeNull(); expect(document.activeElement).toBe(button("更多功能")); expect(props.onNavigate).not.toHaveBeenCalled();
  });
  it("dismisses on an intentional outside click without changing the existing draft", async () => {
    await render(); const input = host.querySelector("textarea")!; await open();
    await act(async () => {
      input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      input.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      input.click();
    }); await settle();
    expect(menu()).toBeNull(); expect(input.value).toBe("保留这份草稿"); expect(props.onNavigate).not.toHaveBeenCalled();
  });
});
