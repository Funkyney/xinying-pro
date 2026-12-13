import type {
  AccountGenerationProgress,
  AccountGenerationProjectWave,
  AccountGenerationTask,
  AccountGenerationTaskState,
} from "../shared/contracts";
import type { AccountTaskListRequest, AccountTaskListStatus } from "./account-task-bridge";

export interface AccountTaskRecord {
  id: string;
  name: string;
  typeName: string;
  status: AccountTaskListStatus;
  progress: number | null;
  projectId: string;
  projectName: string;
  createdAt: string;
  canceled: boolean;
}

export interface AccountTaskPage {
  records: AccountTaskRecord[];
  totalPage: number;
}

export type AccountTaskReader = (request: AccountTaskListRequest) => Promise<unknown>;

const STATUSES: AccountTaskListStatus[] = ["PROCESS", "SUCCESS", "FAIL"];
/** The task list API filters by PROCESS but labels running rows PROCESSING. */
const STATUS_ALIASES: Record<string, AccountTaskListStatus> = {
  PROCESSING: "PROCESS",
};
const MAX_PROCESS_PAGES = 5;
const PAGE_SIZE = 30;
const MAX_FINISHED_TASKS = 40;
const FINISHED_RETENTION_MS = 6 * 60 * 60 * 1000;
/** A finished task may drop off the running list before a terminal page lists
 * it. Two consecutive misses keep a transient pagination gap from closing a wave. */
const MISSES_BEFORE_ENDED = 2;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function identifier(value: unknown): string {
  if (typeof value === "string" && value && value.length <= 512) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  return "";
}

function timestamp(value: unknown): string {
  const raw = text(value);
  return raw && Number.isFinite(Date.parse(raw)) ? raw : "";
}

function percentage(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function record(raw: unknown): AccountTaskRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const id = identifier(item.task_id);
  const rawStatus = text(item.status).toUpperCase();
  const status = (STATUS_ALIASES[rawStatus] ?? rawStatus) as AccountTaskListStatus;
  if (!id || !STATUSES.includes(status)) return null;
  return {
    id,
    name: text(item.task_name),
    typeName: text(item.task_type_name),
    status,
    progress: percentage(item.progress),
    projectId: identifier(item.project_id),
    projectName: text(item.project_name),
    createdAt: timestamp(item.create_time),
    canceled: item.is_canceled === true || item.is_canceled === 1,
  };
}

/** Accepts the API body ({ code, message, data }) or the inner data object. */
export function parseAccountTaskList(payload: unknown): AccountTaskPage {
  if (!payload || typeof payload !== "object") return { records: [], totalPage: 1 };
  const body = payload as Record<string, unknown>;
  const inner = body.data && typeof body.data === "object" && !Array.isArray(body.data)
    ? body.data as Record<string, unknown>
    : body;
  const list = Array.isArray(inner.tasks_list) ? inner.tasks_list : [];
  const pageInfo = inner.page_info && typeof inner.page_info === "object" ? inner.page_info as Record<string, unknown> : {};
  const totalPage = typeof pageInfo.total_page === "number" && Number.isSafeInteger(pageInfo.total_page) && pageInfo.total_page > 0
    ? pageInfo.total_page
    : 1;
  const records: AccountTaskRecord[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const parsed = record(raw);
    if (!parsed || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    records.push(parsed);
  }
  return { records, totalPage };
}

interface TrackedTask {
  record: AccountTaskRecord;
  firstSeenAt: string;
  misses: number;
  /** Left the running list before its terminal record was readable. */
  ended: boolean;
}

function taskState(status: AccountTaskListStatus, canceled: boolean, ended: boolean): AccountGenerationTaskState {
  if (status === "PROCESS") return ended ? "ended" : "running";
  if (canceled) return "failed";
  return status === "SUCCESS" ? "succeeded" : "failed";
}

function toTask(item: TrackedTask): AccountGenerationTask {
  return {
    id: item.record.id,
    name: item.record.name || "未命名任务",
    typeName: item.record.typeName || "视频生成",
    projectId: item.record.projectId,
    projectName: item.record.projectName,
    createdAt: item.record.createdAt || item.firstSeenAt,
    progress: item.record.progress,
    canceled: item.record.canceled,
    state: taskState(item.record.status, item.record.canceled, item.ended),
  };
}

function order(a: AccountGenerationTask, b: AccountGenerationTask): number {
  if (a.state === "running" && b.state !== "running") return -1;
  if (b.state === "running" && a.state !== "running") return 1;
  return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
}

/** Polls the signed-in account's own task list. Pro never invents account scope
 * from local jobs, so tasks submitted by another surface appear here too. */
export class AccountGenerationMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling: Promise<AccountGenerationProgress> | null = null;
  private readonly tracked = new Map<string, TrackedTask>();
  private sessionStartedAt: string | null = null;
  private phase: AccountGenerationProgress["phase"] = "idle";
  private message = "尚未开始检测";
  private updatedAt: string | null = null;
  private waveStartedAt: string | null = null;
  private waveCompletedAt: string | null = null;
  private readonly projectWaves = new Map<string, { waveStartedAt: string; waveCompletedAt: string | null }>();

  constructor(
    private readonly read: AccountTaskReader,
    private readonly emit: (progress: AccountGenerationProgress) => void,
    private readonly pollIntervalMs = 8_000,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  current(): AccountGenerationProgress {
    return this.snapshot();
  }

  async start(): Promise<AccountGenerationProgress> {
    if (!this.timer) {
      this.timer = setInterval(() => { void this.poll(); }, this.pollIntervalMs);
      if (typeof this.timer === "object" && "unref" in this.timer) this.timer.unref();
    }
    return this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.phase !== "idle") {
      this.phase = "idle";
      this.message = "检测已暂停";
    }
  }

  private async poll(): Promise<AccountGenerationProgress> {
    if (this.polling) return this.polling;
    this.polling = this.runPoll().finally(() => { this.polling = null; });
    return this.polling;
  }

  private async runPoll(): Promise<AccountGenerationProgress> {
    try {
      const running = await this.readRunning();
      const [succeeded, failed] = await Promise.all([
        this.readTerminal("SUCCESS"),
        this.readTerminal("FAIL"),
      ]);
      this.merge(running, "PROCESS");
      this.merge(succeeded, "SUCCESS");
      this.merge(failed, "FAIL");
      this.closeMissing(running);
      this.prune();
      this.updateWave();
      this.phase = "ready";
      const runningCount = this.runningCount();
      this.message = runningCount > 0
        ? `${runningCount} 项任务生成中`
        : this.waveCompletedAt ? "本轮任务已全部结束" : "暂无生成中的任务";
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      this.phase = code === "ACCOUNT_PROGRESS_LOGIN_REQUIRED" ? "login-required" : "unavailable";
      this.message = this.phase === "login-required"
        ? "请先在原网页模式登录心影账号"
        : (error as Error)?.message || "账号生成任务读取失败，稍后自动重试";
    }
    this.updatedAt = this.now();
    const snapshot = this.snapshot();
    this.emit(snapshot);
    return snapshot;
  }

  private async readRunning(): Promise<AccountTaskRecord[]> {
    const records: AccountTaskRecord[] = [];
    for (let pageIndex = 1; pageIndex <= MAX_PROCESS_PAGES; pageIndex += 1) {
      const page = parseAccountTaskList(await this.read({ status: "PROCESS", pageIndex, pageSize: PAGE_SIZE }));
      records.push(...page.records);
      if (pageIndex >= page.totalPage || page.records.length === 0) break;
    }
    return records;
  }

  private async readTerminal(status: "SUCCESS" | "FAIL"): Promise<AccountTaskRecord[]> {
    return parseAccountTaskList(await this.read({ status, pageIndex: 1, pageSize: PAGE_SIZE })).records;
  }

  private merge(records: AccountTaskRecord[], kind: AccountTaskListStatus): void {
    const now = this.now();
    if (!this.sessionStartedAt) this.sessionStartedAt = now;
    const earliest = Date.parse(this.sessionStartedAt) - 60_000;
    for (const next of records) {
      const existing = this.tracked.get(next.id);
      if (kind !== "PROCESS" && !existing) {
        const created = Date.parse(next.createdAt);
        // A terminal page is account history. Only adopt tasks that started
        // around this detection session unless the list is already tracking them.
        if (!Number.isFinite(created) || created < earliest) continue;
      }
      if (existing && existing.record.status !== "PROCESS" && kind === "PROCESS") continue;
      this.tracked.set(next.id, existing
        ? { ...existing, record: next, misses: kind === "PROCESS" ? 0 : existing.misses, ended: kind === "PROCESS" ? false : existing.ended }
        : { record: next, firstSeenAt: now, misses: 0, ended: false });
    }
  }

  private closeMissing(running: AccountTaskRecord[]): void {
    const present = new Set(running.map((item) => item.id));
    for (const item of this.tracked.values()) {
      if (item.record.status !== "PROCESS") continue;
      if (present.has(item.record.id)) {
        item.misses = 0;
        continue;
      }
      item.misses += 1;
      if (item.misses >= MISSES_BEFORE_ENDED) {
        // The terminal page did not list it in time. Keep the last known
        // progress; a later terminal record still replaces this state.
        item.ended = true;
      }
    }
  }

  private prune(): void {
    const cutoff = (Date.parse(this.sessionStartedAt ?? this.now()) || Date.now()) - FINISHED_RETENTION_MS;
    const finished = [...this.tracked.values()]
      .filter((item) => item.record.status !== "PROCESS")
      .sort((a, b) => (Date.parse(b.record.createdAt) || 0) - (Date.parse(a.record.createdAt) || 0));
    for (const item of finished.slice(MAX_FINISHED_TASKS)) this.tracked.delete(item.record.id);
    for (const [id, item] of this.tracked) {
      if (item.record.status === "PROCESS") continue;
      const created = Date.parse(item.record.createdAt);
      if (Number.isFinite(created) && created < cutoff) this.tracked.delete(id);
    }
  }

  private runningCount(): number {
    let count = 0;
    for (const item of this.tracked.values()) if (item.record.status === "PROCESS" && !item.ended) count += 1;
    return count;
  }

  private runningCountsByProject(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const item of this.tracked.values()) {
      if (item.record.status !== "PROCESS" || item.ended || !item.record.projectId) continue;
      counts.set(item.record.projectId, (counts.get(item.record.projectId) ?? 0) + 1);
    }
    return counts;
  }

  private updateWave(): void {
    const now = this.now();
    const projectCounts = this.runningCountsByProject();
    for (const [projectId, count] of projectCounts) {
      if (count <= 0) continue;
      const wave = this.projectWaves.get(projectId);
      if (!wave) {
        this.projectWaves.set(projectId, { waveStartedAt: now, waveCompletedAt: null });
      } else {
        wave.waveCompletedAt = null;
      }
    }
    for (const [projectId, wave] of this.projectWaves) {
      if ((projectCounts.get(projectId) ?? 0) > 0) continue;
      if (!wave.waveCompletedAt) wave.waveCompletedAt = now;
    }

    const running = this.runningCount();
    if (running > 0) {
      this.waveStartedAt ??= now;
      this.waveCompletedAt = null;
      return;
    }
    if (this.waveStartedAt && !this.waveCompletedAt) this.waveCompletedAt = now;
  }

  private snapshot(): AccountGenerationProgress {
    const tasks = [...this.tracked.values()].map(toTask).sort(order);
    const running = tasks.filter((task) => task.state === "running");
    const runningByProject = new Map<string, number>();
    for (const task of running) {
      if (!task.projectId) continue;
      runningByProject.set(task.projectId, (runningByProject.get(task.projectId) ?? 0) + 1);
    }
    const projectWaves: Record<string, AccountGenerationProjectWave> = {};
    for (const [projectId, wave] of this.projectWaves) {
      projectWaves[projectId] = {
        runningCount: runningByProject.get(projectId) ?? 0,
        waveStartedAt: wave.waveStartedAt,
        waveCompletedAt: wave.waveCompletedAt,
      };
    }
    return {
      phase: this.phase,
      message: this.message,
      updatedAt: this.updatedAt,
      tasks,
      runningCount: running.length,
      succeededCount: tasks.filter((task) => task.state === "succeeded").length,
      failedCount: tasks.filter((task) => task.state === "failed").length,
      waveStartedAt: this.waveStartedAt,
      waveCompletedAt: this.waveCompletedAt,
      projectWaves,
    };
  }
}

