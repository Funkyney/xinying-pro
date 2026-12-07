// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { AiDirectorDock } from "../src/renderer/AiDirectorDock";
import { directorDockTabAfterClose } from "../src/renderer/ai-director-dock-tabs";

const ids = ["plan", "files", "media", "notes", "preview:a", "preview:b", "result:a", "result:b", "result-edit:a", "plan-preview:a"];
describe("director dock closes one tab without collapsing its neighbours", () => {
  it.each(ids)("selects a surviving neighbour when closing active %s", closing => {
    const index = ids.indexOf(closing), remaining = ids.filter(id => id !== closing);
    const selected = directorDockTabAfterClose(ids, closing, closing);
    expect(selected).toBe(ids[index + 1] ?? ids[index - 1]); expect(remaining).toContain(selected); expect(ids).toHaveLength(10);
  });
  it.each(ids)("does not switch an unrelated active tab when closing %s", closing => {
    const active = closing === "result:a" ? "plan" : "result:a";
    expect(directorDockTabAfterClose(ids, active, closing)).toBe(active);
    expect(directorDockTabAfterClose(ids, null, closing)).toBeNull();
  });
  it("handles only-tab, empty and stale callbacks without guessing another selection", () => {
    expect(directorDockTabAfterClose(["result:a"], "result:a", "result:a")).toBeNull();
    expect(directorDockTabAfterClose([], null, "result:a")).toBeNull();
    expect(directorDockTabAfterClose(ids, "missing", "missing")).toBe("missing");
  });
  it("keeps the dock, other tabs and unsaved editing contents; only collapse hides it", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div"), root = createRoot(host), collapse = vi.fn(); document.body.append(host);
    function Harness() {
      const [tabs, setTabs] = useState(["plan", "result:a", "result:b", "result-edit:a"]), [active, select] = useState<string | null>("plan");
      return createElement(AiDirectorDock, { tabs: tabs.map(id => ({ id, label: id, content: createElement("input", { "aria-label": `draft:${id}`, defaultValue: id }),
        ...(id === "plan" ? {} : { onClose: () => { setTabs(current => current.filter(value => value !== id)); select(current => directorDockTabAfterClose(tabs, current, id)); } }) })),
      active, onSelect: select, onCollapse: () => { collapse(); select(null); } });
    }
    const tab = (id: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(node => node.textContent === id)!;
    const close = (id: string) => host.querySelector<HTMLButtonElement>(`[aria-label="关闭 ${id}"]`)!;
    const selected = () => host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    try {
      act(() => root.render(createElement(Harness)));
      act(() => tab("result-edit:a").click());
      const draft = host.querySelector<HTMLInputElement>('[aria-label="draft:result-edit:a"]')!; draft.value = "未保存的编辑";
      act(() => tab("result:a").click());
      act(() => close("result:a").click());
      expect(selected()?.textContent).toBe("result:b"); expect(document.activeElement).toBe(selected());
      expect(host.querySelector("aside")?.hidden).toBe(false); expect(tab("result:a")).toBeUndefined();
      expect(host.querySelector<HTMLInputElement>('[aria-label="draft:result-edit:a"]')).toBe(draft); expect(draft.value).toBe("未保存的编辑");
      act(() => close("result-edit:a").click()); expect(selected()?.textContent).toBe("result:b"); expect(tab("plan")).toBeDefined();
      act(() => close("result:b").click()); expect(selected()?.textContent).toBe("plan"); expect(host.querySelector("aside")?.hidden).toBe(false); expect(collapse).not.toHaveBeenCalled();
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="收起右侧工作区"]')!.click());
      expect(host.querySelector("aside")?.hidden).toBe(true); expect(collapse).toHaveBeenCalledTimes(1);
    } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
  });
});
