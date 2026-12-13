// @vitest-environment jsdom

import { act, createElement as h, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useAui } from "@assistant-ui/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiAssistantMessages, AiAssistantThread, AiAssistantViewport, directorAssistantMessage, renderAiAssistantInput } from "../src/renderer/AiAssistantThread";
import { AiChatPromptInput } from "../src/renderer/AiChatPromptInput";
import type { AiAttachment, AiMessage } from "../src/shared/ai-contracts";

const message = (id: string, status: AiMessage["status"] = "completed", role: AiMessage["role"] = "assistant", text = id): AiMessage => ({
  id, conversationId: "first", role, text, status, createdAt: "2026-12-13T08:00:00.000Z",
});
const attachments: AiAttachment[] = [
  { id: "image", name: "人物参考.png", path: "C:\\fixtures\\人物参考.png", kind: "image", size: 100, sourceVersion: "a".repeat(64) },
  { id: "video", name: "动作参考.mp4", path: "C:\\fixtures\\动作参考.mp4", kind: "video", size: 100, sourceVersion: "b".repeat(64) },
];
let host: HTMLDivElement, root: Root;
let client: ReturnType<typeof useAui>;
let send: ReturnType<typeof vi.fn>, submit: ReturnType<typeof vi.fn>, paste: ReturnType<typeof vi.fn>, drop: ReturnType<typeof vi.fn>;
let viewport: HTMLDivElement | null;
const settle = async () => { await act(async () => { await Promise.resolve(); }); };
const input = () => host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!;
const rows = () => [...host.querySelectorAll<HTMLElement>("article[data-message-id]")];
const key = (value: string, options: KeyboardEventInit = {}) => act(() => {
  input().dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options }));
});
const edit = (value: string) => act(() => {
  const element = input();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, value);
  element.setSelectionRange(value.length, value.length);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});
function RuntimeProbe() { client = useAui(); return null; }
function ControlledDirector({ messages, conversationId = "first", running = false, disabled = false, onRendered }: {
  messages: AiMessage[]; conversationId?: string; running?: boolean; disabled?: boolean; onRendered?(): void;
}) {
  const [draft, setDraft] = useState("原始草稿");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  return h(AiAssistantThread, { key: conversationId, messages, isRunning: running, disabled, children:
    h("section", { className: "ai-chat", "aria-label": "导演对话" },
      h(RuntimeProbe),
      h(AiAssistantViewport, { className: "ai-transcript", ref: (element: HTMLDivElement | null) => { viewport = element; }, role: "log", "aria-label": "对话内容", "aria-live": "polite" },
        h(AiAssistantMessages, { onRendered, children: original => h("article", { "data-message-id": original.id, tabIndex: -1 },
          h("span", { className: "original-status" }, original.status),
          h("pre", { className: "original-content" }, original.text),
          // Real Director uses its own Markdown/plan/result children here. The
          // adapter must preserve this host-owned subtree, not default Parts.
          h("button", { type: "button", onClick: () => send(original.id) }, `原操作 ${original.id}`),
        ) }),
      ),
      h("form", { onSubmit: event => { event.preventDefault(); submit(); }, onPaste: paste, onDrop: drop },
        h(AiChatPromptInput, { key: conversationId, inputRef, value: draft, attachments, disabled,
          placeholder: "原提示", onChange: setDraft, onSend: () => send(draft), renderInput: renderAiAssistantInput }),
        h("button", { type: "submit" }, "原生发送"),
      ),
    ),
  });
}
const render = async (props: Parameters<typeof ControlledDirector>[0]) => {
  await act(async () => root.render(h(ControlledDirector, props))); await settle();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  send = vi.fn(); submit = vi.fn(); paste = vi.fn(); drop = vi.fn(); viewport = null;
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("controlled assistant-ui projection", () => {
  it.each([
    ["streaming", { type: "running" }],
    ["completed", { type: "complete", reason: "stop" }],
    ["failed", { type: "incomplete", reason: "error" }],
    ["interrupted", { type: "incomplete", reason: "cancelled" }],
  ] as const)("projects %s status without altering original IDs or text", (status, expected) => {
    const original = message("stable-id", status, "assistant", "  原文\n```tsx\nconst x = '<原文>';\n```\n");
    const converted = directorAssistantMessage(original);
    expect(converted).toEqual({ id: original.id, role: "assistant", content: original.text, status: expected, createdAt: new Date(original.createdAt) });
    expect(original.status).toBe(status);
  });

  it("never puts assistant status on a user, and tolerates legacy invalid dates", () => {
    const converted = directorAssistantMessage({ ...message("user", "completed", "user"), createdAt: "" });
    expect(converted).toEqual({ id: "user", role: "user", content: "user" });
    expect(converted).not.toHaveProperty("status"); expect(converted).not.toHaveProperty("createdAt");
  });

  it("uses real Thread/Message primitives while retaining host rows and native actions", async () => {
    await render({ messages: [message("user", "completed", "user"), message("answer")] });
    expect(host.querySelectorAll("[data-aui-thread-root]")).toHaveLength(1);
    expect(rows().map(row => row.dataset.messageId)).toEqual(["user", "answer"]);
    expect(host.querySelectorAll("section.ai-chat")).toHaveLength(1);
    expect(host.querySelector(".ai-transcript")).toBe(viewport);
    expect(viewport?.getAttribute("role")).toBe("log");
    expect(client.thread.getState().messages.map(item => item.id)).toEqual(["user", "answer"]);
    act(() => rows()[1].querySelector<HTMLButtonElement>("button")!.click());
    expect(send).toHaveBeenCalledExactlyOnceWith("answer");
  });

  it("updates streaming content and prepends history without replacing retained DOM or an input selection", async () => {
    const first = message("answer", "streaming", "assistant", "第一段");
    await render({ messages: [first], running: true });
    const row = rows()[0], textarea = input(), transcript = viewport!;
    act(() => { textarea.focus(); textarea.setSelectionRange(1, 3); });
    transcript.scrollTop = 73;
    await render({ messages: [message("older", "completed", "user"), { ...first, text: "第一段\n第二段" }], running: true });
    expect(rows()[1]).toBe(row); expect(row.querySelector("pre")!.textContent).toBe("第一段\n第二段");
    expect(input()).toBe(textarea); expect(document.activeElement).toBe(textarea);
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 3]);
    expect(viewport).toBe(transcript); expect(transcript.scrollTop).toBe(73);
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();
    document.documentElement.dataset.theme = "dark";
    window.dispatchEvent(new Event("resize"));
    await render({ messages: [{ ...first, text: "最终回复", status: "completed" }], running: false });
    expect(rows()[0]).toBe(row); expect(input()).toBe(textarea); expect(document.activeElement).toBe(textarea);
    expect(row.querySelector(".original-status")!.textContent).toBe("completed");
    delete document.documentElement.dataset.theme;
  });

  it("does not invent an assistant row before the first server chunk", async () => {
    await render({ messages: [message("real-user", "completed", "user")], running: true });
    // The real runtime supplies its optimistic placeholder, but only canonical
    // host IDs may become actual rows in the product.
    expect(client.thread.getState().messages.length).toBeGreaterThanOrEqual(1);
    expect(rows().map(row => row.dataset.messageId)).toEqual(["real-user"]);
    expect(host.textContent).not.toContain("未收到回复");
  });

  it("shows exactly the requested history window and isolates each real conversation", async () => {
    await render({ messages: [message("latest"), message("live")] });
    await render({ messages: [message("old")] });
    expect(rows().map(row => row.dataset.messageId)).toEqual(["old"]);
    await render({ messages: [message("second-only")], conversationId: "second" });
    expect(rows().map(row => row.dataset.messageId)).toEqual(["second-only"]);
    expect(client.thread.getState().messages.map(item => item.id)).toEqual(["second-only"]);
    await render({ messages: [message("latest")], conversationId: "first" });
    expect(rows().map(row => row.dataset.messageId)).toEqual(["latest"]);
    expect(host.textContent).not.toContain("second-only");
  });

  it("commits the complete real message set before the host restores geometry", async () => {
    const committed: string[][] = [];
    const onRendered = () => { committed.push(rows().map(row => row.dataset.messageId!)); };
    await render({ messages: [message("latest")], onRendered }); committed.length = 0;
    await render({ messages: [message("old"), message("latest")], onRendered });
    expect(committed.length).toBeGreaterThan(0);
    expect(committed.every(ids => JSON.stringify(ids) === '["old","latest"]')).toBe(true);
  });

  it("retains 160 message rows and byte-exact long prompt/code contents", async () => {
    const long = "# 提示词\n" + "场景、人物与动作；\n".repeat(300) + "```js\nconst exact = '<&>'\n```\n";
    await render({ messages: Array.from({ length: 160 }, (_, index) => message(`row-${index}`, "completed", index % 2 ? "assistant" : "user", index === 159 ? long : `消息 ${index}`)) });
    expect(rows()).toHaveLength(160); expect(rows()[159].querySelector("pre")!.textContent).toBe(long);
    expect(send).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
  });
});

describe("real assistant-ui Input keeps the existing Director interaction contract", () => {
  it("keeps one controlled textarea, and only original Ctrl/Cmd+Enter sends exactly once", async () => {
    await render({ messages: [] }); const textarea = input();
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit");
    expect(host.querySelectorAll("textarea")).toHaveLength(1);
    expect(textarea.getAttribute("rows")).toBe("2"); expect(textarea.name).toBe("input");
    edit("长提示词\n下一行");
    key("Enter"); expect(send).not.toHaveBeenCalled(); expect(requestSubmit).not.toHaveBeenCalled();
    key("Enter", { ctrlKey: true }); expect(send).toHaveBeenCalledExactlyOnceWith("长提示词\n下一行");
    expect(requestSubmit).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
    send.mockClear(); key("Enter", { metaKey: true }); expect(send).toHaveBeenCalledOnce();
    act(() => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(submit).toHaveBeenCalledOnce(); expect(send).toHaveBeenCalledOnce(); expect(input()).toBe(textarea);
    expect(client.composer.getState().canSend).toBe(false);
    await act(async () => { client.composer.send(); });
    expect(submit).toHaveBeenCalledOnce(); expect(send).toHaveBeenCalledOnce();
  });

  it("lets @ keyboard selection consume Enter, with the original ARIA and caret semantics", async () => {
    await render({ messages: [] }); act(() => input().focus()); edit("请参考 @");
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector('[role="listbox"]')).not.toBeNull();
    key("ArrowDown"); expect(host.querySelector('[role="option"][aria-selected="true"]')!.textContent).toContain("@视频1");
    key("Enter"); expect(input().value).toBe("请参考 @视频1 ");
    expect(send).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
    expect([input().selectionStart, input().selectionEnd]).toEqual([input().value.length, input().value.length]);
  });

  it("preserves IME composition and Escape without assistant-ui submission/cancel", async () => {
    await render({ messages: [] }); act(() => input().focus()); edit("中文输入");
    act(() => input().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
    key("Enter", { ctrlKey: true }); expect(send).not.toHaveBeenCalled();
    act(() => input().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
    key("Escape"); expect(input().value).toBe("中文输入");
    key("Enter", { ctrlKey: true }); expect(send).toHaveBeenCalledExactlyOnceWith("中文输入");
  });

  it("leaves paste/drop ingestion with the native host form once, and stays typeable while running", async () => {
    await render({ messages: [message("answer", "streaming")], running: true });
    expect(input().disabled).toBe(false); edit("排队的下一轮");
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [new File(["image"], "local.png", { type: "image/png" })] } });
    const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, "dataTransfer", { value: { files: [new File(["video"], "local.mp4", { type: "video/mp4" })] } });
    act(() => { input().dispatchEvent(pasteEvent); input().dispatchEvent(dropEvent); });
    expect(paste).toHaveBeenCalledOnce(); expect(drop).toHaveBeenCalledOnce(); expect(pasteEvent.defaultPrevented).toBe(false);
    expect(client.composer.getState().attachments).toHaveLength(0); expect(input().value).toBe("排队的下一轮");
    expect(send).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
    await render({ messages: [], disabled: true }); expect(input().disabled).toBe(true);
  });
});
