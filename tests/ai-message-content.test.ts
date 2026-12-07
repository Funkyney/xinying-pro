// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiMessageContent, aiMessageParts } from "../src/renderer/AiMessageContent";
import type { AiMessage } from "../src/shared/ai-contracts";
let host: HTMLDivElement, root: Root;
const write = vi.fn().mockResolvedValue(undefined);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); write.mockClear(); write.mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const message = (text: string): AiMessage => ({ id: "reply", conversationId: "chat", role: "assistant", text, status: "completed", createdAt: "" });
describe("exact, independent chat copies", () => {
  it("renders Markdown and tables without HTML, remote image requests or unsafe links, and copies the raw answer", async () => {
    const text = "## 镜头\n\n**重点**与`原样参数`\n\n- 一\n- 二\n\n| 参数 | 值 |\n| --- | --- |\n| 比例 | 1:1 |\n\n[官网](https://example.com) [危险](javascript:alert%281%29)\n\n![私密图片](https://example.com/tracker.png)\n\n<script>bad()</script><iframe src='https://example.com'></iframe>";
    await act(async () => root.render(createElement(AiMessageContent, { message: message(text) })));
    expect(host.querySelector("h2")!.textContent).toBe("镜头"); expect(host.querySelector("strong")!.textContent).toBe("重点");
    expect(host.querySelectorAll("li")).toHaveLength(2); expect(host.querySelector("table")).not.toBeNull();
    expect(host.querySelectorAll("a")).toHaveLength(1); expect(host.querySelector("a")!.rel).toContain("noopener");
    expect(host.querySelector("script, iframe, img")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label='复制回复']")!.click());
    expect(write).toHaveBeenLastCalledWith(text);
  });
  it("separates fenced blocks, preserving spaces, newlines and code without executing HTML", () => {
    const parts = aiMessageParts("说明\n```prompt\n  @图1 保持\n\n  原文  \n```\n解释\n~~~js\n<script>bad()</script>\n~~~");
    expect(parts.filter(x => x.kind === "block").map(x => x.text)).toEqual(["  @图1 保持\n\n  原文  ", "<script>bad()</script>"]);
    expect(aiMessageParts("```prompt\n未完成")).toEqual([{ kind: "text", text: "```prompt\n未完成" }]);
  });
  it("copies only a block or the entire answer and gives per-button feedback", async () => {
    const text = "解释\n```prompt\n  精确提示词  \n```\n```js\nconst x = 1;\n```";
    await act(async () => root.render(createElement(AiMessageContent, { message: message(text) })));
    const copy = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`)!;
    await act(async () => copy("复制提示词").click()); expect(write).toHaveBeenLastCalledWith("  精确提示词  ");
    expect(copy("复制提示词").textContent).toBe("已复制"); expect(copy("复制回复").textContent).toBe("复制回复");
    await act(async () => copy("复制内容").click()); expect(write).toHaveBeenLastCalledWith("const x = 1;");
    await act(async () => copy("复制回复").click()); expect(write).toHaveBeenLastCalledWith(text);
  });
  it("shows the exact prompt snapshot saved by that message, not a newer plan or arbitrary response text", async () => {
    const reply = { ...message("已调整镜头"), planDelivery: { planId: "plan", revision: 2, prompt: "  @图1 最新镜头\n" } };
    await act(async () => root.render(createElement(AiMessageContent, { message: reply })));
    expect(host.querySelector("code")!.textContent).toBe(reply.planDelivery.prompt);
    expect(host.textContent).toContain("已同步本地方案 v2");
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label='复制回复']")!.click());
    expect(write).toHaveBeenLastCalledWith(`已调整镜头\n\n${reply.planDelivery.prompt}`);
    expect(host.querySelectorAll(".ai-copy-block")).toHaveLength(1);
  });
  it("never reports failed clipboard writes as success and never copies an incomplete streamed answer", async () => {
    write.mockRejectedValue(Error("denied"));
    await act(async () => root.render(createElement(AiMessageContent, { message: message("原文") })));
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click()); expect(host.textContent).toContain("复制失败");
    await act(async () => root.render(createElement(AiMessageContent, { message: { ...message("原文\n```prompt\n半段"), status: "streaming" } })));
    expect(host.querySelector("button")).toBeNull(); expect(host.querySelector("pre")).toBeNull();
  });
});
