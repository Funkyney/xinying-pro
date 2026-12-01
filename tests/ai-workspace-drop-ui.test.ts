// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiWorkspaceDropTarget } from "../src/renderer/AiWorkspaceDropTarget";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root;
const onPath = vi.fn(), onError = vi.fn(), nativePath = vi.fn();
const folder = () => new File([], "验收资料", { type: "" });
const drag = (type: string, target: Element, files: File[] = [folder()], options: { types?: string[]; relatedTarget?: Node | null; items?: { kind: string }[] } = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { files, types: options.types ?? ["Files"], items: options.items ?? files.map(() => ({ kind: "file" })), dropEffect: "none" };
  Object.defineProperties(event, { dataTransfer: { value: dataTransfer }, relatedTarget: { value: options.relatedTarget ?? null } });
  act(() => target.dispatchEvent(event)); return { event, dataTransfer };
};
const render = (blocked = false, contextKey = "first") => act(() => root.render(createElement(AiWorkspaceDropTarget, { blocked, contextKey, onPath, onError, children: createElement("input", { "aria-label": "现有路径输入" }) })));
const group = () => host.querySelector('[aria-label="拖入本地工作区目录"]')!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.clearAllMocks();
  nativePath.mockReturnValue("C:\\验收资料");
  window.xinying = { ai: { droppedFilePath: nativePath } } as unknown as XinyingApi;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("workspace native-path drop staging", () => {
  it("uses the native bridge once, prevents browser navigation and does not bubble to composer", () => {
    render(); const parentDrop = vi.fn(); document.body.addEventListener("drop", parentDrop); const file = folder();
    const { event } = drag("drop", host.querySelector("input")!, [file]);
    document.body.removeEventListener("drop", parentDrop);
    expect(event.defaultPrevented).toBe(true); expect(parentDrop).not.toHaveBeenCalled();
    expect(nativePath).toHaveBeenCalledExactlyOnceWith(file); expect(onPath).toHaveBeenCalledExactlyOnceWith("C:\\验收资料");
    expect(onError).not.toHaveBeenCalled();
  });
  it("gives immediate drag feedback without flickering between nested children", () => {
    render(); const target = group(), child = host.querySelector("input")!;
    expect(drag("dragover", target).dataTransfer.dropEffect).toBe("copy");
    expect(target.getAttribute("data-dragging")).toBe("true"); expect(host.textContent).toContain("松开以填入路径");
    drag("dragleave", child, [], { relatedTarget: target.querySelector("p") }); expect(target.hasAttribute("data-dragging")).toBe(true);
    drag("dragleave", target, [], { relatedTarget: document.body }); expect(target.hasAttribute("data-dragging")).toBe(false);
    expect(onPath).not.toHaveBeenCalled(); expect(nativePath).not.toHaveBeenCalled();
  });
  it("clears feedback on drop, conversation change and a running operation", () => {
    render(); drag("dragenter", group()); render(false, "second"); expect(group().hasAttribute("data-dragging")).toBe(false);
    drag("dragover", group()); render(true, "second"); expect(group().hasAttribute("data-dragging")).toBe(false);
    // Only dropping is blocked. Do not announce the existing keyboard controls
    // as disabled descendants of an aria-disabled group.
    expect(group().hasAttribute("aria-disabled")).toBe(false);
    expect(host.querySelector<HTMLInputElement>("input")!.disabled).toBe(false);
    expect(drag("dragover", group()).dataTransfer.dropEffect).toBe("none");
    expect(drag("drop", group()).event.defaultPrevented).toBe(true);
    expect(nativePath).not.toHaveBeenCalled(); expect(onPath).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
    render(false, "second"); drag("dragover", group()); drag("drop", group()); expect(group().hasAttribute("data-dragging")).toBe(false);
  });
  it("rejects multiple files before resolving any path", () => {
    render(); drag("drop", group(), [folder(), folder()]);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("每次只拖入一个")); expect(nativePath).not.toHaveBeenCalled(); expect(onPath).not.toHaveBeenCalled();
  });
  it("rejects a partial FileList with multiple native file items", () => {
    render(); drag("drop", group(), [folder()], { items: [{ kind: "file" }, { kind: "file" }] });
    expect(onError).toHaveBeenCalledOnce(); expect(nativePath).not.toHaveBeenCalled(); expect(onPath).not.toHaveBeenCalled();
  });
  it("does not turn links, pasted text or a web-created file into a trusted path", () => {
    render(); expect(drag("dragover", group(), [], { types: ["text/uri-list"] }).dataTransfer.dropEffect).toBe("none");
    drag("drop", group(), [], { types: ["text/uri-list"] }); expect(onError).toHaveBeenCalledWith(expect.stringContaining("网页链接"));
    nativePath.mockReturnValue(""); drag("drop", group()); expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("无法取得本地路径"));
    expect(onPath).not.toHaveBeenCalled();
  });
  it.each(["https://fixture.invalid/folder", "relative/folder", "C:\\bad\0folder", "C:\\" + "a".repeat(2048)])("rejects malformed bridge output without trusting file.path: %s", value => {
    render(); nativePath.mockReturnValue(value); const file = folder(); Object.defineProperty(file, "path", { value: "C:\\untrusted-fallback" });
    drag("drop", group(), [file]); expect(onError).toHaveBeenCalledOnce(); expect(onPath).not.toHaveBeenCalled();
  });
  it("catches native resolution errors without disclosing their contents", () => {
    render(); nativePath.mockImplementation(() => { throw Error("internal-sensitive-fixture"); }); drag("drop", group());
    expect(onError).toHaveBeenCalledWith("无法取得本地路径，请使用“选择文件夹”或粘贴路径。"); expect(onPath).not.toHaveBeenCalled();
  });
  it.each(["/Users/fixture/参考资料", "\\\\fixture\\share\\参考资料"])("stages native paths cross-platform without filesystem inspection: %s", value => {
    render(); nativePath.mockReturnValue(value); drag("drop", group()); expect(onPath).toHaveBeenCalledExactlyOnceWith(value);
  });
});
