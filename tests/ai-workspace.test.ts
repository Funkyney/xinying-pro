import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService, isSensitiveAiPath } from "../src/main/ai/workspace";
import type { AiDocumentText } from "../src/shared/ai-contracts";

describe("permissioned local workspace", () => {
  let root: string; let project: string; let outside: string; let database: XinyingDatabase; let workspace: AiWorkspaceService; let conversationId: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-workspace-test-")); project = path.join(root, "project"); outside = path.join(root, "outside");
    fs.mkdirSync(project); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(project, "script.txt"), "镜头脚本"); fs.writeFileSync(path.join(project, ".env"), "fixture-sensitive"); fs.writeFileSync(path.join(outside, "other.txt"), "外部资料");
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    conversationId = store.create().conversation.id; workspace = new AiWorkspaceService(store, database);
  });
  afterEach(async () => { vi.restoreAllMocks(); database.close(); await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  const grant = (mode: "read-only" | "workspace-write" | "full-access" = "read-only", cloudAnalysis = false) => workspace.grant(conversationId, { root: project, mode, cloudAnalysis, platformUpload: false });
  it("does not read without a grant; local-only access does not authorize cloud analysis", () => {
    expect(() => workspace.read(conversationId, path.join(project, "script.txt"))).toThrow("先选择");
    grant(); expect(workspace.read(conversationId, "script.txt").text).toBe("镜头脚本");
    expect(() => workspace.read(conversationId, "script.txt", true)).toThrow("云端");
    expect(workspace.audit(conversationId).map(item => item.allowed)).toEqual([false, true, false]);
  });
  it("excludes secrets and refuses parent traversal and symlink escapes", () => {
    grant("read-only", true);
    expect(workspace.list(conversationId).map(item => item.name)).toEqual(["script.txt"]);
    expect(() => workspace.read(conversationId, ".env")).toThrow("凭据");
    expect(() => workspace.read(conversationId, "../outside/other.txt")).toThrow("超出");
    fs.symlinkSync(outside, path.join(project, "linked"), "junction");
    expect(() => workspace.read(conversationId, "linked/other.txt")).toThrow("超出");
  });
  it.skipIf(process.platform !== "win32")("uses the native Windows resolver for each access, not cached path authority", () => {
    grant(); const native = vi.spyOn(fs.realpathSync, "native");
    expect(workspace.read(conversationId, "script.txt").text).toBe("镜头脚本");
    expect(workspace.read(conversationId, "script.txt").text).toBe("镜头脚本");
    expect(native.mock.calls.filter(call => call[0] === path.join(project, "script.txt"))).toHaveLength(2);
  });
  it.skipIf(process.platform !== "win32")("does not fall back to a different resolver after native permission failure", () => {
    grant(); vi.spyOn(fs.realpathSync, "native").mockImplementation(() => { throw Object.assign(Error("native resolver denied"), { code: "EACCES" }); });
    expect(() => workspace.read(conversationId, "script.txt")).toThrow("native resolver denied");
    expect(workspace.audit(conversationId)[0]).toMatchObject({ operation: "read", allowed: false });
  });
  it("keeps canonical identities for Unicode, long paths and retargeted junctions", () => {
    let folder = path.join(project, "中英 Mixed-A"); fs.mkdirSync(folder);
    for (let index = 0; index < 3; index++) { folder = path.join(folder, `${index}-${"nested".repeat(12)}`); fs.mkdirSync(folder); }
    const file = path.join(folder, "参考图.txt"); fs.writeFileSync(file, "original fixture");
    expect(file.length).toBeGreaterThan(260); grant("workspace-write", true);
    expect(workspace.read(conversationId, file)).toMatchObject({ path: fs.realpathSync(file), text: "original fixture" });
    const alias = path.join(project, "alias"); fs.symlinkSync(folder, alias, "junction");
    expect(workspace.read(conversationId, path.join(alias, "参考图.txt")).path).toBe(fs.realpathSync(file));
    fs.unlinkSync(alias); fs.symlinkSync(outside, alias, "junction");
    expect(() => workspace.read(conversationId, path.join(alias, "other.txt"))).toThrow("超出");
    expect(workspace.createText(conversationId, path.join(folder, "新提示词.txt"), "new fixture").path).toBe(path.join(fs.realpathSync(folder), "新提示词.txt"));
    expect(fs.readFileSync(file, "utf8")).toBe("original fixture");
  });
  it("checks sensitive canonical targets even under a full-access grant", () => {
    const secretFolder = path.join(outside, ".ssh"); fs.mkdirSync(secretFolder); fs.writeFileSync(path.join(secretFolder, "note.txt"), "synthetic sensitive fixture");
    fs.symlinkSync(secretFolder, path.join(project, "ordinary"), "junction"); grant("full-access", true);
    expect(() => workspace.read(conversationId, "ordinary/note.txt", true)).toThrow("敏感目录");
    expect(workspace.audit(conversationId)[0]).toMatchObject({ operation: "read", allowed: false });
  });
  it("excludes browser stores from listing, searching and direct full-access reads", async () => {
    const browser = path.join(project, "Library", "Safari");
    fs.mkdirSync(browser, { recursive: true });
    fs.writeFileSync(path.join(browser, "synthetic-history.txt"), "synthetic browser fixture");
    fs.writeFileSync(path.join(project, "logins.json"), "synthetic credentials fixture");
    grant("full-access", true);
    expect(workspace.list(conversationId).map(item => item.name)).not.toContain("logins.json");
    expect(workspace.list(conversationId, path.dirname(browser))).toEqual([]);
    expect(() => workspace.read(conversationId, path.join(browser, "synthetic-history.txt"), true)).toThrow("凭据");
    expect(() => workspace.read(conversationId, "logins.json", true)).toThrow("凭据");
    expect((await workspace.searchPage(conversationId, { query: "synthetic-history" }, true)).files).toEqual([]);
    expect(() => workspace.grant(conversationId, { root: browser, mode: "full-access", cloudAnalysis: true, platformUpload: false })).toThrow("浏览器目录");
  });
  it("only creates files under a writable grant, never silently overwrites", () => {
    grant(); expect(() => workspace.createText(conversationId, "prompt.txt", "内容")).toThrow("只读");
    grant("workspace-write", true); expect(workspace.createText(conversationId, "prompt.txt", "提示词", true)).toEqual({ path: path.join(project, "prompt.txt") });
    expect(() => workspace.createText(conversationId, "prompt.txt", "覆盖")).toThrow(); expect(fs.readFileSync(path.join(project, "prompt.txt"), "utf8")).toBe("提示词");
    expect(() => workspace.createText(conversationId, "../outside/unsafe.txt", "越界")).toThrow("超出");
  });
  it("enforces cloud permission before parsing and rechecks revocation before returning document text", async () => {
    const parse = vi.fn<(_: Uint8Array, extension: string) => Promise<AiDocumentText>>();
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    workspace = new AiWorkspaceService(store, database, { parse });
    fs.writeFileSync(path.join(project, "brief.docx"), "fixture-document-bytes");
    grant(); await expect(workspace.readContent(conversationId, "brief.docx", true)).rejects.toThrow("云端"); expect(parse).not.toHaveBeenCalled();
    let finish!: (value: AiDocumentText) => void;
    parse.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    grant("read-only", true); const pending = workspace.readContent(conversationId, "brief.docx", true);
    workspace.revoke(conversationId); finish({ format: "docx", text: "must-not-leak", truncated: false, warnings: [] });
    await expect(pending).rejects.toThrow("先选择");
    expect(workspace.audit(conversationId)[0]).toMatchObject({ operation: "document-parse", allowed: false });
  });
  it("reuses extracted document content only after permission checks and invalidates by content", async () => {
    const parse = vi.fn(async () => ({ format: "docx" as const, text: "缓存的脚本", truncated: false, warnings: [] }));
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    workspace = new AiWorkspaceService(store, database, { parse });
    const file = path.join(project, "brief.docx"); fs.writeFileSync(file, "first document"); grant("read-only", true);
    await workspace.readContent(conversationId, file, true); await workspace.readContent(conversationId, file, true);
    expect(parse).toHaveBeenCalledTimes(1);
    fs.writeFileSync(file, "changed document"); await workspace.readContent(conversationId, file, true); expect(parse).toHaveBeenCalledTimes(2);
    grant(); await expect(workspace.readContent(conversationId, file, true)).rejects.toThrow("云端"); expect(parse).toHaveBeenCalledTimes(2);
    await workspace.readContent(conversationId, file); expect(parse).toHaveBeenCalledTimes(3);
  });
  it("aborts then drains an in-flight parser, retaining the DB for final audit writes", async () => {
    let finish!: () => void; let signal: AbortSignal | undefined;
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    const parse = vi.fn((_bytes: Uint8Array, _extension: string, active?: AbortSignal) => {
      signal = active;
      return new Promise<AiDocumentText>((_resolve, reject) => { finish = () => reject(new Error("parser released after cancellation")); });
    });
    workspace = new AiWorkspaceService(store, database, { parse });
    fs.writeFileSync(path.join(project, "brief.docx"), "fixture"); grant();
    const reading = workspace.readContent(conversationId, "brief.docx");
    const rejected = expect(reading).rejects.toThrow("parser released");
    let drained = false;
    const draining = workspace.drainPending().then(() => { drained = true; });
    expect(signal?.aborted).toBe(true); await Promise.resolve(); expect(drained).toBe(false);
    finish(); await rejected; await draining;
    expect(drained).toBe(true);
    expect(workspace.audit(conversationId)[0]).toMatchObject({ operation: "document-parse", allowed: false });
    await workspace.drainPending();
  });
  it("supports explicit broader access, but not credentials; revocation takes effect immediately", () => {
    grant("full-access", true); expect(workspace.read(conversationId, path.join(outside, "other.txt"), true).text).toBe("外部资料");
    expect(() => workspace.read(conversationId, ".env", true)).toThrow("凭据"); workspace.revoke(conversationId);
    expect(() => workspace.read(conversationId, "script.txt", true)).toThrow("先选择");
  });
  it("searches names without treating queries as commands or patterns", () => {
    grant("read-only", true); expect(workspace.search(conversationId, "script", true).files).toHaveLength(1);
    expect(workspace.search(conversationId, "$(whoami)", true).files).toEqual([]);
  });
  it("pages large directories without hiding later files, and invalidates stale or foreign cursors", () => {
    grant();
    for (let i = 0; i < 510; i++) fs.writeFileSync(path.join(project, `asset-${String(i).padStart(4, "0")}.txt`), "fixture");
    const first = workspace.page(conversationId); expect(first.entries).toHaveLength(250); expect(first.nextCursor).toBeTruthy();
    const second = workspace.page(conversationId, project, false, first.nextCursor!); expect(second.entries).toHaveLength(250);
    const third = workspace.page(conversationId, project, false, second.nextCursor!); expect(third.entries).toHaveLength(11); expect(third.nextCursor).toBeNull();
    expect(new Set([...first.entries, ...second.entries, ...third.entries].map(item => item.path)).size).toBe(511);
    expect(workspace.search(conversationId, "asset-0509").files).toHaveLength(1);
    expect(() => workspace.page(conversationId, project, false, "invalid")).toThrow("游标");
    fs.mkdirSync(path.join(project, "subdir"));
    expect(() => workspace.page(conversationId, path.join(project, "subdir"), false, first.nextCursor!)).toThrow("目录已变化");
    fs.utimesSync(project, new Date(), new Date(Date.now() + 10_000));
    expect(() => workspace.page(conversationId, project, false, first.nextCursor!)).toThrow("目录已变化");
  });
});

describe("cross-platform default sensitive path exclusions", () => {
  it.each([
    "C:\\Users\\fixture\\AppData\\Local\\Google\\Chrome",
    "C:\\Users\\fixture\\AppData\\Roaming\\Mozilla\\Firefox\\Profiles\\synthetic\\prefs.js",
    "C:\\Users\\fixture\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default",
    "C:\\Users\\fixture\\AppData\\Local\\BraveSoftware\\Brave-Browser\\User Data\\Default",
    "C:\\Users\\fixture\\AppData\\Roaming\\Opera Software\\Opera Stable\\Preferences",
    "/Users/fixture/Library/Safari/History.db",
    "/Users/fixture/Library/Cookies/Cookies.binarycookies",
    "/Users/fixture/Library/Containers/com.apple.Safari/Data/Library/Safari",
    "/Users/fixture/Library/Group Containers/group.com.apple.Safari/Bookmarks.plist",
    "/Users/fixture/Library/Group Containers/TEAMID.com.apple.Safari/Library",
    "/Users/fixture/Library/Application Support/Microsoft Edge/Default/Preferences",
    "/Users/fixture/Library/Application Support/Google/Chrome Beta/Default",
    "/Users/fixture/Library/Application Support/Arc/User Data",
    "/home/fixture/.config/google-chrome/Default/Preferences",
    "/home/fixture/.config/chromium/Default",
    "/home/fixture/.config/microsoft-edge-dev/Default",
    "/home/fixture/.mozilla/firefox/synthetic.default/prefs.js",
    "/project/logins.json", "/project/key4.db", "/project/key3.db-journal",
    "/project/cookies.sqlite-wal", "/project/Login Data-shm", "/project/.env/private.txt",
  ])("rejects synthetic browser/credential path %s without reading it", file => {
    expect(isSensitiveAiPath(file)).toBe(true);
    expect(isSensitiveAiPath(file.replace(/\//g, "\\").toUpperCase())).toBe(true);
  });
  it.each([
    "/Users/fixture/Movies/Safari/shot-01.jpg",
    "/Users/fixture/Documents/Chrome/commercial.md",
    "C:\\projects\\Firefox\\reference.png",
    "/home/fixture/.config/my-editor/settings.json",
    "/Users/fixture/Library/Application Support/MyEditor/themes.json",
    "/project/cookies-recipe.md", "/project/keyframe.jpg", "/project/login-storyboard.txt",
  ])("keeps ordinary creative files available: %s", file => {
    expect(isSensitiveAiPath(file)).toBe(false);
  });
});
