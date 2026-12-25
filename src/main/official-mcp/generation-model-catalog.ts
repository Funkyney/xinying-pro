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
const adapterRevision = 6;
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
const restoreProfile = (item: GenerationModelCatalogEntry | undefined) => item?.profile
  && (item.status === "compatible" || item.status === "needs-adaptation") ? item.profile : undefined;
const adaptationError = (items: GenerationModelCatalogEntry[]): string | undefined => {
  if (items.some(item => item.status === "compatible")) return;
  const pending = items.filter(item => item.status === "needs-adaptation" || item.status === "discovered");
  if (!pending.length) return;
  const reasons = [...new Set(pending.map(item => item.reason || "完整调用声明尚未取得"))].slice(0, 3).map(reason => reason.slice(0, 300)).join("；");
  return `本次 ${pending.length} 个型号未通过兼容检查：${reasons}。原选择和草稿保留；旧模型参数仅供恢复，不代表当前可生成，提交时仍核验最新官方契约`;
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
    const saved = scope ? this.dependencies.read(`${cachePrefix}${scope.key}`) as { scopeKey?: unknown; checkedAt?: unknown; lastAttemptedAt?: unknown; error?: unknown; items?: unknown; adapterRevision?: unknown } | null : null;
    const timestamp = (value: unknown) => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value)) && Date.parse(value) <= this.now() + 60_000;
    const hasAttempt = Boolean(saved && Object.hasOwn(saved, "lastAttemptedAt"));
    const errorValid = saved?.error === undefined || typeof saved.error === "string" && saved.error.length > 0 && saved.error.length <= 2048;
    const checkedValid = timestamp(saved?.checkedAt), stamp = hasAttempt ? saved?.lastAttemptedAt : saved?.checkedAt;
    const date = typeof stamp === "string" && stamp.length <= 64 ? Date.parse(stamp) : NaN;
    // Old caches need their original valid success timestamp. New caches may
    // record a failed first attempt with no success yet, never a fake success.
    const headerValid = Boolean(scope && saved?.scopeKey === scope.key && errorValid && (hasAttempt
      ? timestamp(saved?.lastAttemptedAt) && (checkedValid || saved?.checkedAt === null && typeof saved.error === "string")
      : checkedValid));
    const parsed = headerValid ? safeItems(saved?.items) : [];
    const valid = headerValid && Array.isArray(saved?.items) && parsed.length > 0 && parsed.length === saved.items.length;
    const items = valid ? parsed : [];
    // A retained needs-adaptation profile restores names/draft controls only.
    // Its current status stays rejected; execution must inspect the live model.
    // Explicitly unavailable or removed models never regain a dynamic profile.
    replaceDynamicModelProfiles(scope?.key ?? null, items.flatMap(item => restoreProfile(item) ? [item.profile!] : []), scope?.target);
    const error = scope ? this.errors.get(scope.key) ?? (valid && typeof saved?.error === "string" ? saved.error : undefined) : undefined;
    return { source: "official-mcp", scopeKey: scope?.key ?? null, target: scope?.target ?? null, autoCheck: this.autoCheck(), checkedAt: valid && checkedValid ? saved!.checkedAt as string : null,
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
        const scanned = await this.dependencies.scan(scope), parsed = safeItems(scanned);
        if (this.dependencies.scope()?.key !== scope.key) return this.status();
        if (!parsed.length || parsed.length !== scanned.length) throw Error("INCOMPLETE_CATALOG");
        const previous = new Map(before.items.map(item => [item.name, item]));
        const items = parsed.map(item => {
          if (item.status === "compatible") return item;
          const { profile: _profile, ...current } = item;
          const retained = item.status === "needs-adaptation" ? restoreProfile(previous.get(item.name)) : undefined;
          return { ...current, ...(retained ? { profile: structuredClone(retained) } : {}) };
        });
        const current = new Set(items.map(item => item.name));
        for (const old of before.items) if (!current.has(old.name)) {
          const { profile: _profile, ...record } = old;
          items.push({ ...record, status: "unavailable", reason: "本次官方目录未提供，旧记录保留；未自动更换模型", verifiedGeneration: false });
        }
        const error = adaptationError(items), attemptedAt = new Date(this.now()).toISOString();
        this.dependencies.write(`${cachePrefix}${scope.key}`, { scopeKey: scope.key, adapterRevision,
          checkedAt: error ? before.checkedAt : attemptedAt, lastAttemptedAt: attemptedAt, ...(error ? { error } : {}), items });
        if (error) this.errors.set(scope.key, error); else this.errors.delete(scope.key);
      } catch (cause) {
        const code = cause && typeof cause === "object" && "code" in cause && typeof cause.code === "string" && /^[A-Z0-9_]{1,80}$/.test(cause.code) ? `（${cause.code}）` : "";
        const reason = cause instanceof Error && cause.message === "INCOMPLETE_CATALOG" ? "模型条目不完整或配置无效" : `官方读取失败${code}`;
        if (this.dependencies.scope()?.key === scope.key) this.errors.set(scope.key, `官方模型目录同步未完成：${reason}，已保留上次完整目录；请重试`);
      }
      return this.status();
    })();
    this.pending = { key: scope.key, promise: run };
    try { return { ...await run, checking: false }; }
    finally { if (this.pending?.promise === run) this.pending = null; }
  }
}
