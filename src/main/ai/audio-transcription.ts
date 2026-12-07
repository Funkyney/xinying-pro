import { createHash } from "node:crypto";
import { z } from "zod";
import { AI_TRANSCRIPTION_MODEL, type AiTranscriptionConfirmation, type AiTranscriptionInput, type AiTranscriptionReceipt, type AiTranscriptionStatus, type AiTranscriptionSummary, type AiTranscriptionView, type AiTranscriptionStorageEntry, type AiTranscriptionStoragePage, type AiTranscriptionStorageInspection, type AiTranscriptionStorageClearResult } from "../../shared/audio-transcription";
import { aiAudioRangeSchema, type PreparedAiAudio } from "./audio-preparation";
import type { AiAttachmentArchive } from "./attachment-archive";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import type { AiStore } from "./store";
import type { AiWorkspaceService } from "./workspace";
import { validateAiBaseUrl } from "./security";
import { hasAiFullAccess } from "../../shared/ai-access";

const SETTING = "ai_director_audio_transcription_v1";
const inputSchema = z.object({ requestId: z.string().uuid(), path: z.string().min(1).max(2048).optional(),
  attachment: z.object({ messageId: z.string().uuid(), attachmentId: z.string().uuid() }).strict().optional(),
  startSeconds: z.number().finite().min(0).max(86_400).optional(), endSeconds: z.number().finite().positive().max(86_400).optional() }).strict();
export const aiTranscriptionInputSchema = inputSchema.superRefine((value, ctx) => {
  if (Boolean(value.path) === Boolean(value.attachment)) ctx.addIssue({ code: "custom", message: "必须且只能选择path当前文件或attachment历史附件" });
  const result = aiAudioRangeSchema.safeParse({ startSeconds: value.startSeconds, endSeconds: value.endSeconds });
  if (!result.success) for (const issue of result.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
});
type StoredRequest = { receipt: AiTranscriptionReceipt; inputKey: string; connectionKey: string };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const final = new Set<AiTranscriptionReceipt["status"]>(["completed", "cancelled", "failed", "partial", "unknown"]);

/** Auxiliary paid tool, never a creative-model fallback or a heart upload.
 * Constructor performs only local schema/recovery writes, never a request. */
export class AiAudioTranscription {
  private confirmation?: (input: AiTranscriptionConfirmation, signal: AbortSignal) => Promise<boolean>;
  private readonly active = new Map<string, { conversationId: string; abort: AbortController; completion: Promise<void> }>();
  private maintenance: { abort: AbortController; completion: Promise<void> } | null = null;
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService, private readonly fetcher: typeof fetch = fetch,
    private readonly requestTimeoutMs = 120_000, private readonly archive?: AiAttachmentArchive) {
    store.database.migrateSchema("ai-audio-transcriptions", () => store.database.db.exec("CREATE TABLE IF NOT EXISTS ai_audio_transcriptions (request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL); CREATE INDEX IF NOT EXISTS ai_audio_transcriptions_conversation ON ai_audio_transcriptions(conversation_id)"));
    const rows = store.database.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE json_extract(data_json, '$.receipt.status') IN ('preparing', 'awaiting-confirmation', 'transcribing')").all() as Array<{ data_json: string }>;
    for (const row of rows) {
      const record = JSON.parse(row.data_json) as StoredRequest;
      if (final.has(record.receipt.status)) continue;
      for (const segment of record.receipt.segments) if (segment.status === "sending") segment.status = "unknown";
      record.receipt.status = this.interruptedStatus(record.receipt);
      record.receipt.recovered = true; record.receipt.error = "上次转写已中断；保留已完成段落，未知请求可能已收费，不自动重发。";
      this.save(record);
    }
  }
  status(): AiTranscriptionStatus {
    const settings = this.store.settings();
    const row = this.store.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(SETTING) as { value_json: string } | undefined;
    return { enabled: row?.value_json === "true", configured: Boolean(settings.apiKey), baseUrl: settings.baseUrl, model: AI_TRANSCRIPTION_MODEL, busy: this.isBusy() };
  }
  configure(enabled: boolean): AiTranscriptionStatus {
    z.boolean().parse(enabled);
    if (this.isBusy()) throw Error("请先停止音频转写或等待文字清理完成，再修改辅助服务设置");
    this.store.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at")
      .run(SETTING, JSON.stringify(enabled), new Date().toISOString());
    return this.status();
  }
  setConfirmation(confirm: (input: AiTranscriptionConfirmation, signal: AbortSignal) => Promise<boolean>): () => void {
    this.confirmation = confirm;
    return () => { if (this.confirmation === confirm) { this.confirmation = undefined; this.cancelPending(); } };
  }
  isBusy(): boolean { return this.active.size > 0 || this.maintenance !== null; }
  hasConfirmation(): boolean { return Boolean(this.confirmation); }
  cancelPending(): void { for (const operation of this.active.values()) operation.abort.abort(); this.maintenance?.abort.abort(); }
  async drain(): Promise<void> {
    this.cancelPending();
    while (this.isBusy()) await Promise.all([...this.active.values()].map(value => value.completion).concat(this.maintenance ? [this.maintenance.completion] : []));
  }
  private interruptedStatus(receipt: AiTranscriptionReceipt): AiTranscriptionReceipt["status"] {
    return receipt.segments.some(segment => segment.status === "unknown" || segment.status === "sending") ? "unknown"
      : receipt.segments.some(segment => segment.status === "completed") ? "partial" : "cancelled";
  }
  private get(requestId: string): StoredRequest | null {
    const row = this.store.database.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get(requestId) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) : null;
  }
  private save(record: StoredRequest): void {
    record.receipt.updatedAt = new Date().toISOString();
    this.store.database.db.prepare("INSERT INTO ai_audio_transcriptions (request_id, conversation_id, data_json) VALUES (?, ?, ?) ON CONFLICT(request_id) DO UPDATE SET data_json = excluded.data_json WHERE conversation_id = excluded.conversation_id")
      .run(record.receipt.requestId, record.receipt.conversationId, JSON.stringify(record));
  }
  private connection(conversationId: string): { baseUrl: string; apiKey: string; key: string } {
    const settings = this.store.settings();
    if (!this.status().enabled && !hasAiFullAccess(this.store.getConversation(conversationId).workspace)) throw Error("辅助音频转写尚未启用；请开启聊天框下方的完全访问，或在AI设置中明确开启，创作模型不会自动更换");
    if (!settings.apiKey) throw Error("请先配置支持音频转写的API；不会读取外部Codex凭据");
    const baseUrl = validateAiBaseUrl(settings.baseUrl);
    return { baseUrl, apiKey: settings.apiKey, key: hash(`${baseUrl}\0${settings.apiKey}\0${AI_TRANSCRIPTION_MODEL}`) };
  }
  private authorize(conversationId: string, path: string, cloud: boolean): void { this.workspace.authorizeAudioTranscript(conversationId, path, cloud); }
  private storageEntry(record: StoredRequest): AiTranscriptionStorageEntry {
    const receipt = record.receipt;
    let title = "原对话已不可用";
    try { title = this.store.getConversation(receipt.conversationId).title; } catch { /* Still allow local payload management after a source/conversation is unavailable. */ }
    const texts = receipt.segments.map(segment => segment.text ?? "");
    const textCharacters = texts.reduce((sum, text) => sum + text.length, 0);
    return { requestId: receipt.requestId, conversationId: receipt.conversationId, title, path: receipt.path, archive: receipt.archive, status: receipt.status,
      updatedAt: receipt.updatedAt, error: receipt.error, textClearedAt: receipt.textClearedAt,
      completedSegments: receipt.segments.filter(segment => segment.status === "completed").length, segments: receipt.segments.length,
      textCharacters, textBytes: texts.reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0),
      canClear: final.has(receipt.status) && !this.active.has(receipt.requestId) && textCharacters > 0 };
  }
  listStorage(before?: number): AiTranscriptionStoragePage {
    if (before !== undefined) z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(before);
    const rows = this.store.database.db.prepare("SELECT rowid AS ordinal, data_json FROM ai_audio_transcriptions WHERE rowid < ? ORDER BY rowid DESC LIMIT 21")
      .all(before ?? Number.MAX_SAFE_INTEGER) as Array<{ ordinal: number; data_json: string }>;
    const selected = rows.slice(0, 20);
    // No source access, API, decoder, or transcript content is returned here.
    return { items: selected.map(row => this.storageEntry(JSON.parse(row.data_json))), nextBefore: rows.length > 20 ? selected.at(-1)!.ordinal : null };
  }
  inspectStorage(requestId: string): AiTranscriptionStorageInspection {
    z.string().uuid().parse(requestId);
    const row = this.store.database.db.prepare("SELECT conversation_id, data_json FROM ai_audio_transcriptions WHERE request_id = ?").get(requestId) as { conversation_id: string; data_json: string } | undefined;
    if (!row) throw Error("转写记录不存在");
    const record = JSON.parse(row.data_json) as StoredRequest;
    if (record.receipt.requestId !== requestId || record.receipt.conversationId !== row.conversation_id) throw Error("转写登记不一致，未清理");
    return { entry: this.storageEntry(record), token: hash(`${requestId}\0${row.conversation_id}\0${row.data_json}`) };
  }
  async clearStorageText(requestId: string, token: string, confirm: (inspection: AiTranscriptionStorageInspection, signal: AbortSignal) => Promise<boolean>): Promise<AiTranscriptionStorageClearResult> {
    z.string().regex(/^[a-f0-9]{64}$/).parse(token);
    if (this.isBusy()) throw Error("请先停止音频转写或等待文字清理完成");
    const inspect = () => {
      const snapshot = this.inspectStorage(requestId);
      if (snapshot.token !== token) throw Error("转写记录已变化，请重新检查后再清理");
      if (!snapshot.entry.canClear) throw Error("没有可清理的文字，或此转写尚未结束");
      return snapshot;
    };
    const snapshot = inspect(), abort = new AbortController();
    let complete!: () => void; const completion = new Promise<void>(resolve => { complete = resolve; });
    this.maintenance = { abort, completion };
    try {
      const approved = await confirm(snapshot, abort.signal);
      throwIfAiAborted(abort.signal);
      if (!approved) return { cleared: false, entry: this.inspectStorage(requestId).entry };
      // Atomic compare-and-redact, not row deletion. Keep every segment status,
      // hash, request/connection identity and unknown guard, including on restart.
      return this.store.database.db.transaction(() => {
        throwIfAiAborted(abort.signal); inspect();
        const record = this.get(requestId)!;
        for (const segment of record.receipt.segments) delete segment.text;
        record.receipt.textClearedAt = new Date().toISOString(); this.save(record);
        return { cleared: true, entry: this.inspectStorage(requestId).entry };
      })();
    } finally { this.maintenance = null; complete(); }
  }
  list(conversationId: string, cloud = false): AiTranscriptionSummary[] {
    this.store.getConversation(conversationId);
    const rows = this.store.database.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 12").all(conversationId) as Array<{ data_json: string }>;
    return rows.flatMap(row => {
      const { receipt } = JSON.parse(row.data_json) as StoredRequest;
      try { this.authorize(conversationId, receipt.path, cloud); } catch { return []; }
      return [{ requestId: receipt.requestId, path: receipt.path, archive: receipt.archive, status: receipt.status, updatedAt: receipt.updatedAt, error: receipt.error,
        textClearedAt: receipt.textClearedAt, completedSegments: receipt.segments.filter(segment => segment.status === "completed").length, segments: receipt.segments.length }];
    });
  }
  read(conversationId: string, requestId: string, cloud = false, offset = 0, maxCharacters = 20_000): AiTranscriptionView {
    z.string().uuid().parse(requestId); z.number().int().min(0).max(1_000_000).parse(offset); z.number().int().min(1).max(30_000).parse(maxCharacters);
    this.store.getConversation(conversationId);
    const stored = this.get(requestId);
    if (!stored || stored.receipt.conversationId !== conversationId) throw Error("转写记录不存在或不属于此对话");
    const receipt = stored.receipt; this.authorize(conversationId, receipt.path, cloud);
    const text = receipt.textClearedAt ? "" : receipt.segments.filter(segment => segment.status === "completed").map(segment => segment.text ?? "").join("\n\n");
    if (offset > text.length) throw Error("转写读取位置超出文字长度");
    const end = Math.min(text.length, offset + maxCharacters);
    const http = receipt.segments.find(segment => segment.httpStatus && segment.httpStatus >= 400)?.httpStatus
      ?? Number(/^辅助转写服务返回HTTP (\d{3})；/.exec(receipt.error ?? "")?.[1]);
    return { ...receipt, segments: receipt.segments.map(({ text: _text, ...segment }) => segment),
      text: text.slice(offset, end), totalCharacters: text.length, offset, nextOffset: end < text.length ? end : null,
      recovery: { kind: [502, 503, 504].includes(http) ? "service-unavailable" : http >= 400 && http < 500 ? "request-rejected"
        : receipt.status === "unknown" ? "receipt-unknown" : receipt.status === "completed" ? "not-needed" : "incomplete",
        automaticResend: false, originalAudioCanStillBeReferenced: true, localSignalAnalysisAvailable: true,
        completeTranscriptAvailable: receipt.status === "completed" && !receipt.textClearedAt && text.trim().length > 0 },
      warnings: ["辅助转写可能有听错或遗漏；不是原声复核、人物审核或词级时间戳。分段边界可能切开语句。",
        "使用单独的gpt-transcribe辅助模型和已配置的API，费用与创作模型及心影分开；不上传心影。",
        ...(receipt.archive ? ["来源为此消息发送时保存的音视频副本，不是当前同名文件；原路径仅为来源标记，不授予恢复、编辑或心影生成权限。"] : []),
        ...(receipt.textClearedAt ? ["本机转写文字已由用户清理，仅保留回执；不表示未发送、不退款，也不会自动重新上传。不能把空文字视为已经理解声音。"] : []),
        ...(receipt.status !== "completed" ? ["本次未完整完成；文字仅包含已成功保存的段落，不能声称已理解整个音频。"] : []),
        ...(receipt.status === "unknown" ? ["至少一段回执未知，可能已经收费；不能自动重试或换编号重发。"] : [])] };
  }
  async stop(conversationId: string, requestId: string): Promise<AiTranscriptionView> {
    this.store.getConversation(conversationId);
    const record = this.get(requestId); if (!record || record.receipt.conversationId !== conversationId) throw Error("转写记录不属于此对话");
    const running = this.active.get(requestId); running?.abort.abort(); await running?.completion;
    return this.read(conversationId, requestId);
  }
  async request(conversationId: string, value: AiTranscriptionInput, signal?: AbortSignal, assertOwner?: () => void): Promise<AiTranscriptionView> {
    throwIfAiAborted(signal); assertOwner?.();
    const input = aiTranscriptionInputSchema.parse(value);
    const signature = (path?: string) => hash(JSON.stringify({ ...(input.attachment ? { attachment: input.attachment } : { path }), startSeconds: input.startSeconds ?? 0, endSeconds: input.endSeconds ?? null }));
    const previous = this.get(input.requestId);
    if (previous) {
      if (previous.receipt.conversationId !== conversationId) throw Error("请求编号已被其他转写内容使用；未发送新请求");
      // A retry only reads the original receipt. Do not require, decode or
      // inspect a moved/deleted/replaced source, nor a currently enabled API.
      // Still bind the original path/range and recheck current cloud access.
      const authorizedPath = this.workspace.authorizeAudioTranscript(conversationId, input.attachment ? previous.receipt.path : input.path!, true);
      if (previous.inputKey !== signature(authorizedPath)) throw Error("请求编号已被其他转写内容使用；未发送新请求");
      return this.read(conversationId, input.requestId, true);
    }
    if (input.attachment && !this.archive) throw Error("当前服务没有历史附件转写能力；不会改读原位置同名文件");
    const source = input.attachment ? this.archive!.transcriptionSource(conversationId, input.attachment.messageId, input.attachment.attachmentId)
      : { path: this.workspace.fileInfo(conversationId, input.path!, true).path, archive: undefined };
    const inputKey = signature(source.path);
    if (this.isBusy()) throw Error("已有音频转写或文字清理任务，请等待或停止原任务");
    const connection = this.connection(conversationId), confirm = this.confirmation;
    if (!confirm) throw Error("原生音频上传确认尚未就绪；未发送音频");
    const now = new Date().toISOString();
    const record: StoredRequest = { inputKey, connectionKey: connection.key, receipt: { requestId: input.requestId, conversationId,
      path: source.path, archive: source.archive, baseUrl: connection.baseUrl, model: AI_TRANSCRIPTION_MODEL, status: "preparing", createdAt: now, updatedAt: now, segments: [] } };
    this.save(record);
    const abort = new AbortController(), activeSignal = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
    let operationSignal = activeSignal;
    let blockedByUnknown: string | undefined;
    let complete!: () => void; const completion = new Promise<void>(resolve => { complete = resolve; });
    this.active.set(input.requestId, { conversationId, abort, completion });
    const current = () => {
      throwIfAiAborted(activeSignal); assertOwner?.();
      if (this.confirmation !== confirm || this.connection(conversationId).key !== connection.key) throw Error("音频服务或确认窗口已变化，未继续上传");
    };
    try {
      const processAudio = async (audio: PreparedAiAudio, snapshot: { sha256: string; signal: AbortSignal; assertAccess(): void }) => {
        operationSignal = snapshot.signal;
        const check = () => { throwIfAiAborted(operationSignal); current(); snapshot.assertAccess(); };
        check();
        // A fresh request id must not silently replay the same unknown audio.
        const unknown = this.store.database.db.prepare("SELECT request_id FROM ai_audio_transcriptions WHERE conversation_id = ? AND request_id <> ? AND json_extract(data_json, '$.receipt.status') = 'unknown' AND json_extract(data_json, '$.receipt.audioSha256') = ? AND json_extract(data_json, '$.connectionKey') = ? LIMIT 1")
          .get(conversationId, input.requestId, audio.audioSha256, connection.key) as { request_id: string } | undefined;
        if (unknown) { blockedByUnknown = unknown.request_id; throw Error("原音频回执未知"); }
        Object.assign(record.receipt, { sourceSha256: snapshot.sha256, audioSha256: audio.audioSha256, startSeconds: audio.startSeconds,
          endSeconds: audio.endSeconds, durationSeconds: audio.durationSeconds, completeSource: audio.completeSource,
          status: "awaiting-confirmation", segments: audio.chunks.map(chunk => ({ ...chunk, status: "pending" })) }); this.save(record);
        {
          // Cancellation closes a real native dialog via its signal, but still
          // await that callback before shutdown releases this operation.
          const approved = await confirm({ conversationId, requestId: input.requestId, path: source.path, archive: source.archive, sourceSha256: snapshot.sha256, audioSha256: audio.audioSha256,
            baseUrl: connection.baseUrl, model: AI_TRANSCRIPTION_MODEL, startSeconds: audio.startSeconds, endSeconds: audio.endSeconds,
            durationSeconds: audio.durationSeconds, completeSource: audio.completeSource, chunks: audio.chunks.length,
            uploadBytes: audio.chunks.reduce((sum, chunk) => sum + chunk.bytes, 0) }, operationSignal);
          check();
          if (!approved) { record.receipt.status = "cancelled"; this.save(record); return { path: source.path }; }
        }
        for (const segment of record.receipt.segments) {
          check(); const bytes = await audio.readChunk(segment.index); check();
          const form = new FormData(); form.set("model", AI_TRANSCRIPTION_MODEL);
          form.set("file", new Blob([Uint8Array.from(bytes)], { type: "audio/wav" }), `audio-${String(segment.index + 1).padStart(3, "0")}.wav`);
          const timeout = AbortSignal.timeout(this.requestTimeoutMs), sending = AbortSignal.any([operationSignal, timeout]);
          check();
          // Durable intent BEFORE fetch; a crash or lost response is unknown,
          // never a justification to replay this or the rest of the batch.
          segment.status = "sending"; record.receipt.status = "transcribing"; this.save(record);
          const response = await this.fetcher(`${connection.baseUrl}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${connection.apiKey}` }, body: form, redirect: "error", signal: sending });
          if (!response.ok) {
            segment.httpStatus = response.status;
            await response.body?.cancel().catch(() => undefined);
            if ([400, 401, 403, 404, 413, 415, 422, 429].includes(response.status)) segment.status = "rejected";
            throw Error(`辅助转写服务返回HTTP ${response.status}；未自动重试，请检查模型权限、格式或服务额度`);
          }
          const transcript = await this.response(response, sending);
          // Persist a genuine response even if stop/revoke arrived meanwhile;
          // never leak it to the old owner, nor misclassify it as not sent.
          segment.text = transcript.text; segment.languages = transcript.languages; segment.status = "completed";
          this.save(record); check();
        }
        record.receipt.status = "completed"; this.save(record); return { path: source.path };
      };
      const range = { startSeconds: input.startSeconds, endSeconds: input.endSeconds };
      if (input.attachment) await this.archive!.withAudioForTranscription(conversationId, input.attachment.messageId, input.attachment.attachmentId,
        source.archive!.sourceVersion, range, processAudio, activeSignal);
      else await this.workspace.withAudioForTranscription(conversationId, source.path, range, processAudio, activeSignal);
    } catch (error) {
      const cancelled = operationSignal.aborted || record.receipt.status === "preparing" && error instanceof Error && error.message === "AI 操作已停止或文件权限已变更";
      for (const segment of record.receipt.segments) if (segment.status === "sending") segment.status = "unknown";
      record.receipt.status = record.receipt.segments.some(segment => segment.status === "unknown") ? "unknown"
        : record.receipt.segments.some(segment => segment.status === "completed") ? "partial" : cancelled ? "cancelled" : "failed";
      // Do not retain provider error bodies, URLs, credentials or audio bytes.
      record.receipt.error = error instanceof Error && /^辅助转写服务返回HTTP \d{3}；未自动重试，请检查模型权限、格式或服务额度$/.test(error.message) ? error.message
        : record.receipt.status === "unknown" ? "转写回执未知，可能已经收费；保留原编号，不自动重试。"
        : blockedByUnknown ? `原转写 ${blockedByUnknown} 回执未知，未换编号重复上传；请先人工核对服务记录。`
        : cancelled ? "转写已停止；已发送请求可能继续处理，已完成段落已保留。" : "转写未完成；请检查权限、音轨、服务配置或原请求记录，未自动重试。";
      this.save(record);
      if (cancelled) throw error;
    } finally { this.active.delete(input.requestId); complete(); }
    assertOwner?.(); return this.read(conversationId, input.requestId, true);
  }
  private async response(response: Response, signal: AbortSignal): Promise<{ text: string; languages: string[] }> {
    if (!response.body) throw Error("辅助转写没有返回内容");
    const reader = response.body.getReader(), parts: Uint8Array[] = []; let size = 0;
    const unwatch = watchAiAbort(signal, () => { void reader.cancel().catch(() => undefined); });
    try {
      while (true) {
        throwIfAiAborted(signal); const part = await reader.read(); throwIfAiAborted(signal); if (part.done) break;
        size += part.value.byteLength; if (size > 256 * 1024) throw Error("辅助转写回复超过安全上限"); parts.push(part.value);
      }
      const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
      const parsed = z.object({ text: z.string().max(64_000), languages: z.array(z.object({ code: z.string().regex(/^[a-zA-Z0-9-]{1,20}$/) })).max(32).optional() }).parse(value);
      return { text: parsed.text, languages: parsed.languages?.map(language => language.code) ?? [] };
    } finally { unwatch(); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
}
