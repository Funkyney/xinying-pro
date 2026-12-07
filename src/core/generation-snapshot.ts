import crypto from "node:crypto";
import type { GenerationExecutionPolicy, SubmissionPreview } from "../shared/contracts";
import { generationOptions } from "../shared/generation-options";
import { historyMaterialOrder } from "../shared/history-material-order";

/** Keep the approval digest and the queued snapshot on the same projection. */
export function generationSnapshotParameters(preview: SubmissionPreview, execution?: GenerationExecutionPolicy) {
  const project = preview.project;
  return {
    mode: project.mode, modelName: project.modelName, platformUrl: project.platformUrl,
    ...(execution ? { generationExecution: execution } : {}),
    platformWorkspaceId: project.platformWorkspaceId, platformProjectId: project.platformProjectId,
    aspectRatio: project.aspectRatio, duration: project.duration, resolution: project.resolution,
    audioEnabled: project.audioEnabled, videoFormat: project.videoFormat, networkEnabled: project.networkEnabled,
    ...generationOptions(project), conversationHistorySource: project.historySource ?? undefined,
    reuseUnknownMaterials: project.historySource ? !project.historySource.bindingId : undefined,
    portraitIds: project.historySource ? preview.selectedPortraits.map(item => item.id) : project.portraitIds,
    materialOrder: project.historySource ? historyMaterialOrder(project.historySource) : project.materialOrder,
    platformPortraits: preview.selectedPortraits,
  };
}
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).filter(key => object[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stable(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
export const generationDigest = (value: unknown): string => crypto.createHash("sha256").update(stable(value) ?? "undefined").digest("hex");
export function manualSnapshotDigest(preview: SubmissionPreview): string {
  const parameters = generationSnapshotParameters(preview, preview.project.generationExecution);
  const value = { projectId: preview.project.id, prompt: preview.project.prompt,
    parameters: { ...parameters, platformPortraits: preview.selectedPortraits.map(portrait => ({
      id: portrait.id, officialPortraitId: portrait.officialPortraitId, platformAssetId: portrait.platformAssetId,
      workspaceId: portrait.workspaceId, mediaKind: portrait.mediaKind, previewUrl: portrait.previewUrl, available: portrait.available,
    })) },
    references: preview.references.map(reference => ({ id: reference.id, projectId: reference.projectId,
      name: reference.name, filePath: reference.filePath, mimeType: reference.mimeType, fileSize: reference.fileSize,
      sha256: reference.sha256, position: reference.position, role: reference.role })),
  };
  // Deliberately excludes status, updatedAt, lastSeenAt and catalog sort order.
  return generationDigest(value);
}
