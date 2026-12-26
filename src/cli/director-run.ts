import crypto from "node:crypto";
import type { DirectorManifest, DirectorRunPreparation, GenerationBatch, Job, JobStatus } from "../shared/contracts";
import type { XinyingService } from "../core/service";
import { AppError } from "../core/errors";
import {
  resolveDirectorMaterialRouting,
  type MaterialRoutingAdvisor,
} from "../core/typesafe-material-router";
import { compactJob } from "./compact";
import { directorBatchApproval, directorManifestDigest, type DirectorBatchApproval } from "../core/director-batch";
import { requireGenerationRequestId } from "../core/generation-batch-requests";
import { manualSnapshotDigest } from "../core/generation-snapshot";
import { inspectGenerationReceiptTarget } from "../shared/generation-receipt-target";
import { portraitReviewRecovery, portraitReviewRecoveryMessage } from "../shared/portrait-review-recovery";
import { verifiedOfficialResolutionReverification } from "../shared/official-resolution-reverification";

const BLOCKING_STATUSES = new Set<JobStatus>(["failed", "needs-login", "needs-human", "cancelled"]);

/** Internal control flow only: the writer-locked check found the original
 * batch, so the caller must observe it instead of preparing a mutable draft. */
class QueuedDirectorBatch extends Error {
  constructor(readonly batch: GenerationBatch, readonly summary: DirectorBatchApproval["summary"]) { super("Original director batch already queued"); }
}

export interface DirectorRunOptions {
  count?: number;
  requestId?: string;
  timeoutMs: number;
  ensureAppReady: () => Promise<unknown>;
  syncPortraits?: (projectId: string) => Promise<unknown>;
  sleep?: (milliseconds: number) => Promise<void>;
  materialRoutingAdvisor?: MaterialRoutingAdvisor | null;
  signal?: AbortSignal;
  preserveRemovedFiles?: boolean;
  /** Synchronous guards run again after awaits, immediately before mutations. */
  beforeMutation?: () => void;
  onPrepared?: (preparation: DirectorRunPreparation) => void;
  /** App-owned preparation/queue writes and their durable ownership commit together. */
  preparationTransaction?: <T>(prepare: () => T) => T;
  onProgress?: (stage: "preparing" | "authorizing" | "submitting", jobs: Job[]) => void;
}

export function hasConfirmedGenerationReceipt(job: Job): boolean {
  // A later platform generation failure does not erase a genuine acceptance.
  // This boundary means submitted, NOT successfully rendered.
  const receipt = job.parameters.officialReceipt as Record<string, unknown> | undefined;
  const target = inspectGenerationReceiptTarget({ platformTaskId: job.platformTaskId, officialReceipt: receipt, parameters: job.parameters }, job.parameters.platformUrl);
  if (target.status === "mismatched") return false;
  if (job.parameters.executionEngine === "official-mcp" && receipt) {
    // A declared-but-invalid official receipt cannot become valid through the
    // generic legacy running-state branch below.
    return target.status === "matched" && (!(job.parameters.officialAttempt as Record<string, unknown> | undefined)?.receiptRejected
      || verifiedOfficialResolutionReverification(job, text => crypto.createHash("sha256").update(text).digest("hex")) !== null);
  }
  return ["running", "completed"].includes(job.status) && Boolean(job.platformTaskId?.trim())
    && !/^(?:official-pending:|pending-chat:)/.test(job.platformTaskId!);
}

function waitForJobChange(service: XinyingService, ids: ReadonlySet<string>, milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (aborted = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
      if (aborted) reject(signal!.reason); else resolve();
    };
    const onAbort = () => finish(true);
    const unsubscribe = service.onJobsChanged(changed => { if (changed.some(id => ids.has(id))) finish(); });
    const timer = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

async function waitForJobs(
  service: XinyingService,
  ids: string[],
  succeeded: ReadonlySet<JobStatus>,
  deadline: number,
  stage: "authorization" | "generation",
  sleep: ((milliseconds: number) => Promise<void>) | undefined,
  signal?: AbortSignal,
): Promise<Job[]> {
  const selectedIds = new Set(ids);
  while (true) {
    signal?.throwIfAborted();
    const jobs = ids.map((id) => service.getJob(id));
    if (stage === "generation" && jobs.some(job => inspectGenerationReceiptTarget({ platformTaskId: job.platformTaskId,
      officialReceipt: job.parameters.officialReceipt, parameters: job.parameters }, job.parameters.platformUrl).status === "mismatched")) {
      throw new AppError("DIRECTOR_RECEIPT_TARGET_MISMATCH", "已收到心影回执，但实际项目或会话与批准目标不一致；已停止本批后续提交，不自动换会话或重复生成", jobs.map(compactJob));
    }
    const blocked = jobs.filter((job) => BLOCKING_STATUSES.has(job.status) && !(stage === "generation" && hasConfirmedGenerationReceipt(job)));
    if (blocked.length) {
      if (stage === "authorization") {
        const unknown = blocked.find(job => ["upload-unconfirmed", "registration-unconfirmed"].includes(portraitReviewRecovery(job)));
        if (unknown) throw new AppError("DIRECTOR_AUTHORIZATION_BLOCKED", portraitReviewRecoveryMessage(unknown), blocked.map(compactJob));
      }
      throw new AppError(
        stage === "authorization" ? "DIRECTOR_AUTHORIZATION_BLOCKED" : "DIRECTOR_SUBMISSION_BLOCKED",
        stage === "authorization" ? "至少一项人物素材授权需要处理" : "至少一条生成任务未能确认提交",
        blocked.map(compactJob),
      );
    }
    if (jobs.every((job) => stage === "generation" ? hasConfirmedGenerationReceipt(job) : succeeded.has(job.status))) return jobs;
    if (Date.now() >= deadline) {
      throw new AppError(
        "DIRECTOR_RUN_TIMEOUT",
        stage === "authorization" ? "等待人物素材授权超时" : "等待心影确认生成提交超时",
        { stage, jobs: jobs.map(compactJob) },
      );
    }
    const delay = Math.min(1_000, Math.max(1, deadline - Date.now()));
    // An explicit driver is retained for callers/tests. Production wakes on a
    // local commit or the fallback deadline, then verifies authoritative rows.
    if (sleep) await sleep(delay);
    else await waitForJobChange(service, selectedIds, delay, signal);
  }
}

/** Continue observing the existing immutable batch. Does not prepare materials,
 * create jobs, upload, or submit anything by itself. */
export function waitForDirectorGenerationReceipts(service: XinyingService, ids: string[], options: Pick<DirectorRunOptions, "timeoutMs" | "sleep" | "signal">): Promise<Job[]> {
  return waitForJobs(service, ids, new Set(["running", "completed"]), Date.now() + options.timeoutMs, "generation",
    options.sleep, options.signal);
}

function unresolvedMaterials(preparation: DirectorRunPreparation) {
  return preparation.materials.filter((material) =>
    material.referenceId && material.authorizationState !== "not-needed");
}

const inFlightRuns = new WeakMap<XinyingService, Map<string, {
  fingerprint: string; promise: ReturnType<typeof executeDirectorManifest>;
}>>();

/** An early video retry may retain the caller's guard after this promise
 * settles. End that permission with this execution, not just on cancellation. */
function executeWithLivePermission(service: XinyingService, manifest: DirectorManifest, options: DirectorRunOptions) {
  let active = true;
  const beforeMutation = options.beforeMutation;
  return executeDirectorManifest(service, manifest, { ...options, beforeMutation: () => {
    if (!active) throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "本次导演执行已结束，未沿用其上传或注册权限");
    beforeMutation?.();
  } }).finally(() => { active = false; });
}

/** Share a pending request before routing/authorization, not just at submission. */
export function runDirectorManifest(service: XinyingService, manifest: DirectorManifest, options: DirectorRunOptions) {
  // The caller's later editor changes cannot change an already-approved run,
  // including the digest saved after readiness/authorization awaits.
  manifest = structuredClone(manifest);
  options = { ...options };
  if (options.requestId === undefined) return executeWithLivePermission(service, manifest, options);
  const requestId = requireGenerationRequestId(options.requestId);
  let runs = inFlightRuns.get(service);
  if (!runs) { runs = new Map(); inFlightRuns.set(service, runs); }
  const count = options.count ?? manifest.count;
  const fingerprint = directorManifestDigest(manifest, count);
  const existing = runs.get(requestId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return Promise.reject(new AppError("DIRECTOR_RUN_KEY_CONFLICT", "同一生成请求正在执行，方案内容不一致；已停止以防止重复扣费"));
    }
    return existing.promise;
  }
  const promise = executeWithLivePermission(service, manifest, { ...options, requestId })
    .finally(() => { if (runs!.get(requestId)?.promise === promise) runs!.delete(requestId); });
  runs.set(requestId, { fingerprint, promise });
  return promise;
}

async function executeDirectorManifest(
  service: XinyingService,
  manifest: DirectorManifest,
  options: DirectorRunOptions,
) {
  const startedAt = Date.now();
  const deadline = startedAt + options.timeoutMs;
  const guard = () => { options.signal?.throwIfAborted(); options.beforeMutation?.(); };
  const finish = async (batch: GenerationBatch, summary: DirectorBatchApproval["summary"], announced = false) => {
    if (!announced) options.onProgress?.("submitting", batch.jobs);
    const generationJobs = await waitForJobs(service, batch.jobs.map(job => job.id), new Set<JobStatus>(["running", "completed"]),
      deadline, "generation", options.sleep, options.signal);
    return { success: true, successBoundary: "heart-generating", requestId: options.requestId ?? null, deduplicated: batch.deduplicated,
      elapsedMs: Date.now() - startedAt, ...summary,
      batch: { batchId: batch.batchId, count: batch.count, jobs: generationJobs.map(job => ({ id: job.id, status: job.status, platformTaskId: job.platformTaskId })) } };
  };
  // A known batch owns its immutable materials and target. Re-observing it
  // must not reroute, require deleted source files, mutate a draft or reauthorize.
  const knownBatch = () => {
    if (!options.requestId) return null;
    options.signal?.throwIfAborted();
    const existing = service.generationBatchForRequest(options.requestId);
    return existing ? { batch: existing, summary: directorBatchApproval(existing, manifest, options.count ?? manifest.count).summary } : null;
  };
  const original = knownBatch();
  if (original) return finish(original.batch, original.summary);
  guard();
  if (options.requestId) service.bindDirectorGenerationRequest(options.requestId, manifest, options.count ?? manifest.count);
  const prepare = async (value: DirectorManifest) => {
    const operation = () => {
      const prepared = service.prepareDirectorRun(value, { preserveRemovedFiles: options.preserveRemovedFiles, beforePreparation: () => {
        // Recheck UNDER the SQLite writer reservation, not just after awaits.
        // Another process may win in the gap before this synchronous call.
        const original = knownBatch();
        if (original) throw new QueuedDirectorBatch(original.batch, original.summary);
        guard();
      } });
      options.onPrepared?.(prepared); return prepared;
    };
    try { return await service.prepareMedia(value.materials.flatMap(item => item.kind === "file" ? [item.path] : []), 2,
      () => { guard(); return options.preparationTransaction ? options.preparationTransaction(operation) : operation(); }, guard); }
    catch (error) { if (error instanceof QueuedDirectorBatch) return { batch: error.batch, summary: error.summary }; throw error; }
  };

  guard(); options.onProgress?.("preparing", []);
  const [readiness, routing] = await Promise.all([
    options.ensureAppReady(),
    resolveDirectorMaterialRouting(service, manifest, options.materialRoutingAdvisor),
  ]);
  // Another CLI/MCP/AI process may have queued the immutable original while
  // this one was awaiting readiness or routing. Observe it before touching a
  // later draft, even if our own readiness check would now fail.
  const queuedWhilePreparing = knownBatch();
  if (queuedWhilePreparing) return finish(queuedWhilePreparing.batch, queuedWhilePreparing.summary);
  if (readiness && typeof readiness === "object" && "ready" in readiness && readiness.ready !== true) {
    throw new AppError("APP_NOT_READY", "心影Pro APP 已连接，但本地控制接口尚未就绪");
  }
  const routedManifest = routing.manifest;
  let preparation = await prepare(routedManifest);
  if ("batch" in preparation) return finish(preparation.batch, preparation.summary);
  let authorizationJobs = preparation.authorizationReferenceIds.map((referenceId) => {
    guard(); return service.authorizeReference(referenceId, routedManifest.projectId, true, guard);
  });
  const reusedAuthorizationCount = authorizationJobs.filter((job) => job.status === "completed").length;
  authorizationJobs = authorizationJobs.map((job) => {
    if (job.status !== "needs-human") return job;
    const recovery = portraitReviewRecovery(job);
    // A NEW generation batch is not authorization to replay an earlier
    // upload/registration. Leave its error, timestamps and receipt untouched.
    if (recovery === "upload-unconfirmed" || recovery === "registration-unconfirmed") return job;
    guard();
    const resumed = service.resumeJob(job.id);
    service.addJobEvent(job.id, "info", "DIRECTOR_AUTO_RESUMED", recovery === "query-only"
      ? "导演流程仅恢复原审核编号的只读查询，未重新上传或注册"
      : "导演流程在本次方案授权下恢复未发送的人像准备任务");
    return resumed;
  });

  if (authorizationJobs.length) {
    options.onProgress?.("authorizing", authorizationJobs);
    await waitForJobs(
      service,
      authorizationJobs.map((job) => job.id),
      new Set<JobStatus>(["completed"]),
      deadline,
      "authorization",
      options.sleep,
      options.signal,
    );
    const queuedWhileAuthorizing = knownBatch();
    if (queuedWhileAuthorizing) return finish(queuedWhileAuthorizing.batch, queuedWhileAuthorizing.summary);
    preparation = await prepare(routedManifest);
    if ("batch" in preparation) return finish(preparation.batch, preparation.summary);
  }

  if (unresolvedMaterials(preparation).length && options.syncPortraits) {
    guard();
    await options.syncPortraits(routedManifest.projectId);
    const queuedWhileSyncing = knownBatch();
    if (queuedWhileSyncing) return finish(queuedWhileSyncing.batch, queuedWhileSyncing.summary);
    preparation = await prepare(routedManifest);
    if ("batch" in preparation) return finish(preparation.batch, preparation.summary);
  }

  const unresolved = unresolvedMaterials(preparation);
  if (unresolved.length || !preparation.preview.ready) {
    throw new AppError(
      "DIRECTOR_NOT_READY",
      unresolved.length ? "人物素材尚未全部替换为心影已授权虚拟人像" : "导演任务尚未达到提交条件",
      {
        unresolved: unresolved.map((material) => ({
          index: material.index,
          sourceName: material.sourcePath,
          authorizationState: material.authorizationState,
          authorizationJobId: material.authorizationJobId,
        })),
        warnings: preparation.preview.warnings,
      },
    );
  }

  const count = options.count ?? routedManifest.count;
  guard();
  const summary: DirectorBatchApproval["summary"] = {
    materialRouting: routing.summary,
    authorization: {
      required: authorizationJobs.length,
      reused: reusedAuthorizationCount,
      jobs: authorizationJobs.map((job) => {
        const current = service.getJob(job.id);
        if (current.status !== "completed") throw new AppError("DIRECTOR_AUTHORIZATION_BLOCKED", "原人物授权尚未完成，未创建生成任务");
        return { id: current.id, status: "completed" };
      }),
    },
    mapping: {
      materialCount: preparation.materialCount,
      orderedLabels: preparation.preview.orderedLabels,
    },
  };
  const approval = options.requestId ? { inputDigest: directorManifestDigest(manifest, count), snapshotDigest: manualSnapshotDigest(preparation.preview), summary } : undefined;
  const enqueue = () => {
    guard();
    const batch = service.submitGenerationBatch(routedManifest.projectId, count, options.requestId, routedManifest.execution, approval);
    // Bind AI ownership in the same writer transaction as its queued jobs,
    // before asynchronous media-copy cleanup can yield to the worker.
    options.onProgress?.("submitting", batch.jobs);
    return batch;
  };
  const batch = await service.prepareMedia(service.listReferences(routedManifest.projectId).map(item => item.filePath), count,
    () => options.preparationTransaction ? options.preparationTransaction(enqueue) : enqueue(), guard);
  return finish(batch, summary, true);
}
