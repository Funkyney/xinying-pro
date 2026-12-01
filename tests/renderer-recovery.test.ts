import { describe, expect, it, vi } from "vitest";
import { captureRendererRecovery, isRendererRecoveryKey, MAX_RENDERER_RECOVERY_BYTES, parseRendererRecovery } from "../src/shared/renderer-recovery";
function storage(pairs: Array<[string, string]>) {
  const entries = new Map(pairs);
  return { get length() { return entries.size; }, key: (index: number) => [...entries.keys()][index] ?? null, getItem: vi.fn((key: string) => entries.get(key) ?? null) };
}
describe("inert, allowlisted renderer recovery archive", () => {
  it("includes every existing editor/reconciliation key family with byte-exact opaque values", () => {
    const prefixes = ["studio-draft:v1:", "studio-count:v1:", "studio-before-plan:", "studio-count-before-plan:", "studio-handoff-applied:v1:", "studio-handoff-pending:v1:",
      "ai-plan-draft:v1:", "creative-context-draft:", "ai-text-draft:v1:", "result-image-edit:v1:"];
    const pairs = prefixes.map((prefix, index) => [`xinying:${prefix}id-${index}`, `\uFEFF不完整JSON也保留\r\n{\u0000${index}`] as [string, string]);
    const result = captureRendererRecovery(storage(pairs));
    expect(new Map(result.entries.map(entry => [entry.key, entry.value]))).toEqual(new Map(pairs)); expect(result.excludedEntries).toBe(0);
    expect(parseRendererRecovery(JSON.parse(JSON.stringify(result)))).toEqual(result);
  });
  it("never reads unknown values, credentials or remembered authorization", () => {
    const input = storage([["xinying:portrait-compliance-v1", "confirmed"], ["xinying:api-key", "synthetic-not-a-key"], ["website-token", "synthetic"], ["xinying:theme", "dark"]]);
    const snapshot = captureRendererRecovery(input); expect(snapshot.entries).toEqual([{ key: "xinying:theme", value: "dark" }]);
    expect(snapshot.excludedEntries).toBe(3); expect(input.getItem.mock.calls.every(([key]) => key === "xinying:theme")).toBe(true);
  });
  it.each(["xinying:ai-plan-draft:v1:", "xinying:api-key", "xinying:studio-draft:v1:p\u0000", "other:studio-draft:v1:p"])("rejects unapproved key %s", key => { expect(isRendererRecoveryKey(key)).toBe(false); });
  it("rejects duplicates, unknown fields, non-string data and unbounded exports", () => {
    const empty = captureRendererRecovery(storage([])), entry = { key: "xinying:ai-plan-draft:v1:p", value: "text" };
    for (const changed of [{ entries: [entry, entry] }, { entries: [{ ...entry, value: {} }] }, { entries: [{ ...entry, execute: true }] }, { scope: "all-storage" }, { excludedEntries: -1 }, { additional: true }, { entries: [{ ...entry, value: "x".repeat(MAX_RENDERER_RECOVERY_BYTES + 1) }] }]) {
      expect(() => parseRendererRecovery({ ...empty, ...changed })).toThrow(/格式、范围或大小/);
    }
    expect(() => parseRendererRecovery({ ...empty, entries: [{ ...entry, value: "\u0000".repeat(MAX_RENDERER_RECOVERY_BYTES / 5) }] })).toThrow(/格式、范围或大小/);
  });
  it("does not silently succeed when storage keys or a selected value change", () => {
    const input = storage([["xinying:ai-plan-draft:v1:p", "original"]]);
    input.getItem.mockReturnValueOnce("original").mockReturnValue("changed"); expect(() => captureRendererRecovery(input)).toThrow(/导出期间变化/);
    expect(() => captureRendererRecovery({ length: 1, key: () => null, getItem: () => null })).toThrow(/清单/);
  });
});
