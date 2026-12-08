import type { ClipboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { pasteComposerFiles } from "../src/renderer/ai-composer-paste";
const event = (files: unknown[] = [], text = "") => ({ clipboardData: { files, getData: () => text }, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as ClipboardEvent;
const options = () => ({ disabled: false, filePath: vi.fn((file: File) => file.name), add: vi.fn(), native: vi.fn(), error: vi.fn() });
describe("Agent composer file paste", () => {
  it("keeps native text insertion, selection replacement and undo untouched", () => {
    const e = event([], "保留这段文字"), o = options(); pasteComposerFiles(e, o);
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(o.native).not.toHaveBeenCalled(); expect(o.add).not.toHaveBeenCalled();
  });
  it("adds copied files in order through the same callback as drop, never sending a message", () => {
    const files = [{ name: "C:\\图1.png" }, { name: "C:\\图2.png" }, { name: "C:\\脚本.pdf" }], e = event(files, "fallback text"), o = options();
    pasteComposerFiles(e, o); expect(e.preventDefault).toHaveBeenCalledOnce(); expect(e.stopPropagation).toHaveBeenCalledOnce();
    expect(o.add).toHaveBeenCalledWith(files.map(x => x.name)); expect(o.native).not.toHaveBeenCalled();
  });
  it("uses the native list if Explorer/Finder omits browser File objects or paths", () => {
    for (const files of [[], [{ name: "" }]]) {
      const o = options(), e = event(files); pasteComposerFiles(e, o);
      expect(o.native).toHaveBeenCalledOnce(); expect(o.add).not.toHaveBeenCalled(); expect(e.preventDefault).toHaveBeenCalledOnce();
    }
  });
  it("blocks double paste, busy sends and permission changes without reading native clipboard", () => {
    const o = { ...options(), disabled: true }, e = event([{ name: "C:\\one.png" }]); pasteComposerFiles(e, o);
    expect(e.preventDefault).toHaveBeenCalledOnce(); expect(o.filePath).not.toHaveBeenCalled(); expect(o.native).not.toHaveBeenCalled(); expect(o.add).not.toHaveBeenCalled();
  });
  it("reports invalid File conversion once without partial addition", () => {
    const o = options(); o.filePath.mockImplementation(() => { throw Error("invalid"); }); pasteComposerFiles(event([{}]), o);
    expect(o.error).toHaveBeenCalledOnce(); expect(o.add).not.toHaveBeenCalled(); expect(o.native).not.toHaveBeenCalled();
  });
});
