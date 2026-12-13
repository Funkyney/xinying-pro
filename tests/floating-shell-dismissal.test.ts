// @vitest-environment jsdom
import { act, createElement as h, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { useDismissableDetails } from "../src/renderer/hooks/use-dismissable-details";
import { SuiteSidebar } from "../src/renderer/SuiteSidebar";
import { PlatformProjectsPage } from "../src/renderer/App";
import type { DashboardSnapshot } from "../src/shared/contracts";
import type { PageKey } from "../src/renderer/components/AppNavigation";

vi.mock("../src/renderer/liqui/ProductControls", () => ({
  ProductButton: ({ children, ...props }: any) => h("button", props, children),
  ProductInput: (props: any) => h("input", props),
  ProductGlassBackdrop: () => null,
}));
vi.mock("motion/react", () => ({ useReducedMotion: () => true, motion: { span: "span" } }));

let host: HTMLDivElement, root: Root;
const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");
const key = (target: Element, value: string, shiftKey = false) => target.dispatchEvent(new KeyboardEvent("keydown", { key: value, shiftKey, bubbles: true, cancelable: true }));
const pointer = (target: Element) => target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
const labelButton = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === text)!;
const render = (node: ReturnType<typeof h>) => act(() => root.render(node));
const createProject = vi.fn();
const snapshot = { projects: [], platformCatalog: {
  workspaces: [{ id: "personal", name: "已有空间", kind: "personal", available: true, isCurrent: true, description: "", sortOrder: 0, lastSeenAt: "" }],
  projects: [], currentWorkspaceId: "personal", currentProjectId: "", customerOptions: [], creationTypeOptions: [], syncedAt: "", officialDirectory: true,
} } as unknown as DashboardSnapshot;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline shell regression must not access the network"); }));
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
  createProject.mockReset(); window.xinying = { platformProjects: { create: createProject } } as any;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); document.querySelectorAll("dialog").forEach(node => node.remove()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Tools({ route }: { route: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = useDismissableDetails(ref);
  return h("div", null, h("details", { ref }, h("summary", null, "状态"), h("button", null, "内部动作")),
    h("button", { onClick: () => close() }, route), h("div", { "data-outside": true }));
}

describe("native floating details have bounded dismissal", () => {
  it("closes with Escape and returns focus, but preserves a pointer's outside focus", () => {
    render(h(Tools, { route: "切页" }));
    const details = host.querySelector("details")!, summary = details.querySelector("summary")!, inside = details.querySelector("button")!;
    act(() => summary.click()); inside.focus();
    act(() => key(inside, "Escape")); expect(details.open).toBe(false); expect(document.activeElement).toBe(summary);
    act(() => summary.click()); const outside = labelButton("切页"); outside.focus();
    act(() => pointer(outside)); expect(details.open).toBe(false); expect(document.activeElement).toBe(outside);
    act(() => summary.click()); inside.focus(); act(() => pointer(host.querySelector("[data-outside]")!));
    expect(details.open).toBe(false); expect(document.activeElement).toBe(summary);
  });
  it("does not consume a top native dialog or portalled child popup's Escape/pointer", () => {
    render(h(Tools, { route: "切页" })); const details = host.querySelector("details")!;
    act(() => details.querySelector("summary")!.click());
    const dialog = document.createElement("dialog"); dialog.open = true; dialog.innerHTML = "<button>取消</button>"; document.body.append(dialog);
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { dialog.querySelector("button")!.dispatchEvent(event); pointer(dialog); });
    expect(event.defaultPrevented).toBe(false); expect(details.open).toBe(true); dialog.remove();
    const popup = document.createElement("div"); popup.setAttribute("role", "dialog"); document.body.append(popup);
    act(() => pointer(popup)); expect(details.open).toBe(true); popup.remove();
  });
  it("wires header route closure and preserves the visual capsule while ending drag before it", () => {
    const app = read("src/renderer/App.tsx"), css = read("src/renderer/floating-shell.css");
    expect(app).toContain("useDismissableDetails(headerTools)"); expect(app).toContain('ref={headerTools} className="floating-header-tools"');
    expect(app).toMatch(/const navigate = useCallback\([\s\S]*?closeHeaderTools\(\);[\s\S]*?setPage\(nextPage\)/);
    const drag = /\.floating-window-drag-region\{([^}]+)\}/.exec(css)![1];
    expect(drag).toContain("height:30px"); expect(css).toContain(".floating-target-slot{position:fixed;top:30px");
    expect(read("src/main/main.ts")).toContain('symbolColor: "#718197", height: 36');
    render(h(Tools, { route: "切页" })); const details = host.querySelector("details")!;
    act(() => { details.querySelector("summary")!.click(); labelButton("切页").click(); }); expect(details.open).toBe(false);
  });
  it("dismisses the Studio drawer through Escape, outside pointer, same-page navigation and route changes without recreating its portal", () => {
    const navigate = vi.fn();
    const sidebar = (page: PageKey) => h(SuiteSidebar, { page, theme: "light", busy: false, connectionLabel: "未连接", onNavigate: navigate, onSelectTarget: vi.fn(), onToggleTheme: vi.fn() }, h("textarea", { defaultValue: "未发送草稿" }));
    render(sidebar("studio")); const details = host.querySelector<HTMLDetailsElement>(".floating-context-disclosure")!, summary = details.querySelector("summary")!, draft = details.querySelector("textarea")!;
    draft.value = "保留修改";
    act(() => summary.click()); draft.focus(); act(() => key(draft, "Escape")); expect(details.open).toBe(false); expect(document.activeElement).toBe(summary);
    act(() => summary.click()); act(() => pointer(host.querySelector(".floating-navigation")!)); expect(details.open).toBe(false);
    act(() => summary.click()); act(() => host.querySelector<HTMLButtonElement>('[aria-label="生成工作台"]')!.click()); expect(details.open).toBe(false); expect(navigate).toHaveBeenCalledWith("studio");
    act(() => summary.click()); render(sidebar("settings")); expect(details.open).toBe(false);
    render(sidebar("director")); expect(details.open).toBe(true); expect(details.querySelector("textarea")).toBe(draft); expect(draft.value).toBe("保留修改");
  });
});

describe("project creation uses a native modal boundary without business changes", () => {
  const mount = (run = vi.fn(async (operation: () => Promise<unknown>) => { await operation(); })) => {
    const opened = vi.fn(); render(h(PlatformProjectsPage, { snapshot, run, onOpened: opened }));
    const trigger = labelButton("在当前空间新建项目"); trigger.focus(); act(() => trigger.click());
    return { trigger, dialog: document.querySelector<HTMLDialogElement>(".platform-create-dialog")!, run, opened };
  };
  it("opens without API calls, traps both Tab edges and cancels with Escape back to its trigger", () => {
    const { dialog, trigger, run } = mount(); expect(dialog.open).toBe(true); expect(dialog.getAttribute("aria-modal")).toBe("true");
    const input = dialog.querySelector("input")!, last = [...dialog.querySelectorAll<HTMLButtonElement>("button")].at(-1)!;
    expect(document.activeElement).toBe(input); input.focus(); act(() => key(input, "Tab", true));
    // The disabled confirm is not a keyboard target until a valid name exists.
    expect(document.activeElement).toBe(labelButton("取消"));
    act(() => key(labelButton("取消"), "Tab")); expect(document.activeElement).toBe(input);
    expect(last.disabled).toBe(true); act(() => key(input, "Escape"));
    expect(document.querySelector(".platform-create-dialog")).toBeNull(); expect(document.activeElement).toBe(trigger);
    expect(run).not.toHaveBeenCalled(); expect(createProject).not.toHaveBeenCalled();
  });
  it("cancels on the backdrop, native cancel, and explicit cancel with focus restoration", () => {
    for (const action of ["backdrop", "cancel", "button"]) {
      const { dialog, trigger } = mount();
      act(() => { if (action === "backdrop") dialog.click(); else if (action === "cancel") dialog.dispatchEvent(new Event("cancel", { cancelable: true })); else labelButton("取消").click(); });
      expect(document.querySelector(".platform-create-dialog")).toBeNull(); expect(document.activeElement).toBe(trigger);
    }
    expect(createProject).not.toHaveBeenCalled();
  });
  it("keeps the exact request parameters and prevents duplicate/cancel gestures only while creation is pending", async () => {
    let finish!: (value: unknown) => void; createProject.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { dialog, run, opened } = mount(); const input = dialog.querySelector("input")!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "保留参数"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    const confirm = labelButton("确认创建");
    act(() => { confirm.click(); confirm.click(); }); expect(run).toHaveBeenCalledOnce(); expect(createProject).toHaveBeenCalledOnce();
    expect(createProject.mock.calls[0][0]).toEqual({ workspaceId: "personal", name: "保留参数", customer: "", creationType: "", requestId: expect.any(String) });
    act(() => { key(dialog, "Escape"); dialog.click(); dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(dialog.open).toBe(true); expect(labelButton("取消").disabled).toBe(true);
    await act(async () => { finish({ id: "synthetic-created" }); }); expect(opened).toHaveBeenCalledExactlyOnceWith({ id: "synthetic-created" });
    expect(document.querySelector(".platform-create-dialog")).toBeNull(); expect(fetch).not.toHaveBeenCalled();
  });
});
