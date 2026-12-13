import { randomUUID } from "node:crypto";
import type { XinyingDatabase } from "../../core/database";
import type { AiConversation, AiConversationDetail, AiConversationHistoryInput, AiConversationHistoryPage, AiConversationSummary, AiExecutionRecord, AiGenerationPlan, AiGenerationPlanBackup, AiGenerationSubmission, AiMessage } from "../../shared/ai-contracts";
import type { AiApiProtocol, AiEngineMode, AiHarnessState, AiProviderProfile, AiProviderProfileInput, AiSavedModelEntry } from "../../shared/ai-harness-contracts";
import { inferApiProtocolForModel, inferModelReasoningEfforts } from "../../shared/ai-harness-contracts";
import { validateAiBaseUrl } from "./security";
import { validDirectorModel } from "./model-catalog";
import { AI_MODEL } from "../../shared/ai-contracts";
import { DEFAULT_AI_GENERATION_MODELS, validateAiGenerationModels, type AiGenerationModels } from "../../shared/ai-generation-models";
import { dynamicModelTargetMatches } from "../../shared/model-profiles";
import { aiConversationHistoryInputSchema, aiConversationRemovalInputSchema, aiConversationGroupChangeSchema, aiConversationOrganizationSchema } from "./conversation-history";
import type { AiConversationGroup, AiConversationGroupChange, AiConversationOrganization } from "../../shared/ai-contracts";

export interface AiSecretCodec { available(): boolean; encrypt(text: string): string; decrypt(text: string): string }
interface StoredProviderEntry {
  id: string;
  name: string;
  baseUrl: string;
  encryptedKey: string;
  api: AiApiProtocol;
  models: AiSavedModelEntry[];
}
interface StoredSettings {
  baseUrl: string;
  encryptedKey: string;
  model?: string;
  api?: AiApiProtocol;
  engineMode?: AiEngineMode;
  activeProviderId?: string;
  savedModels?: AiSavedModelEntry[];
  providers?: StoredProviderEntry[];
}
export interface ResolvedDirectorModelRoute {
  providerId: string | null;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  api: Exclude<AiApiProtocol, "auto">;
  configuredApi: AiApiProtocol;
}
const SETTINGS_KEY = "ai_director_api_v1";
const VALID_PROTOCOLS: readonly AiApiProtocol[] = ["auto", "openai-completions", "openai-responses", "anthropic-messages", "google-genai"];
function normalizeProtocol(value: unknown): AiApiProtocol {
  return typeof value === "string" && (VALID_PROTOCOLS as readonly string[]).includes(value) ? value as AiApiProtocol : "auto";
}
function normalizeEngineMode(value: unknown): AiEngineMode {
  return value === "codex" ? "codex" : "harness";
}
function sanitizeSavedModels(models: readonly AiSavedModelEntry[], providerId?: string): AiSavedModelEntry[] {
  const seen = new Set<string>();
  const out: AiSavedModelEntry[] = [];
  for (const item of models) {
    if (!item || !validDirectorModel(item.id)) continue;
    const id = item.id.trim();
    const key = (providerId ?? item.providerId ?? "") + ":" + id;
    if (seen.has(key)) continue;
    seen.add(key);
    const api = item.api ? normalizeProtocol(item.api) : undefined;
    const efforts = Array.isArray(item.efforts) && item.efforts.length ? item.efforts : inferModelReasoningEfforts(id);
    out.push({
      id,
      ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 120) } : {}),
      ...(api ? { api } : {}),
      ...(providerId ? { providerId } : item.providerId ? { providerId: item.providerId } : {}),
      ...(typeof item.reasoning === "boolean" ? { reasoning: item.reasoning } : efforts.length ? { reasoning: true } : {}),
      ...(efforts.length ? { efforts } : {}),
      ...(typeof item.contextWindow === "number" && Number.isFinite(item.contextWindow) && item.contextWindow > 0 ? { contextWindow: Math.round(item.contextWindow) } : {}),
      ...(typeof item.maxTokens === "number" && Number.isFinite(item.maxTokens) && item.maxTokens > 0 ? { maxTokens: Math.round(item.maxTokens) } : {}),
      ...(typeof item.vision === "boolean" ? { vision: item.vision } : {}),
    });
    if (out.length >= 200) break;
  }
  return out;
}
function defaultProviderName(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.replace(/^www\./, "") || "默认服务";
  } catch {
    return "默认服务";
  }
}

export class AiStore {
  constructor(readonly database: XinyingDatabase, private readonly codec: AiSecretCodec) {
    database.migrateSchema("ai-conversations", () => database.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_conversations (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ai_conversations_updated ON ai_conversations(updated_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS ai_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ai_messages_conversation ON ai_messages(conversation_id, created_at);
      CREATE TABLE IF NOT EXISTS ai_executions (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ai_executions_conversation ON ai_executions(conversation_id);
      CREATE TABLE IF NOT EXISTS ai_generation_plans (conversation_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_generation_plan_backups (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, created_at TEXT NOT NULL, data_json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ai_workbench_backups_conversation ON ai_generation_plan_backups(conversation_id, created_at);
      CREATE TABLE IF NOT EXISTS ai_generation_submissions (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, plan_id TEXT NOT NULL, plan_revision INTEGER NOT NULL,
        project_id TEXT NOT NULL, status TEXT NOT NULL, data_json TEXT NOT NULL, plan_json TEXT NOT NULL,
        UNIQUE(plan_id, plan_revision));
      CREATE INDEX IF NOT EXISTS ai_generation_submissions_project ON ai_generation_submissions(project_id, status);
      CREATE TABLE IF NOT EXISTS ai_generation_submission_jobs (submission_id TEXT NOT NULL, job_id TEXT NOT NULL, PRIMARY KEY(submission_id, job_id));
      CREATE INDEX IF NOT EXISTS ai_generation_submission_job ON ai_generation_submission_jobs(job_id);
    `));
    database.migrateSchema("ai-generation-repeat-intents", () => database.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_generation_repeat_intents (
        previous_submission_id TEXT PRIMARY KEY, submission_id TEXT NOT NULL UNIQUE);
    `));
    // Tombstones keep generation receipts, file audits, attachments and engine
    // histories intact. No remote deletion or filesystem cleanup is involved.
    database.migrateSchema("ai-conversation-trash", () => database.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_conversation_trash (conversation_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
    `));
    // Separate from engine/draft JSON: a late stream or draft write cannot
    // revert a user's organization choices. All changes remain local.
    database.migrateSchema("ai-conversation-organization", () => database.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_conversation_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_conversation_organization (conversation_id TEXT PRIMARY KEY, group_id TEXT, pinned INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'none', color TEXT NOT NULL DEFAULT 'none');
      CREATE INDEX IF NOT EXISTS ai_conversation_group_members ON ai_conversation_organization(group_id);
    `));
    database.migrateSchema("ai-harness-state", () => database.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_harness_state (conversation_id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    `));
    // Never leave an interrupted stream looking live after an application restart.
    database.db.prepare("UPDATE ai_messages SET data_json = json_set(data_json, '$.status', 'interrupted') WHERE json_extract(data_json, '$.status') = 'streaming'").run();
    // Preserve last observed elapsed time; app downtime is not execution time.
    database.db.prepare("UPDATE ai_executions SET data_json = json_set(data_json, '$.status', 'interrupted', '$.recovered', json('true')) WHERE json_extract(data_json, '$.status') = 'running'").run();
  }
  available(): boolean { return this.codec.available(); }
  private readStoredSettings(): StoredSettings | null {
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.value_json) as StoredSettings; } catch { return null; }
  }
  private writeStoredSettings(value: StoredSettings): void {
    this.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at")
      .run(SETTINGS_KEY, JSON.stringify(value), new Date().toISOString());
  }
  private decryptSecret(encryptedKey: string | undefined): string {
    if (!this.available() || !encryptedKey) return "";
    try { return this.codec.decrypt(encryptedKey); } catch { return ""; }
  }
  private normalizedProviders(stored: StoredSettings | null): StoredProviderEntry[] {
    if (!stored) return [];
    if (Array.isArray(stored.providers) && stored.providers.length) {
      return stored.providers.map(entry => ({
        id: entry.id,
        name: entry.name || defaultProviderName(entry.baseUrl),
        baseUrl: entry.baseUrl,
        encryptedKey: entry.encryptedKey,
        api: normalizeProtocol(entry.api),
        models: sanitizeSavedModels(entry.models ?? [], entry.id),
      }));
    }
    if (!stored.baseUrl) return [];
    const fallbackModels = sanitizeSavedModels(
      stored.savedModels?.length ? stored.savedModels : stored.model ? [{ id: stored.model }] : [],
      "default",
    );
    return [{
      id: "default",
      name: defaultProviderName(stored.baseUrl),
      baseUrl: stored.baseUrl,
      encryptedKey: stored.encryptedKey,
      api: normalizeProtocol(stored.api),
      models: fallbackModels,
    }];
  }
  settings(): { baseUrl: string; apiKey: string } {
    const stored = this.readStoredSettings();
    if (!stored) return { baseUrl: "https://api.openai.com/v1", apiKey: "" };
    const providers = this.normalizedProviders(stored);
    const active = providers.find(p => p.id === stored.activeProviderId) ?? providers[0];
    if (active) return { baseUrl: active.baseUrl, apiKey: this.decryptSecret(active.encryptedKey) };
    return { baseUrl: stored.baseUrl, apiKey: this.decryptSecret(stored.encryptedKey) };
  }
  apiProtocol(): AiApiProtocol {
    const stored = this.readStoredSettings();
    const providers = this.normalizedProviders(stored);
    const active = providers.find(p => p.id === stored?.activeProviderId) ?? providers[0];
    return normalizeProtocol(active?.api ?? stored?.api);
  }
  engineMode(): AiEngineMode {
    const stored = this.readStoredSettings();
    return normalizeEngineMode(stored ? stored.engineMode ?? "codex" : "harness");
  }
  setEngineMode(mode: AiEngineMode): void {
    const normalized = normalizeEngineMode(mode);
    const stored = this.readStoredSettings();
    if (!stored) {
      this.writeStoredSettings({ baseUrl: "https://api.openai.com/v1", encryptedKey: "", engineMode: normalized });
      return;
    }
    this.writeStoredSettings({ ...stored, engineMode: normalized });
  }
  activeProviderId(): string | null {
    const stored = this.readStoredSettings();
    const providers = this.normalizedProviders(stored);
    if (!providers.length) return null;
    return providers.find(p => p.id === stored?.activeProviderId)?.id ?? providers[0].id;
  }
  providerProfiles(): AiProviderProfile[] {
    const stored = this.readStoredSettings();
    return this.normalizedProviders(stored).map(entry => {
      const key = this.decryptSecret(entry.encryptedKey);
      return {
        id: entry.id,
        name: entry.name,
        baseUrl: entry.baseUrl,
        maskedKey: key ? "••••" + key.slice(-4) : "",
        hasKey: Boolean(key),
        api: entry.api,
        models: entry.models.map(item => ({ ...item, providerId: entry.id, baseUrl: entry.baseUrl })),
      };
    });
  }
  savedModels(): AiSavedModelEntry[] {
    const stored = this.readStoredSettings();
    const providers = this.normalizedProviders(stored);
    if (!providers.length) return [];
    const seen = new Set<string>();
    const out: AiSavedModelEntry[] = [];
    for (const provider of providers) {
      for (const item of provider.models) {
        const key = provider.id + ":" + item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ ...item, providerId: provider.id, baseUrl: provider.baseUrl });
      }
    }
    return out;
  }
  resolveModelRoute(modelOverride?: string, providerIdOverride?: string): ResolvedDirectorModelRoute {
    const stored = this.readStoredSettings();
    const providers = this.normalizedProviders(stored);
    const model = validDirectorModel(modelOverride) ? modelOverride : this.directorModel();
    let provider = providerIdOverride ? providers.find(p => p.id === providerIdOverride) : undefined;
    if (!provider && modelOverride) {
      provider = providers.find(p => p.id === stored?.activeProviderId && p.models.some(m => m.id === model))
        ?? providers.find(p => p.models.some(m => m.id === model));
    }
    if (!provider) provider = providers.find(p => p.id === stored?.activeProviderId) ?? providers[0];
    if (!provider) {
      return {
        providerId: null,
        providerName: "默认服务",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        model,
        api: inferApiProtocolForModel(model, "https://api.openai.com/v1"),
        configuredApi: "auto",
      };
    }
    const savedEntry = provider.models.find(m => m.id === model);
    const configuredApi = savedEntry?.api && savedEntry.api !== "auto" ? savedEntry.api : provider.api;
    const resolvedApi = configuredApi !== "auto" ? configuredApi : inferApiProtocolForModel(model, provider.baseUrl);
    return {
      providerId: provider.id,
      providerName: provider.name,
      baseUrl: provider.baseUrl,
      apiKey: this.decryptSecret(provider.encryptedKey),
      model,
      api: resolvedApi,
      configuredApi,
    };
  }
  allSecrets(): string[] {
    const stored = this.readStoredSettings();
    const secrets = new Set<string>();
    if (stored?.encryptedKey) {
      const k = this.decryptSecret(stored.encryptedKey);
      if (k) secrets.add(k);
    }
    for (const provider of this.normalizedProviders(stored)) {
      const k = this.decryptSecret(provider.encryptedKey);
      if (k) secrets.add(k);
    }
    return [...secrets];
  }
  directorModel(): string {
    const stored = this.readStoredSettings();
    const model = stored?.model;
    return validDirectorModel(model) ? model : AI_MODEL;
  }
  setDirectorModel(model: string, providerId?: string): void {
    if (!validDirectorModel(model)) throw Error("模型 ID 无效");
    const stored = this.readStoredSettings();
    if (!stored) throw Error("请先保存 AI 服务配置");
    const providers = this.normalizedProviders(stored);
    const targetProvider = (providerId ? providers.find(p => p.id === providerId) : undefined)
      ?? providers.find(p => p.id === stored.activeProviderId && p.models.some(m => m.id === model))
      ?? providers.find(p => p.models.some(m => m.id === model))
      ?? providers.find(p => p.id === stored.activeProviderId)
      ?? providers[0];
    if (!targetProvider) throw Error("请先保存 AI 服务配置");
    const nextProviders = providers.map(p => {
      if (p.id !== targetProvider.id) return p;
      const hasModel = p.models.some(m => m.id === model);
      return hasModel ? p : { ...p, models: sanitizeSavedModels([...p.models, { id: model }], p.id) };
    });
    const active = nextProviders.find(p => p.id === targetProvider.id)!;
    this.writeStoredSettings({
      ...stored,
      baseUrl: active.baseUrl,
      encryptedKey: active.encryptedKey,
      api: active.api,
      model,
      activeProviderId: active.id,
      savedModels: active.models,
      providers: nextProviders,
    });
  }
  saveModels(models: AiSavedModelEntry[], providerId?: string): void {
    const stored = this.readStoredSettings();
    if (!stored) throw Error("请先保存 AI 服务配置");
    const providers = this.normalizedProviders(stored);
    const targetId = providerId ?? stored.activeProviderId ?? providers[0]?.id;
    const target = providers.find(p => p.id === targetId);
    if (!target) throw Error("指定的 AI 服务配置不存在");
    const cleaned = sanitizeSavedModels(models, target.id);
    const nextProviders = providers.map(p => p.id === target.id ? { ...p, models: cleaned } : p);
    const currentModel = this.directorModel();
    const allIds = nextProviders.flatMap(p => p.models.map(m => m.id));
    const nextModel = allIds.includes(currentModel) ? currentModel : cleaned[0]?.id ?? currentModel;
    this.writeStoredSettings({
      ...stored,
      model: nextModel,
      savedModels: target.id === (stored.activeProviderId ?? providers[0]?.id) ? cleaned : stored.savedModels,
      providers: nextProviders,
    });
  }
  saveProvider(input: AiProviderProfileInput): string {
    const url = validateAiBaseUrl(input.baseUrl);
    const name = input.name.trim().slice(0, 60) || defaultProviderName(url);
    const api = normalizeProtocol(input.api);
    const stored = this.readStoredSettings();
    const providers = this.normalizedProviders(stored);
    const existing = input.id ? providers.find(p => p.id === input.id) : undefined;
    if (existing && url !== existing.baseUrl && !input.apiKey?.trim()) {
      throw new Error("更换服务地址时必须重新输入该服务的 API Key，避免误发原密钥");
    }
    const previousKey = existing ? this.decryptSecret(existing.encryptedKey) : "";
    const nextKey = input.apiKey?.trim() || previousKey;
    if (!nextKey || nextKey.length < 8 || nextKey.length > 8192 || /\s/.test(nextKey)) {
      throw new Error("请输入有效的 API Key");
    }
    if (!this.available()) throw new Error("系统安全存储不可用，未保存 API Key");
    const id = existing?.id ?? randomUUID();
    const cleanedModels = sanitizeSavedModels(input.models?.length ? input.models : existing?.models ?? [], id);
    const entry: StoredProviderEntry = {
      id,
      name,
      baseUrl: url,
      encryptedKey: this.codec.encrypt(nextKey),
      api,
      models: cleanedModels,
    };
    const nextProviders = existing
      ? providers.map(p => p.id === id ? entry : p)
      : [...providers, entry];
    const activeId = stored?.activeProviderId && nextProviders.some(p => p.id === stored.activeProviderId) ? stored.activeProviderId : id;
    const active = nextProviders.find(p => p.id === activeId)!;
    const currentModel = stored?.model && validDirectorModel(stored.model) ? stored.model : cleanedModels[0]?.id ?? AI_MODEL;
    this.writeStoredSettings({
      ...stored,
      baseUrl: active.baseUrl,
      encryptedKey: active.encryptedKey,
      api: active.api,
      engineMode: this.engineMode(),
      model: currentModel,
      activeProviderId: active.id,
      savedModels: active.models,
      providers: nextProviders,
    });
    return id;
  }
  removeProvider(providerId: string): void {
    const stored = this.readStoredSettings();
    if (!stored) return;
    const providers = this.normalizedProviders(stored).filter(p => p.id !== providerId);
    if (!providers.length) { this.clearKey(); return; }
    const active = providers.find(p => p.id === stored.activeProviderId) ?? providers[0];
    const allIds = providers.flatMap(p => p.models.map(m => m.id));
    const currentModel = this.directorModel();
    const nextModel = allIds.includes(currentModel) ? currentModel : active.models[0]?.id ?? AI_MODEL;
    this.writeStoredSettings({
      ...stored,
      baseUrl: active.baseUrl,
      encryptedKey: active.encryptedKey,
      api: active.api,
      model: nextModel,
      activeProviderId: active.id,
      savedModels: active.models,
      providers,
    });
  }
  configure(baseUrl: string, apiKey?: string, options?: { api?: AiApiProtocol; engineMode?: AiEngineMode }): void {
    const url = validateAiBaseUrl(baseUrl);
    const previous = this.settings();
    if (url !== previous.baseUrl && !apiKey?.trim()) throw new Error("更换服务地址时必须重新输入该服务的 API Key，避免误发原密钥");
    const nextKey = apiKey?.trim() || previous.apiKey;
    if (!nextKey || nextKey.length < 8 || nextKey.length > 8192 || /\s/.test(nextKey)) throw new Error("请输入有效的 API Key");
    if (!this.available()) throw new Error("系统安全存储不可用，未保存 API Key");
    const stored = this.readStoredSettings();
    const providers = this.normalizedProviders(stored);
    const activeId = stored?.activeProviderId ?? providers[0]?.id ?? "default";
    const existing = providers.find(p => p.id === activeId);
    const api = options?.api !== undefined ? normalizeProtocol(options.api) : (existing?.api ?? normalizeProtocol(stored?.api));
    const engineMode = options?.engineMode !== undefined ? normalizeEngineMode(options.engineMode) : this.engineMode();
    const keepModels = url === previous.baseUrl ? (existing?.models ?? sanitizeSavedModels(stored?.savedModels ?? [], activeId)) : [];
    const nextModel = url === previous.baseUrl ? this.directorModel() : AI_MODEL;
    const encryptedKey = this.codec.encrypt(nextKey);
    const updatedProvider: StoredProviderEntry = {
      id: activeId,
      name: existing?.name && url === previous.baseUrl ? existing.name : defaultProviderName(url),
      baseUrl: url,
      encryptedKey,
      api,
      models: keepModels,
    };
    const nextProviders = existing ? providers.map(p => p.id === activeId ? updatedProvider : p) : [...providers, updatedProvider];
    const value: StoredSettings = {
      baseUrl: url,
      encryptedKey,
      api,
      engineMode,
      activeProviderId: activeId,
      savedModels: keepModels,
      providers: nextProviders,
      ...(url === previous.baseUrl ? { model: nextModel } : {}),
    };
    this.writeStoredSettings(value);
  }
  clearKey(): void { this.database.db.prepare("DELETE FROM settings WHERE key = ?").run(SETTINGS_KEY); }
  harnessState(conversationId: string): AiHarnessState {
    const row = this.database.db.prepare("SELECT data_json FROM ai_harness_state WHERE conversation_id = ?").get(conversationId) as { data_json: string } | undefined;
    if (!row) return { planMode: false, todos: [], pendingQuestion: null, subagents: [], queue: [] };
    try {
      const parsed = JSON.parse(row.data_json) as Partial<AiHarnessState>;
      return {
        planMode: Boolean(parsed.planMode),
        ...(parsed.planSummary ? { planSummary: parsed.planSummary } : {}),
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        pendingQuestion: null,
        subagents: Array.isArray(parsed.subagents) ? parsed.subagents.slice(-20) : [],
        queue: [],
      };
    } catch {
      return { planMode: false, todos: [], pendingQuestion: null, subagents: [], queue: [] };
    }
  }
  saveHarnessState(conversationId: string, state: AiHarnessState): void {
    const persisted = {
      planMode: state.planMode,
      ...(state.planSummary ? { planSummary: state.planSummary } : {}),
      todos: state.todos.slice(0, 100),
      subagents: state.subagents.slice(-20),
    };
    this.database.db.prepare("INSERT INTO ai_harness_state (conversation_id, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at")
      .run(conversationId, JSON.stringify(persisted), new Date().toISOString());
  }
  list(): AiConversation[] {
    const rows = this.database.db.prepare("SELECT data_json FROM ai_conversations WHERE NOT EXISTS (SELECT 1 FROM ai_conversation_trash WHERE conversation_id = ai_conversations.id) ORDER BY updated_at DESC, id DESC LIMIT 200").all() as Array<{ data_json: string }>;
    return rows.map(row => JSON.parse(row.data_json));
  }
  history(input: AiConversationHistoryInput = {}): AiConversationHistoryPage {
    const parsed = aiConversationHistoryInputSchema.parse(input), query = parsed.query?.trim() ?? "", cursor = parsed.cursor;
    if (cursor && (cursor.query !== query || Boolean(cursor.deleted) !== Boolean(parsed.deleted) || cursor.groupId !== parsed.groupId)) throw Error("对话分页的搜索条件已变化，请重新搜索");
    const conditions = [`${parsed.deleted ? "" : "NOT "}EXISTS (SELECT 1 FROM ai_conversation_trash WHERE conversation_id = ai_conversations.id)`], parameters: Array<string | number> = [];
    if (query) {
      // instr is literal, not LIKE: %, _, backslashes and SQL punctuation are not wildcards.
      conditions.push("instr(lower(json_extract(data_json, '$.title')), lower(?)) > 0"); parameters.push(query);
    }
    if (parsed.groupId !== undefined) {
      conditions.push(parsed.groupId === null ? "o.group_id IS NULL" : "o.group_id = ?");
      if (parsed.groupId !== null) parameters.push(parsed.groupId);
    }
    if (cursor) {
      conditions.push("(COALESCE(o.pinned, 0) < ? OR (COALESCE(o.pinned, 0) = ? AND (updated_at < ? OR (updated_at = ? AND ai_conversations.id < ?))))");
      parameters.push(cursor.pinned ? 1 : 0, cursor.pinned ? 1 : 0, cursor.updatedAt, cursor.updatedAt, cursor.id);
    }
    const rows = this.database.db.prepare(`SELECT ai_conversations.id, json_extract(data_json, '$.title') AS title,
      json_extract(data_json, '$.projectId') AS projectId, json_extract(data_json, '$.createdAt') AS createdAt, updated_at AS updatedAt
      , o.conversation_id AS organized, o.group_id AS groupId, o.pinned, o.status, o.color
      FROM ai_conversations LEFT JOIN ai_conversation_organization o ON o.conversation_id = ai_conversations.id
      WHERE ${conditions.join(" AND ")} ORDER BY COALESCE(o.pinned, 0) DESC, updated_at DESC, ai_conversations.id DESC LIMIT 51`).all(...parameters) as Array<AiConversationSummary & { organized: string | null }>;
    for (const row of rows) {
      if (row.organized) row.pinned = Boolean(row.pinned);
      else { delete row.groupId; delete row.pinned; delete row.status; delete row.color; }
      delete (row as Partial<typeof row>).organized;
    }
    const items = rows.slice(0, 50), last = items.at(-1);
    const groups = this.conversationGroups();
    return { items, ...(groups.length ? { groups } : {}), nextCursor: rows.length > 50 && last ? { updatedAt: last.updatedAt, id: last.id, query, ...(last.pinned ? { pinned: true } : {}), ...(parsed.groupId !== undefined ? { groupId: parsed.groupId } : {}), ...(parsed.deleted ? { deleted: true as const } : {}) } : null };
  }
  conversationGroups(): AiConversationGroup[] {
    return (this.database.db.prepare(`SELECT g.id, g.name, g.pinned, (SELECT count(*) FROM ai_conversation_organization o
      JOIN ai_conversations c ON c.id = o.conversation_id WHERE o.group_id = g.id AND NOT EXISTS
      (SELECT 1 FROM ai_conversation_trash t WHERE t.conversation_id = c.id)) AS count
      FROM ai_conversation_groups g ORDER BY g.pinned DESC, g.created_at, g.id`).all() as AiConversationGroup[]).map(group => ({ ...group, pinned: Boolean(group.pinned) }));
  }
  changeConversationGroup(input: AiConversationGroupChange): void {
    const value = aiConversationGroupChangeSchema.parse(input);
    this.database.transaction(() => {
      if (value.action === "create") {
        if (this.conversationGroups().length >= 100) throw Error("最多创建100个本机分组");
        this.database.db.prepare("INSERT INTO ai_conversation_groups (id, name, created_at) VALUES (?, ?, ?)").run(randomUUID(), value.name, new Date().toISOString());
      } else {
        if (!this.database.db.prepare("SELECT 1 FROM ai_conversation_groups WHERE id = ?").get(value.id)) throw Error("分组已不存在，请刷新");
        if (value.action === "remove") {
          this.database.db.prepare("UPDATE ai_conversation_organization SET group_id = NULL WHERE group_id = ?").run(value.id);
          this.database.db.prepare("DELETE FROM ai_conversation_groups WHERE id = ?").run(value.id);
        } else {
          if (value.name !== undefined) this.database.db.prepare("UPDATE ai_conversation_groups SET name = ? WHERE id = ?").run(value.name, value.id);
          if (value.pinned !== undefined) this.database.db.prepare("UPDATE ai_conversation_groups SET pinned = ? WHERE id = ?").run(Number(value.pinned), value.id);
        }
      }
    });
  }
  organizeConversation(id: string, input: AiConversationOrganization): AiConversationSummary {
    const value = aiConversationOrganizationSchema.parse(input), conversation = this.getConversation(id);
    return this.database.transaction(() => {
      if (value.groupId && !this.database.db.prepare("SELECT 1 FROM ai_conversation_groups WHERE id = ?").get(value.groupId)) throw Error("分组已不存在，请刷新");
      this.database.db.prepare("INSERT OR IGNORE INTO ai_conversation_organization (conversation_id) VALUES (?)").run(id);
      for (const [key, column] of [["groupId", "group_id"], ["pinned", "pinned"], ["status", "status"], ["color", "color"]] as const) {
        if (value[key] !== undefined) this.database.db.prepare(`UPDATE ai_conversation_organization SET ${column} = ? WHERE conversation_id = ?`).run(key === "pinned" ? Number(value[key]) : value[key], id);
      }
      const metadata = this.database.db.prepare("SELECT group_id AS groupId, pinned, status, color FROM ai_conversation_organization WHERE conversation_id = ?").get(id) as AiConversationOrganization;
      const { title, projectId, createdAt, updatedAt } = conversation;
      return { id, title, projectId, createdAt, updatedAt, ...metadata, pinned: Boolean(metadata.pinned) };
    });
  }
  setConversationsDeleted(ids: string[], deleted: boolean): string[] {
    const input = aiConversationRemovalInputSchema.parse({ ids, confirm: true });
    return this.database.transaction(() => {
      // Validate the complete batch before writing; unknown IDs never cause a
      // partial delete. Repeating the same confirmed action is idempotent.
      const exists = this.database.db.prepare("SELECT 1 FROM ai_conversations WHERE id = ?");
      for (const id of input.ids) if (!exists.get(id)) throw Error("部分 AI 对话不存在，请刷新列表后重试");
      const write = this.database.db.prepare(deleted
        ? "INSERT OR IGNORE INTO ai_conversation_trash (conversation_id, deleted_at) VALUES (?, ?)"
        : "DELETE FROM ai_conversation_trash WHERE conversation_id = ?");
      const now = new Date().toISOString();
      for (const id of input.ids) deleted ? write.run(id, now) : write.run(id);
      return input.ids;
    });
  }
  create(projectId?: string): AiConversationDetail {
    const now = new Date().toISOString();
    const conversation: AiConversation = { id: randomUUID(), title: "新的导演对话", projectId: projectId || null, engineThreadId: null, workspace: null, draft: "", draftVersion: randomUUID(), createdAt: now, updatedAt: now };
    this.saveConversation(conversation);
    return { conversation, messages: [] };
  }
  getConversation(id: string): AiConversation {
    const row = this.database.db.prepare("SELECT data_json FROM ai_conversations WHERE id = ? AND NOT EXISTS (SELECT 1 FROM ai_conversation_trash WHERE conversation_id = ai_conversations.id)").get(id) as { data_json: string } | undefined;
    if (!row) {
      if (this.database.db.prepare("SELECT 1 FROM ai_conversation_trash WHERE conversation_id = ?").get(id)) throw new Error("AI_CONVERSATION_REMOVED · AI 对话已删除，可从“最近删除”恢复");
      throw new Error("AI 对话不存在");
    }
    return JSON.parse(row.data_json);
  }
  get(id: string, beforeMessageId?: string): AiConversationDetail {
    const conversation = this.getConversation(id);
    let before = Number.MAX_SAFE_INTEGER;
    if (beforeMessageId) {
      const anchor = this.database.db.prepare("SELECT rowid AS position FROM ai_messages WHERE id = ? AND conversation_id = ?").get(beforeMessageId, id) as { position: number } | undefined;
      if (!anchor) throw new Error("历史游标不属于该对话，请重新加载");
      before = anchor.position;
    }
    const rows = this.database.db.prepare("SELECT data_json FROM ai_messages WHERE conversation_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT 51").all(id, before) as Array<{ data_json: string }>;
    const messages: AiMessage[] = rows.slice(0, 50).map(row => JSON.parse(row.data_json)).reverse();
    const ids = messages.map(message => message.id);
    if (!beforeMessageId) {
      const latest = this.database.db.prepare("SELECT id FROM ai_executions WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1").get(id) as { id: string } | undefined;
      if (latest) ids.push(latest.id);
    }
    const executions = ids.length ? (this.database.db.prepare(`SELECT data_json FROM ai_executions WHERE conversation_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`).all(id, ...ids) as Array<{ data_json: string }>).map(row => JSON.parse(row.data_json) as AiExecutionRecord) : [];
    return { conversation, messages, ...(executions.length ? { executions } : {}), olderCursor: rows.length > 50 ? messages[0].id : null, generationPlan: this.generationPlan(id), generationSubmission: this.latestSubmission(id) };
  }
  assertReplyRetry(conversationId: string, messageId: string): void {
    const conversation = this.getConversation(conversationId);
    if (!conversation.engineThreadId) throw Error("原 AI 引擎历史不可用；请保留现有记录，通过新消息继续创作，不会猜测或重放原操作");
    const rows = this.database.db.prepare("SELECT data_json FROM ai_messages WHERE conversation_id = ? AND COALESCE(json_extract(data_json, '$.operation'), '') != 'generation-delivery' ORDER BY rowid DESC LIMIT 2").all(conversationId) as Array<{ data_json: string }>;
    const [assistant, user] = rows.map(row => JSON.parse(row.data_json) as AiMessage);
    if (!assistant || assistant.operation === "context-compaction" || assistant.id !== messageId || assistant.conversationId !== conversationId || assistant.role !== "assistant" || !["failed", "interrupted"].includes(assistant.status)
      || !user || user.conversationId !== conversationId || user.role !== "user" || user.status !== "completed") throw Error("只能重试当前对话最后一条失败或已停止的回复；记录已变化，请先刷新，不会自动重复请求");
  }
  saveExecution(record: AiExecutionRecord): void {
    this.database.db.prepare("INSERT INTO ai_executions (id, conversation_id, data_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json WHERE conversation_id = excluded.conversation_id")
      .run(record.id, record.conversationId, JSON.stringify(record));
  }
  generationPlan(conversationId: string): AiGenerationPlan | null {
    this.getConversation(conversationId);
    const row = this.database.db.prepare("SELECT data_json FROM ai_generation_plans WHERE conversation_id = ?").get(conversationId) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) : null;
  }
  saveGenerationPlan(plan: AiGenerationPlan, expectedRevision: number): void {
    this.database.transaction(() => {
      this.getConversation(plan.conversationId);
      if ((this.generationPlan(plan.conversationId)?.revision ?? 0) !== expectedRevision) throw new Error("生成方案已被修改，请重新加载后再保存，未覆盖新版本");
      if (plan.revision !== expectedRevision + 1) throw new Error("生成方案版本无效");
      this.database.db.prepare(`INSERT INTO ai_generation_plans (conversation_id, revision, data_json) VALUES (?, ?, ?)
        ON CONFLICT(conversation_id) DO UPDATE SET revision = excluded.revision, data_json = excluded.data_json`)
        .run(plan.conversationId, plan.revision, JSON.stringify(plan));
    });
  }
  backupGenerationWorkbench(conversationId: string, value: AiGenerationPlanBackup, id = randomUUID()): string {
    this.getConversation(conversationId);
    this.database.db.prepare("INSERT INTO ai_generation_plan_backups (id, conversation_id, created_at, data_json) VALUES (?, ?, ?, ?)")
      .run(id, conversationId, new Date().toISOString(), JSON.stringify(value));
    return id;
  }
  generationWorkbenchBackup(conversationId: string, backupId: string): { id: string; createdAt: string; value: AiGenerationPlanBackup } {
    this.getConversation(conversationId);
    const row = this.database.db.prepare("SELECT id, created_at, data_json FROM ai_generation_plan_backups WHERE id = ? AND conversation_id = ?").get(backupId, conversationId) as { id: string; created_at: string; data_json: string } | undefined;
    if (!row) throw new Error("工作台备份不存在或不属于此 AI 对话");
    return { id: row.id, createdAt: row.created_at, value: JSON.parse(row.data_json) };
  }
  generationWorkbenchBackups(conversationId: string, cursor?: string) {
    this.getConversation(conversationId);
    let before = Number.MAX_SAFE_INTEGER;
    if (cursor) {
      const anchor = this.database.db.prepare("SELECT rowid AS position FROM ai_generation_plan_backups WHERE id = ? AND conversation_id = ?").get(cursor, conversationId) as { position: number } | undefined;
      if (!anchor) throw new Error("备份游标不属于此 AI 对话，请重新加载");
      before = anchor.position;
    }
    const rows = this.database.db.prepare("SELECT id, created_at, data_json FROM ai_generation_plan_backups WHERE conversation_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT 31").all(conversationId, before) as Array<{ id: string; created_at: string; data_json: string }>;
    return { items: rows.slice(0, 30).map(row => ({ id: row.id, createdAt: row.created_at, value: JSON.parse(row.data_json) as AiGenerationPlanBackup })), nextCursor: rows.length > 30 ? rows[29].id : null };
  }
  submissionForPlan(planId: string, revision: number): AiGenerationSubmission | null {
    const row = this.database.db.prepare("SELECT data_json FROM ai_generation_submissions WHERE plan_id = ? AND plan_revision = ?").get(planId, revision) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) : null;
  }
  latestSubmission(conversationId: string): AiGenerationSubmission | null {
    this.getConversation(conversationId);
    const row = this.database.db.prepare("SELECT data_json FROM ai_generation_submissions WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1").get(conversationId) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) : null;
  }
  repeatedSubmission(previousSubmissionId: string): AiGenerationSubmission | null {
    const row = this.database.db.prepare(`SELECT s.data_json FROM ai_generation_repeat_intents r
      JOIN ai_generation_submissions s ON s.id = r.submission_id WHERE r.previous_submission_id = ?`)
      .get(previousSubmissionId) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) : null;
  }
  submissionsForConversation(conversationId: string): AiGenerationSubmission[] {
    this.getConversation(conversationId);
    return (this.database.db.prepare("SELECT data_json FROM ai_generation_submissions WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 50")
      .all(conversationId) as Array<{ data_json: string }>).map(row => JSON.parse(row.data_json));
  }
  submission(id: string): { submission: AiGenerationSubmission; plan: AiGenerationPlan } {
    const row = this.database.db.prepare("SELECT data_json, plan_json FROM ai_generation_submissions WHERE id = ?").get(id) as { data_json: string; plan_json: string } | undefined;
    if (!row) throw new Error("生成提交记录不存在");
    return { submission: JSON.parse(row.data_json), plan: JSON.parse(row.plan_json) };
  }
  pendingSubmissions(projectId: string): AiGenerationSubmission[] {
    const rows = this.database.db.prepare("SELECT data_json FROM ai_generation_submissions WHERE project_id = ? AND status IN ('running', 'attention')").all(projectId) as Array<{ data_json: string }>;
    return rows.map(row => JSON.parse(row.data_json));
  }
  createSubmission(submission: AiGenerationSubmission, plan: AiGenerationPlan): void {
    this.database.transaction(() => {
      this.database.db.prepare("INSERT INTO ai_generation_submissions (id, conversation_id, plan_id, plan_revision, project_id, status, data_json, plan_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(submission.id, submission.conversationId, submission.planId, submission.planRevision, submission.target.localProjectId, submission.status, JSON.stringify(submission), JSON.stringify(plan));
      if (submission.repeatedFromSubmissionId) this.database.db.prepare("INSERT INTO ai_generation_repeat_intents (previous_submission_id, submission_id) VALUES (?, ?)")
        .run(submission.repeatedFromSubmissionId, submission.id);
    });
  }
  saveSubmission(submission: AiGenerationSubmission): void {
    this.database.db.prepare("UPDATE ai_generation_submissions SET status = ?, data_json = ? WHERE id = ?").run(submission.status, JSON.stringify(submission), submission.id);
  }
  linkSubmissionJobs(submissionId: string, jobIds: string[]): void {
    const insert = this.database.db.prepare("INSERT OR IGNORE INTO ai_generation_submission_jobs (submission_id, job_id) VALUES (?, ?)");
    for (const id of jobIds) insert.run(submissionId, id);
  }
  submissionsForJob(jobId: string): Array<{ submission: AiGenerationSubmission; plan: AiGenerationPlan }> {
    const rows = this.database.db.prepare("SELECT s.data_json, s.plan_json FROM ai_generation_submissions s JOIN ai_generation_submission_jobs j ON j.submission_id = s.id WHERE j.job_id = ?").all(jobId) as Array<{ data_json: string; plan_json: string }>;
    return rows.map(row => ({ submission: JSON.parse(row.data_json), plan: JSON.parse(row.plan_json) }));
  }
  saveConversation(value: AiConversation): void {
    this.database.db.prepare(`INSERT INTO ai_conversations (id, data_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`)
      .run(value.id, JSON.stringify(value), value.updatedAt);
  }
  update(id: string, input: Partial<AiConversation>): AiConversation {
    const current = this.getConversation(id);
    const value = { ...current, ...input, id, updatedAt: new Date().toISOString(),
      draftVersion: Object.hasOwn(input, "draft") ? randomUUID() : current.draftVersion };
    this.saveConversation(value); return value;
  }
  /** Activate the single-Agent policy without rewriting historical plans or receipts. */
  ensureGenerationModels(id: string): AiConversation {
    const current = this.getConversation(id);
    // Reading an old conversation must not fail after its account/catalog
    // changes. New selections and every submission are checked separately.
    if (current.generationModels) return current;
    return this.update(id, { generationModels: { ...DEFAULT_AI_GENERATION_MODELS }, generationModelsRevision: 1 });
  }
  setGenerationModels(id: string, models: AiGenerationModels, expectedRevision: number): AiConversation {
    const value = validateAiGenerationModels(models);
    return this.database.transaction(() => {
      const current = this.getConversation(id);
      const savedProject = current.projectId ? this.database.db.prepare("SELECT platform_url FROM projects WHERE id = ?").get(current.projectId) as { platform_url: string } | undefined : undefined;
      const target = current.generationTarget?.platformUrl ?? savedProject?.platform_url;
      if (![value.imageModel, value.videoModel].every(name => dynamicModelTargetMatches(name, target))) throw Error("动态模型目录与本对话生成目标不同，请先同步当前项目模型；未改变原模型");
      if ((current.generationModelsRevision ?? 0) !== expectedRevision) throw Error("模型选择已变化，请重新打开当前对话后再选择；未覆盖");
      if (JSON.stringify(current.generationModels) === JSON.stringify(value)) return current;
      return this.update(id, { generationModels: value, generationModelsRevision: expectedRevision + 1 });
    });
  }
  /** Consume only the exact persisted edit seen when send preparation began.
   * A newer edit can contain identical text and must survive even if its
   * renderer has already navigated away before the engine receipt arrives. */
  consumeSubmittedDraft(id: string, text: string, version: string | undefined, attachmentIds: readonly string[]): void {
    this.database.transaction(() => {
      const current = this.getConversation(id);
      this.update(id, {
        ...(current.draftVersion === version && current.draft.trim() === text ? { draft: "" } : {}),
        draftAttachments: (current.draftAttachments ?? []).filter(item => !attachmentIds.includes(item.id)),
      });
    });
  }
  saveMessage(message: AiMessage): void {
    if (Buffer.byteLength(message.text, "utf8") > 4 * 1024 * 1024) throw new Error("单条 AI 回复超过保存限制");
    this.database.db.prepare(`INSERT INTO ai_messages (id, conversation_id, data_json, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`).run(message.id, message.conversationId, JSON.stringify(message), message.createdAt);
  }
  message(conversationId: string, messageId: string): AiMessage {
    this.getConversation(conversationId);
    const row = this.database.db.prepare("SELECT data_json FROM ai_messages WHERE id = ? AND conversation_id = ?").get(messageId, conversationId) as { data_json: string } | undefined;
    if (!row) throw new Error("消息不存在或不属于此 AI 对话");
    return JSON.parse(row.data_json);
  }
  imageEditMessage(requestId: string, requireFree = false): AiMessage | null {
    const row = this.database.db.prepare("SELECT data_json FROM ai_messages WHERE id = ?").get(requestId) as { data_json: string } | undefined;
    if (!row) return null;
    const message = JSON.parse(row.data_json) as AiMessage;
    if (message.operation !== "generation-delivery" || !message.imageEdit) {
      if (requireFree) throw Error("改图请求编号已被其他操作使用，未覆盖记录");
      return null;
    }
    this.getConversation(message.conversationId);
    return message;
  }
  imageEditMessages(conversationId: string): AiMessage[] {
    this.getConversation(conversationId);
    return (this.database.db.prepare("SELECT data_json FROM ai_messages WHERE conversation_id = ? AND json_type(data_json, '$.imageEdit') = 'object' ORDER BY rowid").all(conversationId) as Array<{ data_json: string }>).map(row => JSON.parse(row.data_json));
  }
}
