import type { Job } from "../../shared/contracts";

const fields = ["mode", "modelName", "aspectRatio", "duration", "resolution", "audioEnabled", "videoFormat", "networkEnabled", "autoPortraitAudit",
  "promptOptimizer", "draftMode", "smartBalance", "takeNumber", "takeCount", "executionEngine", "executionRouteReason"] as const;

/** Local audit view, not an export. Keep the actual prompt visible but do not
 * stringify arbitrary private execution objects as [object Object] or JSON. */
export function JobSubmissionSnapshot({ job }: { job: Job }) {
  return <div className="snapshot-box"><span>{job.promptSnapshot || "无提示词"}</span>
    {fields.flatMap(key => {
      const value = job.parameters[key];
      return typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)
        ? [<small key={key}>{key}: {String(value)}</small>] : [];
    })}
    {job.references.map((reference, index) => <small key={reference.id}>@素材{index + 1} · {reference.role} · {reference.name}</small>)}
  </div>;
}
