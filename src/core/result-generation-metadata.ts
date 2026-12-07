import type { Job, PlatformResult, Project } from "../shared/contracts";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { officialReceiptContextSession } from "../shared/official-receipt";
import { isOfficialMaterialIdentity } from "../shared/platform-results";
import { normalizeVideoResolution } from "../shared/result-quality";

/** Display-only recovery for existing caches, including other local drafts of
 * the same official project. Require an accepted receipt AND the exact original
 * artifact URL. Never match a name, prompt, cover, filename, or unsigned URL;
 * never promote this display association into a reusable generation snapshot. */
export function enrichOfficialResultGenerationMetadata(results: readonly PlatformResult[], projects: readonly Project[], jobs: readonly Job[]): PlatformResult[] {
  const projectsById = new Map(projects.map(project => [project.id, project]));
  const outputs = new Map<string, Job | null>();
  for (const job of jobs) {
    if (job.kind !== "generation" || job.status !== "completed" || !job.projectId
      || !job.completedAt || !Number.isFinite(Date.parse(job.completedAt))) continue;
    const target = generationRequestIdentity(job.parameters.platformUrl);
    const receipt = job.parameters.officialReceipt as Record<string, unknown> | undefined;
    const session = officialReceiptContextSession(receipt);
    if (!target || !session || receipt!.projectId !== target.projectId || session !== target.sessionId
      || job.platformTaskId !== `official:${receipt!.taskId}`) continue;
    const mediaKind = job.parameters.mode === "image-generation" ? "image" : "video";
    const artifacts: unknown[] = Array.isArray(job.parameters.officialOutputs) ? job.parameters.officialOutputs : [];
    const urls = new Set<string>();
    if (typeof job.outputUrl === "string" && job.outputUrl) urls.add(job.outputUrl);
    for (const artifact of artifacts) {
      if (artifact && typeof artifact === "object" && "mediaKind" in artifact && artifact.mediaKind === mediaKind
        && "url" in artifact && typeof artifact.url === "string") urls.add(artifact.url);
    }
    for (const url of urls) {
      const key = JSON.stringify([target.projectId, mediaKind, url]);
      const prior = outputs.get(key);
      outputs.set(key, prior === undefined || prior?.id === job.id ? job : null);
    }
  }
  return results.map(result => {
    const material = result.officialMaterial, project = projectsById.get(result.projectId);
    if (!isOfficialMaterialIdentity(material) || !project || !result.outputUrl) return result;
    const target = generationRequestIdentity(project.platformUrl);
    if (target?.projectId !== material.remoteProjectId) return result;
    const job = outputs.get(JSON.stringify([material.remoteProjectId, result.mediaKind, result.outputUrl]));
    if (!job) return result;
    const jobProject = projectsById.get(job.projectId!);
    if (!jobProject || project.platformWorkspaceId && jobProject.platformWorkspaceId && project.platformWorkspaceId !== jobProject.platformWorkspaceId
      || material.sessionId && material.sessionId !== officialReceiptContextSession(job.parameters.officialReceipt)) return result;
    // Only fill missing display fields after the same strict receipt/original
    // association. Do NOT attach jobId/parameters/references or overwrite
    // explicit official quality with a requested render setting.
    const videoQuality = { ...material.videoQuality };
    if (result.mediaKind === "video") {
      if (typeof videoQuality.draft !== "boolean" && typeof job.parameters.draftMode === "boolean") videoQuality.draft = job.parameters.draftMode;
      const resolution = normalizeVideoResolution(job.parameters.resolution);
      if (!normalizeVideoResolution(videoQuality.resolution) && resolution) videoQuality.resolution = resolution;
    }
    return { ...result, createdAt: job.completedAt!, prompt: result.prompt || job.promptSnapshot,
      officialMaterial: { ...material, timestampSource: "local-job", ...(Object.keys(videoQuality).length ? { videoQuality } : {}) } };
  });
}
