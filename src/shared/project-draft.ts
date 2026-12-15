import type { Project, ProjectInput } from "./contracts";
import { generationOptions } from "./generation-options";
import { modelAspectRatios, modelProfile } from "./model-profiles";

export type ProjectDraft = Partial<ProjectInput>;

/** Resolve a partial edit without writing defaults back or losing explicit false. */
export function resolveProjectDraft(project: Project, value: ProjectDraft): Project {
  return { ...project, ...Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) };
}

/** Apply only when the user explicitly changes model. Keep any settings the
 * destination model can still use and retain material order and prompt. */
export function projectModelSwitch(current: Project, modelName: string): ProjectDraft {
  const next = modelProfile(modelName);
  if (!next || current.modelName === modelName) return { modelName };
  const previous = modelProfile(current.modelName);
  const image = next.outputKind === "image";
  const wasImage = previous?.outputKind === "image";
  const mode = next.modes.includes(current.mode) ? current.mode : next.modes[0];
  const ratios = modelAspectRatios(next, mode) ?? [];
  const aspectRatio = next.parameterSupport?.aspect === false || ratios.includes(current.aspectRatio) ? current.aspectRatio
    : ratios.includes("auto") ? "auto" : ratios.includes("16:9") ? "16:9" : ratios[0] ?? current.aspectRatio;
  const resolution = next.parameterSupport?.resolution === false || next.resolutions.includes(current.resolution) ? current.resolution
    : !image && next.resolutions.includes("1080p") ? "1080p" : next.resolutions[0] ?? current.resolution;
  const draftMode = !image && !wasImage && current.draftMode === true && /^Seedance 2\.5\s/.test(modelName);
  const imageBackground = image && current.imageBackground && current.imageBackground !== "default"
    && next.imageBackgrounds?.includes(current.imageBackground) ? current.imageBackground : "default";
  return {
    modelName, mode, aspectRatio,
    resolution: draftMode ? "480p" : resolution,
    // A model switch must not reinterpret a signed official value or discard
    // a saved duration. The menu preserves an incompatible choice for review.
    duration: current.duration,
    videoFormat: !draftMode && next.videoFormats.includes(current.videoFormat) ? current.videoFormat : next.videoFormats[0],
    audioEnabled: next.audioSupported && (wasImage || current.audioEnabled),
    networkEnabled: !image && next.networkSearchSupported && !wasImage && current.networkEnabled,
    ...generationOptions({ modelName, draftMode, autoPortraitAudit: !image && !wasImage ? current.autoPortraitAudit : undefined }),
    imageBackground,
    imageOutputFormat: current.imageOutputFormat ?? "default",
  };
}

/** Freeze generation controls, not project identity, permissions or references. */
export function projectGenerationSettings(project: Project) {
  return {
    modelName: project.modelName, mode: project.mode, aspectRatio: project.aspectRatio,
    duration: project.duration, resolution: project.resolution, audioEnabled: project.audioEnabled,
    videoFormat: project.videoFormat, networkEnabled: project.networkEnabled,
    // Omission means "inherit" to the save service; explicitly freeze the
    // displayed model default so a later transparent/opaque draft cannot win.
    imageBackground: project.imageBackground === undefined ? "default" as const : project.imageBackground,
    imageOutputFormat: project.imageOutputFormat ?? "default" as const,
    ...generationOptions(project),
  };
}

export function projectDraft(project: Project): ProjectDraft {
  return {
    name: project.name, description: project.description, prompt: project.prompt,
    modelName: project.modelName, platformUrl: project.platformUrl,
    platformWorkspaceId: project.platformWorkspaceId, platformProjectId: project.platformProjectId,
    mode: project.mode, aspectRatio: project.aspectRatio, duration: project.duration,
    resolution: project.resolution, audioEnabled: project.audioEnabled,
    videoFormat: project.videoFormat, networkEnabled: project.networkEnabled,
    portraitIds: project.portraitIds, materialOrder: project.materialOrder,
    historySource: project.historySource ?? null, ...generationOptions(project),
  };
}

const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Only local changes win; unrelated remote/material changes are retained. */
export function mergeProjectDraft(base: ProjectDraft, local: ProjectDraft, remote: ProjectDraft): ProjectDraft {
  const merged = { ...remote };
  for (const key of Object.keys(remote) as Array<keyof ProjectInput>) {
    if (local[key] !== undefined && !equal(local[key], base[key])) Object.assign(merged, { [key]: local[key] });
  }
  if (remote.platformUrl !== base.platformUrl && local.platformUrl === base.platformUrl) merged.historySource = remote.historySource;
  return merged;
}

export function projectDraftPatch(base: ProjectDraft, local: ProjectDraft): ProjectDraft {
  return Object.fromEntries(Object.entries(local).filter(([key, value]) => value !== undefined && !equal(value, base[key as keyof ProjectInput])));
}

export interface DraftRecovery {
  version: 1;
  projectId: string;
  editId: string;
  /** Fence a late save from an editor mounted before a plan/restore. */
  handoffId?: string | null;
  handoffSequence?: number;
  base: ProjectDraft;
  value: ProjectDraft;
}

export function recoverProjectDraft(project: Project, stored: unknown): ProjectDraft {
  const remote = projectDraft(project);
  if (!stored || typeof stored !== "object") return remote;
  const record = stored as Partial<DraftRecovery>;
  if (record.version !== 1 || record.projectId !== project.id || !record.base || !record.value
    || typeof record.base !== "object" || typeof record.value !== "object"
    || Array.isArray(record.base) || Array.isArray(record.value)) return remote;
  if ((record.handoffId ?? null) !== (project.studioHandoff?.id ?? null)) return remote;
  const recovered = mergeProjectDraft(record.base, record.value, remote);
  recovered.platformUrl = remote.platformUrl;
  recovered.platformWorkspaceId = remote.platformWorkspaceId;
  recovered.platformProjectId = remote.platformProjectId;
  if (record.base.platformUrl !== remote.platformUrl) recovered.historySource = remote.historySource;
  return recovered;
}
