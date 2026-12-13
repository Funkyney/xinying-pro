import { Activity, ArrowUpRight } from "lucide-react";
import type { AccountGenerationProgress, Job, Project } from "../../shared/contracts";
import { generationRequestIdentity } from "../../shared/generation-receipt-target";
import { useGenerationProgress } from "../generation-progress-store";
import "./studio-generation-progress.css";

const activeStatuses = new Set<Job["status"]>(["queued", "submitting", "running"]);
const attentionStatuses = new Set<Job["status"]>(["needs-login", "needs-human"]);
const percentage = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;

export function studioProgressProjection(project: Project, jobs: Job[], progress: AccountGenerationProgress | null) {
  const remoteProjectId = generationRequestIdentity(project.platformUrl)?.projectId ?? "";
  const tasks = remoteProjectId ? (progress?.tasks ?? []).filter(task => task.projectId === remoteProjectId) : [];
  const local = jobs.filter(job => job.projectId === project.id && job.kind === "generation");
  return {
    remoteProjectId, tasks,
    running: tasks.filter(task => task.state === "running"),
    succeeded: tasks.filter(task => task.state === "succeeded").length,
    failed: tasks.filter(task => task.state === "failed").length,
    localActive: local.filter(job => activeStatuses.has(job.status)),
    localAttention: local.filter(job => attentionStatuses.has(job.status)),
    localFailed: local.filter(job => job.status === "failed"),
  };
}

/** The manual workbench reads exactly the same account monitor as Results.
 * Local jobs supplement pending/blocked state; they never invent percentages or
 * trigger result synchronization, submission, retry, login or a second poll. */
export function StudioGenerationProgress({ project, jobs, onDetails }: { project: Project; jobs: Job[]; onDetails(): void }) {
  const remoteProjectId = generationRequestIdentity(project.platformUrl)?.projectId ?? "";
  const { progress, error, available, connecting } = useGenerationProgress(Boolean(remoteProjectId));
  const view = studioProgressProjection(project, jobs, progress);
  const waiting = view.localActive.length > 0 && !view.running.length;
  const unavailable = Boolean(error || progress?.phase === "unavailable");
  const title = view.running.length ? `${view.running.length} 项生成中` : waiting ? "本机任务处理中，等待官网进度" : "当前项目暂无进行中的生成";
  const note = !remoteProjectId ? "绑定心影项目后可读取官网进度。"
    : progress?.phase === "login-required" ? "登录心影后可读取官网进度；本机任务记录保留。"
    : unavailable ? "官网进度暂不可用，本机任务记录保留。"
    : !available ? "当前环境仅显示本机任务状态。"
    : connecting || !progress ? "正在读取官网任务进度…" : null;
  return <section className="studio-generation-progress" aria-label="当前项目生成进度">
    <div className="studio-progress-heading"><div><Activity size={16} /><strong>生成进度</strong><span role="status">{note ?? title}</span></div><button type="button" onClick={onDetails} className="button ghost"><span>任务详情</span><ArrowUpRight size={14} /></button></div>
    {view.running.slice(0, 3).map(task => {
      const value = percentage(task.progress);
      return <div className="studio-progress-task" key={task.id}>
        <div><strong title={task.name}>{task.name}</strong><span>{value === null ? "生成中" : `${value}%`}</span></div>
        <progress max={100} value={value ?? undefined} aria-label={`${task.name}生成进度`} />
      </div>;
    })}
    {waiting && <progress className="studio-progress-waiting" aria-label="等待官网任务进度" />}
    {(view.localAttention.length > 0 || view.localFailed.length > 0 || view.tasks.length > 0 || view.running.length > 3) && <div className="studio-progress-summary">
      {view.tasks.length > 0 && <span>官网记录：生成中 {view.running.length} · 成功 {view.succeeded} · 失败 {view.failed}</span>}
      {view.localAttention.length > 0 && <span className="studio-progress-attention">本机 {view.localAttention.length} 项待处理</span>}
      {view.localFailed.length > 0 && <span>本机失败记录 {view.localFailed.length}</span>}
      {view.running.length > 3 && <span>其余任务可在详情查看</span>}
    </div>}
  </section>;
}
