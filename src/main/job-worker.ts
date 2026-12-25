import type { Job } from "../shared/contracts";
import type { XinyingService } from "../core/service";
import { AppError, asAppError } from "../core/errors";
import type { ExecutionOutcome as AdapterOutcome } from "./execution-outcome";
import type { OfficialMcpService } from "./official-mcp/service";
import { hasConfirmedGenerationReceipt } from "../cli/director-run";
import { webGenerationReceiptMismatch } from "./web-generation-scope";
import { proLocalExecutionPolicy } from "../shared/web-compatibility-session";
import type { RecoveryDecision, RecoveryFailure } from "./recovery-engine";
import { knownOfficialReceiptQuery } from "../shared/official-receipt-inspection";

const PORTRAIT_MONITOR_INTERVAL_MS = 5_000;
const PORTRAIT_SUBMISSION_BATCH_SIZE = 20;
const OFFICIAL_RESULT_INTERVAL_MS = 15_000;

function portraitMonitorDelay(job: Job, attempt: number, now = Date.now()): number {
  const submittedAt = Date.parse(job.submittedAt ?? job.createdAt);
  const reviewAge = Number.isFinite(submittedAt) ? Math.max(0, now - submittedAt) : 0;
  if (reviewAge >= 30 * 60_000) return 2 * 60_000;
  if (reviewAge >= 10 * 60_000 || attempt >= 20) return 60_000;
  if (reviewAge >= 2 * 60_000 || attempt >= 8) return 15_000;
  return 5_000;
}

function stringJobParameter(job: Job, key: string): string {
  const value = job.parameters[key];
  return typeof value === "string" ? value : "";
}

function integerJobParameter(job: Job, key: string): number | null {
  const value = job.parameters[key];
  return Number.isInteger(value) ? Number(value) : null;
}

export class JobWorker {
  private queueTimer: NodeJS.Timeout | null = null;
  private monitorTimer: NodeJS.Timeout | null = null;
  private processing = false;
  private stopping = false;
  private unsubscribeJobs: (() => void) | null = null;
  private queueWake: NodeJS.Immediate | null = null;
  private queueRequested = false;
  private readonly idleWaiters = new Set<() => void>();
  private readonly portraitCheckNotBefore = new Map<string, number>();
  private readonly portraitCheckAttempts = new Map<string, number>();
  private readonly officialCheckNotBefore = new Map<string, number>();
  private readonly officialCheckFailures = new Map<string, number>();

  constructor(
    private readonly service: XinyingService,
    private readonly officialMcp: (Pick<OfficialMcpService, "submitIfSupported" | "inspect"> & Partial<Pick<OfficialMcpService, "isBusy" | "canInspectInBackground" | "recoverKnownReceipt" | "inspectRejectedReceipt" | "submitPortraitReview" | "inspectPortraitReviews">>) | null = null,
    private readonly assertSubmissionAllowed: (job: Job) => void = () => undefined,
  ) {}

  start(): void {
    if (this.queueTimer) return;
    this.stopping = false;
    // Events remove the per-take wait. Keep reconciliation for another process,
    // missed hints and scheduled retries; it is not a submission receipt.
    this.queueTimer = setInterval(() => this.requestQueue(), 2_000);
    this.unsubscribeJobs = this.service.onJobsChanged(() => this.requestQueue());
    this.monitorTimer = setInterval(() => this.kickMonitor(), PORTRAIT_MONITOR_INTERVAL_MS);
    this.kickQueue();
  }

  stop(): void {
    this.stopping = true;
    this.unsubscribeJobs?.();
    this.unsubscribeJobs = null;
    this.clearQueueWake();
    if (this.queueTimer) clearInterval(this.queueTimer);
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.queueTimer = null;
    this.monitorTimer = null;
  }

  private clearQueueWake(): void {
    if (this.queueWake) clearImmediate(this.queueWake);
    this.queueWake = null;
    this.queueRequested = false;
  }

  /** stop prevents new work; drain proves the active queue/query really ended
   * before the application releases SQLite. A timeout is not an idle signal. */
  async drain(): Promise<void> {
    if (this.processing) await new Promise<void>(resolve => this.idleWaiters.add(resolve));
  }

  private releaseProcessing(): void {
    this.processing = false;
    for (const resolve of this.idleWaiters) resolve();
    this.idleWaiters.clear();
    // Covers both a completed take and events received while a submission or
    // monitor owned the shared lock. setImmediate yields between takes.
    this.requestQueue();
  }

  private requestQueue(): void {
    if (!this.queueTimer || this.stopping) return;
    this.queueRequested = true;
    if (this.processing || this.queueWake) return;
    this.queueWake = setImmediate(() => {
      this.queueWake = null;
      if (!this.queueTimer || this.stopping || !this.queueRequested) return;
      this.queueRequested = false;
      this.kickQueue();
    });
  }

  private kickQueue(): void {
    void this.processQueue().catch((error: unknown) => {
      // Never let an infrastructure failure escape the timer as an unhandled
      // main-process rejection. A later tick will retry reading the queue.
      // Also cancel continuation from finally: broken storage must not create
      // a tight setImmediate retry loop or replay an uncheckpointed request.
      this.clearQueueWake();
      const appError = asAppError(error);
      process.stderr.write(`[job-worker] queue tick failed: ${appError.code} ${appError.message}\n`);
    });
  }

  private kickMonitor(): void {
    void this.monitorRunning().catch((error: unknown) => {
      const appError = asAppError(error);
      process.stderr.write(`[job-worker] monitor tick failed: ${appError.code} ${appError.message}\n`);
    });
  }

  async refreshGenerationJobs(ids?: string[]): Promise<Job[]> {
    if (this.processing || this.stopping) return this.service.listJobSummaries();
    this.processing = true;
    try {
      await this.inspectGenerationJobs(ids);
      return this.service.listJobSummaries();
    } finally {
      this.releaseProcessing();
    }
  }

  /** Explicit result-only refresh, strictly scoped to this batch. Unlike the
   * legacy refresh this can never fall back to browser navigation or clicks. */
  async refreshGenerationReceipts(ids: string[]): Promise<Job[]> {
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => typeof id !== "string" || !id || id.length > 100)) {
      throw new AppError("INVALID_RESULT_REFRESH", "请选择 1 至 20 条已有任务，仅查询本批结果");
    }
    if (this.processing || this.stopping) throw new AppError("AUTOMATION_BUSY", "当前任务尚未结束，请稍后同步本批结果；未重提生成");
    this.processing = true;
    try {
      // Known IDs are recovered by an exact read, not by re-queuing the job.
      // Unknown/no-ID submissions remain untouched and can never reach CREATE.
      for (const id of new Set(ids)) {
        const job = this.service.getJob(id);
        if (knownOfficialReceiptQuery(job)?.recoveryAllowed === false) {
          if (!this.officialMcp?.inspectRejectedReceipt) throw new AppError("OFFICIAL_STATUS_UNAVAILABLE", "官方原任务诊断通道不可用，未重提生成");
          await this.officialMcp.inspectRejectedReceipt(id);
        } else if (job.kind === "generation" && job.parameters.executionEngine === "official-mcp" && !job.parameters.officialReceipt
          && ["needs-human", "needs-login", "failed"].includes(job.status)) await this.officialMcp?.recoverKnownReceipt?.(id);
      }
      const selected = [...new Set(ids)].map(id => this.service.getJob(id))
        .filter(job => job.kind === "generation" && job.status === "running" && hasConfirmedGenerationReceipt(job));
      for (const job of selected.filter(job => job.parameters.executionEngine === "official-mcp")) {
        if (!this.officialMcp) throw new AppError("OFFICIAL_STATUS_UNAVAILABLE", "官方结果通道不可用，未改走网页或重新生成");
        const outcome = await this.officialMcp.inspect(job);
        const current = this.service.getJob(job.id);
        if (current.status === "running" && current.platformTaskId === job.platformTaskId && current.platformExecutionId === job.platformExecutionId) {
          await this.applyOutcome(current, outcome, false);
        }
      }
      this.assertNoLegacyReceiptRefresh(ids);
      return this.service.listJobSummaries();
    } finally { this.releaseProcessing(); }
  }

  /** A legacy browser handle is preserved, not promoted to MCP provenance.
   * Use the official result library to retrieve old originals until the exact
   * old receipt's project/session can be independently proven by official API. */
  private assertNoLegacyReceiptRefresh(ids?: string[]): void {
    const selected = ids?.length ? new Set(ids) : null;
    if (this.service.listJobsByKind("generation").some(job => (!selected || selected.has(job.id))
      && ["running", "needs-human", "needs-login"].includes(job.status)
      && job.parameters.executionEngine !== "official-mcp" && !job.platformTaskId?.startsWith("official:"))) {
      throw new AppError("OFFICIAL_LEGACY_RECEIPT_UNVERIFIED", "旧网页任务尚无可核实的官方项目／会话回执；原任务、素材和编号保留。请通过结果库的官方同步查看旧产物；未操作网页、重提生成或伪造官方身份");
    }
  }

  private async inspectGenerationJobs(ids?: string[]): Promise<void> {
    const selectedIds = ids?.length ? new Set(ids) : null;
    const selected = this.service.listJobsByKindAndStatus("generation", "running")
      .filter((job) => !selectedIds || selectedIds.has(job.id));
    for (const job of selected.filter(job => job.platformTaskId?.startsWith("official:") || job.parameters.executionEngine === "official-mcp")) {
      try {
        if (!this.officialMcp) throw new Error("官方通道尚未加载，请在官网查看任务状态");
        await this.applyOutcome(job, await this.officialMcp.inspect(job), false);
      } catch {
        this.service.updateJob(job.id, { lastCheckedAt: new Date().toISOString() });
        this.service.addJobEvent(job.id, "warning", "OFFICIAL_STATUS_UNAVAILABLE", "官方任务暂时无法查询，请核对官方连接或在官网查看；未通过网页重提");
      }
    }
    this.assertNoLegacyReceiptRefresh(ids);
  }

  private async processQueue(): Promise<void> {
    // Another public official operation can own the channel outside this
    // worker (library sync, context/docs inspection). Leave new work queued:
    // no attempted submit, human-recovery state, retry count or paid replay.
    // Do this BEFORE acquiring processing; releaseProcessing schedules an
    // immediate continuation and would spin while the channel stays busy.
    if (this.processing || this.stopping || this.officialMcp?.isBusy?.()) return;
    const queuedJob = this.service.nextQueuedJob();
    if (!queuedJob) return;
    this.processing = true;
    let job = queuedJob;
    try {
      // A blocked earlier take ends the AI executor's live owner. Attribute a
      // wholly unsent sibling to that batch dependency BEFORE consulting the
      // expired owner; otherwise one unknown receipt looks like many separate
      // permission failures. This path only pauses, never licenses a write.
      if (this.pauseUnsentGenerationSibling(job)) return;
      this.service.videoAuthorizations.assertAllowed(job);
      this.assertSubmissionAllowed(job);
      const portraitBatch = this.queuedPortraitBatch(job);
      if (portraitBatch.length > 1) {
        await this.processPortraitBatch(portraitBatch);
        return;
      }
      if (job.recoveryState === "scheduled") {
        job = this.service.updateJob(job.id, {
          automationStage: "recovering",
          recoveryState: "recovering",
          nextRetryAt: null,
          progressLabel: `自动修复第 ${job.retryCount} 次：正在恢复心影操作`,
        });
        this.service.addJobEvent(job.id, "info", "AUTO_RECOVERY_STARTED", `开始第 ${job.retryCount} 次自动恢复`, {
          previousCode: job.lastRecoveryCode,
        });
      }
      if (job.kind === "generation") {
        const batchId = stringJobParameter(job, "batchId");
        const takeNumber = integerJobParameter(job, "takeNumber");
        if (batchId && takeNumber && takeNumber > 1) {
          const predecessor = this.service.findGenerationBatchTake(batchId, takeNumber - 1);
          if (!predecessor || !hasConfirmedGenerationReceipt(predecessor) || !predecessor.platformTaskId || !/^(?:chat:|official:)/.test(predecessor.platformTaskId)
            || webGenerationReceiptMismatch(predecessor, predecessor.platformTaskId)) {
            const message = predecessor && webGenerationReceiptMismatch(predecessor, predecessor.platformTaskId ?? undefined)
              ? `批次第 ${takeNumber - 1} 条已被心影接收，但回执会话与批准方案不一致；保留该条，停止后续生成，未重复提交`
              : `批次第 ${takeNumber - 1} 条尚未在心影确认提交，无法安全复用生成第 ${takeNumber} 条`;
            this.service.updateJob(job.id, {
              status: "needs-human",
              automationStage: "attention",
              recoveryState: "manual",
              nextRetryAt: null,
              lastRecoveryCode: "REUSE_SOURCE_UNAVAILABLE",
              requiresHumanReason: message,
            });
            this.service.addJobEvent(job.id, "warning", "REUSE_SOURCE_UNAVAILABLE", message, { batchId, takeNumber });
            return;
          }
          const official = predecessor.platformTaskId.startsWith("official:");
          if (!official) throw new AppError("OFFICIAL_LEGACY_BATCH_UNAVAILABLE", "上一条属于旧网页生成，未在纯 MCP 批次中继续操作网页或重复提交；原回执保留");
          job = this.service.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
        }
      }
      job = this.service.updateJob(job.id, {
        status: "submitting",
        automationStage: job.kind === "generation" ? "preparing" : "authorizing",
        progressLabel: job.kind === "generation" ? "正在核对执行通道、参数和参考素材；心影尚未确认接收" : "正在上传并提交虚拟人像审核",
        recoveryState: job.recoveryState === "recovering" ? "recovering" : "none",
        nextRetryAt: null,
        submittedAt: job.submittedAt ?? new Date().toISOString(),
      });
      this.service.addJobEvent(
        job.id,
        "info",
        "SUBMITTING",
        job.kind === "generation" ? "正在检查官方 MCP 能力并准备提交任务；不会回退网页" : "正在准备虚拟人像审核",
      );
      let outcome: AdapterOutcome | null = null;
      if (job.kind === "generation") {
        if (!this.officialMcp) throw new AppError("OFFICIAL_ROUTE_UNAVAILABLE", "官方 MCP 执行通道未就绪；本次未上传、生成或回退网页");
        outcome = await this.officialMcp.submitIfSupported(job);
        job = this.service.getJob(job.id);
        if (!outcome) throw new AppError("OFFICIAL_ROUTE_UNAVAILABLE", "官方 MCP 未返回明确执行结果；已停止，未操作网页或重复提交");
      }
      if (!outcome) {
        if (!this.officialMcp?.submitPortraitReview) throw new AppError("OFFICIAL_PORTRAIT_ROUTE_UNAVAILABLE", "官方人像审核通道未就绪；未调用网页、上传或注册");
        this.assertSubmissionAllowed(job);
        outcome = await this.officialMcp.submitPortraitReview(job);
      }
      await this.applyOutcome(this.service.getJob(job.id), outcome);
    } catch (error) {
      const current = this.service.getJob(job.id);
      this.applyRecoveryDecision(current, await this.resolveThrownRecoveryDecision(current, error));
    } finally {
      this.releaseProcessing();
    }
  }

  private pauseUnsentGenerationSibling(job: Job): boolean {
    const batchId = stringJobParameter(job, "batchId"), takeNumber = integerJobParameter(job, "takeNumber");
    // Never relabel this task's own uncertain upload/CREATE as "not sent".
    // It must still reach its original permission and receipt guards.
    if (job.kind !== "generation" || !batchId || !takeNumber || takeNumber <= 1
      || job.retryCount !== 0 || job.parameters.webCompatibilitySession !== undefined
      || job.submittedAt !== null || job.platformTaskId !== null || job.platformExecutionId !== null
      || job.outputPath !== null || job.outputUrl !== null
      || Object.keys(job.parameters).some(key => key.startsWith("official") && job.parameters[key] !== undefined)
      || job.parameters.executionEngine !== undefined && job.parameters.executionEngine !== "official-mcp") return false;
    const predecessor = this.service.findGenerationBatchTake(batchId, takeNumber - 1);
    if (predecessor && hasConfirmedGenerationReceipt(predecessor) && predecessor.platformTaskId
      && /^(?:chat:|official:)/.test(predecessor.platformTaskId) && !webGenerationReceiptMismatch(predecessor, predecessor.platformTaskId)) return false;
    const message = predecessor && webGenerationReceiptMismatch(predecessor, predecessor.platformTaskId ?? undefined)
      ? "本批前序任务的回执目标与批准方案不一致，后续任务已暂停；本条尚未上传或提交，原回执保留，不会自动重试"
      : "本批前序任务的提交结果待核对，无法安全复用后续生成，后续任务已暂停；本条尚未上传或提交，不会自动重试";
    this.service.updateJob(job.id, { status: "needs-human", automationStage: "attention", recoveryState: "manual", nextRetryAt: null,
      lastRecoveryCode: "REUSE_SOURCE_UNAVAILABLE", errorCode: "REUSE_SOURCE_UNAVAILABLE", errorMessage: message,
      requiresHumanReason: message, progressLabel: "同批前序结果待核对 · 本条未提交" });
    this.service.addJobEvent(job.id, "warning", "REUSE_SOURCE_UNAVAILABLE", message, { batchId, takeNumber });
    return true;
  }

  private queuedPortraitBatch(first: Job): Job[] {
    if (first.kind !== "portrait-review" || first.recoveryState !== "none" || first.retryCount > 0 || first.platformTaskId) return [first];
    const firstPortrait = this.service.getPortrait(first.portraitId!);
    const firstUrl = stringJobParameter(first, "platformUrl");
    const firstWorkspace = stringJobParameter(first, "platformWorkspaceId");
    const now = new Date().toISOString();
    const queued = this.service.listQueuedJobs();
    const start = queued.findIndex((candidate) => candidate.id === first.id);
    if (start < 0) return [first];
    const batch: Job[] = [];
    for (const candidate of queued.slice(start)) {
      if (batch.length >= PORTRAIT_SUBMISSION_BATCH_SIZE) break;
      if (candidate.kind !== "portrait-review") break;
      // Early background work yields after one video so a newly requested
      // generation can take the channel before unrelated references.
      if (batch.length && (first.parameters.videoReferenceAuthorization || candidate.parameters.videoReferenceAuthorization)) break;
      if (candidate.recoveryState !== "none" || candidate.retryCount > 0 || candidate.platformTaskId) break;
      if (candidate.nextRetryAt && candidate.nextRetryAt > now) break;
      if (candidate.projectId !== first.projectId
        || stringJobParameter(candidate, "platformUrl") !== firstUrl
        || stringJobParameter(candidate, "platformWorkspaceId") !== firstWorkspace) break;
      const portrait = this.service.getPortrait(candidate.portraitId!);
      if (portrait.applicationScope !== firstPortrait.applicationScope) break;
      batch.push(candidate);
    }
    return batch.length ? batch : [first];
  }

  private async processPortraitBatch(jobs: Job[]): Promise<void> {
    const submittedAt = new Date().toISOString();
    const active = jobs.map((job) => {
      const updated = this.service.updateJob(job.id, {
        status: "submitting",
        automationStage: "authorizing",
        recoveryState: "none",
        nextRetryAt: null,
        submittedAt: job.submittedAt ?? submittedAt,
        progressLabel: `正在批量提交 ${jobs.length} 项虚拟人像授权`,
      });
      this.service.addJobEvent(job.id, "info", "BATCH_SUBMITTING", `正在通过官方 MCP 顺序提交 ${jobs.length} 项独立虚拟人像快照`, {
        batchSize: jobs.length,
      });
      return updated;
    });
    for (const job of active) {
      try {
        // A sibling may have been cancelled while the preceding upload was
        // awaited. Never start another registration from the stale batch list.
        if (this.service.getJob(job.id).status !== "submitting") continue;
        if (!this.officialMcp?.submitPortraitReview) throw new AppError("OFFICIAL_PORTRAIT_ROUTE_UNAVAILABLE", "官方人像审核通道未就绪，未操作网页或提交注册");
        this.assertSubmissionAllowed(job);
        const outcome = await this.officialMcp.submitPortraitReview(this.service.getJob(job.id));
        await this.applyOutcome(this.service.getJob(job.id), outcome);
      } catch (error) {
        const current = this.service.getJob(job.id);
        this.applyRecoveryDecision(current, await this.resolveThrownRecoveryDecision(current, error));
      }
    }
  }

  private async monitorRunning(): Promise<void> {
    if (this.processing || this.stopping) return;
    this.processing = true;
    try {
      // The AI already finished at the accepted receipt. Never navigate the
      // shared web page for old generations. At most one low-priority official
      // read may run after portrait work; queued submissions take precedence.
      const now = Date.now();
      const running = this.service.listJobsByKindAndStatus("portrait-review", "running")
        .filter((job) => (this.portraitCheckNotBefore.get(job.id) ?? 0) <= now)
        .sort((left, right) => {
          const scheduled = (this.portraitCheckNotBefore.get(left.id) ?? 0) - (this.portraitCheckNotBefore.get(right.id) ?? 0);
          return scheduled || left.createdAt.localeCompare(right.createdAt);
        });
      const due = running.slice(0, 50);
      if (!due.length) { await this.monitorOfficialResult(); return; }
      const results: Array<{ job: Job; outcome?: AdapterOutcome; error?: unknown }> = [];
      for (const job of due) {
        if (!job.parameters.officialPortraitReceipt || job.parameters.executionEngine !== "official-mcp") {
          this.applyRecoveryDecision(job, await this.resolveRecoveryDecision(job, { code: "OFFICIAL_LEGACY_PORTRAIT_UNAVAILABLE", message: "旧网页审核没有可核实的官方审核编号；原素材和记录保留，未猜测授权或自动重新注册" }));
          continue;
        }
        try {
          if (!this.officialMcp?.inspectPortraitReviews) throw new AppError("OFFICIAL_PORTRAIT_ROUTE_UNAVAILABLE", "官方人像查询尚未就绪，原审核编号保留");
          const outcomes = await this.officialMcp.inspectPortraitReviews([job]);
          results.push({ job: this.service.getJob(job.id), outcome: outcomes.get(job.id) });
        } catch (error) { results.push({ job, error }); }
      }
      for (const result of results) {
        const { job, outcome, error } = result;
        if (error || !outcome) {
          const appError = asAppError(error ?? new Error("心影审核状态检查未返回结果"));
          const attempt = (this.portraitCheckAttempts.get(job.id) ?? 0) + 1;
          if (["OFFICIAL_AUTH_REQUIRED", "OFFICIAL_PORTRAIT_CONTEXT_INVALID", "OFFICIAL_PORTRAIT_RECEIPT_INVALID", "OFFICIAL_JOB_CANCELLED"].includes(appError.code)
            || attempt >= 3 && appError.code !== "OFFICIAL_BUSY") {
            const current = this.service.getJob(job.id);
            if (current.status === "running") this.applyRecoveryDecision(current, await this.resolveRecoveryDecision(current, {
              code: appError.code, message: `${appError.message}；原审核编号保留，恢复时只读核对，不重新注册`,
            }));
            continue;
          }
          this.portraitCheckAttempts.set(job.id, attempt);
          this.portraitCheckNotBefore.set(job.id, Date.now() + portraitMonitorDelay(job, attempt));
          this.service.addJobEvent(job.id, "warning", "MONITOR_RETRY", appError.message);
          continue;
        }
        await this.applyOutcome(job, outcome, false);
        if (outcome.status === "running") {
          const attempt = (this.portraitCheckAttempts.get(job.id) ?? 0) + 1;
          this.portraitCheckAttempts.set(job.id, attempt);
          this.portraitCheckNotBefore.set(job.id, Date.now() + portraitMonitorDelay(job, attempt));
        } else {
          this.portraitCheckAttempts.delete(job.id);
          this.portraitCheckNotBefore.delete(job.id);
        }
      }
      await this.monitorOfficialResult();
    } finally {
      this.releaseProcessing();
    }
  }

  private async monitorOfficialResult(): Promise<void> {
    if (this.stopping || this.service.nextQueuedJob() || !this.officialMcp?.canInspectInBackground) return;
    const timestamp = Date.now();
    const due = this.service.listJobsByKindAndStatus("generation", "running")
      .filter(job => job.parameters.executionEngine === "official-mcp" && this.officialMcp!.canInspectInBackground!(job))
      .map(job => ({ job, due: Math.max(this.officialCheckNotBefore.get(job.id) ?? 0, (Date.parse(job.lastCheckedAt ?? job.submittedAt ?? job.createdAt) || timestamp) + OFFICIAL_RESULT_INTERVAL_MS) }))
      .filter(item => item.due <= timestamp)
      .sort((left, right) => left.due - right.due || left.job.createdAt.localeCompare(right.job.createdAt));
    const job = due[0]?.job;
    if (!job) return;
    try {
      await this.applyOutcome(job, await this.officialMcp.inspect(job), false);
      this.officialCheckFailures.delete(job.id);
      if (this.service.getJob(job.id).status === "running") this.officialCheckNotBefore.set(job.id, Date.now() + OFFICIAL_RESULT_INTERVAL_MS);
      else this.officialCheckNotBefore.delete(job.id);
    } catch (error) {
      const failures = (this.officialCheckFailures.get(job.id) ?? 0) + 1;
      this.officialCheckFailures.set(job.id, failures);
      this.officialCheckNotBefore.set(job.id, Date.now() + Math.min(300_000, OFFICIAL_RESULT_INTERVAL_MS * 2 ** Math.min(failures, 5)));
      this.service.updateJob(job.id, { lastCheckedAt: new Date().toISOString() });
      this.service.addJobEvent(job.id, "warning", "OFFICIAL_BACKGROUND_STATUS_UNAVAILABLE", "后台暂时无法读取官方结果，将降低查询频率；原生成回执保留，未重新提交或下载", { code: asAppError(error).code });
    }
  }

  private applyRecoveryDecision(job: Job, decision: RecoveryDecision): void {
    // A late rejected upload/query must not resurrect a cancelled or already
    // terminal job. Decisions may have awaited an external advisory/read.
    if (["cancelled", "completed", "failed"].includes(this.service.getJob(job.id).status)) return;
    if (decision.action === "retry") {
      const retryCount = job.retryCount + 1;
      const nextRetryAt = new Date(Date.now() + decision.delayMs).toISOString();
      this.service.updateJob(job.id, {
        status: "queued",
        automationStage: "recovering",
        recoveryState: "scheduled",
        nextRetryAt,
        lastRecoveryCode: decision.code,
        errorCode: decision.code,
        errorMessage: decision.message,
        requiresHumanReason: null,
        retryCount,
        progressLabel: `自动修复 ${retryCount}/${decision.maxAttempts}：${decision.message}`,
      });
      if (job.kind === "portrait-review" && job.portraitId) {
        this.service.updatePortraitReviewState(job.portraitId, "queued", `自动修复 ${retryCount}/${decision.maxAttempts}：${decision.message}`);
      }
      this.service.addJobEvent(job.id, "warning", "AUTO_RECOVERY_SCHEDULED", decision.message, {
        category: decision.category,
        failureCode: decision.code,
        retryCount,
        maxAttempts: decision.maxAttempts,
        nextRetryAt,
        verifiesPendingSubmission: job.platformTaskId?.startsWith("pending-chat:") || false,
        classifierSource: decision.source ?? "rules",
        classifierConfidence: decision.confidence ?? null,
      });
      return;
    }

    if (decision.action === "manual") {
      const exhausted = decision.maxAttempts > 0 && job.retryCount >= decision.maxAttempts;
      const status = decision.category === "login" ? "needs-login" : "needs-human";
      this.service.database.transaction(() => {
      this.service.updateJob(job.id, {
        status,
        automationStage: "attention",
        recoveryState: exhausted ? "exhausted" : "manual",
        nextRetryAt: null,
        lastRecoveryCode: decision.code,
        errorCode: decision.code,
        errorMessage: decision.message,
        requiresHumanReason: decision.category === "login"
          ? "请在心影Pro设置中恢复原官方 MCP 连接；原任务和回执保留，不会自动重提"
          : decision.message,
        progressLabel: decision.code === "GENERATION_SESSION_ACCESS_DENIED" ? "官网拒绝访问所选会话，已停止自动操作"
          : decision.code === "WEB_SUBMISSION_RECEIPT_UNCONFIRMED" ? "提交回执待核验，已停止自动重提"
          : decision.code === "WEB_GENERATION_REJECTED" ? "官网未接受提交，已保留方案和提交记录"
          : job.parameters.officialAttempt || job.parameters.officialPortraitAttempt || job.platformTaskId?.startsWith("official-pending:")
            || job.platformTaskId?.startsWith("official-portrait-pending:") ? "官方提交回执待核验，不会自动重提"
          : job.parameters.officialUploadPending ? "官方上传结果待核验，不会重复上传"
          : decision.code.startsWith("OFFICIAL_") ? decision.message
          : job.kind === "generation" ? decision.message
          : exhausted ? "自动修复次数已用完，等待人工确认" : "需要人工完成安全检查",
      });
      if (job.kind === "portrait-review" && job.portraitId) {
        this.service.updatePortraitReviewState(job.portraitId, "needs-human", decision.message);
      }
      this.service.addJobEvent(job.id, "warning", exhausted ? "AUTO_RECOVERY_EXHAUSTED" : "AUTO_RECOVERY_NEEDS_HUMAN", decision.message, {
        category: decision.category,
        failureCode: decision.code,
        retryCount: job.retryCount,
        classifierSource: decision.source ?? "rules",
        classifierConfidence: decision.confidence ?? null,
      });
      });
      return;
    }

    this.service.updateJob(job.id, {
      status: "failed",
      automationStage: "failed",
      recoveryState: "exhausted",
      nextRetryAt: null,
      lastRecoveryCode: decision.code,
      errorCode: decision.code,
      errorMessage: decision.message,
      requiresHumanReason: null,
      progressLabel: decision.message,
      completedAt: new Date().toISOString(),
    });
    if (job.kind === "portrait-review" && job.portraitId) {
      this.service.updatePortraitReviewState(job.portraitId, decision.code === "OFFICIAL_PORTRAIT_REVIEW_REJECTED" ? "rejected" : "local", decision.message);
    }
    this.service.addJobEvent(job.id, "error", decision.code, decision.message, {
      category: decision.category,
      classifierSource: decision.source ?? "rules",
      classifierConfidence: decision.confidence ?? null,
    });
  }

  private async resolveRecoveryDecision(job: Job, failure: RecoveryFailure): Promise<RecoveryDecision> {
    if (failure.code === "AI_SUBMISSION_PERMISSION_CHANGED") return { action: "manual", category: "human-approval", code: failure.code, message: failure.message, delayMs: 0, maxAttempts: 0, source: "rules" };
    // New generation dispatches are official even before the service pins the
    // engine. An early unclassified error must not enter legacy web recovery.
    // No documented idempotency key: neither generic recovery nor an AI advisor
    // may replay a possibly paid request or switch execution channels.
    const localPortraitPreflight = job.kind === "portrait-review"
      && ["OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", "OFFICIAL_PORTRAIT_VIDEO_INVALID"].includes(failure.code)
      && !job.platformTaskId && !job.parameters.officialPortraitAttempt && !job.parameters.officialPortraitReceipt && !job.parameters.officialUploadPending;
    return { action: localPortraitPreflight || ["PLATFORM_TASK_FAILED", "OFFICIAL_PORTRAIT_REVIEW_REJECTED"].includes(failure.code) ? "fail" : "manual",
      category: failure.code === "OFFICIAL_AUTH_REQUIRED" || failure.reason === "login" ? "login" : "human-approval",
      code: failure.code, message: failure.message, delayMs: 0, maxAttempts: 0, source: "rules" };
  }

  private async resolveThrownRecoveryDecision(job: Job, error: unknown): Promise<RecoveryDecision> {
    const appError = asAppError(error);
    return this.resolveRecoveryDecision(job, {
      code: appError.code,
      message: appError.message,
      pendingSubmission: job.platformTaskId?.startsWith("pending-chat:") || false,
    });
  }

  private async applyOutcome(job: Job, outcome: AdapterOutcome, logRunning = true): Promise<void> {
    if (["cancelled", "completed", "failed"].includes(this.service.getJob(job.id).status)) return;
    if (outcome.status === "needs-login") {
      this.applyRecoveryDecision(job, await this.resolveRecoveryDecision(job, {
        code: "NEEDS_LOGIN",
        message: outcome.message,
        reason: "login",
      }));
      return;
    }
    if (outcome.status === "needs-human") {
      const current = outcome.platformTaskId && outcome.platformTaskId !== job.platformTaskId
        ? this.service.updateJob(job.id, { platformTaskId: outcome.platformTaskId })
        : job;
      this.applyRecoveryDecision(current, await this.resolveRecoveryDecision(current, {
        code: `NEEDS_${outcome.checkpoint.reason.toUpperCase()}`,
        message: outcome.checkpoint.message,
        reason: outcome.checkpoint.reason,
        pendingSubmission: current.platformTaskId?.startsWith("pending-chat:") || false,
      }));
      return;
    }
    if (outcome.status === "failed") {
      const decision = await this.resolveRecoveryDecision(job, { code: outcome.code, message: outcome.message });
      if (["cancelled", "completed", "failed"].includes(this.service.getJob(job.id).status)) return;
      if (decision.action !== "fail") {
        this.applyRecoveryDecision(job, decision);
        return;
      }
      this.service.updateJob(job.id, {
        status: "failed",
        automationStage: "failed",
        recoveryState: "exhausted",
        nextRetryAt: null,
        lastRecoveryCode: outcome.code,
        platformTaskId: outcome.platformTaskId ?? job.platformTaskId,
        platformExecutionId: outcome.platformExecutionId ?? job.platformExecutionId,
        progress: outcome.progress ?? job.progress,
        progressLabel: outcome.progressLabel ?? outcome.message,
        lastCheckedAt: new Date().toISOString(),
        errorCode: outcome.code,
        errorMessage: outcome.message,
        requiresHumanReason: null,
        completedAt: new Date().toISOString(),
      });
      if (job.kind === "portrait-review" && job.portraitId) {
        this.service.updatePortraitReviewState(job.portraitId, "rejected", outcome.message);
      }
      this.service.addJobEvent(job.id, "error", outcome.code, outcome.message);
      return;
    }
    if (outcome.status === "completed") {
      if (job.kind === "portrait-review" && (!outcome.platformPortrait?.officialPortraitId || !outcome.platformPortrait.available
        || !job.parameters.officialPortraitReceipt || job.parameters.executionEngine !== "official-mcp"
        || !(job.parameters.officialPortraitReceipt as { items?: Array<{ portraitId: string }> }).items?.some(item => item.portraitId === outcome.platformPortrait!.officialPortraitId))) {
        throw new AppError("OFFICIAL_PORTRAIT_RECEIPT_INVALID", "审核完成结果缺少已验证的官方人像编号，未把普通成功提示当作授权");
      }
      this.service.database.transaction(() => {
      this.service.updateJob(job.id, {
        status: "completed",
        automationStage: "completed",
        recoveryState: "none",
        nextRetryAt: null,
        lastRecoveryCode: null,
        platformTaskId: outcome.platformTaskId ?? job.platformTaskId,
        platformExecutionId: outcome.platformExecutionId ?? job.platformExecutionId,
        progress: outcome.progress ?? 100,
        progressLabel: outcome.progressLabel ?? "心影生成完成",
        lastCheckedAt: new Date().toISOString(),
        outputUrl: outcome.outputPath ? null : outcome.outputUrl ?? null,
        outputPath: outcome.outputPath ?? null,
        completedAt: new Date().toISOString(),
        errorCode: null,
        errorMessage: null,
        requiresHumanReason: null,
      });
      if (job.kind === "portrait-review" && job.portraitId) {
        if (outcome.platformPortrait) this.service.approvePortraitFromPlatform(job.portraitId, outcome.platformPortrait, outcome.message, job.references[0]?.sha256);
        else throw new AppError("OFFICIAL_PORTRAIT_RECEIPT_INVALID", "未收到可关联的官方人像编号，未标记已授权");
      }
      this.service.addJobEvent(job.id, "info", "COMPLETED", outcome.message);
      });
      return;
    }
    this.service.updateJob(job.id, {
      status: "running",
      automationStage: job.kind === "generation" ? "submitted" : "monitoring",
      recoveryState: "none",
      nextRetryAt: null,
      lastRecoveryCode: null,
      platformTaskId: outcome.platformTaskId ?? job.platformTaskId,
      platformExecutionId: outcome.platformExecutionId ?? job.platformExecutionId,
      progress: outcome.progress ?? job.progress,
      progressLabel: outcome.progressLabel ?? outcome.message,
      lastCheckedAt: job.kind === "generation" ? new Date().toISOString() : job.lastCheckedAt,
      errorCode: null,
      errorMessage: null,
      requiresHumanReason: null,
    });
    if (job.kind === "generation" && logRunning && outcome.platformTaskId?.startsWith("chat:")
      && /^[1-9]\d*$/.test(outcome.platformExecutionId ?? "")) {
      this.service.recordJobExecutionState(job.id, { webResultMonitor: true });
    }
    if (job.kind === "generation" && logRunning && webGenerationReceiptMismatch(job, outcome.platformTaskId)) {
      // The click may already have been accepted/charged. Preserve that exact
      // receipt for read-only result recovery, but never repeat/chain it in B.
      this.service.updateJob(job.id, {
        progressLabel: "心影已接收，但实际会话与方案不一致；已停止后续条目，未重复提交",
      });
      this.service.addJobEvent(job.id, "warning", "GENERATION_TARGET_MISMATCH", "正式回执的会话与批准方案不一致；保留已提交任务供结果查询，不自动改绑或继续批次");
    } else if (job.kind === "generation" && job.projectId && logRunning && !proLocalExecutionPolicy(job.parameters.generationExecution)) {
      // Only initial dispatch may bind the accepted session. Read-only result
      // checks must not switch a workbench the user has since rebound.
      const before = this.service.getProject(job.projectId).platformUrl;
      const remembered = this.service.rememberProjectConversation(job.projectId, outcome.generationUrl, outcome.platformTaskId);
      if (remembered.platformUrl !== before) {
        this.service.addJobEvent(job.id, "info", "CONVERSATION_BOUND", "已锁定本次心影对话；该项目后续生成将默认继续追加到同一对话");
      }
    }
    if (job.kind === "portrait-review" && job.portraitId) {
      this.service.updatePortraitReviewState(job.portraitId, "reviewing", outcome.message);
    }
    if (logRunning) this.service.addJobEvent(job.id, "info", "RUNNING", outcome.message);
  }
}
