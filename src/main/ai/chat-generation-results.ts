import type { XinyingService } from "../../core/service";
import crypto from "node:crypto";
import { platformOriginalUrl } from "../../core/result-original";
import { hasConfirmedGenerationReceipt } from "../../cli/director-run";
import { inspectGenerationReceiptTarget } from "../../shared/generation-receipt-target";
import type { AiChatGenerationDelivery, AiChatGenerationResult, AiChatGenerationEditSource, AiGenerationSubmission, AiMessage } from "../../shared/ai-contracts";
import { resultReferenceReviewKey, resultReuseInput, resultReuseIssue } from "../../shared/result-reuse";
import type { AiStore } from "./store";
import { redactAiError } from "./security";
import { knownOfficialReceiptQuery, type OfficialReceiptInspection } from "../../shared/official-receipt-inspection";
import { resultEditLocks } from "../result-edit-locks";
import type { AiChatImageReference } from "../../shared/ai-chat-references";
import type { AiImageEditInput, AiImageEditState } from "../../shared/ai-image-edit";
import type { Job, PlatformResult, ResultReuseInput } from "../../shared/contracts";
import { imageModelProfiles } from "../../shared/model-profiles";
import { platformPlaybackVideoUrl } from "../../shared/platform-results";
import { directorManifestSchema } from "../../core/director-manifest";
import { z } from "zod";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue, isPromptlessImageProcessingSelection } from "../../shared/promptless-image-processing";
import { officialResolutionReverificationSummary, verifiedOfficialResolutionReverification } from "../../shared/official-resolution-reverification";

export const aiChatResultReuseSchema = directorManifestSchema.shape.settings.unwrap().omit({ name: true, description: true })
  .required({ modelName: true, mode: true, aspectRatio: true, duration: true, resolution: true, audioEnabled: true, videoFormat: true, networkEnabled: true })
  .extend({ requestId: z.string().uuid(), prompt: z.string().max(100_000), count: z.number().int().min(1).max(20),
    referenceIds: z.array(z.string().min(1).max(250)).max(256).optional(), referenceReview: z.string().max(200_000).optional(),
    targetProjectId: z.string().uuid().optional(), targetPlatformUrl: z.string().max(4096).optional() }).strict().superRefine((value, context) => {
      const processingIssue = imageProcessingPromptIssue(value, value.prompt);
      if (processingIssue) context.addIssue({ code: "custom", path: ["prompt"], message: processingIssue });
      // Reference IDs are re-resolved to actual MIME-typed originals by core.
      if (!value.prompt.trim() && !(isPromptlessImageProcessingSelection(value)
        && (value.referenceIds === undefined || value.referenceIds.length >= 1 && value.referenceIds.length <= 14))) {
        context.addIssue({ code: "custom", path: ["prompt"], message: "重新编辑前请填写提示词；仅已适配图片高清可凭 1–14 张图片直接处理" });
      }
    });

export const aiChatImageQuickEditSchema = z.object({ requestId: z.string().uuid(), prompt: z.string().trim().max(100_000), modelName: z.string().min(1).max(200),
  aspectRatio: z.string().min(1).max(20), resolution: z.string().min(1).max(20), imageOutputFormat: z.enum(["default", "png", "gif"]).optional() }).strict()
  .superRefine((value, context) => {
    const selection = { modelName: value.modelName, mode: "image-generation" as const };
    const processingIssue = imageProcessingPromptIssue(selection, value.prompt);
    if (processingIssue) context.addIssue({ code: "custom", path: ["prompt"], message: processingIssue });
    if (!value.prompt && !isPromptlessImageProcessingSelection(selection)) {
      context.addIssue({ code: "custom", path: ["prompt"], message: "请填写图片修改要求；仅已适配图片高清可直接处理当前原图" });
    }
  });

/** Host-owned projection of approved submissions. Explicit quick edits use
 * private original imports and confirmed core reuse; passive reads never
 * upload, poll or generate, and model-supplied links never become results. */
export class AiChatGenerationResults {
  private readonly release: () => void;
  private imageEditPreflight?: (job: Job) => Promise<void>;
  private editRequests = new Set<string>();
  constructor(private readonly store: AiStore, private readonly core: XinyingService,
    private readonly changed: (message: AiMessage) => void) {
    this.release = core.onJobsChanged(ids => {
      const submissions = new Map<string, AiGenerationSubmission>();
      for (const id of ids) for (const row of store.submissionsForJob(id)) submissions.set(row.submission.id, row.submission);
      for (const submission of submissions.values()) this.observe(submission);
      for (const id of ids) {
        try {
          const key = core.getJob(id).parameters.directorRunKey;
          if (typeof key !== "string" || !key.startsWith("image-result-reuse:")) continue;
          const message = store.imageEditMessage(key.slice("image-result-reuse:".length));
          if (message) this.project(message.conversationId, message.id);
        } catch { /* Removed chats never get revived. */ }
      }
    });
  }
  close(): void { this.release(); }
  configureImageEditPreflight(inspect: (job: Job) => Promise<void>): void { this.imageEditPreflight = inspect; }
  hydrate(conversationId: string): void {
    for (const submission of this.store.submissionsForConversation(conversationId)) this.observe(submission);
    for (const message of this.store.imageEditMessages(conversationId)) this.project(conversationId, message.id);
  }
  private owned(conversationId: string, submissionId: string, resultId?: string) {
    this.store.getConversation(conversationId);
    const editMessage = this.store.imageEditMessage(submissionId);
    const edit = editMessage?.imageEdit;
    const regular = edit ? null : this.store.submission(submissionId);
    const row = regular ?? { submission: { id: submissionId, conversationId: editMessage!.conversationId,
      target: edit!.target, count: edit!.input.count, generationJobIds: [] as string[], requestId: edit!.input.requestId!,
      authorizedAt: editMessage!.createdAt, status: "running" },
      plan: { conversationId: editMessage!.conversationId, manifest: { settings: { mode: "image-generation" } } } };
    if (row.submission.conversationId !== conversationId || row.plan.conversationId !== conversationId) throw Error("生成结果不属于此对话");
    const batch = edit ? this.core.resultReuseBatch(edit.sourceResultId, edit.input.requestId!) : this.core.generationBatchForRequest(row.submission.requestId);
    const jobs = batch?.jobs ?? [];
    if (jobs.some(job => job.kind !== "generation" || job.projectId !== row.submission.target.localProjectId)) throw Error("生成批次身份不一致，未显示其他项目结果");
    const integrity = (!batch || batch.count === row.submission.count) && (!edit || !batch || batch.jobs.every(job => job.parameters.resultReuseFingerprint === edit.fingerprint)) && (!row.submission.generationJobIds.length
      || jobs.length === row.submission.generationJobIds.length && jobs.every((job, index) => job.id === row.submission.generationJobIds[index]));
    const mismatched = jobs.some(job => inspectGenerationReceiptTarget({ platformTaskId: job.platformTaskId, officialReceipt: job.parameters.officialReceipt, parameters: job.parameters }, row.submission.target.platformUrl).status === "mismatched");
    const accepted = new Set(jobs.filter(job => integrity && hasConfirmedGenerationReceipt(job)
      && inspectGenerationReceiptTarget({ platformTaskId: job.platformTaskId, officialReceipt: job.parameters.officialReceipt, parameters: job.parameters }, row.submission.target.platformUrl).status !== "mismatched").map(job => job.id));
    // In-flight progress must not scan/upsert the entire result library on the
    // submission path. Only completed, receipt-confirmed jobs can own outputs.
    const completed = new Set(jobs.filter(job => job.status === "completed" && accepted.has(job.id)).map(job => job.id));
    // Explicit image/drag reads recheck the one exact result, not a library
    // scan at every streaming/download checkpoint. Background projection still
    // discovers all completed artifacts once through the ordinary result list.
    let candidates = completed.size && resultId === undefined ? this.core.listResults(row.submission.target.localProjectId) : [];
    if (completed.size && resultId !== undefined) {
      try { candidates = [this.core.getResult(resultId)]; } catch { /* Missing result is reported by result(). */ }
    }
    const results = candidates.filter(result => result.available && result.projectId === row.submission.target.localProjectId && result.jobId && completed.has(result.jobId)
      && (result.mediaKind === "image" || result.mediaKind === "video"));
    return { ...row, jobs, results, integrity, mismatched, editMessage };
  }
  observe(submission: AiGenerationSubmission): void {
    this.project(submission.conversationId, submission.id);
  }
  private project(conversationId: string, submissionId: string): void {
    // Deleted chats are not revived by background completion.
    try {
      const { submission, plan, jobs, results, integrity, mismatched, editMessage } = this.owned(conversationId, submissionId);
      const mediaKind = plan.manifest.settings?.mode === "image-generation" ? "image" : "video";
      const terminal = jobs.length === submission.count && jobs.every(job => job.status === "completed");
      const reverifiedJobs = new Map(jobs.map(job => [job.id,
        verifiedOfficialResolutionReverification(job, text => crypto.createHash("sha256").update(text).digest("hex"))]));
      let authorizationsComplete = true;
      const authorizationIds = (submission as Partial<AiGenerationSubmission>).authorizationJobIds;
      if (authorizationIds !== undefined) {
        try { authorizationsComplete = Array.isArray(authorizationIds) && authorizationIds.every(id => this.core.getJob(id).status === "completed"); }
        catch { authorizationsComplete = false; }
      }
      // Only this completely and independently reverified batch may supersede
      // its stale attention PRESENTATION. The historical submission, failure
      // evidence and any unrelated current attention/failure remain untouched.
      const independentlyRestored = submission.status === "attention" && integrity && !mismatched && authorizationsComplete
        && jobs.length === submission.count && jobs.length > 0 && jobs.every(job => ["running", "completed"].includes(job.status)
          && !job.errorCode && !job.errorMessage && !job.requiresHumanReason && hasConfirmedGenerationReceipt(job) && reverifiedJobs.get(job.id)
          && inspectGenerationReceiptTarget({ platformTaskId: job.platformTaskId, officialReceipt: job.parameters.officialReceipt,
            parameters: job.parameters }, submission.target.platformUrl).status === "matched");
      const attention = Boolean(editMessage && !jobs.length) || !integrity || mismatched || terminal && !results.length
        || jobs.some(job => ["failed", "cancelled", "needs-human", "needs-login"].includes(job.status))
        || ["attention", "failed"].includes(submission.status) && !independentlyRestored;
      let previous: AiMessage | undefined;
      try { previous = this.store.message(submission.conversationId, submission.id); } catch { /* First host projection. */ }
      if (previous && previous.operation !== "generation-delivery") throw Error("生成消息身份冲突");
      const delivery: AiChatGenerationDelivery = { submissionId: submission.id, revision: previous?.generationDelivery?.revision ?? 0,
        mediaKind, status: attention ? "attention" : terminal && results.length ? "completed" : jobs.some(job => hasConfirmedGenerationReceipt(job)) ? "generating" : "submitting",
        jobs: jobs.map(job => {
          const known = knownOfficialReceiptQuery(job), receipt = job.parameters.officialReceipt as { taskId?: number } | undefined;
          const taskId = known?.taskId ?? receipt?.taskId;
          const reverified = reverifiedJobs.get(job.id);
          return { id: job.id, status: job.status, label: redactAiError(job.progressLabel || ""),
            ...(job.errorMessage || job.requiresHumanReason ? { error: redactAiError(job.errorMessage || job.requiresHumanReason) } : {}),
            ...(job.errorCode ? { errorCode: redactAiError(job.errorCode) } : {}),
            ...(Number.isSafeInteger(taskId) && taskId! > 0 ? { officialTaskId: taskId } : {}),
            canRefresh: Boolean(known || job.status === "running" && job.parameters.executionEngine === "official-mcp" && hasConfirmedGenerationReceipt(job)),
            ...(reverified ? { reverification: officialResolutionReverificationSummary(reverified) } : {}),
            ...(!reverified && job.parameters.officialReceiptInspection ? { inspection: job.parameters.officialReceiptInspection as OfficialReceiptInspection } : {}) };
        }),
        results: results.map(result => ({ id: result.id, name: result.name, mediaKind: result.mediaKind as "image" | "video", createdAt: result.createdAt })) };
      if (previous?.generationDelivery && JSON.stringify(delivery) === JSON.stringify(previous.generationDelivery)) return;
      delivery.revision++;
      const message: AiMessage = { ...previous, id: submission.id, conversationId: submission.conversationId, role: "assistant", text: previous?.text ?? "",
        operation: "generation-delivery", generationDelivery: delivery, status: "completed", createdAt: previous?.createdAt ?? submission.authorizedAt };
      this.store.saveMessage(message); this.changed(message);
    } catch (error) {
      // Never retry or mutate paid tasks when a chat/batch was removed.
      // Propagate unexpected failures on explicit reads via result().
      if (!(error instanceof Error)) throw error;
    }
  }
  quickEditState(conversationId: string, submissionId: string, resultId: string, requestId: string): AiImageEditState {
    const state = this.reeditState(conversationId, submissionId, resultId, requestId);
    return { pending: state.pending, submitted: Boolean(state.batch), ...(state.batch ? { deliveryId: requestId } : {}) };
  }
  reeditState(conversationId: string, submissionId: string, resultId: string, requestId: string) {
    this.result(conversationId, submissionId, resultId);
    const journal = this.store.imageEditMessage(requestId, true);
    if (journal && (journal.conversationId !== conversationId || journal.imageEdit!.sourceSubmissionId !== submissionId || journal.imageEdit!.sourceResultId !== resultId)) throw Error("此改图请求属于其他图片或对话，未重提");
    const batch = this.core.resultReuseBatch(resultId, requestId);
    if (batch && !journal) throw Error("此请求属于其他重新编辑操作，未借用生成结果");
    if (batch) this.project(conversationId, requestId);
    return { pending: resultEditLocks(this.core).has(resultId) || this.editRequests.has(requestId), batch };
  }
  /** Full result editor, with the same native approval and private core reuse
   * pipeline. Journal before enqueue so these outputs also belong to the chat. */
  async reedit(conversationId: string, submissionId: string, resultId: string, raw: ResultReuseInput,
    confirm: (detail: string) => Promise<boolean>, assertWindow: () => void) {
    const input = aiChatResultReuseSchema.parse(raw), before = this.reeditState(conversationId, submissionId, resultId, input.requestId);
    this.editSource(conversationId, submissionId, resultId); assertWindow();
    // Core verifies the whole immutable input even for an already queued batch.
    const preview = this.core.previewImageResultReuse(resultId, input);
    if (before.batch) return before.batch;
    if (before.pending) throw Error("此图片正在处理，请等待原操作完成");
    const lock = resultEditLocks(this.core); lock.add(resultId); this.editRequests.add(input.requestId);
    try {
      const source = this.editSource(conversationId, submissionId, resultId).result;
      const check = () => {
        assertWindow(); const current = this.editSource(conversationId, submissionId, resultId).result;
        if (["jobId", "platformTaskId", "outputUrl"].some(key => current[key as keyof typeof current] !== source[key as keyof typeof source])) throw Error("原图片记录已变化，未继续提交");
      };
      if (!await confirm(`${preview.detail}\n\n新结果会出现在本对话、对话素材和结果库；不改动原图或当前生成方案。`)) throw Error("已取消图片重新编辑生成，未创建任务");
      check();
      const previous = this.store.imageEditMessage(input.requestId);
      if (previous && previous.imageEdit!.fingerprint !== preview.fingerprint) throw Error("已确认方案发生变化，未重复提交");
      const candidate = this.core.inspectResultReuseJob(resultId, input), p = candidate.parameters;
      const project = this.core.getProject(input.targetProjectId ?? source.projectId), url = new URL(String(p.platformUrl));
      const message: AiMessage = previous ?? { id: input.requestId, conversationId, role: "assistant", status: "completed", createdAt: new Date().toISOString(),
        operation: "generation-delivery", text: `重新编辑 · ${input.modelName}\n${input.prompt}`,
        imageEdit: { sourceSubmissionId: submissionId, sourceResultId: resultId, input,
          target: { localProjectId: project.id, name: project.name, workspaceId: String(p.platformWorkspaceId), catalogProjectId: String(p.platformProjectId),
            remoteProjectId: url.searchParams.get("projectId")!, sessionId: url.searchParams.get("sessionId")!, platformUrl: String(p.platformUrl) },
          fingerprint: preview.fingerprint, phase: "prepared" } };
      this.store.saveMessage(message);
      const batch = await this.core.submitResultReuseAsync(resultId, input, preview.fingerprint, () => { check(); return true; });
      message.imageEdit!.phase = "submitted"; this.store.saveMessage(message); this.project(conversationId, input.requestId);
      return batch;
    } finally { lock.delete(resultId); this.editRequests.delete(input.requestId); }
  }
  async quickEdit(conversationId: string, submissionId: string, resultId: string, raw: AiImageEditInput,
    confirm: (detail: string) => Promise<boolean>, assertWindow: () => void): Promise<AiImageEditState> {
    const input = aiChatImageQuickEditSchema.parse(raw);
    const before = this.quickEditState(conversationId, submissionId, resultId, input.requestId);
    const previous = this.store.imageEditMessage(input.requestId);
    const same = previous && previous.imageEdit!.input.prompt === input.prompt.trim() && previous.imageEdit!.input.modelName === input.modelName
      && previous.imageEdit!.input.aspectRatio === input.aspectRatio && previous.imageEdit!.input.resolution === input.resolution
      && (previous.imageEdit!.input.imageOutputFormat ?? "default") === (input.imageOutputFormat ?? "default");
    if (previous && !same) throw Error("此请求已确认其他修改要求；请核对原任务，再明确开始新的改图");
    if (before.submitted) return before;
    if (before.pending) throw Error("这张图正在处理，请等待原操作完成，不要重复提交");
    if (!this.imageEditPreflight) throw Error("快捷改图的官方核验服务未就绪，未提交");
    if (!imageModelProfiles().some(model => model.name === input.modelName)) throw Error("请选择图片模型，不会自动更换模型");
    const lock = resultEditLocks(this.core); lock.add(resultId); this.editRequests.add(input.requestId);
    try {
      const source = this.editSource(conversationId, submissionId, resultId);
      if (!input.prompt && !allowsPromptlessImageProcessing({ modelName: input.modelName, mode: "image-generation" },
        [source.result.mediaKind], source.result.parameters?.platformUrl)) throw Error("图片高清空提示词仅适用于当前项目与对话中已确认的图片原图");
      const check = () => {
        assertWindow(); const current = this.editSource(conversationId, submissionId, resultId).result;
        if (["jobId", "platformTaskId", "outputUrl"].some(key => current[key as keyof typeof current] !== source.result[key as keyof typeof current])) throw Error("当前图片原件记录已变化，请重新查看后再改图，未提交");
      };
      check();
      const imported = await this.core.importResultEditImage(resultId, input.requestId, resultId, check, true);
      if (imported.length !== 1) throw Error("此改图草稿含有其他参考素材，未静默选图或提交");
      if (!input.prompt && !allowsPromptlessImageProcessing({ modelName: input.modelName, mode: "image-generation" },
        imported.map(item => item.mimeType.startsWith("image/") ? "image" : null), source.result.parameters?.platformUrl)) {
        throw Error("图片高清的实际原图类型或生成目标无法确认，未提交");
      }
      const approved: ResultReuseInput = { ...source.initial, requestId: input.requestId, prompt: input.prompt.trim(),
        modelName: input.modelName, mode: "image-generation", aspectRatio: input.aspectRatio, resolution: input.resolution,
        referenceIds: [imported[0].id], count: 1, imageBackground: "default", imageOutputFormat: input.imageOutputFormat ?? "default", networkEnabled: false,
        promptOptimizer: false, smartBalance: false, draftMode: false, inspiration: {} };
      // This shortcut explicitly approves exactly the displayed original as its
      // only reference; it never borrows the source task's reference numbering.
      approved.referenceReview = resultReferenceReviewKey(source.result, approved) ?? undefined;
      check();
      const preview = this.core.previewImageResultReuse(resultId, approved);
      await this.imageEditPreflight(this.core.inspectResultReuseJob(resultId, approved));
      check();
      if (!await confirm(`只参考当前图片的原图，按以下修改要求生成一张新图；不使用原任务的其他参考图或原提示词。未说明的内容请在修改要求中明确要求保留。\n原图：${source.result.name}\n\n${preview.detail}\n\n新结果会出现在本对话和结果库；不修改原图、当前聊天草稿或生成方案。`)) return { pending: false, submitted: false };
      check();
      if (previous && previous.imageEdit!.fingerprint !== preview.fingerprint) throw Error("上次确认后原图或参数已变化，未重提");
      const target = this.owned(conversationId, submissionId, resultId).submission.target;
      const message: AiMessage = previous ?? { id: input.requestId, conversationId, role: "assistant", status: "completed", createdAt: new Date().toISOString(),
        operation: "generation-delivery", text: `改图 · ${input.modelName}\n${approved.prompt}`,
        imageEdit: { sourceSubmissionId: submissionId, sourceResultId: resultId, input: approved, target, fingerprint: preview.fingerprint, phase: "prepared" } };
      // Journal BEFORE synchronous durable enqueue. Crash recovery only reads the
      // exact request batch; it never replays a generation on startup/hydration.
      this.store.saveMessage(message);
      await this.core.submitResultReuseAsync(resultId, approved, preview.fingerprint, () => { check(); return true; });
      message.imageEdit!.phase = "submitted"; this.store.saveMessage(message);
      this.project(conversationId, input.requestId);
      return { pending: false, submitted: true, deliveryId: input.requestId };
    } finally { lock.delete(resultId); this.editRequests.delete(input.requestId); }
  }
  result(conversationId: string, submissionId: string, resultId: string): AiChatGenerationResult {
    const row = this.owned(conversationId, submissionId, resultId), result = row.results.find(value => value.id === resultId);
    if (!result) throw Error("此生成批次的原结果不存在或尚未就绪");
    const safe = (value: string | null) => { try { return value ? platformOriginalUrl(value).href : null; } catch { return null; } };
    const original = safe(result.outputUrl);
    const reeditIssue = result.mediaKind === "image" ? resultReuseIssue(result) : "此入口仅重新编辑图片结果";
    const preview = safe(result.previewUrl), video = result.mediaKind === "video";
    return { id: result.id, name: result.name, mediaKind: result.mediaKind as "image" | "video", previewUrl: video ? original ? platformPlaybackVideoUrl(original, preview) : null : preview ?? original,
      ...(video ? { posterUrl: preview && /\.(?:png|jpe?g|webp)(?:\?|$)/i.test(preview) ? preview : null } : {}),
      canDownload: Boolean(original), ...(result.mediaKind === "image" ? { originalImageUrl: original, canReedit: !reeditIssue, ...(reeditIssue ? { reeditIssue } : {}) } : {}) };
  }
  resultRecord(conversationId: string, submissionId: string, resultId: string): PlatformResult | null {
    const row = this.owned(conversationId, submissionId, resultId);
    return row.results.find(value => value.id === resultId) ?? null;
  }
  editSource(conversationId: string, submissionId: string, resultId: string): AiChatGenerationEditSource {
    const row = this.owned(conversationId, submissionId, resultId), result = row.results.find(value => value.id === resultId);
    if (!result || result.mediaKind !== "image") throw Error("此生成批次的图片原记录不存在或尚未就绪");
    return { result, initial: resultReuseInput(result) };
  }
  async importEditReference(conversationId: string, submissionId: string, resultId: string, requestId: string,
    reference: AiChatImageReference, assertWindow: () => void) {
    const check = () => {
      assertWindow();
      this.editSource(conversationId, submissionId, resultId);
      if (reference.conversationId !== conversationId) throw Error("请从当前导演会话拖入图片，未引用其他会话");
      const source = this.result(conversationId, reference.submissionId, reference.resultId);
      if (source.mediaKind !== "image" || !source.canDownload) throw Error("只有原图已就绪的聊天图片可以拖入参考素材");
    };
    check();
    const pending = resultEditLocks(this.core);
    if (pending.has(resultId)) throw Error("此图片正在处理，请等待原操作完成后再拖入");
    pending.add(resultId);
    try { return await this.core.importResultEditImage(resultId, requestId, reference.resultId, check); }
    finally { pending.delete(resultId); }
  }
  async download(conversationId: string, submissionId: string, resultId: string, destination: string): Promise<{ path: string }> {
    const current = this.result(conversationId, submissionId, resultId);
    if (!current.canDownload) throw Error("官方原件尚未就绪；不会下载缩略图替代");
    const result = await this.core.exportResult(current.id, destination);
    if (!result.outputPath) throw Error("原件下载未完成");
    return { path: destination };
  }
}
