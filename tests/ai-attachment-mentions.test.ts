// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiAttachment } from "../src/shared/ai-contracts";
import { AiChatPromptInput } from "../src/renderer/AiChatPromptInput";
import { AiChatAttachments } from "../src/renderer/AiChatAttachments";
import { attachmentMentionQuery, attachmentMentions, filterAttachmentMentions, insertAttachmentMention } from "../src/renderer/ai-attachment-mentions";

const file = (name: string, kind: AiAttachment["kind"]): AiAttachment => ({ id: name, name, kind, path: `C:\\fixture\\${name}`, size: 20, sourceVersion: "v1" });
const attachments = [file("角色.png", "image"), file("动作.mp4", "video"), file("音乐.wav", "audio"), file("场景.jpg", "image"), file("脚本.docx", "document"), file("物料", "directory")];

describe("attachment mention identities", () => {
  it("uses the actual independently numbered draft media labels; documents retain their names", () => {
    expect(attachmentMentions(attachments).map(item => item.label)).toEqual(["@图1", "@视频1", "@音频1", "@图2", "@脚本.docx", "@物料"]);
    expect(attachmentMentions([attachments[3], attachments[1], attachments[0]]).map(item => [item.attachment.id, item.label])).toEqual([["场景.jpg", "@图1"], ["动作.mp4", "@视频1"], ["角色.png", "@图2"]]);
    expect(attachmentMentions(attachments.slice(1)).find(item => item.attachment.kind === "image")?.label).toBe("@图1");
  });
  it.each(["@", "参考@", "使用 @", "\n@", "（@", "＠"])("finds a trigger at the caret in %s", text => {
    expect(attachmentMentionQuery(text, text.length)).toMatchObject({ end: text.length, query: "" });
  });
  it.each(["foo@bar", "a@example.com", "C:\\@file", "https://example.com/@name", "@@", "\\@", "test_@", "@图1 "])("does not complete email, path, repeated or finished references: %s", text => {
    expect(attachmentMentionQuery(text, text.length)).toBeNull();
  });
  it("does not replace selected text, and filters by both labels and filenames", () => {
    expect(attachmentMentionQuery("@图1", 1, 3)).toBeNull();
    for (const query of ["图片1", "角色", "PNG"]) expect(filterAttachmentMentions(attachmentMentions(attachments), query).map(item => item.label)).toEqual(["@图1"]);
    expect(filterAttachmentMentions(attachmentMentions(attachments), "视频").map(item => item.label)).toEqual(["@视频1"]);
  });
  it("inserts at the caret without losing the rest of the prompt or duplicating whitespace", () => {
    expect(insertAttachmentMention("保留 @图 后面的字", { start: 3, end: 5, query: "图" }, "@图2")).toEqual({ text: "保留 @图2 后面的字", caret: 6 });
    expect(insertAttachmentMention("用@尾巴", { start: 1, end: 2, query: "" }, "@音频1")).toEqual({ text: "用@音频1 尾巴", caret: 6 });
  });
});

let host: HTMLDivElement, root: Root;
const onSend = vi.fn(), onChange = vi.fn();
let replaceAttachments: (items: AiAttachment[]) => void;
function Harness({ initial = "", items = attachments }: { initial?: string; items?: AiAttachment[] }) {
  const ref = useRef<HTMLTextAreaElement>(null), [value, setValue] = useState(initial), [current, setCurrent] = useState(items);
  replaceAttachments = setCurrent;
  return createElement("form", { onSubmit: (event: React.FormEvent) => { event.preventDefault(); onSend(); } }, createElement(AiChatPromptInput, {
    inputRef: ref, value, attachments: current, disabled: false, placeholder: "输入 @ 引用", onSend,
    onChange: (text: string) => { setValue(text); onChange(text); },
  }));
}
const input = () => host.querySelector("textarea")!;
const option = () => host.querySelector('[role="option"][aria-selected="true"]');
const menu = () => host.querySelector('[role="listbox"]');
const edit = (text: string, caret = text.length) => act(() => {
  const node = input(); node.focus();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(node, text);
  node.setSelectionRange(caret, caret); node.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (key: string, extra: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  act(() => input().dispatchEvent(event)); return event;
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); onSend.mockClear(); onChange.mockClear();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("keyboard material picker", () => {
  it("supports up/down, wrapping and Enter selection without sending, retaining focus and caret", () => {
    act(() => root.render(createElement(Harness))); edit("参考 @");
    expect(option()?.textContent).toBe("@图1角色.png"); expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(press("ArrowDown").defaultPrevented).toBe(true); expect(option()?.textContent).toBe("@视频1动作.mp4");
    press("ArrowUp"); press("ArrowUp"); expect(option()?.textContent).toBe("@物料");
    press("ArrowDown"); expect(option()?.textContent).toBe("@图1角色.png");
    expect(press("Enter").defaultPrevented).toBe(true); expect(input().value).toBe("参考 @图1 ");
    expect(document.activeElement).toBe(input()); expect(input().selectionStart).toBe(input().value.length); expect(menu()).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
  });
  it("filters by name and inserts in the middle, then persists through the parent draft callback", () => {
    act(() => root.render(createElement(Harness))); edit("之前 @场景 之后", 6);
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
    press("Enter"); expect(input().value).toBe("之前 @图2 之后"); expect(input().selectionStart).toBe(6);
    expect(onChange).toHaveBeenLastCalledWith("之前 @图2 之后"); expect(onSend).not.toHaveBeenCalled();
  });
  it("closes on Escape, blur, unmatched text, and with no attachments; Ctrl+Enter remains send outside the menu", () => {
    act(() => root.render(createElement(Harness))); edit("@");
    expect(press("Escape").defaultPrevented).toBe(true); expect(menu()).toBeNull(); expect(input().value).toBe("@");
    expect(press("Enter").defaultPrevented).toBe(false); expect(onSend).not.toHaveBeenCalled();
    edit("@图"); expect(menu()).not.toBeNull(); act(() => input().blur()); expect(menu()).toBeNull();
    edit("@找不到"); expect(menu()).toBeNull();
    act(() => replaceAttachments([])); edit("@"); expect(menu()).toBeNull();
    press("Enter", { ctrlKey: true }); expect(onSend).toHaveBeenCalledOnce();
  });
  it("does not intercept Chinese IME arrows, Enter or the send shortcut", () => {
    act(() => root.render(createElement(Harness))); edit("@");
    expect(press("Enter", { isComposing: true }).defaultPrevented).toBe(false);
    act(() => input().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
    expect(menu()).toBeNull(); expect(press("ArrowDown").defaultPrevented).toBe(false);
    expect(press("Enter", { ctrlKey: true }).defaultPrevented).toBe(false); expect(onSend).not.toHaveBeenCalled();
    act(() => input().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
    expect(menu()).not.toBeNull(); press("Enter"); expect(input().value).toBe("@图1 ");
  });
  it("consumes Ctrl+Enter while choosing to prevent an accidental send", () => {
    act(() => root.render(createElement(Harness))); edit("@"); press("Enter", { ctrlKey: true });
    expect(input().value).toBe("@图1 "); expect(onSend).not.toHaveBeenCalled();
  });
  it("keeps the current ID selected after reordering and updates the referenced number", () => {
    act(() => root.render(createElement(Harness))); edit("@图"); press("ArrowDown"); expect(option()?.textContent).toBe("@图2场景.jpg");
    act(() => replaceAttachments([attachments[3], attachments[0]])); expect(option()?.textContent).toBe("@图1场景.jpg");
    press("Enter"); expect(input().value).toBe("@图1 ");
  });
  it("updates after removal and does not insert the removed item", () => {
    act(() => root.render(createElement(Harness))); edit("@图"); press("ArrowDown");
    act(() => replaceAttachments([attachments[0]])); press("Enter"); expect(input().value).toBe("@图1 ");
  });
  it("supports clicking a filename without submitting the form", () => {
    act(() => root.render(createElement(Harness))); edit("@脚本");
    act(() => host.querySelector<HTMLButtonElement>('[role="option"]')!.click());
    expect(input().value).toBe("@脚本.docx "); expect(document.activeElement).toBe(input()); expect(onSend).not.toHaveBeenCalled();
  });
});

describe("compact attachment shelf", () => {
  it("shows square media hooks with @ labels, filenames for documents, and no permanent explanatory text", async () => {
    const api = { fileInfo: vi.fn(async (_id, path) => ({ path, version: "v1" })), viewImage: vi.fn(async (_id, path) => ({ path, mimeType: "image/png", data: "pixels" })), videoFrame: vi.fn(async (_id, path) => ({ path, mimeType: "image/jpeg", data: "frame" })) };
    vi.stubGlobal("xinying", { ai: api });
    const onRemove = vi.fn(), onPreview = vi.fn();
    await act(async () => root.render(createElement(AiChatAttachments, { compact: true, conversationId: "chat", attachments, onRemove, onPreview })));
    expect(host.querySelectorAll(".ai-attachment-tile")).toHaveLength(4); expect(host.querySelectorAll(".ai-attachment-file")).toHaveLength(2);
    expect([...host.querySelectorAll(".ai-attachment-reference")].map(item => item.textContent)).toEqual(["@图1", "@视频1", "@音频1", "@图2"]);
    expect(host.querySelectorAll(".ai-attachment-thumbnail img")).toHaveLength(3); expect(api.videoFrame).toHaveBeenCalledWith("chat", attachments[1].path, 0);
    expect(host.querySelector(".ai-attachment-file")?.textContent).toBe("脚本.docx");
    expect(host.querySelector(".ai-attachment-scope, .ai-attachment-permission")).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="预览附件 角色.png"]')!.click()); expect(onPreview).toHaveBeenCalledWith(attachments[0]);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="移除附件 角色.png"]')!.click()); expect(onRemove).toHaveBeenCalledWith(attachments[0].id);
  });
  it("does not read a changed source, upload it or silently replace its pixels", async () => {
    const api = { fileInfo: vi.fn(async (_id, path) => ({ path, version: "changed" })), viewImage: vi.fn() };
    vi.stubGlobal("xinying", { ai: api });
    await act(async () => root.render(createElement(AiChatAttachments, { compact: true, conversationId: "chat", attachments: [attachments[0]], onPreview: vi.fn() })));
    expect(api.viewImage).not.toHaveBeenCalled(); expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector(".ai-attachment-thumbnail-error")?.getAttribute("aria-label")).toContain("原附件已变化");
  });
  it("hides cached pixels immediately after permission changes and does not grant access", async () => {
    let allowed = true;
    const api = { fileInfo: vi.fn(async (_id, path) => { if (!allowed) throw Error("目录权限已撤销"); return { path, version: "v1" }; }), viewImage: vi.fn(async (_id, path) => ({ path, mimeType: "image/png", data: "pixels" })) };
    vi.stubGlobal("xinying", { ai: api });
    const render = (previewScope: string) => root.render(createElement(AiChatAttachments, { compact: true, conversationId: "chat", previewScope, attachments: [attachments[0]], onPreview: vi.fn() }));
    await act(async () => render("allowed")); expect(host.querySelector("img")).not.toBeNull();
    allowed = false; await act(async () => render("revoked"));
    expect(host.querySelector("img")).toBeNull(); expect(api.viewImage).toHaveBeenCalledOnce();
    expect(host.querySelector(".ai-attachment-thumbnail-error")?.getAttribute("aria-label")).toContain("目录权限已撤销");
  });
  it("does not show decoded pixels if the source changed while decoding", async () => {
    let version = "v1";
    const api = { fileInfo: vi.fn(async (_id, path) => ({ path, version })), viewImage: vi.fn(async (_id, path) => { version = "v2"; return { path, mimeType: "image/png", data: "stale" }; }) };
    vi.stubGlobal("xinying", { ai: api });
    await act(async () => root.render(createElement(AiChatAttachments, { compact: true, conversationId: "chat", attachments: [attachments[0]], onPreview: vi.fn() })));
    expect(host.querySelector("img")).toBeNull(); expect(api.viewImage).toHaveBeenCalledOnce();
    expect(host.querySelector(".ai-attachment-thumbnail-error")?.getAttribute("aria-label")).toContain("原附件已变化");
  });
});
