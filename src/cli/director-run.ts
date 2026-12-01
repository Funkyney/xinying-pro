import type { DirectorManifest, DirectorRunPreparation, Job, JobStatus } from "../shared/contracts";
import type { XinyingService } from "../core/service";
import { AppError } from "../core/errors";
import {
  resolveDirectorMaterialRouting,
  type MaterialRoutingAdvisor,
} from "../core/typesafe-material-router";
import { compactJob } from "./compact";
import { createHash } from "node:crypto";
import { inspectGenerationReceiptTarget } from "../shared/generation-receipt-target";

const BLOCKING_STATUSES = new Set<JobStatus>(["failed", "needs-login", "needs-human", "cancelled"]);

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
  /** App-owned local preparation and its durable cache receipt commit together. */
  preparationTransaction?: (prepare: () => DirectorRunPreparation) => DirectorRunPreparation;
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
    return target.status === "matched";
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

/** Share a pending request before routing/authorization, not just at submission. */
export function runDirectorManifest(service: XinyingService, manifest: DirectorManifest, options: DirectorRunOptions) {
  const requestId = options.requestId?.trim();
  if (!requestId) return executeDirectorManifest(service, manifest, options);
  let runs = inFlightRuns.get(service);
  if (!runs) { runs = new Map(); inFlightRuns.set(service, runs); }
  const count = options.count ?? manifest.count;
  const fingerprint = createHash("sha256").update(JSON.stringify({ ...manifest, count })).digest("hex");
  const existing = runs.get(requestId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return Promise.reject(new AppError("DIRECTOR_RUN_KEY_CONFLICT", "同一生成请求正在执行，方案内容不一致；已停止以防止重复扣费"));
    }
    return existing.promise;
  }
  const promise = executeDirectorManifest(service, manifest, { ...options, requestId })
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
  const prepare = (value: DirectorManifest) => {
    guard();
    const operation = () => {
      const prepared = service.prepareDirectorRun(value, { preserveRemovedFiles: options.preserveRemovedFiles });
      options.onPrepared?.(prepared); return prepared;
    };
    return options.preparationTransaction ? options.preparationTransaction(operation) : operation();
  };

  guard(); options.onProgress?.("preparing", []);
  const [readiness, routing] = await Promise.all([
    options.ensureAppReady(),
    resolveDirectorMaterialRouting(service, manifest, options.materialRoutingAdvisor),
  ]);
  if (readiness && typeof readiness === "object" && "ready" in readiness && readiness.ready !== true) {
    throw new AppError("APP_NOT_READY", "心影Pro APP 已连接，但本地控制接口尚未就绪");
  }
  const routedManifest = routing.manifest;
  let preparation = prepare(routedManifest);
  let authorizationJobs = preparation.authorizationReferenceIds.map((referenceId) => {
    guard(); return service.authorizeReference(referenceId, routedManifest.projectId, true);
  });
  const reusedAuthorizationCount = authorizationJobs.filter((job) => job.status === "completed").length;
  authorizationJobs = authorizationJobs.map((job) => {
    if (job.status !== "needs-human") return job;
    guard();
    const resumed = service.resumeJob(job.id);
    service.addJobEvent(job.id, "info", "DIRECTOR_AUTO_RESUMED", "导演自动流程已恢复此前中断的人像授权任务");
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
    preparation = prepare(routedManifest);
  }

  if (unresolvedMaterials(preparation).length && options.syncPortraits) {
    guard();
    await options.syncPortraits(routedManifest.projectId);
    preparation = prepare(routedManifest);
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
  const batch = service.submitGenerationBatch(routedManifest.projectId, count, options.requestId, routedManifest.execution);
  options.onProgress?.("submitting", batch.jobs);
  const generationJobs = await waitForJobs(
    service,
    batch.jobs.map((job) => job.id),
    new Set<JobStatus>(["running", "completed"]),
    deadline,
    "generation",
    options.sleep,
    options.signal,
  );

  return {
    success: true,
    successBoundary: "heart-generating",
    requestId: options.requestId ?? null,
    deduplicated: batch.deduplicated,
    elapsedMs: Date.now() - startedAt,
    materialRouting: routing.summary,
    authorization: {
      required: authorizationJobs.length,
      reused: reusedAuthorizationCount,
      jobs: authorizationJobs.map((job) => {
        const current = service.getJob(job.id);
        return { id: current.id, status: current.status };
      }),
    },
    mapping: {
      materialCount: preparation.materialCount,
      orderedLabels: preparation.preview.orderedLabels,
    },
    batch: {
      batchId: batch.batchId,
      count: batch.count,
      jobs: generationJobs.map((job) => ({
        id: job.id,
        status: job.status,
        platformTaskId: job.platformTaskId,
      })),
    },
  };
}
