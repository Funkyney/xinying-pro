import type { Job } from "../shared/contracts";
import type { XinyingService } from "../core/service";
import { AppError, asAppError } from "../core/errors";
import type { PlaywrightXinyingAdapter, AdapterOutcome } from "./playwright-adapter";
import type { OfficialMcpService } from "./official-mcp/service";
import { hasConfirmedGenerationReceipt } from "../cli/director-run";
import { webGenerationReceiptMismatch } from "./web-generation-scope";
import { proLocalExecutionPolicy } from "../shared/web-compatibility-session";
import { recoverableWebSubmission } from "./web-submission-recovery";
import {
  classifyAutomationFailure,
  type RecoveryAdvisor,
  type RecoveryDecision,
  type RecoveryFailure,
} from "./recovery-engine";

type AutomationViewRunner = <T>(operation: () => Promise<T>, label?: string) => Promise<T>;
type BackgroundAutomationRunner = <T>(operation: () => Promise<T>) => Promise<T | undefined>;

const PORTRAIT_MONITOR_INTERVAL_MS = 5_000;
const PORTRAIT_INSPECTION_TIMEOUT_MS = 5_000;
const PORTRAIT_RETRY_AFTER_SKIP_MS = 3_000;
const PORTRAIT_SUBMISSION_BATCH_SIZE = 20;
const OFFICIAL_RESULT_INTERVAL_MS = 15_000;
const WEB_RESULT_INTERVAL_MS = 20_000;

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
  private readonly webCheckNotBefore = new Map<string, number>();
  private readonly webCheckFailures = new Map<string, number>();

  constructor(
    private readonly service: XinyingService,
    private readonly adapter: PlaywrightXinyingAdapter,
    private readonly runWithAutomationView: AutomationViewRunner = async (operation) => operation(),
    private readonly runWithBackgroundAutomation: BackgroundAutomationRunner = async (operation) => operation(),
    private readonly recoveryAdvisor: RecoveryAdvisor | null = null,
    private readonly officialMcp: (Pick<OfficialMcpService, "submitIfSupported" | "inspect"> & Partial<Pick<OfficialMcpService, "canInspectInBackground" | "recoverKnownReceipt">>) | null = null,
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
      await this.inspectGenerationJobs(ids, 20);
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
        if (job.kind === "generation" && job.parameters.executionEngine === "official-mcp" && !job.parameters.officialReceipt
          && ["needs-human", "needs-login", "failed"].includes(job.status)) await this.officialMcp?.recoverKnownReceipt?.(id);
      }
      const recoveredWebIds = await this.recoverKnownWebReceipts(ids);
      const selected = [...new Set(ids)].filter(id => !recoveredWebIds.has(id)).map(id => this.service.getJob(id))
        .filter(job => job.kind === "generation" && job.status === "running" && hasConfirmedGenerationReceipt(job));
      for (const job of selected.filter(job => job.parameters.executionEngine === "official-mcp")) {
        if (!this.officialMcp) throw new AppError("OFFICIAL_STATUS_UNAVAILABLE", "官方结果通道不可用，未改走网页或重新生成");
        const outcome = await this.officialMcp.inspect(job);
        const current = this.service.getJob(job.id);
        if (current.status === "running" && current.platformTaskId === job.platformTaskId && current.platformExecutionId === job.platformExecutionId) {
          await this.applyOutcome(current, outcome, false);
        }
      }
      const web = selected.filter(job => job.parameters.executionEngine !== "official-mcp");
      if (web.length) {
        const outcomes = await this.runWithBackgroundAutomation(() => this.adapter.inspectGenerationReceipts(web));
        if (!outcomes) throw new AppError("AUTOMATION_BUSY", "网页连接当前忙，请稍后同步结果；未操作网页或重新生成");
        for (const job of web) {
          const outcome = outcomes.get(job.id);
          const current = this.service.getJob(job.id);
          if (outcome && current.status === "running" && current.platformTaskId === job.platformTaskId && current.platformExecutionId === job.platformExecutionId) {
            await this.applyOutcome(current, outcome, false);
          }
        }
        if (web.some(job => !outcomes.has(job.id))) throw new AppError("WEB_RESULT_UNVERIFIED", "部分任务暂时不能按正式编号唯一核验结果，保留原回执；未导航网页、重新生成或下载");
      }
      return this.service.listJobSummaries();
    } finally { this.releaseProcessing(); }
  }

  /** A durable numeric ID can survive a failed response/location readback.
   * Recover only that exact paid task; never search similar prompts, enter the
   * editor, requeue a take or continue the remaining batch without consent. */
  private async recoverKnownWebReceipts(ids: string[]): Promise<Set<string>> {
    const recovered = new Set<string>();
    const fingerprint = (job: Job) => JSON.stringify({ status: job.status, platformTaskId: job.platformTaskId,
      platformExecutionId: job.platformExecutionId, parameters: job.parameters, prompt: job.promptSnapshot, references: job.references });
    for (const id of new Set(ids)) {
      const job = this.service.getJob(id);
      if (job.kind !== "generation" || job.status !== "needs-human" || job.errorCode !== "WEB_SUBMISSION_RECEIPT_UNCONFIRMED"
        || job.parameters.executionEngine === "official-mcp" || job.parameters.officialAttempt || job.parameters.officialReceipt || job.parameters.officialUploadPending
        || !job.platformTaskId?.startsWith("pending-chat:") || typeof this.adapter.inspectGenerationReceipts !== "function") continue;
      const query = recoverableWebSubmission(job);
      if (!query) continue; // An intent alone is NOT a task identity.
      const frozen = fingerprint(job);
      const results = await this.runWithBackgroundAutomation(() => this.adapter.inspectGenerationReceipts([query], true));
      if (!results) throw new AppError("AUTOMATION_BUSY", "网页连接当前忙，原任务回执保留；未操作网页或重新生成");
      const outcome = results.get(job.id), current = this.service.getJob(job.id);
      if (!outcome || !["running", "failed"].includes(outcome.status) || fingerprint(current) !== frozen
        || !("platformTaskId" in outcome) || outcome.platformTaskId !== query.platformTaskId
        || !("platformExecutionId" in outcome) || outcome.platformExecutionId !== query.platformExecutionId) {
        throw new AppError("WEB_RESULT_UNVERIFIED", "原待确认任务未能按已保存的正式编号唯一核验，已保留回执；未重新提交");
      }
      await this.applyOutcome(current, outcome);
      recovered.add(id);
    }
    return recovered;
  }

  private async inspectGenerationJobs(ids?: string[], fallbackLimit = 2): Promise<void> {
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
    const running = selected.filter(job => !job.platformTaskId?.startsWith("official:") && job.parameters.executionEngine !== "official-mcp");
    if (!running.length) return;
    // Prefer the scoped API even for an explicit legacy refresh. Only the
    // user's explicit refresh below may fall back to navigating the website.
    if (typeof this.adapter.inspectGenerationReceipts === "function") {
      const readonlyResults = await this.runWithBackgroundAutomation(() => this.adapter.inspectGenerationReceipts(running)).catch(() => undefined);
      if (readonlyResults) {
        for (const job of running) {
          const outcome = readonlyResults.get(job.id);
          if (outcome) await this.applyOutcome(job, outcome, false);
        }
      }
    }
    const unresolved = running.filter(job => this.service.getJob(job.id).status === "running");
    if (!unresolved.length) return;
    const results = await this.runWithBackgroundAutomation(async () => {
      const byExecutionId = await this.adapter.inspectGenerationJobs(unresolved).catch(() => new Map<string, AdapterOutcome>());
      const inspected: Array<{ job: Job; outcome?: AdapterOutcome; error?: unknown }> = [];
      const fallback: Job[] = [];
      for (const job of unresolved) {
        const outcome = job.platformExecutionId ? byExecutionId.get(job.platformExecutionId) : undefined;
        if (outcome) inspected.push({ job, outcome });
        else fallback.push(job);
      }
      for (const job of fallback.slice(0, fallbackLimit)) {
        try {
          inspected.push({ job, outcome: await this.adapter.inspectRunningJob(job) });
        } catch (error) {
          inspected.push({ job, error });
        }
      }
      return inspected;
    });
    if (!results) return;
    for (const { job, outcome, error } of results) {
      if (error || !outcome) {
        const appError = asAppError(error ?? new Error("心影任务状态查询未返回结果"));
        this.service.updateJob(job.id, { lastCheckedAt: new Date().toISOString() });
        this.service.addJobEvent(job.id, "warning", "GENERATION_MONITOR_RETRY", appError.message);
        continue;
      }
      await this.applyOutcome(job, outcome, false);
    }
  }

  private async processQueue(): Promise<void> {
    if (this.processing || this.stopping) return;
    const queuedJob = this.service.nextQueuedJob();
    if (!queuedJob) return;
    this.processing = true;
    let job = queuedJob;
    try {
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
      let reuseFromPlatformTaskId: string | undefined;
      if (job.kind === "generation") {
        reuseFromPlatformTaskId = stringJobParameter(job, "reuseFromPlatformTaskId") || undefined;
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
          job = this.service.recordJobExecutionState(job.id, { executionEngine: official ? "official-mcp" : "web",
            ...(!official ? { executionRouteReason: predecessor.parameters.executionRouteReason || "复用上一条已确认任务，沿用网页兼容通道" } : {}) });
          reuseFromPlatformTaskId = official ? undefined : predecessor.platformTaskId;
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
        reuseFromPlatformTaskId ? "REUSING_PREVIOUS_TAKE" : "SUBMITTING",
        reuseFromPlatformTaskId ? "正在通过心影“重新编辑”复用上一条并再次提交" : "正在检查官方通道能力并准备提交任务",
        reuseFromPlatformTaskId ? { sourcePlatformTaskId: reuseFromPlatformTaskId } : {},
      );
      let outcome: AdapterOutcome | null = null;
      if (job.kind === "generation") {
        if (!this.officialMcp && (job.parameters.executionEngine === "official-mcp" || job.parameters.officialAttempt || job.parameters.officialUploadPending || /^official/.test(job.platformTaskId ?? ""))) throw new Error("官方任务执行通道不可用；请核对官网，不能通过网页重复提交");
        outcome = this.officialMcp ? await this.officialMcp.submitIfSupported(job) : null;
        job = this.service.getJob(job.id);
        if (!outcome && job.parameters.mode === "image-generation") throw new AppError("OFFICIAL_IMAGE_ROUTE_UNAVAILABLE", "图片生成需要可用的官方 MCP 通道；未操作视频网页表单或发起生成");
      }
      if (!outcome) outcome = await this.runWithAutomationView(() => {
        this.assertSubmissionAllowed(job);
        return job.kind === "generation" ? this.adapter.submitGeneration(job, reuseFromPlatformTaskId)
          : this.adapter.submitPortraitReview(job, this.service.getPortrait(job.portraitId!));
      },
      job.kind === "generation" ? "正在向心影提交视频生成" : "正在向心影提交虚拟人像审核");
      await this.applyOutcome(this.service.getJob(job.id), outcome);
    } catch (error) {
      const current = this.service.getJob(job.id);
      this.applyRecoveryDecision(current, await this.resolveThrownRecoveryDecision(current, error));
    } finally {
      this.releaseProcessing();
    }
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
      this.service.addJobEvent(job.id, "info", "BATCH_SUBMITTING", `正在通过一个心影表单批量提交 ${jobs.length} 项虚拟人像`, {
        batchSize: jobs.length,
      });
      return updated;
    });
    try {
      const entries = active.map((job) => ({ job, portrait: this.service.getPortrait(job.portraitId!) }));
      const outcomes = await this.runWithAutomationView(
        () => { active.forEach(job => this.assertSubmissionAllowed(job)); return this.adapter.submitPortraitReviews(entries); },
        `正在向心影批量提交 ${jobs.length} 项虚拟人像审核`,
      );
      const missing = active.find((job) => !outcomes.has(job.id));
      if (missing) throw new Error(`心影批量提交未返回任务 ${missing.id} 的状态`);
      for (const job of active) {
        await this.applyOutcome(job, outcomes.get(job.id)!);
      }
    } catch (error) {
      for (const job of active) {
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
      if (!due.length) { await this.monitorOfficialResult(); await this.monitorWebResults(); return; }
      const results = await this.runWithBackgroundAutomation(async () => {
        if (typeof this.adapter.inspectPortraitReviews === "function") {
          const entries = due.map((job) => ({ job, portrait: this.service.getPortrait(job.portraitId!) }));
          try {
            const outcomes = await this.adapter.inspectPortraitReviews(entries, { timeoutMs: PORTRAIT_INSPECTION_TIMEOUT_MS });
            return due.map((job) => ({ job, outcome: outcomes.get(job.id), error: undefined }));
          } catch (error) {
            return due.map((job) => ({ job, outcome: undefined, error }));
          }
        }
        const inspected: Array<{ job: Job; outcome?: AdapterOutcome; error?: unknown }> = [];
        for (const job of due) {
          try {
            inspected.push({
              job,
              outcome: await this.adapter.inspectPortraitReview(
                job,
                this.service.getPortrait(job.portraitId!),
                { timeoutMs: PORTRAIT_INSPECTION_TIMEOUT_MS },
              ),
            });
          } catch (error) {
            inspected.push({ job, error });
          }
        }
        return inspected;
      });
      if (!results) {
        for (const job of due) this.portraitCheckNotBefore.set(job.id, now + PORTRAIT_RETRY_AFTER_SKIP_MS);
        return;
      }
      for (const result of results) {
        const { job, outcome, error } = result;
        if (error || !outcome) {
          const appError = asAppError(error ?? new Error("心影审核状态检查未返回结果"));
          const attempt = (this.portraitCheckAttempts.get(job.id) ?? 0) + 1;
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
      await this.monitorWebResults();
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

  private async monitorWebResults(): Promise<void> {
    if (this.stopping || this.service.nextQueuedJob() || typeof this.adapter.inspectGenerationReceipts !== "function") return;
    const timestamp = Date.now();
    const due = this.service.listJobsByKindAndStatus("generation", "running")
      // Explicit opt-in is saved at NEW accepted dispatch. Do not wake up all
      // historical running records as a side effect of installing an update.
      .filter(job => job.parameters.webResultMonitor === true && job.parameters.executionEngine !== "official-mcp"
        && job.platformTaskId?.startsWith("chat:") && /^[1-9]\d*$/.test(job.platformExecutionId ?? ""))
      .filter(job => Math.max(this.webCheckNotBefore.get(job.id) ?? 0,
        (Date.parse(job.lastCheckedAt ?? job.submittedAt ?? job.createdAt) || timestamp) + WEB_RESULT_INTERVAL_MS) <= timestamp)
      .sort((a, b) => (a.lastCheckedAt ?? a.createdAt).localeCompare(b.lastCheckedAt ?? b.createdAt));
    if (!due.length) return;
    const first = due[0].platformTaskId!.split(":");
    const group = due.filter(job => { const parts = job.platformTaskId!.split(":"); return parts[1] === first[1] && parts[2] === first[2]; }).slice(0, 20);
    let results: Map<string, AdapterOutcome> | undefined;
    try {
      results = await this.runWithBackgroundAutomation(() => this.adapter.inspectGenerationReceipts(group));
    } catch { /* Preserve the paid receipts and use the same bounded backoff. */ }
    for (const original of group) {
      const current = this.service.getJob(original.id);
      if (current.status !== "running" || current.platformTaskId !== original.platformTaskId || current.platformExecutionId !== original.platformExecutionId) continue;
      const outcome = results?.get(original.id);
      if (outcome) {
        await this.applyOutcome(current, outcome, false);
        this.webCheckFailures.delete(original.id); this.webCheckNotBefore.delete(original.id);
      } else {
        const failures = (this.webCheckFailures.get(original.id) ?? 0) + 1;
        this.webCheckFailures.set(original.id, failures);
        this.webCheckNotBefore.set(original.id, timestamp + Math.min(300_000, WEB_RESULT_INTERVAL_MS * 2 ** Math.min(failures, 4)));
        this.service.updateJob(original.id, { lastCheckedAt: new Date().toISOString() });
        if (failures === 1) this.service.addJobEvent(original.id, "warning", "WEB_BACKGROUND_STATUS_UNAVAILABLE", "后台暂时不能按正式任务编号唯一核验结果，将降低查询频率；未导航网页、重新生成或下载");
      }
    }
  }

  private applyRecoveryDecision(job: Job, decision: RecoveryDecision): void {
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
      this.service.updateJob(job.id, {
        status,
        automationStage: "attention",
        recoveryState: exhausted ? "exhausted" : "manual",
        nextRetryAt: null,
        lastRecoveryCode: decision.code,
        errorCode: decision.code,
        errorMessage: decision.message,
        requiresHumanReason: decision.category === "login" ? "请在心影Pro完成飞书扫码登录，任务会保留当前检查点" : decision.message,
        progressLabel: decision.code === "GENERATION_SESSION_ACCESS_DENIED" ? "官网拒绝访问所选会话，已停止自动操作"
          : decision.code === "WEB_SUBMISSION_RECEIPT_UNCONFIRMED" ? "提交回执待核验，已停止自动重提"
          : decision.code === "WEB_GENERATION_REJECTED" ? "官网未接受提交，已保留方案和提交记录"
          : exhausted ? "自动修复次数已用完，等待人工确认" : "需要人工完成安全检查",
      });
      this.service.addJobEvent(job.id, "warning", exhausted ? "AUTO_RECOVERY_EXHAUSTED" : "AUTO_RECOVERY_NEEDS_HUMAN", decision.message, {
        category: decision.category,
        failureCode: decision.code,
        retryCount: job.retryCount,
        classifierSource: decision.source ?? "rules",
        classifierConfidence: decision.confidence ?? null,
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
      this.service.updatePortraitReviewState(job.portraitId, "rejected", decision.message);
    }
    this.service.addJobEvent(job.id, "error", decision.code, decision.message, {
      category: decision.category,
      classifierSource: decision.source ?? "rules",
      classifierConfidence: decision.confidence ?? null,
    });
  }

  private async resolveRecoveryDecision(job: Job, failure: RecoveryFailure): Promise<RecoveryDecision> {
    if (failure.code === "AI_SUBMISSION_PERMISSION_CHANGED") return { action: "manual", category: "human-approval", code: failure.code, message: failure.message, delayMs: 0, maxAttempts: 0, source: "rules" };
    // Official requests have no documented idempotency key. Neither generic
    // recovery nor an AI advisor may replay them or switch execution channels.
    if (failure.code.startsWith("OFFICIAL_") || job.parameters.executionEngine === "official-mcp" || job.parameters.officialAttempt || job.parameters.officialUploadPending) {
      return { action: failure.code === "PLATFORM_TASK_FAILED" ? "fail" : "manual", category: "human-approval", code: failure.code, message: failure.message, delayMs: 0, maxAttempts: 0, source: "rules" };
    }
    const fallback = classifyAutomationFailure(job, failure);
    if (fallback.category !== "unknown" || !this.recoveryAdvisor) return fallback;
    return this.recoveryAdvisor.advise(job, failure, fallback).catch(() => fallback);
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
        if (outcome.platformPortrait) this.service.approvePortraitFromPlatform(job.portraitId, outcome.platformPortrait, outcome.message);
        else this.service.updatePortraitReviewState(job.portraitId, "approved", outcome.message);
      }
      this.service.addJobEvent(job.id, "info", "COMPLETED", outcome.message);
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
