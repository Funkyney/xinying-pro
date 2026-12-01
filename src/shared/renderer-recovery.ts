/** Selected recovery data only, never an export of browser storage or grants.
 * The archive is inert: inspecting/staging it must not restore permissions,
 * compliance acknowledgements, file writes or paid request execution. */
export const RENDERER_RECOVERY_FILE = "renderer-recovery.json";
export const MAX_RENDERER_RECOVERY_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const RECOVERY_PREFIXES = ["studio-draft:v1:", "studio-count:v1:", "studio-before-plan:", "studio-count-before-plan:",
  "studio-handoff-applied:v1:", "studio-handoff-pending:v1:", "ai-plan-draft:v1:", "creative-context-draft:",
  "ai-text-draft:v1:", "result-image-edit:v1:"] as const;
export interface RendererRecoverySnapshot {
  format: "xinying-renderer-recovery";
  version: 1;
  scope: "selected-ui-recovery-not-permissions";
  capturedAt: string;
  excludedEntries: number;
  entries: Array<{ key: string; value: string }>;
}
export function isRendererRecoveryKey(key: string): boolean {
  if (key.length > 8192 || /[\u0000-\u001f]/.test(key)) return false;
  return ["xinying:theme", "xinying:ai-conversation", "xinying:show-public-portraits-v1"].includes(key)
    || RECOVERY_PREFIXES.some(prefix => key.startsWith(`xinying:${prefix}`) && key.length > `xinying:${prefix}`.length);
}
const exact = (value: object, keys: string[]) => Object.keys(value).sort().join(",") === [...keys].sort().join(",");
/** Validate again at the trusted host and worker/archive boundaries. Known
 * draft values remain byte-preserved strings, including damaged recovery data. */
export function parseRendererRecovery(value: unknown): RendererRecoverySnapshot {
  const fail = () => { throw Error("界面恢复资料格式、范围或大小无效，未截断或当作完整备份"); };
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const input = value as RendererRecoverySnapshot;
  if (!exact(input, ["format", "version", "scope", "capturedAt", "excludedEntries", "entries"])
    || input.format !== "xinying-renderer-recovery" || input.version !== 1 || input.scope !== "selected-ui-recovery-not-permissions"
    || typeof input.capturedAt !== "string" || input.capturedAt.length > 64 || !Number.isFinite(Date.parse(input.capturedAt))
    || !Number.isSafeInteger(input.excludedEntries) || input.excludedEntries < 0
    || !Array.isArray(input.entries) || input.entries.length > MAX_ENTRIES) return fail();
  const seen = new Set<string>(); let characters = 0;
  for (const entry of input.entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !exact(entry, ["key", "value"])
      || typeof entry.key !== "string" || !isRendererRecoveryKey(entry.key) || seen.has(entry.key)
      || typeof entry.value !== "string" || entry.value.length > MAX_RENDERER_RECOVERY_BYTES) return fail();
    seen.add(entry.key);
    characters += entry.key.length + entry.value.length;
    if (characters > MAX_RENDERER_RECOVERY_BYTES) return fail();
  }
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_RENDERER_RECOVERY_BYTES) return fail();
  return { ...input, entries: input.entries.map(entry => ({ ...entry })) };
}

/** Called after every registered draft flusher settles and input is inert.
 * Unknown values (including credentials and remembered consent) are not read. */
export function captureRendererRecovery(storage: Pick<Storage, "length" | "key" | "getItem">): RendererRecoverySnapshot {
  const count = storage.length, entries: RendererRecoverySnapshot["entries"] = [], keys = new Set<string>();
  if (count > 50_000) throw Error("界面缓存条目过多，未开始恢复资料导出");
  for (let index = 0; index < count; index++) {
    const key = storage.key(index);
    if (key === null || keys.has(key)) throw Error("界面缓存清单在导出期间变化");
    keys.add(key);
    if (isRendererRecoveryKey(key)) {
      const value = storage.getItem(key);
      if (value === null) throw Error("界面恢复草稿在导出期间变化");
      entries.push({ key, value });
    }
  }
  const result = parseRendererRecovery({ format: "xinying-renderer-recovery", version: 1, scope: "selected-ui-recovery-not-permissions",
    capturedAt: new Date().toISOString(), excludedEntries: count - entries.length, entries: entries.sort((a, b) => a.key < b.key ? -1 : 1) });
  if (storage.length !== count || result.entries.some(entry => storage.getItem(entry.key) !== entry.value)) throw Error("界面恢复草稿在导出期间变化，未当作完整快照");
  return result;
}
