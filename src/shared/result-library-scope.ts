import type { PlatformCatalogSnapshot, PlatformResult, Project } from "./contracts";
import { generationRequestIdentity, generationTargetIdentity, inspectGenerationReceiptTarget } from "./generation-receipt-target";
import { isOfficialMaterialIdentity, sortResultsNewestFirst } from "./platform-results";
import { mergedResultAnnotations } from "./result-annotations";
import { platformWorkspaceGroups } from "./platform-workspace-groups";

export interface ResultLibraryProject {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  /** Display grouping only; workspaceId remains the exact cache/target scope. */
  displayWorkspaceId?: string;
  remoteProjectId: string;
  localProjectIds: string[];
}

/** One official project per option. Catalog names are authoritative; never
 * remove suffixes from a local draft's name to guess an official name. */
export function resultLibraryProjects(projects: readonly Project[], catalog: PlatformCatalogSnapshot): ResultLibraryProject[] {
  const workspaces = platformWorkspaceGroups(catalog);
  const grouped = new Map<string, Project[]>();
  for (const project of projects) {
    if (!project.platformProjectId || !project.platformWorkspaceId) continue;
    const group = grouped.get(project.platformProjectId) ?? [];
    group.push(project); grouped.set(project.platformProjectId, group);
  }
  const options: ResultLibraryProject[] = [];
  for (const [id, drafts] of grouped) {
    const official = catalog.projects.find(project => project.id === id);
    const identities = drafts.map(project => ({ project, target: generationRequestIdentity(project.platformUrl) }));
    const known = identities.filter(item => item.target);
    const unique = new Set(known.map(item => JSON.stringify([item.project.platformWorkspaceId, item.target!.projectId])));
    if (!official && unique.size !== 1) continue;
    const workspaceId = official?.workspaceId ?? known[0]?.project.platformWorkspaceId;
    const remoteProjectId = official?.remoteId ?? known[0]?.target?.projectId;
    if (!workspaceId || !remoteProjectId) continue;
    const locals = identities.filter(item => item.project.platformWorkspaceId === workspaceId
      && (!item.target || item.target.projectId === remoteProjectId)).map(item => item.project);
    if (!locals.length) continue;
    const workspace = workspaces.find(item => item.workspaceIds.includes(workspaceId));
    options.push({ id, name: official?.name || `官网项目 ${remoteProjectId.slice(-8)}`, workspaceId,
      workspaceName: workspace?.name ?? "已缓存空间",
      ...(workspace && workspace.id !== workspaceId ? { displayWorkspaceId: workspace.id } : {}),
      remoteProjectId, localProjectIds: locals.map(project => project.id) });
  }
  return options.sort((a, b) => a.workspaceName.localeCompare(b.workspaceName, "zh-CN") || a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
}

/** Project browsing is not generation-target selection. Include all cached
 * conversations/drafts in this exact workspace/project, preserving row owners
 * and original snapshots. Reject explicit conflicting evidence. */
export function officialProjectResultRows(results: readonly PlatformResult[], selected: ResultLibraryProject): PlatformResult[] {
  const owners = new Set(selected.localProjectIds);
  const scoped = results.filter(result => {
    if (!owners.has(result.projectId) || result.platformProjectId !== selected.id) return false;
    const material = result.officialMaterial;
    if (isOfficialMaterialIdentity(material) && material.remoteProjectId !== selected.remoteProjectId) return false;
    if (result.parameters) {
      const target = generationRequestIdentity(result.parameters.platformUrl);
      if (target && target.projectId !== selected.remoteProjectId) return false;
      if (result.parameters.platformWorkspaceId && result.parameters.platformWorkspaceId !== selected.workspaceId) return false;
      const check = inspectGenerationReceiptTarget({ platformTaskId: result.platformTaskId, parameters: result.parameters,
        officialReceipt: result.parameters.officialReceipt }, result.parameters.platformUrl);
      if (check.actual && check.actual.projectId !== selected.remoteProjectId) return false;
    }
    return true;
  });
  return deduplicateLibraryResults(scoped);
}

/** A library view, not a reassignment of records or an MCP binding. Re-editing
 * creates a separate local draft; identical confirmed official conversations
 * still need one personal result list. Keep team-library caches local and never
 * infer conversation membership from a name, catalog ID, URL filename or cover. */
export function resultLibraryRows(results: readonly PlatformResult[], projects: readonly Project[], selected: Project | null): PlatformResult[] {
  if (!selected) return [...results];
  const target = generationTargetIdentity(selected.platformUrl);
  const related = new Set<string>([selected.id]);
  if (target && selected.platformWorkspaceId) for (const project of projects) {
    const candidate = generationTargetIdentity(project.platformUrl);
    if (candidate?.projectId === target.projectId && candidate.sessionId === target.sessionId
      && project.platformWorkspaceId === selected.platformWorkspaceId) related.add(project.id);
  }
  const scoped = results.filter(result => {
    if (result.projectId === selected.id) return true;
    if (result.source !== "personal" || !related.has(result.projectId) || !target) return false;
    const material = result.officialMaterial;
    if (isOfficialMaterialIdentity(material)) {
      if (material.remoteProjectId !== target.projectId || (material.sessionId && material.sessionId !== target.sessionId)) return false;
      if (material.sessionId === target.sessionId) return true;
    }
    if (!result.jobId || !result.parameters) return false;
    return inspectGenerationReceiptTarget({ platformTaskId: result.platformTaskId, parameters: result.parameters,
      officialReceipt: result.parameters.officialReceipt }, selected.platformUrl).status === "matched";
  });
  // A local task and its official material can describe the same original.
  // Keep the richer original row/ID for download/re-edit. Do not collapse a
  // whole task (multi-output), resized previews, upgrades or distinct signatures.
  return sortResultsNewestFirst([...deduplicateLibraryResults(scoped.filter(result => result.source === "personal"), selected.id),
    ...scoped.filter(result => result.source !== "personal")]);
}

function deduplicateLibraryResults(personal: readonly PlatformResult[], preferredProjectId?: string): PlatformResult[] {
  const parents = personal.map((_, index) => index), seen = new Map<string, number>();
  const root = (index: number): number => {
    while (parents[index] !== index) { parents[index] = parents[parents[index]]; index = parents[index]; }
    return index;
  };
  personal.forEach((result, index) => {
    const material = result.officialMaterial;
    const keys = [result.outputUrl && JSON.stringify([result.source, result.mediaKind, "original", result.outputUrl]),
      !result.outputUrl && isOfficialMaterialIdentity(material)
        && JSON.stringify([result.source, result.mediaKind, "material", material.remoteProjectId, material.materialId])];
    for (const key of keys) {
      if (!key) continue;
      const previous = seen.get(key);
      if (previous === undefined) seen.set(key, index);
      else parents[root(index)] = root(previous);
    }
  });
  const groups = new Map<number, PlatformResult[]>();
  personal.forEach((result, index) => {
    const group = groups.get(root(index)) ?? []; group.push(result); groups.set(root(index), group);
  });
  const unique = [...groups.values()].map(group => {
    const ranked = sortResultsNewestFirst(group);
    ranked.sort((left, right) => Number(Boolean(right.jobId && right.parameters)) - Number(Boolean(left.jobId && left.parameters))
      || Number(right.projectId === preferredProjectId) - Number(left.projectId === preferredProjectId));
    return { ...ranked[0], ...mergedResultAnnotations(group) };
  });
  return sortResultsNewestFirst(unique);
}
