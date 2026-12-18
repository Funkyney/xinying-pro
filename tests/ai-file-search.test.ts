import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import type { AiFileSearchPage } from "../src/shared/ai-contracts";

describe("bounded resumable filename discovery", () => {
  let temporary: string, root: string, outside: string, database: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, id: string;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-file-search-test-"));
    root = path.join(temporary, "project"); outside = path.join(temporary, "outside"); fs.mkdirSync(root); fs.mkdirSync(outside);
    database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, database);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  });
  afterEach(async () => {
    vi.restoreAllMocks(); await workspace.drainPending(); database.close();
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-file-search-test-")) await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const write = (name: string) => fs.writeFileSync(path.join(root, name), "unchanged original");
  const finish = async (query: string, first: AiFileSearchPage) => {
    const pages = [first];
    while (pages.at(-1)!.nextCursor) {
      if (pages.length > 100) throw Error("unbounded search");
      pages.push(await workspace.searchPage(id, { query, cursor: pages.at(-1)!.nextCursor! }));
    }
    return pages;
  };
  describe("with a directory beyond the old entry boundary", () => {
    beforeEach(() => {
      for (let index = 0; index < 5_301; index++) write(`reference-${String(index).padStart(5, "0")}.png`);
    });
    it("can reach matches after the old 5000-entry boundary without restarting earlier directory pages", async () => {
      const pageRead = vi.spyOn(workspace, "page");
      const first = await workspace.searchPage(id, { query: "not-present" });
      expect(first).toMatchObject({ path: root, files: [], truncated: true, scannedEntries: 5_000, totalScannedEntries: 5_000 }); expect(first.nextCursor).toBeTruthy();
      const pages = await finish("not-present", first);
      expect(pages.at(-1)).toMatchObject({ totalScannedEntries: 5_301, nextCursor: null, truncated: false });
      expect(pageRead).toHaveBeenCalledTimes(22); expect(pageRead.mock.calls.filter(call => call[3] === undefined)).toHaveLength(1);
      const all = await finish("reference-", await workspace.searchPage(id, { query: "reference-" }));
      expect(all.every(page => page.files.length <= 100 && page.scannedEntries <= 5_000)).toBe(true);
      expect(new Set(all.flatMap(page => page.files.map(file => file.name))).size).toBe(5_301);
      expect(all.flatMap(page => page.files).some(file => file.name === "reference-05300.png")).toBe(true);
    });
  });
  it("uses an explicit subdirectory and a literal query, leaving original contents and conversation unchanged", async () => {
    fs.mkdirSync(path.join(root, "selected")); fs.mkdirSync(path.join(root, "other"));
    fs.writeFileSync(path.join(root, "selected", "参考 [1].png"), "selected bytes"); fs.writeFileSync(path.join(root, "other", "参考 [1].png"), "other bytes");
    const before = store.get(id), original = fs.readFileSync(path.join(root, "selected", "参考 [1].png"));
    const result = await workspace.searchPage(id, { query: "[1]", path: "selected" });
    expect(result).toMatchObject({ path: path.join(root, "selected"), totalScannedEntries: 1, nextCursor: null, truncated: false });
    expect(result.files.map(file => file.path)).toEqual([path.join(root, "selected", "参考 [1].png")]);
    expect((await workspace.searchPage(id, { query: "$(whoami)", path: "selected" })).files).toEqual([]);
    expect(fs.readFileSync(path.join(root, "selected", "参考 [1].png"))).toEqual(original); expect(store.get(id)).toEqual(before);
  });
  it("reuses the directory reader within one search request without rescanning earlier batch offsets or retaining a handle", async () => {
    for (let index = 0; index < 751; index++) write(`reference-${index}.png`);
    const open = fs.opendirSync.bind(fs); let reads = 0, closes = 0, live = 0, peak = 0;
    const opened = vi.spyOn(fs, "opendirSync").mockImplementation(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), read = directory.readSync.bind(directory), close = directory.closeSync.bind(directory);
      live++; peak = Math.max(peak, live);
      vi.spyOn(directory, "readSync").mockImplementation(() => { reads++; return read(); });
      vi.spyOn(directory, "closeSync").mockImplementation(() => { closes++; live--; return close(); });
      return directory;
    }) as typeof fs.opendirSync);
    const result = await workspace.searchPage(id, { query: "absent" });
    expect(result).toMatchObject({ totalScannedEntries: 751, nextCursor: null, truncated: false });
    expect(opened).toHaveBeenCalledTimes(1); expect(reads).toBe(752); expect(closes).toBe(1); expect(live).toBe(0); expect(peak).toBe(1);
  });
  it.each(["abort", "revoke", "replace", "directory-change"])("closes a yielded search reader after %s without returning stale metadata", async kind => {
    for (let index = 0; index < 300; index++) write(`reference-${index}.png`);
    const open = fs.opendirSync.bind(fs); let live = 0;
    vi.spyOn(fs, "opendirSync").mockImplementation(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), close = directory.closeSync.bind(directory); live++;
      vi.spyOn(directory, "closeSync").mockImplementation(() => { live--; return close(); }); return directory;
    }) as typeof fs.opendirSync);
    const abort = new AbortController(), pending = workspace.searchPage(id, { query: "absent" }, false, abort.signal), denied = expect(pending).rejects.toThrow();
    expect(live).toBe(1);
    if (kind === "abort") abort.abort();
    else if (kind === "revoke") workspace.revoke(id);
    else if (kind === "replace") workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    else fs.utimesSync(root, new Date(), new Date(Date.now() + 20_000));
    await denied; expect(live).toBe(0);
  });
  it("closes between continuation requests and never shares a reader between concurrent searches", async () => {
    for (let index = 0; index < 351; index++) write(`asset-${index}.png`);
    const open = fs.opendirSync.bind(fs); let live = 0, peak = 0, opens = 0, closes = 0;
    vi.spyOn(fs, "opendirSync").mockImplementation(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), close = directory.closeSync.bind(directory); opens++; live++; peak = Math.max(peak, live);
      vi.spyOn(directory, "closeSync").mockImplementation(() => { closes++; live--; return close(); }); return directory;
    }) as typeof fs.opendirSync);
    const first = await workspace.searchPage(id, { query: "asset" }); expect(live).toBe(0);
    const pages = [first];
    while (pages.at(-1)!.nextCursor) {
      pages.push(await workspace.searchPage(id, { query: "asset", cursor: pages.at(-1)!.nextCursor! })); expect(live).toBe(0);
    }
    expect(pages.map(page => page.files.length)).toEqual([100, 100, 100, 51]); expect(opens).toBe(2); expect(closes).toBe(2);
    const one = workspace.searchPage(id, { query: "absent-one" }), two = workspace.searchPage(id, { query: "absent-two" });
    expect(live).toBe(2);
    for (const result of await Promise.all([one, two])) expect(result).toMatchObject({ totalScannedEntries: 351, nextCursor: null, truncated: false });
    expect(live).toBe(0); expect(opens).toBe(4); expect(closes).toBe(4); expect(peak).toBe(2);
  });
  it("does not drop broad directory trees when there are more than 500 siblings", async () => {
    for (let index = 0; index < 511; index++) { const folder = path.join(root, `folder-${index}`); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, "needle.txt"), "fixture"); }
    const pages = await finish("needle", await workspace.searchPage(id, { query: "needle" }));
    expect(new Set(pages.flatMap(page => page.files.map(file => file.path))).size).toBe(511);
    expect(pages.at(-1)).toMatchObject({ totalScannedEntries: 1_022, skippedDirectories: 0, truncated: false, nextCursor: null });
  });
  it("commits synchronous search-checkpoint audits together without holding a transaction over a yield", async () => {
    for (let index = 0; index < 4; index++) { const folder = path.join(root, `folder-${index}`); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, "needle.txt"), "fixture"); }
    const prepare = database.db.prepare.bind(database.db), audits: Array<{ operation: string; inside: boolean }> = [];
    vi.spyOn(database.db, "prepare").mockImplementation(((sql: string) => {
      const statement = prepare(sql);
      if (sql.startsWith("INSERT INTO ai_file_access")) {
        const run = statement.run.bind(statement);
        vi.spyOn(statement, "run").mockImplementation(((...args: any[]) => {
          audits.push({ operation: args[3], inside: database.db.inTransaction }); return run(...args);
        }) as typeof statement.run);
      }
      return statement;
    }) as typeof database.db.prepare);
    const pending = workspace.searchPage(id, { query: "needle" });
    expect(database.db.inTransaction).toBe(false);
    const result = await pending;
    expect(database.db.inTransaction).toBe(false);
    expect(result.files).toHaveLength(4); expect(result.nextCursor).toBeNull();
    expect(audits.filter(row => row.inside && row.operation === "file-search-directory").length).toBeGreaterThan(0);
    const persisted = database.db.prepare("SELECT COUNT(*) AS count FROM ai_file_access WHERE conversation_id = ?").get(id) as { count: number };
    expect(persisted.count).toBe(audits.length);
  });
  it("preserves a denied checkpoint audit when validation aborts, instead of rolling it back", async () => {
    const folder = path.join(root, "selected"); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, "needle.txt"), "unchanged fixture");
    const stat = fs.statSync.bind(fs); let visits = 0;
    vi.spyOn(fs, "statSync").mockImplementation(((candidate: fs.PathLike, ...args: any[]) => {
      if (candidate === folder && ++visits === 3) throw Error("synthetic checkpoint denial");
      return stat(candidate, ...args);
    }) as typeof fs.statSync);
    await expect(workspace.searchPage(id, { query: "needle" })).rejects.toThrow("synthetic checkpoint denial");
    expect(database.db.inTransaction).toBe(false);
    expect(database.db.prepare("SELECT operation, allowed FROM ai_file_access WHERE conversation_id = ? AND allowed = 0").all(id))
      .toContainEqual({ operation: "file-search-directory", allowed: 0 });
    expect(fs.readFileSync(path.join(folder, "needle.txt"), "utf8")).toBe("unchanged fixture");
  });
  it("replays the last continuation page without rescanning or advancing twice", async () => {
    for (let index = 0; index < 230; index++) write(`asset-${index}.txt`);
    const first = await workspace.searchPage(id, { query: "asset" }), spy = vi.spyOn(workspace, "page");
    const second = await workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! });
    expect(await workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! })).toEqual(second); expect(spy).not.toHaveBeenCalled();
    const third = await workspace.searchPage(id, { query: "asset", cursor: second.nextCursor! });
    expect(new Set([...first.files, ...second.files, ...third.files].map(file => file.path)).size).toBe(230);
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! })).rejects.toThrow("游标");
  });
  it("binds continuation to query, scope, conversation and local/cloud channel", async () => {
    for (let index = 0; index < 110; index++) write(`asset-${index}.txt`); fs.mkdirSync(path.join(root, "sub"));
    const first = await workspace.searchPage(id, { query: "asset" });
    const other = store.create().conversation.id; workspace.grant(other, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    for (const input of [{ query: "other", cursor: first.nextCursor! }, { query: "asset", path: "sub", cursor: first.nextCursor! }]) await expect(workspace.searchPage(id, input)).rejects.toThrow("游标");
    await expect(workspace.searchPage(other, { query: "asset", cursor: first.nextCursor! })).rejects.toThrow("游标");
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! }, true)).rejects.toThrow("游标");
    expect((await workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! })).files).toHaveLength(10);
  });
  it("rejects changed directory snapshots instead of returning cached stale matches", async () => {
    for (let index = 0; index < 110; index++) write(`asset-${index}.txt`);
    const first = await workspace.searchPage(id, { query: "asset" });
    fs.utimesSync(root, new Date(), new Date(Date.now() + 10_000));
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! })).rejects.toThrow("目录已变化");
  });
  it("expires idle cursors and bounds retained searches", async () => {
    for (let index = 0; index < 110; index++) write(`asset-${index}.txt`);
    const first = await workspace.searchPage(id, { query: "asset" });
    const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000);
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! })).rejects.toThrow("游标");
    const old = await workspace.searchPage(id, { query: "asset" });
    for (let index = 0; index < 4; index++) await workspace.searchPage(id, { query: "asset" });
    await expect(workspace.searchPage(id, { query: "asset", cursor: old.nextCursor! })).rejects.toThrow("游标");
  });
  it("never lends a continuation across grant revocation or replacement, even with equal paths", async () => {
    for (let index = 0; index < 110; index++) write(`asset-${index}.txt`);
    const first = await workspace.searchPage(id, { query: "asset" }, true);
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! }, true)).rejects.toThrow("云端");
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! }, true)).rejects.toThrow("游标");
    workspace.revoke(id); await expect(workspace.searchPage(id, { query: "asset" })).rejects.toThrow("先选择");
  });
  it("never follows symlinks, searches sensitive files, or grants cloud access from local permission", async () => {
    fs.writeFileSync(path.join(outside, "secret-reference.txt"), "not permitted"); write(".env"); write("reference.txt");
    fs.symlinkSync(outside, path.join(root, "linked"), "junction");
    expect((await workspace.searchPage(id, { query: "reference" })).files.map(file => file.name)).toEqual(["reference.txt"]);
    expect((await workspace.searchPage(id, { query: ".env" })).files).toEqual([]);
    await expect(workspace.searchPage(id, { query: "secret", path: outside })).rejects.toThrow("超出");
    workspace.grant(id, { root, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    expect((await workspace.searchPage(id, { query: "secret", path: outside })).files).toHaveLength(1);
    await expect(workspace.searchPage(id, { query: "secret", path: outside }, true)).rejects.toThrow("云端");
    await expect(workspace.searchPage(id, { query: "reference", path: path.join(root, ".env") })).rejects.toThrow();
  });
  it("yields and cancels an active scan before returning a result or reusable cursor", async () => {
    for (let index = 0; index < 300; index++) write(`asset-${index}.txt`);
    const controller = new AbortController();
    const pending = workspace.searchPage(id, { query: "absent" }, false, controller.signal);
    const rejection = expect(pending).rejects.toThrow("停止"); controller.abort(); await rejection; await workspace.drainPending();
    const next = workspace.searchPage(id, { query: "absent" }); const denied = expect(next).rejects.toThrow(); workspace.revoke(id); await denied;
  });
  it("reports unreadable subdirectories as incomplete instead of a false full result", async () => {
    const folder = path.join(root, "blocked"); fs.mkdirSync(folder); write("reference.txt"); const original = workspace.page.bind(workspace);
    vi.spyOn(workspace, "page").mockImplementation((conversation, candidate, cloud, cursor) => {
      if (candidate === folder) throw Object.assign(Error("fixture permission denied"), { code: "EACCES" });
      return original(conversation, candidate, cloud, cursor);
    });
    expect(await workspace.searchPage(id, { query: "reference" })).toMatchObject({ skippedDirectories: 1, nextCursor: null, truncated: true, files: [{ name: "reference.txt" }] });
  });
  it("rejects overlapping continuation and cannot invent another page after completion", async () => {
    for (let index = 0; index < 250; index++) write(`asset-${index}.txt`);
    const first = await workspace.searchPage(id, { query: "asset" });
    const pending = workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! });
    await expect(workspace.searchPage(id, { query: "asset", cursor: first.nextCursor! })).rejects.toThrow("仍在进行");
    const second = await pending, last = await workspace.searchPage(id, { query: "asset", cursor: second.nextCursor! }); expect(last.nextCursor).toBeNull();
    const invented = second.nextCursor!.replace(/:\d+$/, ":3"); await expect(workspace.searchPage(id, { query: "asset", cursor: invented })).rejects.toThrow("游标");
  });
  it.each([{ query: "" }, { query: " " }, { query: "a".repeat(121) }, { query: "a", path: 42 }, { query: "a", cursor: "forged" }, { query: "a", limit: 10_000 }])("rejects malformed or expanded input %j before scanning", async input => {
    const scan = vi.spyOn(workspace, "page"); await expect(workspace.searchPage(id, input as never)).rejects.toThrow(); expect(scan).not.toHaveBeenCalled();
  });
});
