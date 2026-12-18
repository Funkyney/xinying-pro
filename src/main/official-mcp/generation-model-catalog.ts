import type { GenerationModelCatalogEntry, GenerationModelCatalogSnapshot, GenerationModelCatalogTarget } from "../../shared/generation-model-catalog";
import { replaceDynamicModelProfiles, validDynamicModelProfile } from "../../shared/model-profiles";

export interface GenerationModelCatalogScope { key: string; target: GenerationModelCatalogTarget }
interface Dependencies {
  scope(): GenerationModelCatalogScope | null;
  busy(): boolean;
  read(key: string): unknown;
  write(key: string, value: unknown): void;
  scan(scope: GenerationModelCatalogScope): Promise<GenerationModelCatalogEntry[]>;
  now?(): number;
}
const configurationKey = "official_generation_models_config_v1", cachePrefix = "official_generation_models_cache_v1:";
const ttl = 10 * 60_000;
const adapterRevision = 4;
const boundedCache = (value: unknown): boolean => {
  const pending: Array<[unknown, number]> = [[value, 0]];
  let nodes = 0, characters = 0;
  while (pending.length) {
    const [item, depth] = pending.pop()!;
    if (++nodes > 40_000 || depth > 24) return false;
    if (typeof item === "string") { characters += item.length; if (characters > 1_000_000) return false; }
    if (item && typeof item === "object") {
      const children = Object.values(item); if (children.length > 1000) return false;
      for (const child of children) pending.push([child, depth + 1]);
    }
  }
  return true;
};
const safeItems = (value: unknown): GenerationModelCatalogEntry[] => {
  if (!Array.isArray(value) || value.length > 1000 || !boundedCache(value)) return [];
  const names = new Set<string>();
  return value.filter((item): item is GenerationModelCatalogEntry => Boolean(item) && typeof item.name === "string" && item.name.length > 0 && item.name.length <= 256 && !names.has(item.name) && Boolean(names.add(item.name))
    && ["image", "video", "unknown"].includes(item.outputKind) && Array.isArray(item.modes) && item.modes.every((mode: string) => ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame", "image-generation"].includes(mode))
    && ["discovered", "compatible", "needs-adaptation", "unavailable"].includes(item.status) && item.verifiedGeneration === false
    && (item.reason === undefined || typeof item.reason === "string" && item.reason.length <= 2048)
    && (item.profile === undefined || validDynamicModelProfile(item.profile) && item.profile.name === item.name)
    && (item.status !== "compatible" || Boolean(item.profile))).map(item => structuredClone(item));
};

/** Local, per-identity/project/session persistent DECLARATIONS, not receipts.
 * Status never opens a connection; refresh never switches context or preempts
 * paid work. Failed/partial reads cannot replace a previously complete list. */
export class GenerationModelCatalog {
  private active: string | null = null;
  private pending: { key: string; promise: Promise<GenerationModelCatalogSnapshot> } | null = null;
  private readonly errors = new Map<string, string>();
  constructor(private readonly dependencies: Dependencies) {}
  private now() { return this.dependencies.now?.() ?? Date.now(); }
  private autoCheck(): boolean {
    const saved = this.dependencies.read(configurationKey) as { autoCheck?: unknown } | null;
    return saved?.autoCheck !== false;
  }
  status(): GenerationModelCatalogSnapshot {
    const scope = this.dependencies.scope();
    if (scope?.key !== this.active) { this.active = scope?.key ?? null; replaceDynamicModelProfiles(null, []); }
    const saved = scope ? this.dependencies.read(`${cachePrefix}${scope.key}`) as { scopeKey?: unknown; checkedAt?: unknown; items?: unknown; adapterRevision?: unknown } | null : null;
    const date = typeof saved?.checkedAt === "string" ? Date.parse(saved.checkedAt) : NaN;
    const headerValid = Boolean(scope && saved?.scopeKey === scope.key && Number.isFinite(date) && date <= this.now() + 60_000);
    const parsed = headerValid ? safeItems(saved?.items) : [];
    const valid = headerValid && Array.isArray(saved?.items) && parsed.length > 0 && parsed.length === saved.items.length;
    const items = valid ? parsed : [];
    replaceDynamicModelProfiles(scope?.key ?? null, items.filter(item => item.status === "compatible" && item.profile).map(item => item.profile!), scope?.target);
    const error = scope ? this.errors.get(scope.key) : undefined;
    return { source: "official-mcp", scopeKey: scope?.key ?? null, target: scope?.target ?? null, autoCheck: this.autoCheck(), checkedAt: valid ? saved!.checkedAt as string : null,
      checking: Boolean(scope && this.pending?.key === scope.key), stale: !valid || saved?.adapterRevision !== adapterRevision || this.now() < date || this.now() - date >= ttl || Boolean(error), ...(error ? { error } : {}), items };
  }
  configure(input: { autoCheck: boolean }): GenerationModelCatalogSnapshot {
    if (!input || Object.keys(input).length !== 1 || typeof input.autoCheck !== "boolean") throw Error("模型自动检查设置无效，原设置保留");
    this.dependencies.write(configurationKey, { autoCheck: input.autoCheck });
    return this.status();
  }
  async refresh(input: { automatic?: boolean } = {}): Promise<GenerationModelCatalogSnapshot> {
    if (!input || Object.keys(input).some(key => key !== "automatic") || input.automatic !== undefined && typeof input.automatic !== "boolean") throw Error("模型同步参数无效");
    const before = this.status(), scope = this.dependencies.scope();
    if (!scope) return { ...before, error: "请先连接心影并绑定官方项目与对话；本地静态模型和原设置保留" };
    if (input.automatic && (!before.autoCheck || !before.stale)) return before;
    if (this.pending) return this.pending.key === scope.key ? this.pending.promise.then(result => ({ ...result, checking: false })) : before;
    if (this.dependencies.busy()) return input.automatic ? before : { ...before, error: "官方通道正在处理任务，本次未抢占；目录保留，请稍后同步" };
    const run = (async () => {
      try {
        const scanned = await this.dependencies.scan(scope), items = safeItems(scanned);
        if (this.dependencies.scope()?.key !== scope.key) return this.status();
        if (!items.length || items.length !== scanned.length) throw Error("INCOMPLETE_CATALOG");
        const current = new Set(items.map(item => item.name));
        for (const old of before.items) if (!current.has(old.name)) items.push({ ...old, status: "unavailable", reason: "本次官方目录未提供，旧记录保留；未自动更换模型", verifiedGeneration: false });
        this.dependencies.write(`${cachePrefix}${scope.key}`, { scopeKey: scope.key, adapterRevision, checkedAt: new Date(this.now()).toISOString(), items });
        this.errors.delete(scope.key);
      } catch {
        if (this.dependencies.scope()?.key === scope.key) this.errors.set(scope.key, "官方模型目录同步未完成，已保留上次完整目录；请检查连接或通道忙碌状态后重试");
      }
      return this.status();
    })();
    this.pending = { key: scope.key, promise: run };
    try { return { ...await run, checking: false }; }
    finally { if (this.pending?.promise === run) this.pending = null; }
  }
}
