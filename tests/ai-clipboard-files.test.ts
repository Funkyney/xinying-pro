import { describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("node:child_process", () => {
  const execFile = Object.assign(vi.fn(), { [Symbol.for("nodejs.util.promisify.custom")]: native.run });
  return { execFile };
});
import { clipboardFilePaths, readClipboardFiles, WINDOWS_FILE_CLIPBOARD_SCRIPT } from "../src/main/ai/clipboard-files";
const clipboard = (values: Record<string, Buffer | string>) => ({ availableFormats: () => Object.keys(values), readBuffer: vi.fn((key: string) => Buffer.from(values[key] ?? "")) });
const hdrop = (files: string[]) => {
  const header = Buffer.alloc(20); header.writeUInt32LE(20, 0); header.writeUInt32LE(1, 16);
  return Buffer.concat([header, Buffer.from(files.join("\0") + "\0\0", "utf16le")]);
};
describe("native copied-file lists", () => {
  it("retains a complete ordered Windows Unicode file-drop list", () => {
    const files = ["C:\\物料\\人物.png", "N:\\片子\\动作.mp4", "N:\\片子\\文件夹"];
    expect(clipboardFilePaths(clipboard({ CF_HDROP: hdrop(files) }), "win32")).toEqual(files);
  });
  it("decodes legacy FileNameW without reading ordinary clipboard text", () => {
    const c = clipboard({ FileNameW: Buffer.from("C:\\资料\\表格.xlsx\0", "utf16le"), "text/plain": "private-text" });
    expect(clipboardFilePaths(c, "win32")).toEqual(["C:\\资料\\表格.xlsx"]); expect(c.readBuffer.mock.calls).toEqual([["FileNameW"]]);
    const text = clipboard({ "text/plain": "private-text", "text/html": "<p>private</p>" });
    expect(clipboardFilePaths(text, "win32")).toEqual([]); expect(text.readBuffer).not.toHaveBeenCalled();
  });
  it.each([Buffer.alloc(4), hdrop(["relative.png"]), hdrop(Array(51).fill("C:\\file.png")), hdrop(["C:\\unsafe\nname"]), Buffer.concat([hdrop(["C:\\file"]), Buffer.from([1])])])("rejects malformed lists atomically", data => {
    expect(() => clipboardFilePaths(clipboard({ CF_HDROP: data }), "win32")).toThrow();
  });
  it("reads the full Explorer collection in a hidden STA helper instead of losing all but its first file", async () => {
    const files = ["C:\\物料\\one.png", "C:\\物料\\two.png", "C:\\物料\\data.pdf"];
    native.run.mockResolvedValueOnce({ stdout: JSON.stringify(files), stderr: "" });
    expect(await readClipboardFiles(clipboard({}), "win32")).toEqual(files);
    const [executable, args, options] = native.run.mock.calls.at(-1)!;
    expect(executable.replaceAll("\\", "/")).toMatch(/System32\/WindowsPowerShell\/v1.0\/powershell.exe$/);
    expect(args).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-Command", WINDOWS_FILE_CLIPBOARD_SCRIPT]);
    expect(options).toMatchObject({ windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 });
    expect(args.join(" ")).not.toMatch(/one.png|two.png|Remove-Item|Move-Item|Get-Content|GetText|SetText/);
  });
  it("does not expose native errors or accept malformed helper output", async () => {
    for (const value of [null, {}, "C:\\file", ["relative"], Array(51).fill("C:\\file")]) {
      native.run.mockResolvedValueOnce({ stdout: JSON.stringify(value) });
      await expect(readClipboardFiles(clipboard({}), "win32")).rejects.toThrow("暂时无法读取");
    }
    native.run.mockRejectedValueOnce(Error("private native details"));
    await expect(readClipboardFiles(clipboard({}), "win32")).rejects.toThrow("暂时无法读取");
  });
  it("reads Finder file lists and XML escapes without granting permissions or following entities", () => {
    const head = '<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';
    expect(clipboardFilePaths(clipboard({ NSFilenamesPboardType: head + '<plist version="1.0"><array><string>/Users/test/图 &amp; 音频.png</string><string>/Users/test/project</string></array></plist>' }), "darwin")).toEqual(["/Users/test/图 & 音频.png", "/Users/test/project"]);
    for (const xml of ['<!DOCTYPE plist [<!ENTITY x SYSTEM "file:///private/key">]><plist><array><string>&x;</string></array></plist>', '<plist><dict/></plist>', '<plist><array><string>relative</string></array></plist>']) {
      expect(() => clipboardFilePaths(clipboard({ NSFilenamesPboardType: xml }), "darwin")).toThrow();
    }
  });
  it("accepts only local file URLs, treats cut as references, and never opens remote URLs", () => {
    expect(clipboardFilePaths(clipboard({ "text/uri-list": "# copied\nfile:///tmp/%E5%9B%BE.png\r\nfile:///tmp/folder\n" }), "linux")).toEqual(["/tmp/图.png", "/tmp/folder"]);
    expect(clipboardFilePaths(clipboard({ "x-special/gnome-copied-files": "cut\nfile:///tmp/file.png" }), "linux")).toEqual(["/tmp/file.png"]);
    for (const value of ["https://example.com/image", "file://remote/path", "file:///tmp/image?token=private", "file:///tmp/image#fragment"]) expect(() => clipboardFilePaths(clipboard({ "text/uri-list": value }), "linux")).toThrow();
  });
});
