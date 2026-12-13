import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenerationModelCatalog, type GenerationModelCatalogScope } from "../src/main/official-mcp/generation-model-catalog";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { catalogCreateDocument, catalogImageModel } from "./generation-model-catalog-fixture";
import { modelProfile, replaceDynamicModelProfiles } from "../src/shared/model-profiles";

describe("scoped persistent official model declarations, never generation permission", () => {
  let database: Map<string, unknown>, scope: GenerationModelCatalogScope | null, busy: boolean, now: number;
  let scan: ReturnType<typeof vi.fn>, write: ReturnType<typeof vi.fn>, catalog: GenerationModelCatalog;
  const entry = () => inspectGenerationModelCatalog([catalogImageModel()], catalogCreateDocument())[0];
  const construct = () => new GenerationModelCatalog({ scope: () => scope, busy: () => busy,
    read: key => structuredClone(database.get(key)), write, scan, now: () => now });
  beforeEach(() => {
    database = new Map(); scope = { key: "a".repeat(64), target: { projectId: "project", sessionId: "session" } }; busy = false; now = Date.parse("2026-12-14T00:00:00Z");
    scan = vi.fn(async () => [entry()]); write = vi.fn((key, value) => database.set(key, structuredClone(value))); catalog = construct();
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No real network"); }));
  });
  afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });
  it("reads status offline without scanning, persists a successful explicit scan and reloads it after restart", async () => {
    expect(catalog.status()).toMatchObject({ items: [], stale: true, checking: false }); expect(scan).not.toHaveBeenCalled();
    const result = await catalog.refresh(); expect(result).toMatchObject({ items: [{ status: "compatible", verifiedGeneration: false }], checking: false, stale: false });
    expect(write).toHaveBeenCalledOnce(); expect(modelProfile(entry().name)?.materialLimits.image).toBe(3);
    expect(construct().status()).toEqual(result); expect(scan).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
  it("honors automatic-off and TTL without preventing explicit cache-bypassing refresh", async () => {
    catalog.configure({ autoCheck: false }); await catalog.refresh({ automatic: true }); expect(scan).not.toHaveBeenCalled();
    await catalog.refresh(); expect(scan).toHaveBeenCalledOnce();
    catalog.configure({ autoCheck: true }); await catalog.refresh({ automatic: true }); expect(scan).toHaveBeenCalledOnce();
    now += 600_000; await catalog.refresh({ automatic: true }); expect(scan).toHaveBeenCalledTimes(2);
    await catalog.refresh(); expect(scan).toHaveBeenCalledTimes(3);
  });
  it("does not wait behind or preempt a busy generation channel", async () => {
    await catalog.refresh(); const before = catalog.status(), writes = write.mock.calls.length; busy = true; now += 600_000;
    expect((await catalog.refresh({ automatic: true })).items).toEqual(before.items);
    expect(await catalog.refresh()).toMatchObject({ error: expect.stringContaining("未抢占"), items: before.items });
    expect(scan).toHaveBeenCalledOnce(); expect(write).toHaveBeenCalledTimes(writes);
  });
  it("preserves a complete list, its original checkedAt and profiles after failed or empty reads", async () => {
    const previous = await catalog.refresh(); now += 600_000; scan.mockRejectedValueOnce(Error("offline"));
    const failed = await catalog.refresh(); expect(failed).toMatchObject({ items: previous.items, checkedAt: previous.checkedAt, stale: true, error: expect.stringContaining("保留") });
    scan.mockResolvedValueOnce([]); expect((await catalog.refresh()).items).toEqual(previous.items);
    expect(write).toHaveBeenCalledOnce(); expect(modelProfile(entry().name)).toBeDefined();
  });
  it("keeps removed declarations as unavailable and does not automatically substitute a model", async () => {
    const first = await catalog.refresh(), replacement = entry(); replacement.name = "Another image"; replacement.profile = { ...replacement.profile!, name: replacement.name };
    scan.mockResolvedValueOnce([replacement]); const result = await catalog.refresh();
    expect(result.items.find(item => item.name === first.items[0].name)).toMatchObject({ status: "unavailable", verifiedGeneration: false });
    expect(modelProfile(first.items[0].name)).toBeUndefined(); expect(modelProfile(replacement.name)).toBeDefined();
  });
  it.each(["account", "project", "session", "disconnect"])("isolates %s scope and restores only its own saved list", async change => {
    await catalog.refresh(); const original = structuredClone(scope);
    scope = change === "disconnect" ? null : { key: "b".repeat(64), target: { projectId: change === "project" ? "other" : "project", sessionId: change === "session" ? "other" : "session" } };
    expect(catalog.status().items).toEqual([]); expect(modelProfile(entry().name)).toBeUndefined();
    scope = original; expect(catalog.status().items).toHaveLength(1); expect(modelProfile(entry().name)).toBeDefined(); expect(scan).toHaveBeenCalledOnce();
  });
  it("coalesces only one current read and discards an old scope's late completion without persisting it", async () => {
    let complete!: (items: ReturnType<typeof entry>[]) => void;
    scan.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const a = catalog.refresh(), b = catalog.refresh(); expect(scan).toHaveBeenCalledOnce(); expect(catalog.status().checking).toBe(true);
    scope = { key: "b".repeat(64), target: { projectId: "other", sessionId: "other" } }; expect(catalog.status().items).toEqual([]);
    complete([entry()]); const settled = await Promise.all([a, b]); expect(settled.map(item => item.checking)).toEqual([false, false]); expect(write).not.toHaveBeenCalled(); expect(catalog.status()).toMatchObject({ scopeKey: scope.key, checking: false, items: [] });
  });
  it("rejects corrupted cached compatibility/profile assertions instead of enabling unknown models", () => {
    const malformed = entry(); (malformed.profile as any).materialLimits.image = -1;
    database.set(`official_generation_models_cache_v1:${scope!.key}`, { scopeKey: scope!.key, checkedAt: new Date(now).toISOString(), items: [malformed, { ...entry(), name: "fake", verifiedGeneration: true }] });
    expect(catalog.status().items).toEqual([]); expect(modelProfile(entry().name)).toBeUndefined();
    expect(catalog.status()).toMatchObject({ stale: true, checkedAt: null });
    expect(() => catalog.configure({ autoCheck: false, approved: true } as any)).toThrow("设置无效");
  });
  it("bounds deeply nested corrupted JSON without recursive stringify and allows an automatic recovery", async () => {
    let nested: unknown = [];
    for (let level = 0; level < 10_000; level++) nested = [nested];
    // Match a JSON database read without structuredClone's own stack limit.
    database.set(`official_generation_models_cache_v1:${scope!.key}`, { scopeKey: scope!.key, checkedAt: new Date(now).toISOString(), items: nested });
    const bounded = new GenerationModelCatalog({ scope: () => scope, busy: () => false, read: key => database.get(key), write, scan, now: () => now });
    expect(() => bounded.status()).not.toThrow(); expect(bounded.status()).toMatchObject({ stale: true, checkedAt: null, items: [] });
    await bounded.refresh({ automatic: true }); expect(scan).toHaveBeenCalledOnce(); expect(bounded.status().items).toHaveLength(1);
  });
  it("preserves the entire old list if any scanned entry is malformed instead of publishing a partial list", async () => {
    const previous = await catalog.refresh(), bad = { ...entry(), name: "bad", profile: null };
    scan.mockResolvedValueOnce([entry(), bad]);
    const result = await catalog.refresh(); expect(result.items).toEqual(previous.items); expect(result.checkedAt).toBe(previous.checkedAt); expect(result.error).toContain("保留"); expect(write).toHaveBeenCalledOnce();
  });
});
