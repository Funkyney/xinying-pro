import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenerationModelCatalog, type GenerationModelCatalogScope } from "../src/main/official-mcp/generation-model-catalog";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { catalogCreateDocument, catalogImageModel } from "./generation-model-catalog-fixture";
import { isDynamicGenerationModel, modelProfile, replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import type { GenerationModelCatalogEntry } from "../src/shared/generation-model-catalog";

describe("scoped persistent official model declarations, never generation permission", () => {
  let database: Map<string, unknown>, scope: GenerationModelCatalogScope | null, busy: boolean, now: number;
  let scan: ReturnType<typeof vi.fn>, write: ReturnType<typeof vi.fn>, catalog: GenerationModelCatalog;
  const entry = () => inspectGenerationModelCatalog([catalogImageModel()], catalogCreateDocument())[0];
  const declined = (reason = "模型包含尚未适配的顶层声明，未忽略语义"): GenerationModelCatalogEntry => {
    const { profile: _profile, ...value } = entry(); return { ...value, status: "needs-adaptation", reason };
  };
  const cacheKey = () => `official_generation_models_cache_v1:${scope!.key}`;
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
  it.each([4, 5])("rechecks old adapter revision %s even inside TTL without deleting or silently rewriting its old choices", async revision => {
    const saved = await catalog.refresh(), cache = structuredClone(database.get(cacheKey())) as any;
    cache.adapterRevision = revision; delete cache.lastAttemptedAt; database.set(cacheKey(), cache);
    const old = construct(); expect(old.status()).toMatchObject({ stale: true, checkedAt: saved.checkedAt, items: saved.items });
    expect(scan).toHaveBeenCalledOnce();
    await old.refresh({ automatic: true }); expect(scan).toHaveBeenCalledTimes(2);
    expect(database.get(cacheKey())).toMatchObject({ adapterRevision: 6 });
    expect(old.status().stale).toBe(false);
  });
  it("keeps the latest rejection, old draft profile and last success time instead of treating an all-failed scan as success", async () => {
    const previous = await catalog.refresh(), original = structuredClone(previous.items[0].profile);
    now += 500; scan.mockResolvedValueOnce([declined()]);
    const result = await catalog.refresh();
    expect(result).toMatchObject({ stale: true, checkedAt: previous.checkedAt, items: [{ status: "needs-adaptation", verifiedGeneration: false, profile: original }] });
    expect(result.error).toContain("1 个型号未通过兼容检查"); expect(result.error).toContain("顶层声明");
    expect(result.items[0].reason).toBe(declined().reason);
    expect(modelProfile(entry().name)).toEqual(original); expect(isDynamicGenerationModel(entry().name)).toBe(true);
    expect(database.get(cacheKey())).toMatchObject({ adapterRevision: 6, checkedAt: previous.checkedAt, lastAttemptedAt: new Date(now).toISOString(), error: result.error });
    expect(construct().status()).toEqual(result);
    expect(previous.items[0].status).toBe("compatible"); expect(previous.items[0].profile).toEqual(original);
  });
  it("retains only the same model's last accepted profile over repeated failed checks, then replaces it on actual recovery", async () => {
    const first = await catalog.refresh(); now += 100; scan.mockResolvedValueOnce([declined("新参数待适配")]); await catalog.refresh();
    now += 100; scan.mockResolvedValueOnce([declined("新的审核条件待适配")]);
    const failed = await construct().refresh(); expect(failed.items[0]).toMatchObject({ status: "needs-adaptation", reason: "新的审核条件待适配", profile: first.items[0].profile });
    expect(failed.checkedAt).toBe(first.checkedAt); expect(failed.error).toContain("新的审核条件");
    const next = entry(); next.profile!.materialLimits.image = 2; next.profile!.materialLimits.maxTotal = 2;
    now += 100; scan.mockResolvedValueOnce([next]); const recovered = await catalog.refresh();
    expect(recovered).toMatchObject({ stale: false, checkedAt: new Date(now).toISOString(), items: [{ status: "compatible", profile: next.profile }] });
    expect(recovered.error).toBeUndefined(); expect(construct().status().error).toBeUndefined(); expect(modelProfile(entry().name)?.materialLimits.image).toBe(2);
  });
  it("shows a failed first scan and its concrete reason across restart without manufacturing a successful check or a profile", async () => {
    scan.mockResolvedValueOnce([declined("模型输入与参数契约不完整，等待适配")]); const result = await catalog.refresh();
    expect(result).toMatchObject({ stale: true, checkedAt: null, items: [{ status: "needs-adaptation" }] });
    expect(result.error).toContain("模型输入与参数契约不完整"); expect(result.items[0].profile).toBeUndefined();
    expect(modelProfile(entry().name)).toBeUndefined(); expect(construct().status()).toEqual(result);
    expect(database.get(cacheKey())).toMatchObject({ checkedAt: null, lastAttemptedAt: new Date(now).toISOString() });
  });
  it.each(["account", "project", "session", "disconnect"])("never restores a rejected profile into another %s scope", async change => {
    await catalog.refresh(); scan.mockResolvedValueOnce([declined()]); const saved = await catalog.refresh(), original = structuredClone(scope);
    scope = change === "disconnect" ? null : { key: "b".repeat(64), target: { projectId: change === "project" ? "other" : "project", sessionId: change === "session" ? "other" : "session" } };
    expect(catalog.status().items).toEqual([]); expect(modelProfile(entry().name)).toBeUndefined();
    scope = original; expect(catalog.status().items).toEqual(saved.items); expect(modelProfile(entry().name)).toEqual(saved.items[0].profile);
  });
  it.each(["unavailable", "missing"])("never revives the old model after its latest explicit %s declaration", async state => {
    await catalog.refresh(); scan.mockResolvedValueOnce([declined()]); await catalog.refresh();
    const other = entry(); other.name = "Another current image"; other.profile = { ...other.profile!, name: other.name };
    scan.mockResolvedValueOnce(state === "missing" ? [other] : [{ ...entry(), status: "unavailable", reason: "当前账号不可用" }]);
    const result = await catalog.refresh(), removed = result.items.find(item => item.name === entry().name)!;
    expect(removed.status).toBe("unavailable"); expect(removed.profile).toBeUndefined(); expect(modelProfile(entry().name)).toBeUndefined();
    expect(construct().status().items.find(item => item.name === entry().name)?.profile).toBeUndefined();
    scan.mockResolvedValueOnce([declined("原不可用型号仍未通过新声明检查")]); await catalog.refresh();
    expect(modelProfile(entry().name)).toBeUndefined();
  });
  it.each(["required", "audit"])("preserves only recovery parameters, never a compatible status for changed %s contracts", async change => {
    const previous = await catalog.refresh(), model = catalogImageModel();
    if (change === "required") model.agent_schema.params.new_required_control = { type: "bool", required: true, supported: true, default: true };
    else model.function_list[0].outputConfig.new_portrait_audit = { supported: true, default: true };
    const current = inspectGenerationModelCatalog([model], catalogCreateDocument())[0]; expect(current.status).toBe("needs-adaptation");
    scan.mockResolvedValueOnce([current]); const result = await catalog.refresh();
    expect(result.items[0]).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false, profile: previous.items[0].profile });
    expect(inspectGenerationModelCatalog([model], catalogCreateDocument())[0].status).toBe("needs-adaptation");
    expect(isDynamicGenerationModel(entry().name)).toBe(true); expect(result.stale).toBe(true);
  });
  it("does not accept a profile supplied by an unsuccessful scan when there was no prior accepted profile", async () => {
    scan.mockResolvedValueOnce([{ ...entry(), status: "needs-adaptation", reason: "声明未通过" }]); const result = await catalog.refresh();
    expect(result.items[0].profile).toBeUndefined(); expect(modelProfile(entry().name)).toBeUndefined();
  });
  it.each(["attempt-null", "attempt-object", "attempt-long", "attempt-invalid", "attempt-future", "checked-invalid", "error-invalid", "error-long"])("fails closed on a damaged new-cache header: %s", async corruption => {
    await catalog.refresh(); const record = structuredClone(database.get(cacheKey())) as any;
    if (corruption === "attempt-null") record.lastAttemptedAt = null;
    if (corruption === "attempt-object") record.lastAttemptedAt = { toString: null };
    if (corruption === "attempt-long") record.lastAttemptedAt = "x".repeat(65);
    if (corruption === "attempt-invalid") record.lastAttemptedAt = "not a time";
    if (corruption === "attempt-future") record.lastAttemptedAt = new Date(now + 60_001).toISOString();
    if (corruption === "checked-invalid") record.checkedAt = "not a successful timestamp";
    if (corruption === "error-invalid") record.error = { message: "not a bounded cache diagnostic" };
    if (corruption === "error-long") record.error = "x".repeat(2049);
    database.set(cacheKey(), record); const status = construct().status();
    expect(status).toMatchObject({ items: [], checkedAt: null, stale: true }); expect(modelProfile(entry().name)).toBeUndefined();
  });
});
