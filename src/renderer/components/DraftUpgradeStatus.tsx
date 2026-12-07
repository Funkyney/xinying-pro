import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Job } from "../../shared/contracts";
import { activeDraftUpgrade, draftUpgradeMatches, draftUpgradeProgress, type DraftUpgradeSource } from "../../shared/draft-upgrade";
import { jobPresentation } from "../../shared/job-presentation";
import { userFacingError } from "../interaction";

const context = createContext<{ jobs: readonly Job[]; received: (job: Job) => void }>({ jobs: [], received: () => {} });

/** One shared local dashboard snapshot, not a network/status poll per card.
 * The returned queue receipt bridges the next dashboard read; SQLite remains
 * the authority across navigation, refresh and restart. */
export function DraftUpgradeProvider({ jobs, onQueued, children }: { jobs: readonly Job[]; onQueued: () => void; children: ReactNode }) {
  const [receipts, setReceipts] = useState<Job[]>([]);
  useEffect(() => {
    setReceipts(current => {
      const remaining = current.filter(receipt => !jobs.some(job => job.id === receipt.id && job.updatedAt >= receipt.updatedAt));
      return remaining.length === current.length ? current : remaining;
    });
  }, [jobs]);
  const value = useMemo(() => ({
    jobs: [...jobs.filter(job => !receipts.some(receipt => receipt.id === job.id && receipt.updatedAt > job.updatedAt)),
      ...receipts.filter(receipt => !jobs.some(job => job.id === receipt.id && job.updatedAt >= receipt.updatedAt))],
    received: (job: Job) => {
      setReceipts(current => [...current.filter(item => item.id !== job.id), job]);
      onQueued();
    },
  }), [jobs, receipts, onQueued]);
  return <context.Provider value={value}>{children}</context.Provider>;
}

export const useDraftUpgrades = () => useContext(context);

export function DraftUpgradeSummary({ projectIds }: { projectIds: readonly string[] }) {
  const { jobs } = useDraftUpgrades();
  const active = jobs.filter(job => job.projectId && projectIds.includes(job.projectId) && activeDraftUpgrade(job));
  return active.length ? <span className="draft-upgrade-summary" role="status">{active.length} 项样片升级中</span> : null;
}

const labels: Record<Job["status"], string> = {
  draft: "升级尚未提交", queued: "升级排队中", submitting: "正在提交升级", running: "升级中",
  completed: "升级完成", failed: "升级失败", "needs-login": "升级待登录", "needs-human": "升级待确认", cancelled: "升级已取消",
};

export function DraftUpgradeStatus({ source, receipt }: { source: DraftUpgradeSource; receipt: Job | null }) {
  const { jobs } = useDraftUpgrades();
  const candidates = receipt ? [receipt, ...jobs.filter(job => job.id !== receipt.id || job.updatedAt >= receipt.updatedAt)] : jobs;
  const matches = candidates.filter(job => draftUpgradeMatches(job, source));
  // Keep both 1080p and 4K visible when the user requested both. For a legacy
  // duplicate, show the latest saved task, never combine their percentages.
  const latest = new Map<string, Job>();
  for (const job of matches) {
    const resolution = jobPresentation(job).draftUpgrade!.resolution, prior = latest.get(resolution);
    if (!prior || job.updatedAt >= prior.updatedAt) latest.set(resolution, job);
  }
  return <>{[...latest].map(([resolution, job]) => {
    const progress = draftUpgradeProgress(job), active = activeDraftUpgrade(job);
    const detail = job.status === "completed" ? "高清结果已加入结果库"
      : ["failed", "needs-login", "needs-human"].includes(job.status) ? userFacingError(job.errorMessage || job.requiresHumanReason || "请在任务队列核对原升级任务")
        : active ? (job.status === "queued" ? "可继续创作，状态自动更新" : "完成后自动加入结果库") : "原样片保留";
    return <div className={`draft-upgrade-status is-${job.status}`} role="status" aria-live="polite" key={resolution} data-upgrade-job={job.id}>
      <div className="draft-upgrade-status-heading"><span aria-hidden="true" className="draft-upgrade-dot" /><strong>{resolution === "4k" ? "4K" : "1080p"} · {labels[job.status]}</strong>{progress !== null && <b>{progress}%</b>}</div>
      {progress !== null && <progress max={100} value={progress} aria-label={`${resolution === "4k" ? "4K" : "1080p"} 样片升级进度`} />}
      <small title={detail}>{detail}</small>
    </div>;
  })}</>;
}
