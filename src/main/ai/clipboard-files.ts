import path from "node:path";
import { fileURLToPath } from "node:url";
import { DOMParser } from "@xmldom/xmldom";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

type FileClipboard = { availableFormats(): string[]; readBuffer(format: string): Buffer };
const LIMIT = 1024 * 1024;
const invalid = () => new Error("剪贴板中的文件列表无效或过大，请重新复制文件，或拖入添加");
const validatePaths = (files: unknown, platform: NodeJS.Platform): string[] => {
  const absolute = platform === "win32" ? path.win32.isAbsolute : path.posix.isAbsolute;
  if (!Array.isArray(files) || files.length > 50 || files.some(value => typeof value !== "string" || !value || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value) || !absolute(value))) throw invalid();
  return files;
};

// Electron's FileNameW format can contain only the FIRST Explorer file. Read
// the standard Windows file-drop collection instead, in a hidden STA helper.
// The program is constant, accepts no user code/paths, and never reads text.
export const WINDOWS_FILE_CLIPBOARD_SCRIPT = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $copiedFiles=@([System.Windows.Forms.Clipboard]::GetFileDropList() | ForEach-Object { [string]$_ }); ConvertTo-Json -InputObject $copiedFiles -Compress";
export async function readClipboardFiles(clipboard: FileClipboard, platform: NodeJS.Platform = process.platform): Promise<string[]> {
  if (platform === "darwin" && clipboard.availableFormats().includes("NSFilenamesPboardType")) {
    const data = clipboard.readBuffer("NSFilenamesPboardType");
    if (data.length > LIMIT) throw invalid();
    if (data.subarray(0, 8).toString() === "bplist00") {
      const xml = await new Promise<Buffer>((resolve, reject) => {
        const child = execFile("/usr/bin/plutil", ["-convert", "xml1", "-o", "-", "-"], { encoding: "buffer", maxBuffer: LIMIT, timeout: 5000, windowsHide: true },
          (error, stdout) => error ? reject(invalid()) : resolve(stdout));
        child.stdin?.end(data);
      });
      return clipboardFilePaths({ availableFormats: () => ["NSFilenamesPboardType"], readBuffer: () => xml }, platform);
    }
  }
  if (platform !== "win32") return clipboardFilePaths(clipboard, platform);
  try {
    const executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const { stdout } = await promisify(execFile)(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-Command", WINDOWS_FILE_CLIPBOARD_SCRIPT],
      { windowsHide: true, timeout: 5000, maxBuffer: LIMIT, encoding: "utf8" });
    return validatePaths(JSON.parse(stdout.replace(/^\uFEFF/, "").trim()), platform);
  } catch { throw new Error("暂时无法读取剪贴板文件，请重新复制后粘贴，或拖入添加；未移动或删除原文件"); }
}

/** Explicit paste only. Read native FILE formats, never clipboard text/HTML,
 * browser storage, remote URLs or commands. Workspace checks still happen in
 * the ordinary attachment service before any source file is read. */
export function clipboardFilePaths(clipboard: FileClipboard, platform: NodeJS.Platform = process.platform): string[] {
  const available = new Set(clipboard.availableFormats());
  const read = (format: string) => {
    const data = clipboard.readBuffer(format);
    if (data.length > LIMIT) throw invalid();
    return data;
  };
  let files: string[] = [];
  if (platform === "win32") {
    if (available.has("CF_HDROP")) {
      const data = read("CF_HDROP");
      if (data.length < 22) throw invalid();
      const offset = data.readUInt32LE(0), wide = data.readUInt32LE(16);
      if (offset < 20 || offset >= data.length || wide !== 1 || offset % 2 || (data.length - offset) % 2) throw invalid();
      const list = data.subarray(offset).toString("utf16le");
      if (!list.endsWith("\0\0")) throw invalid();
      files = list.slice(0, -2).split("\0");
    } else if (available.has("FileNameW")) {
      const data = read("FileNameW");
      if (data.length % 2) throw invalid();
      files = data.toString("utf16le").replace(/\0+$/, "").split("\0");
    }
  } else if (platform === "darwin" && available.has("NSFilenamesPboardType")) {
    const text = read("NSFilenamesPboardType").toString("utf8");
    // Standard Apple external plist DOCTYPE is inert here; internal subsets
    // and entity definitions are never accepted or expanded.
    if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(text)) throw invalid();
    let failed = false;
    const document = new DOMParser({ errorHandler: { warning: () => { failed = true; }, error: () => { failed = true; }, fatalError: () => { failed = true; } } }).parseFromString(text, "application/xml");
    const root = document.documentElement;
    const elements = (node: typeof root) => Array.from(node.childNodes).filter(value => value.nodeType === 1);
    const children = elements(root), array = children[0];
    if (failed || root.tagName !== "plist" || children.length !== 1 || array?.nodeName !== "array") throw invalid();
    const strings = Array.from(array.childNodes).filter(value => value.nodeType === 1);
    if (strings.some(value => value.nodeName !== "string" || Array.from(value.childNodes).some(child => child.nodeType !== 3 && child.nodeType !== 4))) throw invalid();
    files = strings.map(value => value.textContent ?? "");
  } else {
    const format = ["public.file-url", "text/uri-list", "x-special/gnome-copied-files"].find(value => available.has(value));
    if (format) {
      const lines = read(format).toString("utf8").replace(/\0+$/, "").split(/\r?\n/).filter(value => value && !value.startsWith("#"));
      if (format === "x-special/gnome-copied-files" && ["copy", "cut"].includes(lines[0])) lines.shift();
      files = lines.map(value => {
        const url = new URL(value);
        if (url.protocol !== "file:" || url.hostname && url.hostname !== "localhost" || url.search || url.hash) throw invalid();
        return fileURLToPath(url, { windows: false });
      });
    }
  }
  if (!files.length) return [];
  // A paste always adds references/copies. Never honor a native "cut" flag by
  // moving or deleting the source. Keep original order; attachment add dedupes.
  return validatePaths(files, platform);
}
