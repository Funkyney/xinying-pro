// @vitest-environment jsdom
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FloatingStudioDock, FloatingStudioDockPanel } from "../src/renderer/FloatingStudioDock";
import { ConversationHistory } from "../src/renderer/components/ConversationHistory";
import type { ConversationHistoryEntry, ConversationHistoryPage, XinyingApi } from "../src/shared/contracts";
import { historySourceKey } from "../src/shared/conversation-history";

let host: HTMLDivElement, root: Root;
const rows = (ids = ["new", "older", "first"]): ConversationHistoryEntry[] => ids.map(id => ({ eventId: id, prompt: `真实记录 ${id}`, status: "completed", createdAt: "", mediaKind: "image", previewUrl: `https://example.test/${id}.png`, outputUrl: `https://example.test/${id}.png`,
  settings: { modelName: "Seedance 2.5 全能参考", duration: 12, aspectRatio: "16:9" }, source: { remoteProjectId: "official-project", sessionId: "session", eventId: id, prompt: `真实记录 ${id}`, materials: [] }, editUnavailableReason: "" }));
const page = (entries = rows()): ConversationHistoryPage => ({ sessionId: "session", entries, hasMore: false, beforeEventId: null });
const render = (node: ReturnType<typeof h>) => act(() => root.render(h(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } }, node)));
const settle = () => act(async () => { await Promise.resolve(); });
const clickText = (text: string) => act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === text)!.click());
function Editors() {
  const [text, setText] = useState("尚未提交的提示词");
  return h(FloatingStudioDock, null,
    h(FloatingStudioDockPanel, { value: "prompt", children: h("textarea", { "aria-label": "原提示词", value: text, onChange: event => setText(event.currentTarget.value) }) }),
    h(FloatingStudioDockPanel, { value: "materials", children: h("input", { "aria-label": "原素材编辑", defaultValue: "素材快照" }) }),
    h(FloatingStudioDockPanel, { value: "parameters", children: h("input", { "aria-label": "原参数编辑", defaultValue: "16:9" }) }),
  );
}
beforeEach(() => {
  localStorage.clear(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps the one original editor DOM and edited draft across the real Liqui tabs", () => {
  render(h(Editors)); const prompt = host.querySelector<HTMLTextAreaElement>("textarea")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(prompt,"改过的原始草稿");prompt.dispatchEvent(new Event("input",{bubbles:true})); });
  clickText("参考素材"); expect(prompt.closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(true);
  const material = host.querySelector<HTMLInputElement>('[aria-label="原素材编辑"]')!; material.value = "重排后的参考";
  clickText("生成参数"); clickText("提示词");
  expect(host.querySelector("textarea")).toBe(prompt);expect(prompt.value).toBe("改过的原始草稿");
  clickText("参考素材");expect(host.querySelector('[aria-label="原素材编辑"]')).toBe(material);expect(material.value).toBe("重排后的参考");
  expect(host.querySelectorAll("textarea")).toHaveLength(1);expect(host.querySelectorAll('[role="tabpanel"]')).toHaveLength(3);
});
it("does not put any new submission action inside the presentation tabs", () => {
  const submit = vi.fn((event: Event) => event.preventDefault());render(h("form",{onSubmit:submit},h(Editors)));
  clickText("参考素材");clickText("生成参数");clickText("提示词");expect(submit).not.toHaveBeenCalled();
  for(const tab of host.querySelectorAll<HTMLButtonElement>('[role="tab"]'))expect(tab.type).toBe("button");
});
it("keeps original lazy history loading and gives a useful closed stage", async () => {
  const history = vi.fn().mockResolvedValue(page()), localHistory = vi.fn().mockResolvedValue(page([])), edit = vi.fn();
  window.xinying={platformProjects:{history,localHistory}} as unknown as XinyingApi;
  render(h(ConversationHistory,{projectId:"local",sessionId:"session",presentation:"stage",onEdit:edit}));await settle();
  expect(host.querySelector(".floating-history-closed")).not.toBeNull();expect(history).not.toHaveBeenCalled();expect(localHistory).not.toHaveBeenCalled();
  await act(async()=>clickText("查看当前会话结果"));await settle();
  expect(history).toHaveBeenCalledExactlyOnceWith("local","session",undefined);expect(localHistory).toHaveBeenCalledOnce();
  expect(host.querySelectorAll("article")).toHaveLength(3);expect(host.querySelector(".floating-history-main")?.textContent).toContain("真实记录 new");expect(edit).not.toHaveBeenCalled();
});
it("promotes a real record without duplicate covers, API reads, or re-edit side effects", async () => {
  localStorage.setItem("xinying:studio-disclosure:v1:history","open");
  const entries=rows(), history=vi.fn().mockResolvedValue(page(entries)), localHistory=vi.fn().mockResolvedValue(page([])), edit=vi.fn();
  window.xinying={platformProjects:{history,localHistory}} as unknown as XinyingApi;
  render(h(ConversationHistory,{projectId:"local",sessionId:"session",presentation:"stage",onEdit:edit}));await settle();
  const other=host.querySelectorAll<HTMLElement>(".floating-history-filmstrip article")[1];
  act(()=>other.querySelector<HTMLButtonElement>(".floating-history-promote")!.click());
  expect(host.querySelector(".floating-history-main")?.textContent).toContain("真实记录 first");
  expect(host.querySelectorAll(".conversation-history-cover")).toHaveLength(3);expect(host.querySelectorAll('[data-stage-active="true"]')).toHaveLength(1);
  expect(history).toHaveBeenCalledOnce();expect(localHistory).toHaveBeenCalledOnce();expect(edit).not.toHaveBeenCalled();
  clickText("重新编辑");expect(edit).toHaveBeenCalledExactlyOnceWith(entries[2]);
});
it("falls back to the first refreshed real record if the chosen stage no longer exists", async () => {
  localStorage.setItem("xinying:studio-disclosure:v1:history","open");
  const entries=rows(), history=vi.fn().mockResolvedValue(page(entries)), localHistory=vi.fn().mockResolvedValue(page([]));
  window.xinying={platformProjects:{history,localHistory}} as unknown as XinyingApi;
  render(h(ConversationHistory,{projectId:"local",sessionId:"session",presentation:"stage",selectedEventId:historySourceKey(entries[1].source),onEdit:vi.fn()}));await settle();
  expect(host.querySelector(".floating-history-main")?.textContent).toContain("真实记录 older");
  act(()=>host.querySelectorAll<HTMLButtonElement>(".floating-history-promote")[2].click());
  history.mockResolvedValue(page(rows(["refreshed"])));await act(async()=>clickText("刷新记录"));await settle();
  expect(host.querySelectorAll("article")).toHaveLength(1);expect(host.querySelector(".floating-history-main")?.textContent).toContain("真实记录 refreshed");
});
it("clicking another version promotes the same real entry without re-fetching or opening a viewer", async () => {
  localStorage.setItem("xinying:studio-disclosure:v1:history","open");
  const history=vi.fn().mockResolvedValue(page()), localHistory=vi.fn().mockResolvedValue(page([])), edit=vi.fn();
  window.xinying={platformProjects:{history,localHistory}} as unknown as XinyingApi;
  render(h(ConversationHistory,{projectId:"local",sessionId:"session",presentation:"stage",onEdit:edit}));await settle();
  const other=host.querySelectorAll<HTMLElement>(".floating-history-filmstrip article")[0];
  act(()=>other.querySelector<HTMLButtonElement>(".conversation-history-cover")!.click());
  expect(host.querySelector(".floating-history-main")?.textContent).toContain("真实记录 older");
  expect(host.querySelectorAll(".conversation-history-cover")).toHaveLength(3);
  expect(host.querySelector("dialog")).toBeNull();
  expect(history).toHaveBeenCalledOnce();expect(localHistory).toHaveBeenCalledOnce();expect(edit).not.toHaveBeenCalled();
});
