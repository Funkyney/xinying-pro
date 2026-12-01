import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDirectoryReadSession } from "../src/main/ai/directory-read-session";

describe("request-scoped directory readers", () => {
  let root: string, first: string, second: string, session: AiDirectoryReadSession;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-directory-reader-test-"));
    first = path.join(root, "first"); second = path.join(root, "second"); fs.mkdirSync(first); fs.mkdirSync(second);
    for (const name of ["one", "two", "three"]) fs.writeFileSync(path.join(first, name), "fixture");
    fs.writeFileSync(path.join(second, "other"), "fixture"); session = new AiDirectoryReadSession();
  });
  afterEach(() => { session.close(); vi.restoreAllMocks(); }); // Keep new synthetic cases for inspection.
  const track = () => {
    const open = fs.opendirSync.bind(fs); let live = 0, peak = 0, reads = 0, closes = 0;
    const opens = vi.spyOn(fs, "opendirSync").mockImplementation(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), read = directory.readSync.bind(directory), close = directory.closeSync.bind(directory);
      live++; peak = Math.max(peak, live);
      vi.spyOn(directory, "readSync").mockImplementation(() => { reads++; return read(); });
      vi.spyOn(directory, "closeSync").mockImplementation(() => { closes++; live--; return close(); }); return directory;
    }) as typeof fs.opendirSync);
    return { opens, get live() { return live; }, get peak() { return peak; }, get reads() { return reads; }, get closes() { return closes; } };
  };
  it("keeps lookahead exactly once, reuses one handle and caches EOF", () => {
    const stats = track(), names: string[] = [];
    for (let offset = 0; offset < 3; offset++) session.read(first, "stamp", offset, cursor => {
      expect(cursor.offset).toBe(offset); expect(cursor.hasMore()).toBe(true); expect(cursor.hasMore()).toBe(true);
      names.push(cursor.next()!.name); expect(cursor.offset).toBe(offset + 1);
    });
    session.read(first, "stamp", 3, cursor => { expect(cursor.hasMore()).toBe(false); expect(cursor.next()).toBeNull(); expect(cursor.hasMore()).toBe(false); });
    expect(new Set(names)).toEqual(new Set(["one", "two", "three"])); expect(stats.opens).toHaveBeenCalledOnce(); expect(stats.reads).toBe(4);
    session.close(); expect(stats.live).toBe(0); expect(stats.closes).toBe(1);
  });
  it.each(["path", "stamp", "offset"])("reopens on a different %s without ever holding two handles", kind => {
    const stats = track(); session.read(first, "first", 0, cursor => cursor.next());
    session.read(kind === "path" ? second : first, kind === "stamp" ? "changed" : "first", kind === "offset" ? 2 : 0, cursor => expect(cursor.next()).not.toBeNull());
    expect(stats.opens).toHaveBeenCalledTimes(2); expect(stats.peak).toBe(1); session.close(); expect(stats.closes).toBe(2); expect(stats.live).toBe(0);
  });
  it("closes on an action failure and can open again for another permitted batch", () => {
    const stats = track(); expect(() => session.read(first, "stamp", 0, () => { throw Error("synthetic action failure"); })).toThrow("action failure");
    expect(stats.live).toBe(0); session.read(first, "stamp", 0, cursor => expect(cursor.next()).not.toBeNull()); session.close(); expect(stats.closes).toBe(2);
  });
  it("closes on a native read failure without retaining a broken handle", () => {
    const open = fs.opendirSync.bind(fs); let closes = 0;
    vi.spyOn(fs, "opendirSync").mockImplementationOnce(((...args: Parameters<typeof fs.opendirSync>) => {
      const directory = open(...args), close = directory.closeSync.bind(directory);
      vi.spyOn(directory, "readSync").mockImplementation(() => { throw Error("synthetic read failure"); });
      vi.spyOn(directory, "closeSync").mockImplementation(() => { closes++; return close(); }); return directory;
    }) as typeof fs.opendirSync);
    expect(() => session.read(first, "stamp", 0, cursor => cursor.hasMore())).toThrow("read failure"); expect(closes).toBe(1);
    session.read(first, "stamp", 0, cursor => expect(cursor.next()).not.toBeNull()); session.close(); expect(closes).toBe(1);
  });
  it("releases the old directory before an open failure and does not poison a later valid path", () => {
    const stats = track(); session.read(first, "stamp", 0, cursor => cursor.next());
    expect(() => session.read(path.join(root, "missing"), "stamp", 0, () => {})).toThrow(); expect(stats.live).toBe(0);
    session.read(second, "stamp", 0, cursor => expect(cursor.next()!.name).toBe("other")); session.close(); expect(stats.peak).toBe(1);
  });
  it("rejects an offset beyond EOF and closes the underlying directory", () => {
    const stats = track(); expect(() => session.read(first, "stamp", 99, () => {})).toThrow("目录已变化"); expect(stats.live).toBe(0); expect(stats.closes).toBe(1);
  });
  it("disposes idempotently and refuses both a retained cursor and a new read afterwards", () => {
    const stats = track(); let later!: () => unknown;
    session.read(first, "stamp", 0, cursor => { later = () => cursor.next(); }); session.close(); session.close();
    expect(() => later()).toThrow("已结束"); expect(() => session.read(first, "stamp", 0, () => {})).toThrow("已结束"); expect(stats.closes).toBe(1);
  });
});
