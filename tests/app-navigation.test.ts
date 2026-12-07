// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalTabBar, navigation, type GlobalTabBarProps } from "../src/renderer/components/AppNavigation";

let host: HTMLDivElement;
let root: Root;
let props: GlobalTabBarProps;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  props = {
    page: "studio", compact: false, moreOpen: false, theme: "light", busy: false,
    updateState: { status: "idle", currentVersion: "1.0.0" },
    onNavigate: vi.fn(), onExpand: vi.fn(), onToggleMore: vi.fn(), onToggleTheme: vi.fn(), onUpdate: vi.fn(), onRefresh: vi.fn(),
  };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(overrides: Partial<GlobalTabBarProps> = {}) {
  props = { ...props, ...overrides };
  act(() => root.render(createElement(GlobalTabBar, props)));
}

function button(label: string) {
  const element = [...host.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.getAttribute("aria-label") === label || item.textContent === label);
  if (!element) throw new Error(`Missing navigation: ${label}`);
  return element;
}

describe("AI director floating navigation", () => {
  it("adds one circular director entry without dropping any of the five existing entries", () => {
    render();
    expect([...host.querySelectorAll("nav button")].map((node) => node.getAttribute("aria-label"))).toEqual(["总览", "生成工作台", "虚拟人像", "AI 导演", "结果库", "更多"]);
    expect(host.querySelectorAll(".global-director-button")).toHaveLength(1);
    expect(host.querySelectorAll(".global-tab-group-left button")).toHaveLength(3);
    expect(host.querySelectorAll(".global-tab-group-right button")).toHaveLength(2);
    expect(button("AI 导演").type).toBe("button");
    act(() => button("AI 导演").click());
    expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("director");
    expect(props.onToggleMore).not.toHaveBeenCalled();
  });

  it("highlights only the director on the director page instead of incorrectly marking More", () => {
    render({ page: "director" });
    expect(button("AI 导演").getAttribute("aria-current")).toBe("page");
    expect(button("更多").classList.contains("active")).toBe(false);
    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(host.querySelector(".global-tab-lens")).toBeNull();
  });

  it.each(["dashboard", "studio", "portraits", "results"] as const)("preserves direct navigation to %s", (page) => {
    render({ page });
    const label = navigation.find((item) => item.key === page)!.label;
    act(() => button(label).click());
    expect(props.onNavigate).toHaveBeenCalledWith(page);
    expect(button(label).getAttribute("aria-current")).toBe("page");
    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it("moves the director out of More and preserves every other secondary route and utility", () => {
    render({ moreOpen: true, page: "settings" });
    const links = [...host.querySelectorAll<HTMLButtonElement>(".global-nav-popover-links button")];
    expect(links.map((node) => node.textContent)).toEqual(["空间与项目", "任务队列", "Codex扩展", "设置", "原网页模式"]);
    for (const link of links) act(() => link.click());
    expect(props.onNavigate).toHaveBeenCalledTimes(5);
    act(() => button("夜间模式").click());
    expect(props.onToggleTheme).toHaveBeenCalledOnce();
    act(() => button("刷新工作台").click());
    expect(props.onRefresh).toHaveBeenCalledOnce();
    act(() => button("更多").click());
    expect(props.onToggleMore).toHaveBeenCalledOnce();
    expect(host.querySelectorAll('.global-director-button')).toHaveLength(1);
    render({ theme: "dark" });
    expect(button("日间模式")).toBeTruthy();
    expect(host.querySelectorAll(".global-director-material-light, .global-director-material-dark")).toHaveLength(2);
  });

  it.each(navigation.map((item) => item.key))("keeps a one-click AI entry and an expand control when collapsed on %s", (page) => {
    render({ page, compact: true });
    expect(host.querySelectorAll("nav button")).toHaveLength(3);
    expect(button("AI 导演").disabled).toBe(false);
    act(() => button("AI 导演").click());
    expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("director");
    act(() => button("更多").click());
    expect(props.onExpand).toHaveBeenCalledOnce();
    expect(props.onToggleMore).not.toHaveBeenCalled();
    if (page !== "director") {
      const label = navigation.find((item) => item.key === page)!.label;
      act(() => button(label).click());
      expect(props.onExpand).toHaveBeenCalledTimes(2);
    }
  });
});
