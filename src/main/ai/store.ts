import { randomUUID } from "node:crypto";
import type { XinyingDatabase } from "../../core/database";
import type { AiConversation, AiConversationDetail, AiConversationHistoryInput, AiConversationHistoryPage, AiConversationSummary, AiExecutionRecord, AiGenerationPlan, AiGenerationPlanBackup, AiGenerationSubmission, AiMessage } from "../../shared/ai-contracts";
import { validateAiBaseUrl } from "./security";
import { aiConversationHistoryInputSchema } from "./conversation-history";

export interface AiSecretCodec { available(): boolean; encrypt(text: string): string; decrypt(text: string): string }
interface StoredSettings { baseUrl: string; encryptedKey: string }
const SETTINGS_KEY = "ai_director_api_v1";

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
    // Never leave an interrupted stream looking live after an application restart.
    database.db.prepare("UPDATE ai_messages SET data_json = json_set(data_json, '$.status', 'interrupted') WHERE json_extract(data_json, '$.status') = 'streaming'").run();
    // Preserve last observed elapsed time; app downtime is not execution time.
    database.db.prepare("UPDATE ai_executions SET data_json = json_set(data_json, '$.status', 'interrupted', '$.recovered', json('true')) WHERE json_extract(data_json, '$.status') = 'running'").run();
  }
  available(): boolean { return this.codec.available(); }
  settings(): { baseUrl: string; apiKey: string } {
    const row = this.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) return { baseUrl: "https://api.openai.com/v1", apiKey: "" };
    const stored = JSON.parse(row.value_json) as StoredSettings;
    let apiKey = "";
    if (this.available() && stored.encryptedKey) {
      try { apiKey = this.codec.decrypt(stored.encryptedKey); } catch { /* Explicitly report unconfigured on keychain/device mismatch. */ }
    }
    return { baseUrl: stored.baseUrl, apiKey };
  }
  configure(baseUrl: string, apiKey?: string): void {
    const url = validateAiBaseUrl(baseUrl);
    const previous = this.settings();
    if (url !== previous.baseUrl && !apiKey?.trim()) throw new Error("更换服务地址时必须重新输入该服务的 API Key，避免误发原密钥");
    const nextKey = apiKey?.trim() || previous.apiKey;
    if (!nextKey || nextKey.length < 8 || nextKey.length > 8192 || /\s/.test(nextKey)) throw new Error("请输入有效的 API Key");
    if (!this.available()) throw new Error("系统安全存储不可用，未保存 API Key");
    const value: StoredSettings = { baseUrl: url, encryptedKey: this.codec.encrypt(nextKey) };
    this.database.db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
      .run(SETTINGS_KEY, JSON.stringify(value), new Date().toISOString());
  }
  clearKey(): void { this.database.db.prepare("DELETE FROM settings WHERE key = ?").run(SETTINGS_KEY); }
  list(): AiConversation[] {
    const rows = this.database.db.prepare("SELECT data_json FROM ai_conversations ORDER BY updated_at DESC, id DESC LIMIT 200").all() as Array<{ data_json: string }>;
    return rows.map(row => JSON.parse(row.data_json));
  }
  history(input: AiConversationHistoryInput = {}): AiConversationHistoryPage {
    const parsed = aiConversationHistoryInputSchema.parse(input), query = parsed.query?.trim() ?? "", cursor = parsed.cursor;
    if (cursor && cursor.query !== query) throw Error("对话分页的搜索条件已变化，请重新搜索");
    const conditions: string[] = [], parameters: string[] = [];
    if (query) {
      // instr is literal, not LIKE: %, _, backslashes and SQL punctuation are not wildcards.
      conditions.push("instr(lower(json_extract(data_json, '$.title')), lower(?)) > 0"); parameters.push(query);
    }
    if (cursor) {
      conditions.push("(updated_at < ? OR (updated_at = ? AND id < ?))"); parameters.push(cursor.updatedAt, cursor.updatedAt, cursor.id);
    }
    const rows = this.database.db.prepare(`SELECT id, json_extract(data_json, '$.title') AS title,
      json_extract(data_json, '$.projectId') AS projectId, json_extract(data_json, '$.createdAt') AS createdAt, updated_at AS updatedAt
      FROM ai_conversations ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ORDER BY updated_at DESC, id DESC LIMIT 51`).all(...parameters) as AiConversationSummary[];
    const items = rows.slice(0, 50), last = items.at(-1);
    return { items, nextCursor: rows.length > 50 && last ? { updatedAt: last.updatedAt, id: last.id, query } : null };
  }
  create(projectId?: string): AiConversationDetail {
    const now = new Date().toISOString();
    const conversation: AiConversation = { id: randomUUID(), title: "新的导演对话", projectId: projectId || null, engineThreadId: null, workspace: null, draft: "", draftVersion: randomUUID(), createdAt: now, updatedAt: now };
    this.saveConversation(conversation);
    return { conversation, messages: [] };
  }
  getConversation(id: string): AiConversation {
    const row = this.database.db.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(id) as { data_json: string } | undefined;
    if (!row) throw new Error("AI 对话不存在");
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
    const rows = this.database.db.prepare("SELECT data_json FROM ai_messages WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 2").all(conversationId) as Array<{ data_json: string }>;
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
    this.database.db.prepare("INSERT INTO ai_generation_submissions (id, conversation_id, plan_id, plan_revision, project_id, status, data_json, plan_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(submission.id, submission.conversationId, submission.planId, submission.planRevision, submission.target.localProjectId, submission.status, JSON.stringify(submission), JSON.stringify(plan));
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
}
