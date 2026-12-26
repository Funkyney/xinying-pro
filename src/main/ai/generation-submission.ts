import { createHash, randomUUID } from "node:crypto";
import { hasConfirmedGenerationReceipt, runDirectorManifest, waitForDirectorGenerationReceipts, type DirectorRunOptions } from "../../cli/director-run";
import { AppError } from "../../core/errors";
import type { XinyingService } from "../../core/service";
import type { AiGenerationPlan, AiGenerationSubmission } from "../../shared/ai-contracts";
import type { Job } from "../../shared/contracts";
import { AiGenerationPlanService } from "./generation-plan";
import { redactAiError } from "./security";
import { AiStore } from "./store";
import { AiWorkspaceService } from "./workspace";
import type { OfficialSubmissionCandidate, OfficialSubmissionCandidatePage } from "../../shared/generation-reconciliation";
import { pinnedGenerationConversation, projectGenerationTarget, sameGenerationTarget } from "./generation-target";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";
import { generationRequestIdentity, inspectGenerationReceiptTarget } from "../../shared/generation-receipt-target";
import { webCompatibilitySession } from "../../shared/web-compatibility-session";
import { knownOfficialReceiptQuery } from "../../shared/official-receipt-inspection";
import { canRepeatAiGenerationSubmission } from "../../shared/ai-generation-repeat";
import { usesDirectImageReferences } from "../../shared/generation-options";
import { portraitReviewRecovery, portraitReviewRecoveryMessage } from "../../shared/portrait-review-recovery";
import { formatAiGenerationSubmissionError } from "./generation-submission-error";

type ExecutionOptions = Pick<DirectorRunOptions, "ensureAppReady" | "syncPortraits" | "sleep" | "timeoutMs">;
const pending = new Set(["queued", "submitting", "running", "needs-human", "needs-login"]);
export interface AiGenerationReceiptGateway {
  describe(jobId: string, selectionId: string): OfficialSubmissionCandidate;
  candidates(jobId: string, cursor: number | undefined, guard: () => void): Promise<OfficialSubmissionCandidatePage>;
  bind(jobId: string, selectionId: string, guard: () => void): Promise<Job>;
}
const noPaidEvidence = (job: Job): boolean => !job.platformTaskId && !job.platformExecutionId
  && !job.parameters.officialAttempt && !job.parameters.officialReceipt && !job.parameters.officialUploadPending;
/** Only the worker's wholly untouched dependency pause is eligible. The
 * error code alone is never proof that an upload/CREATE did not occur. A fresh
 * explicit continuation still owns dispatch and rechecks current permission. */
const unsentDependencyPause = (job: Job): boolean => job.kind === "generation" && job.status === "needs-human"
  && job.errorCode === "REUSE_SOURCE_UNAVAILABLE" && job.lastRecoveryCode === "REUSE_SOURCE_UNAVAILABLE"
  && job.automationStage === "attention" && job.recoveryState === "manual" && job.retryCount === 0 && job.nextRetryAt === null
  && job.submittedAt === null && job.platformTaskId === null && job.platformExecutionId === null && job.outputPath === null && job.outputUrl === null
  && typeof job.parameters.batchId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.parameters.batchId)
  && Number.isSafeInteger(job.parameters.takeNumber) && Number(job.parameters.takeNumber) > 1
  && Number.isSafeInteger(job.parameters.takeCount) && Number(job.parameters.takeCount) >= Number(job.parameters.takeNumber) && Number(job.parameters.takeCount) <= 20
  && (job.parameters.executionEngine === undefined || job.parameters.executionEngine === "official-mcp")
  && job.parameters.webCompatibilitySession === undefined
  && !Object.keys(job.parameters).some(key => key.startsWith("official"));
const pristine = (job: Job): boolean => job.errorCode === "REUSE_SOURCE_UNAVAILABLE" || job.lastRecoveryCode === "REUSE_SOURCE_UNAVAILABLE"
  ? unsentDependencyPause(job)
  : (job.status === "queued" || job.status === "needs-human" && job.errorCode === "AI_SUBMISSION_PERMISSION_CHANGED") && !job.submittedAt && noPaidEvidence(job);

/** Native consent covers the remaining immutable takes, not heartbeat/result
 * observations for already accepted takes. Keep every receipt, input, scope
 * and permission in the token; normalize only their normal running/completed
 * presentation. Unsent/unknown/cancelled/failed jobs remain fully compared. */
function continuationJobIdentity(job: Job): unknown {
  if (!hasConfirmedGenerationReceipt(job) || !["running", "completed"].includes(job.status)) return job;
  const { status: _status, progress: _progress, progressLabel: _label, lastCheckedAt: _checked,
    updatedAt: _updated, completedAt: _completed, automationStage: _stage,
    outputPath: _outputPath, outputUrl: _outputUrl, ...identity } = job;
  return { ...identity, accepted: true };
}

/** submittedAt records worker dispatch, not the paid click. The production
 * web adapter synchronously persists pending-chat BEFORE that click. Only the
 * first take of a durably owned, otherwise wholly unsent batch may recover a
 * scope/editor preflight failure. An attempted/unknown paid request, incomplete
 * session creation, legacy job or inconsistent sibling remains non-replayable.
 * The caller still obtains fresh native consent and rechecks the frozen plan. */
const ownedPreflightNotSent = (job: Job, batch: Job[]): boolean => {
  if (job.kind !== "generation" || job.status !== "needs-human" || job.errorCode !== "GENERATION_TARGET_MISMATCH"
    || job.parameters.takeNumber !== 1 || !noPaidEvidence(job)) return false;
  const owned = webCompatibilitySession(job.parameters, generationRequestIdentity(job.parameters.platformUrl));
  if (owned?.state !== "ready" || owned.ownerJobId !== job.id) return false;
  return batch.every(sibling => sibling.kind === "generation" && sibling.projectId === job.projectId && noPaidEvidence(sibling)
    && !sibling.parameters.conversationHistorySource && !sibling.parameters.reuseFromPlatformTaskId
    && JSON.stringify(webCompatibilitySession(sibling.parameters, generationRequestIdentity(sibling.parameters.platformUrl))) === JSON.stringify(owned)
    && (sibling.id === job.id || pristine(sibling)));
};

type GenerationConfirmation = (plan: AiGenerationPlan, signal: AbortSignal, repeat?: true) => Promise<boolean>;

/** Submission authorization stays app-owned. Explicit generation requests use
 * the host's standing policy, never a model-supplied approval flag. Both use the existing director runner. */
export class AiGenerationSubmissionService {
  private readonly active = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private closing = false;
  private receiptGateway?: AiGenerationReceiptGateway;
  private readonly recovering = new Map<string, Promise<unknown>>();
  private confirmation?: { confirm: GenerationConfirmation; abort: AbortController };
  private pendingApproval?: Promise<AiGenerationSubmission>;
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService,
    private readonly plans: AiGenerationPlanService, private readonly core: XinyingService,
    private readonly options: ExecutionOptions, private readonly changed: (value: AiGenerationSubmission) => void = () => undefined) {}

  configureReceipts(gateway: AiGenerationReceiptGateway): void { this.receiptGateway = gateway; }

  setConfirmation(confirm: GenerationConfirmation): () => void {
    this.confirmation?.abort.abort();
    const registration = { confirm, abort: new AbortController() }; this.confirmation = registration;
    return () => { registration.abort.abort(); if (this.confirmation === registration) this.confirmation = undefined; };
  }
  hasConfirmation(): boolean { return Boolean(this.confirmation && !this.confirmation.abort.signal.aborted && !this.closing); }
  isBusy(): boolean { return Boolean(this.active.size || this.pendingApproval || this.recovering.size); }

  /** Model requests use an app-owned direct-generation policy. Explicit plan-card
   * clicks use submitFromUser instead, never a model-supplied approval flag. */
  async request(conversationId: string, revision: number, signal?: AbortSignal, assertOwner: () => void = () => undefined): Promise<AiGenerationSubmission> {
    return this.requestIntent(conversationId, revision, signal, assertOwner);
  }
  /** The plan card's explicit human click is the approval. Never expose this
   * entry point to model tools; retain every revision/source/target guard. */
  async submitFromUser(conversationId: string, revision: number, assertOwner: () => void): Promise<AiGenerationSubmission> {
    return this.requestIntent(conversationId, revision, undefined, assertOwner, undefined, true);
  }
  /** Trusted human IPC only; never exposed as an Agent generation tool. The
   * predecessor is a durable intent key, including after IPC loss or restart. */
  async repeat(conversationId: string, revision: number, previous: string, assertOwner: () => void = () => undefined): Promise<{ plan: AiGenerationPlan; submission: AiGenerationSubmission }> {
    const submission = await this.requestIntent(conversationId, revision, undefined, assertOwner, previous);
    return { plan: this.store.submission(submission.id).plan, submission };
  }
  /** Explicit repeat-button intent; retains durable predecessor deduplication. */
  async repeatFromUser(conversationId: string, revision: number, previous: string, assertOwner: () => void): Promise<{ plan: AiGenerationPlan; submission: AiGenerationSubmission }> {
    const submission = await this.requestIntent(conversationId, revision, undefined, assertOwner, previous, true);
    return { plan: this.store.submission(submission.id).plan, submission };
  }
  private repeated(conversationId: string, revision: number, previous: string): AiGenerationSubmission | null {
    this.store.getConversation(conversationId);
    const parent = this.store.submission(previous).submission;
    if (parent.conversationId !== conversationId || parent.planRevision !== revision) throw new Error("原批次不属于当前方案版本，未新增生成");
    const existing = this.store.repeatedSubmission(previous);
    return existing ? this.refresh(existing.id) : null;
  }
  private assertRepeatParent(conversationId: string, revision: number, previous: string): void {
    const parent = this.refresh(previous), current = this.store.generationPlan(conversationId);
    if (parent.conversationId !== conversationId || parent.planRevision !== revision || parent.planId !== current?.id
      || current.revision !== revision || this.store.latestSubmission(conversationId)?.id !== previous) throw new Error("方案或当前批次已变化，请重新查看后再生成一批");
    if (!canRepeatAiGenerationSubmission(parent) || this.active.has(previous) || this.recovering.size) throw new Error("上一批仍在提交或核对中，请稍后再生成；无需等待成片");
  }
  private async requestIntent(conversationId: string, revision: number, signal: AbortSignal | undefined, assertOwner: () => void, previous?: string, userClick = false): Promise<AiGenerationSubmission> {
    throwIfAiAborted(signal); assertOwner();
    if (this.closing) throw new Error("APP 正在退出，不能申请生成");
    const existing = previous ? this.repeated(conversationId, revision, previous) : this.existing(conversationId, revision);
    if (existing) return existing;
    if (this.pendingApproval) throw new Error("正在处理原生成请求，请等待原请求，不重复申请");
    const registration = this.confirmation;
    if (!registration || registration.abort.signal.aborted) throw new Error("主窗口的生成提交通道尚未就绪，未上传或提交");
    const combined = AbortSignal.any([registration.abort.signal, ...(signal ? [signal] : [])]);
    const guard = () => {
      throwIfAiAborted(combined); assertOwner();
      if (this.closing || this.confirmation !== registration) throw new Error("生成提交通道已失效，未上传或提交");
    };
    const operation = Promise.resolve().then(async () => {
      guard();
      if (previous) this.assertRepeatParent(conversationId, revision, previous);
      const plan = previous ? this.plans.snapshotForRepeat(conversationId, revision) : this.plans.assertCurrent(conversationId, revision);
      this.assertProjectSubmissionIdle(plan);
      // Source access is already checked by assertCurrent. Upload consent is
      // obtained from the explicit plan-card click or native Agent approval,
      // never from cloud-analysis/full-access or a model-supplied flag.
      const fingerprint = plan.sources.length ? this.uploadConsentFingerprint(plan) : null;
      const approved = userClick || await (previous ? registration.confirm(plan, combined, true) : registration.confirm(plan, combined));
      guard();
      if (!approved) throw new Error("已取消生成，未上传或提交");
      if (fingerprint && fingerprint !== this.uploadConsentFingerprint(plan)) throw new AppError("AI_UPLOAD_NOT_ALLOWED", "确认期间文件或心影上传权限已变化，请核对后重新确认；未上传或提交");
      // start rechecks the revision, workbench, sources, grants and target.
      return this.core.prepareMedia(this.core.listReferences(plan.project.id).map(item => item.filePath), 1, () => {
        guard(); return this.startWithConsent(conversationId, revision, true,
          fingerprint ? { scope: "confirmed-plan", fingerprint } : undefined,
          previous ? { previous, plan } : undefined);
      }, guard);
    });
    this.pendingApproval = operation;
    try { return await operation; }
    finally { if (this.pendingApproval === operation) this.pendingApproval = undefined; }
  }

  /** Observe the existing executor promise once; no AI polling, no resubmit.
   * Stopping the AI wait does not revoke a user-approved generation batch. */
  async wait(id: string, signal?: AbortSignal): Promise<AiGenerationSubmission> {
    throwIfAiAborted(signal);
    const owner = this.active.get(id);
    if (owner) {
      let unwatch = () => undefined as void;
      const stopped = new Promise<never>((_resolve, reject) => { unwatch = watchAiAbort(signal, reject); });
      try { await Promise.race([owner.done, stopped]); } finally { unwatch(); }
    }
    throwIfAiAborted(signal); return this.refresh(id);
  }

  private uploadConsentFingerprint(plan: AiGenerationPlan): string {
    const workspace = this.store.getConversation(plan.conversationId).workspace;
    return createHash("sha256").update(JSON.stringify({ conversationId: plan.conversationId, planId: plan.id, revision: plan.revision,
      target: plan.target, manifest: plan.manifest, sources: plan.sources,
      workspace: workspace ? [workspace.root, workspace.mode, workspace.cloudAnalysis, workspace.platformUpload, workspace.automaticAnalysis ?? false] : null,
    })).digest("hex");
  }
  private uploadPermission(plan: AiGenerationPlan, consent?: AiGenerationSubmission["uploadConsent"]): void {
    if (!plan.sources.length) return;
    if (consent) {
      if (consent.scope !== "confirmed-plan" || consent.fingerprint !== this.uploadConsentFingerprint(plan)) throw new AppError("AI_UPLOAD_NOT_ALLOWED", "本次方案的文件或心影上传权限已变化，原确认不再有效；未继续上传或提交");
    } else if (!this.store.getConversation(plan.conversationId).workspace?.platformUpload) {
      throw new AppError("AI_UPLOAD_NOT_ALLOWED", "尚未允许向心影上传素材；请通过方案的“确认生成”完成本次上传确认，云端模型分析权限不等于心影上传权限");
    }
    for (const source of plan.sources) {
      const current = this.workspace.generationSource(plan.conversationId, source.path);
      if (current.path !== source.path || current.stamp !== source.stamp) throw new AppError("AI_SOURCE_CHANGED", "生成源素材已变化，已停止后续上传与提交，请重新保存方案");
    }
  }
  /** Rechecked by the worker at dispatch, including after a process restart.
   * Immutable queued jobs do not follow later workbench edits. */
  assertJobAllowed(job: Job): void {
    const associations = this.store.submissionsForJob(job.id);
    if (job.kind === "portrait-review") {
      const recovery = portraitReviewRecovery(job);
      // The official executor rechecks this guard AFTER persisting its own
      // in-flight checkpoint. Do not revoke that still-live approved write.
      // Starting an old checkpoint is separately prohibited by resumeJob and
      // the official executor's first-line unknown-receipt gate.
      if (job.status !== "submitting" && (recovery === "upload-unconfirmed" || recovery === "registration-unconfirmed")) {
        throw new AppError(recovery === "upload-unconfirmed" ? "OFFICIAL_UPLOAD_UNKNOWN" : "OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN", portraitReviewRecoveryMessage(job));
      }
    }
    // Early video authorization is owned by the fresh reference-use action,
    // not by an old AI generation batch that merely observes the same review.
    if (this.core.videoAuthorizations.assertAllowed(job)) return;
    // A shared portrait review can have several HISTORICAL observers. Only
    // one currently executing, explicitly approved plan may own a new write;
    // old observers neither grant permission nor veto this current owner.
    const owners = job.kind === "portrait-review" ? associations.filter(({ submission }) => {
      const owner = this.active.get(submission.id);
      return owner && !owner.abort.signal.aborted && submission.status === "running";
    }) : associations;
    if (job.kind === "portrait-review" && associations.length && owners.length !== 1) {
      throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", "此人像准备任务没有唯一的当前方案授权；未上传或注册，请通过当前方案发起新的明确生成请求");
    }
    for (const { submission, plan } of owners) {
      try {
        const owner = this.active.get(submission.id);
        if (!owner || owner.abort.signal.aborted || this.closing || submission.status !== "running") throw new Error("本次授权执行已结束或 APP 已重启，须先核对原任务，不能自动恢复上传或付费提交");
        if (this.jobs(submission).some(sibling => inspectGenerationReceiptTarget({ platformTaskId: sibling.platformTaskId,
          officialReceipt: sibling.parameters.officialReceipt, parameters: sibling.parameters }, submission.target.platformUrl).status === "mismatched")) {
          throw new Error("本批已收到的回执目标与批准项目或会话不一致，不能继续后续提交；原回执保留，不自动换会话或重复生成");
        }
        this.uploadPermission(plan, submission.uploadConsent);
        if (job.projectId !== submission.target.localProjectId || job.parameters.platformUrl !== submission.target.platformUrl) throw new Error("任务项目或会话与批准的方案不一致");
        if (job.kind === "portrait-review") {
          const reference = job.references[0];
          const directImages = usesDirectImageReferences({ ...plan.project, ...plan.manifest.settings });
          const sources = plan.manifest.materials.filter(material => material.kind === "file"
            && plan.sources.some(source => source.path === material.path)
            && (material.containsPerson === true || material.authorizeAsPortrait === true || material.role === "character" || material.characterType === "real-person"));
          if (job.references.length !== 1 || !reference || reference.mimeType.startsWith("image/") && directImages
            || !sources.some(material => material.kind === "file" && this.core.mediaAnalysisCache([material.path]).some(source => source.sha256 === reference.sha256 && source.mimeType === reference.mimeType))) {
            throw new Error("原人像审核素材与当前方案明确授权的文件不一致，未沿用历史批次的上传许可");
          }
        }
        if (job.kind === "generation" && (job.promptSnapshot !== plan.manifest.prompt || job.parameters.directorRunKey !== submission.requestId)) throw new Error("任务内容与批准的生成方案不一致");
        if (job.kind === "generation" && (job.parameters.modelName !== (plan.manifest.settings?.modelName ?? plan.project.modelName)
          || job.parameters.mode !== (plan.manifest.settings?.mode ?? plan.project.mode))) throw new Error("任务模型或生成模式与批准的方案不一致，禁止自动更换模型");
        if (job.kind === "generation" && JSON.stringify(job.parameters.generationExecution) !== JSON.stringify(plan.manifest.execution)) throw new Error("任务执行会话策略与批准的生成方案不一致");
      } catch (error) {
        throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", `AI 生成授权已变化：${redactAiError(error)}。未继续自动提交，请检查工作区权限和原任务。`);
      }
    }
  }
  existing(conversationId: string, revision: number): AiGenerationSubmission | null {
    const plan = this.store.generationPlan(conversationId);
    if (!plan || plan.revision !== revision) throw new Error("生成方案已更新，请重新查看后确认");
    const existing = this.store.submissionForPlan(plan.id, revision);
    return existing ? this.refresh(existing.id) : null;
  }
  start(conversationId: string, revision: number, confirm: true): AiGenerationSubmission {
    return this.startWithConsent(conversationId, revision, confirm);
  }
  /** Serialize only live preparation/submission of the shared workbench.
   * Persisted failed/unknown tasks never block a new, separately approved batch.
   * They retain their original IDs and cannot be replayed by this path. */
  private assertProjectSubmissionIdle(plan: AiGenerationPlan): void {
    for (const id of this.active.keys()) {
      if (this.store.submission(id).submission.target.localProjectId === plan.target.localProjectId) {
        throw new Error("此项目正在提交上一批，请稍后再生成；无需等待成片");
      }
    }
  }
  private startWithConsent(conversationId: string, revision: number, confirm: true, uploadConsent?: AiGenerationSubmission["uploadConsent"],
    repeat?: { previous: string; plan: AiGenerationPlan }): AiGenerationSubmission {
    if (confirm !== true) throw new Error("请先明确确认生成；可能产生心影费用");
    if (this.closing) throw new Error("APP 正在退出，不能开始新的生成");
    if (this.recovering.size) throw new Error("正在核对原提交，请等查询或确认结束，未开始新批次");
    const existing = repeat ? this.repeated(conversationId, revision, repeat.previous) : this.existing(conversationId, revision);
    if (existing) return existing; // Double-click/reconnect NEVER restarts a run.
    if (repeat) this.assertRepeatParent(conversationId, revision, repeat.previous);
    const current = this.plans.assertCurrent(conversationId, revision, repeat?.plan.workbenchVersion);
    const plan = repeat?.plan ?? current;
    this.uploadPermission(plan, uploadConsent);
    this.assertProjectSubmissionIdle(plan);
    const id = randomUUID(); const now = new Date().toISOString();
    const submission = this.plans.workbench.withBackup(conversationId, "before-submission", backupId => {
      // Revision, immutable batch and repeat intent commit together. Cancelling
      // or a storage failure leaves the original editable proposal untouched.
      if (repeat) this.store.saveGenerationPlan(plan, revision);
      const value: AiGenerationSubmission = { id, conversationId, planId: plan.id, planRevision: plan.revision, requestId: `ai-plan:${id}`,
        ...(repeat ? { repeatedFromSubmissionId: repeat.previous } : {}),
        ...(uploadConsent ? { uploadConsent } : {}),
        target: plan.target, count: plan.manifest.count, status: "running", stage: "preparing", authorizationJobIds: [], generationJobIds: [], jobs: [],
        backupId, authorizedAt: now, updatedAt: now, successBoundary: null, error: null };
      this.store.createSubmission(value, plan); return value;
    });
    const abort = new AbortController();
    // Persist the approved snapshot and stable request ID BEFORE any await or
    // upload. A crash before execution is attention, never permission to replay.
    const done = Promise.resolve().then(() => this.execute(submission, plan, abort.signal));
    this.active.set(id, { abort, done });
    // Keep a rejected infrastructure promise observable to drain()/shutdown(),
    // but never leave the detached UI-started operation unhandled.
    void done.catch(error => process.stderr.write(`[ai-generation] ${redactAiError(error, [this.store.settings().apiKey])}\n`));
    this.changed(submission); return submission;
  }
  latest(conversationId: string): AiGenerationSubmission | null {
    const value = this.store.latestSubmission(conversationId);
    return value ? this.refresh(value.id) : null;
  }
  private jobs(value: AiGenerationSubmission): Job[] {
    const batch = this.core.generationBatchForRequest(value.requestId);
    const membersChanged = batch && (batch.count !== value.count || value.generationJobIds.length > 0
      && (value.generationJobIds.length !== batch.count || batch.jobs.some((job, index) => job.id !== value.generationJobIds[index])));
    if (membersChanged || !batch && value.generationJobIds.length > 0) {
      throw new AppError("GENERATION_BATCH_UNAVAILABLE", "批准批次的任务成员记录不完整；保留已有回执，不自动重建或重新提交");
    }
    return batch?.jobs ?? [];
  }
  refresh(id: string): AiGenerationSubmission {
    const { submission: value } = this.store.submission(id);
    let jobs: Job[];
    try { jobs = this.jobs(value); }
    catch (error) {
      if (!(error instanceof AppError) || error.code !== "GENERATION_BATCH_UNAVAILABLE") throw error;
      // A previously submitted status is not proof that deleted members are
      // still locally verifiable. Preserve the last receipts/IDs, but disallow
      // recovery/continuation and never recreate missing paid jobs.
      const next: AiGenerationSubmission = { ...value, status: "attention", stage: "finished", successBoundary: null, continuationCount: 0,
        error: error.message, jobs: value.jobs.map(job => ({ ...job, canQueryOfficial: false, canRecoverOfficial: false })) };
      if (JSON.stringify(next) !== JSON.stringify(value)) { next.updatedAt = new Date().toISOString(); this.store.saveSubmission(next); this.changed(next); }
      return next;
    }
    const next: AiGenerationSubmission = { ...value, generationJobIds: jobs.map(job => job.id), jobs: jobs.map(job => ({
      id: job.id, status: job.status, platformTaskId: job.platformTaskId, engine: String(job.parameters.executionEngine ?? "pending"),
      routeReason: typeof job.parameters.executionRouteReason === "string" ? job.parameters.executionRouteReason : null,
      error: job.errorMessage || job.requiresHumanReason || null,
      progressLabel: redactAiError(job.progressLabel),
      receiptConfirmed: hasConfirmedGenerationReceipt(job),
      receiptTarget: inspectGenerationReceiptTarget({ platformTaskId: job.platformTaskId, officialReceipt: job.parameters.officialReceipt, parameters: job.parameters }, value.target.platformUrl),
      canQueryOfficial: !this.active.has(id) && job.parameters.executionEngine === "official-mcp" && Boolean(job.parameters.officialAttempt)
        && !(job.parameters.officialAttempt as any)?.receiptRejected && !job.parameters.officialReceipt && job.status !== "submitting",
      canRecoverOfficial: !this.active.has(id) && knownOfficialReceiptQuery(job)?.recoveryAllowed === true,
      canInspectOfficial: !this.active.has(id) && knownOfficialReceiptQuery(job)?.recoveryAllowed === false,
    })) };
    if (next.jobs.some(job => job.receiptTarget?.status === "mismatched")) {
      // A real paid acceptance remains on the original Job. Failure here means
      // destination fidelity failed, not that it is safe to resubmit the take.
      next.status = "failed"; next.stage = "finished"; next.successBoundary = null;
      next.error = "已收到心影回执，但实际项目或会话与批准目标不一致。原回执和方案均保留，本批不再继续；可核对下方实际目标，或按当前方案重新生成独立批次。";
      for (const job of next.jobs) if (job.receiptTarget?.status === "mismatched") job.receiptConfirmed = false;
    } else if (value.status !== "submitted") {
      if (jobs.length === value.count && jobs.every(hasConfirmedGenerationReceipt)) {
        next.status = "submitted"; next.stage = "finished"; next.successBoundary = "heart-generating"; next.error = null;
      } else if (!this.active.has(id)) {
        const reviews = value.authorizationJobIds.map(jobId => this.core.getJob(jobId));
        next.status = jobs.length || reviews.some(job => pending.has(job.status)) ? "attention" : "failed";
        next.error ||= "上次流程已中断或尚无完整提交回执，原任务保留且不会自动重发；可按当前方案重新生成独立批次";
        const unknownReview = !jobs.length && value.stage === "authorizing" && reviews.find(job =>
          ["upload-unconfirmed", "registration-unconfirmed"].includes(portraitReviewRecovery(job)));
        if (unknownReview) next.error = portraitReviewRecoveryMessage(unknownReview);
      }
    }
    const unconfirmed = jobs.filter(job => !hasConfirmedGenerationReceipt(job));
    next.continuationCount = next.status === "attention" && jobs.length === value.count && unconfirmed.length > 0
      && unconfirmed.every(job => pristine(job) || ownedPreflightNotSent(job, jobs)) ? unconfirmed.length : 0;
    if (JSON.stringify(next) !== JSON.stringify(value)) {
      next.updatedAt = new Date().toISOString(); this.store.saveSubmission(next); this.changed(next);
    }
    return next;
  }
  private recoveryOwner(conversationId: string, submissionId: string, jobId?: string) {
    if (this.closing) throw new Error("APP 正在退出，已停止核对");
    const record = this.store.submission(submissionId);
    if (record.submission.conversationId !== conversationId || this.store.latestSubmission(conversationId)?.id !== submissionId) throw new Error("原提交不属于当前对话或已经不是当前批次");
    if (this.active.has(submissionId)) throw new Error("原执行仍在运行，请等原请求结束后核对");
    if (jobId && !this.jobs(record.submission).some(job => job.id === jobId)) throw new Error("任务不属于本次批准的生成批次");
    return record;
  }
  private recover<T>(submissionId: string, operation: () => Promise<T>): Promise<T> {
    if (this.recovering.has(submissionId)) return Promise.reject(new Error("原提交正在核对，请等待回执，不重复操作"));
    const done = Promise.resolve().then(operation).finally(() => { if (this.recovering.get(submissionId) === done) this.recovering.delete(submissionId); });
    this.recovering.set(submissionId, done); return done;
  }
  candidates(conversationId: string, submissionId: string, jobId: string, cursor?: number): Promise<OfficialSubmissionCandidatePage> {
    return this.recover(submissionId, async () => {
      this.recoveryOwner(conversationId, submissionId, jobId);
      if (!this.receiptGateway) throw new Error("官方回执查询尚未就绪");
      return this.receiptGateway.candidates(jobId, cursor, () => { this.recoveryOwner(conversationId, submissionId, jobId); });
    });
  }
  receiptSelection(conversationId: string, submissionId: string, jobId: string, selectionId: string): OfficialSubmissionCandidate {
    this.recoveryOwner(conversationId, submissionId, jobId);
    if (!this.receiptGateway) throw new Error("官方回执查询尚未就绪");
    return this.receiptGateway.describe(jobId, selectionId);
  }
  reconcile(conversationId: string, submissionId: string, jobId: string, selectionId: string): Promise<AiGenerationSubmission> {
    return this.recover(submissionId, async () => {
      this.recoveryOwner(conversationId, submissionId, jobId);
      if (!this.receiptGateway) throw new Error("官方回执查询尚未就绪");
      await this.receiptGateway.bind(jobId, selectionId, () => { this.recoveryOwner(conversationId, submissionId, jobId); });
      return this.refresh(submissionId);
    });
  }
  continuationToken(conversationId: string, submissionId: string): { token: string; submission: AiGenerationSubmission; plan: AiGenerationPlan; count: number } {
    if (this.recovering.size) throw new Error("原提交仍在核对，请等待查询结束后继续");
    const { plan } = this.recoveryOwner(conversationId, submissionId);
    const submission = this.refresh(submissionId), jobs = this.jobs(submission);
    if (!submission.continuationCount) throw new Error("仍有已尝试或未知的提交，不能自动重提；只能继续从未发送的条目");
    const conversation = pinnedGenerationConversation(this.store, this.core, conversationId);
    if (!sameGenerationTarget(conversation.generationTarget ?? null, plan.target) || !sameGenerationTarget(projectGenerationTarget(this.core.getProject(plan.target.localProjectId)), plan.target)) throw new Error("当前项目或会话与原批准批次不一致，未继续生成");
    this.uploadPermission(plan, submission.uploadConsent);
    if (jobs.some(job => job.promptSnapshot !== plan.manifest.prompt || job.parameters.directorRunKey !== submission.requestId || job.parameters.platformUrl !== plan.target.platformUrl
      || JSON.stringify(job.parameters.generationExecution) !== JSON.stringify(plan.manifest.execution))) throw new Error("原任务快照与批准方案不一致，未继续");
    // refresh() derives labels/timestamps from background observations. They
    // must not cancel a human fee dialog when a prior take simply finishes.
    const { jobs: _observations, updatedAt: _updated, ...approval } = submission;
    return { token: createHash("sha256").update(JSON.stringify({ submission: approval, jobs: jobs.map(continuationJobIdentity),
      workspace: conversation.workspace, target: conversation.generationTarget })).digest("hex"), submission, plan, count: submission.continuationCount };
  }
  continue(conversationId: string, submissionId: string, token: string): AiGenerationSubmission {
    const current = this.continuationToken(conversationId, submissionId);
    if (current.token !== token) throw new Error("确认期间原任务或权限已变化，请重新核对后继续");
    const jobs = this.jobs(current.submission);
    const submission = this.store.database.transaction(() => {
      for (const job of jobs.filter(job => !hasConfirmedGenerationReceipt(job))) this.core.updateJob(job.id, {
        status: "queued", automationStage: "queued", recoveryState: "none", nextRetryAt: null, errorCode: null, errorMessage: null, requiresHumanReason: null,
        progressLabel: "已确认继续原批次中从未发送的条目", lastRecoveryCode: null,
      });
      const next: AiGenerationSubmission = { ...current.submission, status: "running", stage: "submitting", continuationCount: 0, error: null, updatedAt: new Date().toISOString() };
      this.store.saveSubmission(next); return next;
    });
    const abort = new AbortController();
    const done = Promise.resolve().then(async () => {
      try { await waitForDirectorGenerationReceipts(this.core, jobs.map(job => job.id), { ...this.options, signal: abort.signal }); }
      catch (error) { const value = this.store.submission(submissionId).submission; this.store.saveSubmission({ ...value, status: "attention", error: redactAiError(error, [this.store.settings().apiKey]), updatedAt: new Date().toISOString() }); }
      finally { this.active.delete(submissionId); this.changed(this.refresh(submissionId)); }
    });
    this.active.set(submissionId, { abort, done });
    void done.catch(error => process.stderr.write(`[ai-generation] ${redactAiError(error, [this.store.settings().apiKey])}\n`));
    this.changed(this.refresh(submissionId)); return this.refresh(submissionId);
  }
  private async execute(initial: AiGenerationSubmission, plan: AiGenerationPlan, signal: AbortSignal): Promise<void> {
    let expectedWorkbench = plan.workbenchVersion;
    try {
      await runDirectorManifest(this.core, plan.manifest, { ...this.options, requestId: initial.requestId,
        signal, preserveRemovedFiles: true,
        beforeMutation: () => {
          signal.throwIfAborted(); this.plans.assertCurrent(plan.conversationId, plan.revision, expectedWorkbench); this.uploadPermission(plan, initial.uploadConsent);
        },
        preparationTransaction: prepare => this.store.database.transaction(prepare),
        onPrepared: prepared => {
          prepared.project = this.core.recordStudioHandoff(prepared.project.id, { id: initial.backupId, kind: "submission", backupId: initial.backupId, count: initial.count });
          expectedWorkbench = this.plans.workbenchVersion(prepared.project);
        },
        onProgress: (stage, jobs) => {
          const { submission } = this.store.submission(initial.id);
          this.store.linkSubmissionJobs(initial.id, jobs.map(job => job.id));
          const next = { ...submission, stage, updatedAt: new Date().toISOString(),
            ...(stage === "authorizing" ? { authorizationJobIds: jobs.map(job => job.id) } : {}),
            ...(stage === "submitting" ? { generationJobIds: jobs.map(job => job.id) } : {}) };
          this.store.saveSubmission(next); this.changed(this.refresh(initial.id));
        },
      });
    } catch (error) {
      const { submission } = this.store.submission(initial.id);
      const jobs = this.jobs(submission);
      const authorizationPending = submission.authorizationJobIds.some(id => pending.has(this.core.getJob(id).status));
      this.store.saveSubmission({ ...submission, status: jobs.length || authorizationPending ? "attention" : "failed",
        error: signal.aborted ? "APP 已停止本次执行；已有任务保留，重启后仅核对回执，不自动重提" : formatAiGenerationSubmissionError(error, [this.store.settings().apiKey]), updatedAt: new Date().toISOString() });
    } finally {
      // Mark the owner inactive BEFORE reconciliation so a timed-out run can
      // never remain displayed as active when no process owns it.
      this.active.delete(initial.id); this.changed(this.refresh(initial.id));
    }
  }
  async drain(): Promise<void> { await Promise.all([...this.active.values()].map(value => value.done)); }
  async shutdown(): Promise<void> {
    this.closing = true;
    this.confirmation?.abort.abort();
    for (const value of this.active.values()) value.abort.abort(new Error("APP 正在退出"));
    await Promise.all([this.drain(), this.pendingApproval?.catch(() => undefined), ...[...this.recovering.values()].map(value => value.catch(() => undefined))]);
  }
}
