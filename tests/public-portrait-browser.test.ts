import { describe, expect, it, vi } from "vitest";
import { PublicPortraitBrowser } from "../src/renderer/public-portrait-browser";
import type { PublicPortraitPage, PlatformPortrait } from "../src/shared/contracts";

const row = (id: string): PlatformPortrait => ({ id, officialPortraitId: `portrait-${id}`, displayName: id,
  previewUrl: "https://media.bluemediacdn.com/a.png", platformAssetId: `asset-${id}`, workspaceId: "team", ownerType: "public",
  mediaKind: "image", sortOrder: 0, deleteSortOrder: null, canDelete: false, available: true, lastSeenAt: "checked" });
const page = (id: string, more = true, total = 12084): PublicPortraitPage => ({ portraits: [row(id)], total, hasMore: more, nextCursor: more ? `portrait-${id}` : null });
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const deferred = () => { let resolve!: (value: PublicPortraitPage) => void, reject!: (cause: unknown) => void;
  const promise = new Promise<PublicPortraitPage>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

describe("on-demand public portrait browsing", () => {
  it("does not fetch while hidden and fetches just one page when opened", async () => {
    const read = vi.fn(async () => page("first")), browser = new PublicPortraitBrowser(read, vi.fn());
    browser.select(null, ""); await tick(); expect(read).not.toHaveBeenCalled();
    browser.select("project", ""); await tick(); expect(read).toHaveBeenCalledExactlyOnceWith("project", {});
    expect(browser.state).toMatchObject({ loaded: true, total: 12084, loading: false, nextCursor: "portrait-first" });
  });
  it("appends pages and suppresses repeated load-more clicks", async () => {
    const pending = deferred(), read = vi.fn().mockResolvedValueOnce(page("one")).mockReturnValueOnce(pending.promise);
    const browser = new PublicPortraitBrowser(read, vi.fn()); browser.select("project", ""); await tick();
    browser.more(); browser.more(); await tick(); expect(read).toHaveBeenCalledTimes(2);
    pending.resolve(page("two", false)); await tick(); expect(browser.state.portraits.map(row => row.id)).toEqual(["one", "two"]);
    browser.more(); await tick(); expect(read).toHaveBeenCalledTimes(2);
  });
  it("serializes and coalesces rapid searches, ignoring a late previous result", async () => {
    const pending = deferred(), read = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page("latest", false, 1));
    const browser = new PublicPortraitBrowser(read, vi.fn()); browser.select("project", "old"); await tick();
    browser.select("project", "middle"); browser.select("project", "latest"); await tick(); expect(read).toHaveBeenCalledTimes(1);
    pending.resolve(page("wrong")); await tick();
    expect(read.mock.calls).toEqual([["project", { keyword: "old" }], ["project", { keyword: "latest" }]]);
    expect(browser.state.portraits.map(row => row.id)).toEqual(["latest"]);
  });
  it.each(["hide", "project", "identity"])("drops stale data on %s changes", async scenario => {
    const pending = deferred(), read = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page("current"));
    const browser = new PublicPortraitBrowser(read, vi.fn()); browser.select("old", "", "scope"); await tick();
    browser.select(scenario === "hide" ? null : scenario === "project" ? "new" : "old", "", scenario === "identity" ? "new-scope" : "scope");
    expect(browser.state.portraits).toEqual([]); pending.resolve(page("old")); await tick();
    expect(browser.state.portraits.map(row => row.id)).toEqual(scenario === "hide" ? [] : ["current"]);
  });
  it("preserves loaded pages on a read failure and retries the same read cursor only on request", async () => {
    const read = vi.fn().mockResolvedValueOnce(page("one")).mockRejectedValueOnce(Error("network")).mockResolvedValueOnce(page("two"));
    const browser = new PublicPortraitBrowser(read, vi.fn()); browser.select("project", " adult "); await tick(); browser.more(); await tick();
    expect(browser.state.portraits.map(row => row.id)).toEqual(["one"]); expect(browser.state.error).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2); browser.retry(); await tick();
    expect(read.mock.calls[2]).toEqual(["project", { keyword: "adult", afterPortraitId: "portrait-one" }]);
    expect(browser.state.portraits.map(row => row.id)).toEqual(["one", "two"]);
  });
  it.each(["duplicate", "total-changed", "wrong-owner", "stuck-cursor", "inconsistent-more"])("preserves existing pages on inconsistent continuation: %s", async failure => {
    const bad = page(failure === "duplicate" ? "one" : "two");
    if (failure === "total-changed") bad.total++;
    if (failure === "wrong-owner") bad.portraits[0].ownerType = "team";
    if (failure === "stuck-cursor") bad.nextCursor = "portrait-one";
    if (failure === "inconsistent-more") bad.hasMore = false;
    const read = vi.fn().mockResolvedValueOnce(page("one")).mockResolvedValueOnce(bad), browser = new PublicPortraitBrowser(read, vi.fn());
    browser.select("project", ""); await tick(); browser.more(); await tick();
    expect(browser.state.portraits.map(row => row.id)).toEqual(["one"]); expect(browser.state.error).toBeTruthy(); expect(read).toHaveBeenCalledTimes(2);
  });
});
