import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import type { AiContentSearchPage } from "../src/shared/ai-contracts";

describe("scoped resumable literal content search", () => {
  let temporary: string, root: string, database: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, id: string;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-content-search-test-")); root = path.join(temporary, "project"); fs.mkdirSync(root);
    database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, database);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  });
  afterEach(async () => { vi.restoreAllMocks(); workspace.cancelPending(); await workspace.drainPending(); database.close(); });
  const write = (name: string, content = "不包含搜索词") => fs.writeFileSync(path.join(root, name), content);
  async function finish(query: string, first: AiContentSearchPage) {
    const pages = [first];
    while (pages.at(-1)!.nextCursor) {
      if (pages.length > 100) throw Error("unbounded continuation");
      pages.push(await workspace.searchContentPage(id, { query, cursor: pages.at(-1)!.nextCursor! }));
    }
    return pages;
  }
  it("continues in the middle of a script without losing lines or restarting the directory", async () => {
    write("script.md", Array.from({ length: 230 }, (_, index) => `目标镜头 ${index + 1}`).join("\r\n"));
    const before = store.get(id), readDirectory = vi.spyOn(workspace, "page");
    const pages = await finish("目标", await workspace.searchContentPage(id, { query: "目标" }));
    expect(pages.map(page => page.matches.length)).toEqual([100, 100, 30]);
    expect(pages.flatMap(page => page.matches.map(match => match.line))).toEqual(Array.from({ length: 230 }, (_, index) => index + 1));
    expect(pages.at(-1)).toMatchObject({ totalScannedFiles: 1, totalScannedEntries: 1, nextCursor: null, truncated: false });
    expect(readDirectory).toHaveBeenCalledOnce(); expect(store.get(id)).toEqual(before);
  });
  it("limits scope, matches literally and handles CR/LF/CRLF and long lines", async () => {
    fs.mkdirSync(path.join(root, "selected")); fs.mkdirSync(path.join(root, "other"));
    write("selected/script.txt", "alpha\r目标 [1]\nTARGET\r\n" + "a".repeat(1000) + "目标 [1]" + "b".repeat(1000));
    write("other/script.txt", "目标 [1]");
    const page = await workspace.searchContentPage(id, { query: "目标 [1]", path: "selected" });
    expect(page.matches.map(match => match.line)).toEqual([2, 4]); expect(page.matches.every(match => match.path.includes("selected"))).toBe(true);
    expect(page.matches[1].preview.length).toBeLessThan(330);
    expect((await workspace.searchContentPage(id, { query: "target", path: "selected" })).matches.map(match => match.line)).toEqual([3]);
    expect((await workspace.searchContentPage(id, { query: ".*" })).matches).toEqual([]);
    write("selected/literal.txt", "$(whoami)"); expect((await workspace.searchContentPage(id, { query: "$(whoami)" })).matches).toHaveLength(1);
  });
  it("can continue beyond 5000 metadata entries without a false negative", async () => {
    for (let index = 0; index < 5_101; index++) write(`asset-${String(index).padStart(5, "0")}.png`, "not decoded");
    write("zz-script.txt", "唯一目标");
    const first = await workspace.searchContentPage(id, { query: "唯一目标" });
    expect(first).toMatchObject({ scannedEntries: 5_000, truncated: true }); expect(first.nextCursor).toBeTruthy();
    const pages = await finish("唯一目标", first);
    expect(pages.at(-1)).toMatchObject({ totalScannedEntries: 5_102, totalScannedFiles: 1, totalSkippedFiles: 5_101, truncated: false });
    expect(pages.flatMap(page => page.matches)).toHaveLength(1);
  });
  it("reuses one reader across metadata batches and closes it before returning a text budget continuation", async () => {
    for (let index = 0; index < 1_251; index++) write(`script-${String(index).padStart(4, "0")}.txt`, "original");
    const open = fs.opendirSync.bind(fs); let live = 0, peak = 0, opens = 0, closes = 0;
    vi.spyOn(fs, "opendirSync").mockImplementation(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), close = directory.closeSync.bind(directory); opens++; live++; peak = Math.max(peak, live);
      vi.spyOn(directory, "closeSync").mockImplementation(() => { closes++; live--; return close(); }); return directory;
    }) as typeof fs.opendirSync);
    const first = await workspace.searchContentPage(id, { query: "absent" });
    expect(first).toMatchObject({ scannedFiles: 1_000, truncated: true }); expect(first.nextCursor).toBeTruthy();
    expect(opens).toBe(1); expect(closes).toBe(1); expect(live).toBe(0);
    const pages = await finish("absent", first);
    expect(pages.at(-1)).toMatchObject({ totalScannedEntries: 1_251, totalScannedFiles: 1_251, nextCursor: null, truncated: false });
    expect(opens).toBe(2); expect(closes).toBe(2); expect(live).toBe(0); expect(peak).toBe(1);
  });
  it.each(["abort", "revoke", "replace", "directory-change"])("closes an active content-search reader after %s", async kind => {
    for (let index = 0; index < 300; index++) write(`script-${index}.txt`, "original");
    const open = fs.opendirSync.bind(fs); let live = 0;
    vi.spyOn(fs, "opendirSync").mockImplementation(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), close = directory.closeSync.bind(directory); live++;
      vi.spyOn(directory, "closeSync").mockImplementation(() => { live--; return close(); }); return directory;
    }) as typeof fs.opendirSync);
    const abort = new AbortController(), pending = workspace.searchContentPage(id, { query: "absent" }, false, abort.signal), denied = expect(pending).rejects.toThrow();
    await new Promise<void>(resolve => setImmediate(resolve)); expect(live).toBe(1);
    if (kind === "abort") abort.abort();
    else if (kind === "revoke") workspace.revoke(id);
    else if (kind === "replace") workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    else fs.utimesSync(root, new Date(), new Date(Date.now() + 20_000));
    await denied; expect(live).toBe(0);
  });
  it("continues after line and byte budgets rather than looping from the beginning", async () => {
    write("long.txt", "empty\n".repeat(20_001) + "最后目标");
    const first = await workspace.searchContentPage(id, { query: "最后目标" });
    expect(first.matches).toEqual([]); expect(first.nextCursor).toBeTruthy(); expect(first.scannedLines).toBe(20_000);
    const last = await finish("最后目标", first); expect(last.flatMap(page => page.matches).map(match => match.line)).toEqual([20_002]);
    for (let index = 0; index < 18; index++) write(`bytes-${index}.txt`, "x".repeat(1024 * 1024));
    const bytes = await finish("absent", await workspace.searchContentPage(id, { query: "absent" }));
    expect(bytes.length).toBeGreaterThan(1); expect(bytes.every(page => page.scannedBytes <= 16 * 1024 * 1024)).toBe(true);
    expect(bytes.at(-1)!.totalScannedFiles).toBe(19);
  });
  it("replays only the latest continuation page without consuming another page", async () => {
    write("script.txt", "目标\n".repeat(230)); const first = await workspace.searchContentPage(id, { query: "目标" });
    const second = await workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! });
    expect(await workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! })).toEqual(second);
    const third = await workspace.searchContentPage(id, { query: "目标", cursor: second.nextCursor! }); expect(third.matches).toHaveLength(30);
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! })).rejects.toThrow("游标");
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: second.nextCursor!.replace(/:\d+$/, ":3") })).rejects.toThrow("游标");
  });
  it("invalidates continuation and replay when the partial file changes without directory changes", async () => {
    write("script.txt", "目标\n".repeat(230)); const first = await workspace.searchContentPage(id, { query: "目标" });
    write("script.txt", "不同\n".repeat(230));
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! })).rejects.toThrow("文件已变化");
    const again = await workspace.searchContentPage(id, { query: "不同" });
    await workspace.searchContentPage(id, { query: "不同", cursor: again.nextCursor! }); write("script.txt", "更新\n".repeat(230));
    await expect(workspace.searchContentPage(id, { query: "不同", cursor: again.nextCursor! })).rejects.toThrow("文件已变化");
  });
  it("retains directory identity when its final file is only partially searched", async () => {
    write("script.txt", "目标\n".repeat(230));
    const first = await workspace.searchContentPage(id, { query: "目标" });
    write("new-script.txt", "新增目标");
    fs.utimesSync(root, new Date(), new Date(Date.now() + 2000));
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! })).rejects.toThrow("目录已变化");
  });
  it("binds cursors to conversation, literal query, scope and local/cloud channel", async () => {
    write("script.txt", "目标\n".repeat(130)); fs.mkdirSync(path.join(root, "sub"));
    const first = await workspace.searchContentPage(id, { query: "目标" }), other = store.create().conversation.id;
    workspace.grant(other, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    for (const input of [{ query: "其他", cursor: first.nextCursor! }, { query: "目标", path: "sub", cursor: first.nextCursor! }])
      await expect(workspace.searchContentPage(id, input)).rejects.toThrow("游标");
    await expect(workspace.searchContentPage(other, { query: "目标", cursor: first.nextCursor! })).rejects.toThrow("游标");
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! }, true)).rejects.toThrow("游标");
    expect((await workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! })).matches).toHaveLength(30);
  });
  it("expires checkpoints, bounds idle searches and rejects concurrent advancement", async () => {
    write("script.txt", "目标\n".repeat(250)); const first = await workspace.searchContentPage(id, { query: "目标" });
    const pending = workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! });
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! })).rejects.toThrow("仍在进行"); await pending;
    const old = await workspace.searchContentPage(id, { query: "目标" });
    for (let index = 0; index < 4; index++) await workspace.searchContentPage(id, { query: "目标" });
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: old.nextCursor! })).rejects.toThrow("游标");
    const expiring = await workspace.searchContentPage(id, { query: "目标" }), now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 600_000);
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: expiring.nextCursor! })).rejects.toThrow("游标");
  });
  it("does not search credentials, links, oversized, binary or invalid UTF-8 files", async () => {
    write("visible.txt", "目标"); write(".env", "目标"); write("large.txt", "目标" + "x".repeat(1024 * 1024)); write("movie.mp4", "目标");
    fs.writeFileSync(path.join(root, "binary.txt"), Buffer.from([0, 1, 2])); fs.writeFileSync(path.join(root, "invalid.txt"), Buffer.from([0xff, 0xfe]));
    const outside = path.join(temporary, "outside"); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, "script.txt"), "目标"); fs.symlinkSync(outside, path.join(root, "linked"), "junction");
    const page = await workspace.searchContentPage(id, { query: "目标" }); expect(page.matches.map(match => path.basename(match.path))).toEqual(["visible.txt"]);
    expect(page.totalSkippedFiles).toBe(4); await expect(workspace.searchContentPage(id, { query: "目标", path: outside })).rejects.toThrow("超出");
    workspace.grant(id, { root, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    expect((await workspace.searchContentPage(id, { query: "目标", path: outside })).matches).toHaveLength(1);
    await expect(workspace.searchContentPage(id, { query: "目标", path: outside }, true)).rejects.toThrow("云端");
  });
  it("stops scans and rejects cursors after permission replacement or cancellation", async () => {
    write("script.txt", "empty\n".repeat(20_001)); const controller = new AbortController();
    const stopped = expect(workspace.searchContentPage(id, { query: "目标" }, true, controller.signal)).rejects.toThrow("停止"); controller.abort(); await stopped;
    write("script.txt", "目标\n".repeat(130)); const first = await workspace.searchContentPage(id, { query: "目标" }, true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! }, true)).rejects.toThrow("云端");
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: first.nextCursor! }, true)).rejects.toThrow("游标");
    const local = await workspace.searchContentPage(id, { query: "目标" }); workspace.cancelPending(id);
    await expect(workspace.searchContentPage(id, { query: "目标", cursor: local.nextCursor! })).rejects.toThrow("游标");
  });
  it.each([{ query: "" }, { query: " " }, { query: "x".repeat(121) }, { query: "x", cursor: "bad" }, { query: "x", path: 42 }, { query: "x", limit: 100_000 }])("rejects malformed or expanded input %j", async input => {
    const scan = vi.spyOn(workspace, "page"); await expect(workspace.searchContentPage(id, input as never)).rejects.toThrow(); expect(scan).not.toHaveBeenCalled();
  });
});
