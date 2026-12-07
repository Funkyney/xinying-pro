import type { Job } from "../../shared/contracts";
import { jobCategoryLabels, jobMethodLabels, jobOriginLabels, jobPresentation } from "../../shared/job-presentation";

export function JobType({ job }: { job: Job }) {
  const value = jobPresentation(job);
  return <div className="job-type" data-category={value.category}><strong>{jobCategoryLabels[value.category]}</strong><small>{jobMethodLabels[value.method]}</small></div>;
}

export function JobOriginBadge({ job }: { job: Job }) {
  const value = jobPresentation(job);
  return <span className="job-origin-badge" data-origin={value.origin} title={value.origin === "unknown" ? "旧记录未保存足够的来源信息，不根据当前项目或模型猜测" : "创建任务时的来源；不会随之后的项目编辑变化"}>{jobOriginLabels[value.origin]}</span>;
}

export function JobIdentityFacts({ job }: { job: Job }) {
  const value = jobPresentation(job);
  return <dl className="job-facts job-identity-facts"><div><dt>任务类型</dt><dd>{jobCategoryLabels[value.category]} · {jobMethodLabels[value.method]}</dd></div><div><dt>任务来源</dt><dd>{jobOriginLabels[value.origin]}</dd></div>{value.modelName && <div><dt>生成模型</dt><dd>{value.modelName}</dd></div>}</dl>;
}
