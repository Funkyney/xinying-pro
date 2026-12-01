import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { directorManifestSchema, parseDirectorManifest } from "../../core/director-manifest";
import type { XinyingService } from "../../core/service";
import type { AiGenerationContext, AiGenerationMaterialPreview, AiGenerationMaterialPreviewInput, AiGenerationPlan, AiGenerationPlanApplication, AiGenerationTarget } from "../../shared/ai-contracts";
import type { Project } from "../../shared/contracts";
import { generationOptions } from "../../shared/generation-options";
import { modelProfile, seedance25Edition, XINYING_MODEL_PROFILES } from "../../shared/model-profiles";
import { projectDraft } from "../../shared/project-draft";
import { assignMediaLabels } from "../../shared/media";
import { referenceMediaKindForPath } from "../../shared/reference-formats";
import { AiStore } from "./store";
import { AiWorkspaceService } from "./workspace";
import { pinnedGenerationConversation, projectGenerationTarget, sameGenerationTarget } from "./generation-target";
import { AiGenerationWorkbenchService } from "./generation-workbench";
import { throwIfAiAborted } from "./cancellation";

export const aiGenerationMaterialPreviewSchema = z.object({ requestId: z.string().uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1), materialIndex: z.number().int().min(0).max(49) }).strict();

// Model-created proposals cannot retarget a project/session, rename projects,
// grant permissions, append hidden references, or authorize paid generation.
export const aiGenerationPlanInputSchema = directorManifestSchema.omit({ version: true, projectId: true, replaceMaterials: true, execution: true }).extend({
  prompt: z.string().min(1).max(100_000),
  settings: directorManifestSchema.shape.settings.unwrap().omit({ name: true, description: true }).optional(),
}).strict();

/** Keep the full local snapshots for UI/recovery, not repeated model context. */
export function generationContextForModel(value: AiGenerationContext, choiceModelName = value.plan?.manifest.settings?.modelName ?? value.project.modelName, includeModels = false, includeWorkbenchDraft = true) {
  const proposal = value.plan ? (() => {
    const { project: _snapshot, sources: _sources, workbenchVersion: _fingerprint, ...plan } = value.plan;
    return plan;
  })() : null;
  const profile = modelProfile(choiceModelName);
  const selectedModelName = value.plan?.manifest.settings?.modelName ?? value.project.modelName;
  // Use the exact existing workbench mapping, not a model guess or a new
  // default. A queried menu may differ from the saved generation selection.
  const modelSelection = {
    source: value.plan?.manifest.settings?.modelName ? "saved-plan" as const : "workbench" as const,
    modelName: selectedModelName, seedance25Edition: seedance25Edition(selectedModelName)?.label ?? null,
  };
  // This is the same local menu as the workbench, not a live capability or
  // execution receipt. Querying another model must never change the draft.
  const choices = {
    source: "local-workbench-presets" as const, officialAcceptanceVerified: false,
    note: "仅本地菜单，非提交许可；最终提交仍核对官方契约，不支持则停止。其他模型菜单传modelName，模型目录传includeModels:true。",
    // Model discovery is on demand: do not resend the entire catalog for
    // every read/save loop on the same model. Its settings remain available.
    ...(includeModels ? { models: XINYING_MODEL_PROFILES.map(item => ({ modelName: item.name, outputKind: item.outputKind ?? "video" })) } : {}),
    modelName: choiceModelName,
    settings: profile ? {
      modes: [...profile.modes],
      materialsByMode: Object.fromEntries(profile.modes.map(mode => [mode,
        mode === "text-to-video" ? "forbidden" : mode === "image-generation" ? "optional-images-only" : "required"])),
      aspectRatios: [...profile.aspectRatios], resolutions: [...profile.resolutions],
      ...(profile.outputKind === "image"
        ? { imageBackgrounds: ["default", ...(profile.imageBackgrounds ?? [])] }
        : { duration: { min: profile.minDuration, max: profile.maxDuration, step: 1 },
          videoFormats: [...profile.videoFormats], audioSupported: profile.audioSupported }),
      networkSearchSupported: profile.networkSearchSupported, materialLimits: { ...profile.materialLimits },
    } : null,
  };
  // Explicitly opt in to a plan-only read. The canonical saved proposal stays
  // complete; the workbench and its concurrency fingerprint remain local. With
  // no proposal there is no equivalent creative basis, so keep the full draft.
  const workbenchDraftIncluded = includeWorkbenchDraft || !proposal;
  return { target: value.target, project: { id: value.project.id, ...(workbenchDraftIncluded ? projectDraft(value.project) : {}) }, workbenchDraftIncluded,
    plan: proposal, planRevision: value.planRevision, modelSelection, choices, notes: value.notes };
}

export class AiGenerationPlanService {
  readonly workbench: AiGenerationWorkbenchService;
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService, private readonly core: XinyingService, assertIdle?: () => void) {
    this.workbench = new AiGenerationWorkbenchService(store, core, id => this.workbenchVersion(core.getProject(id)), assertIdle);
  }
  private project(conversationId: string): Project {
    const conversation = pinnedGenerationConversation(this.store, this.core, conversationId);
    if (!conversation.projectId) throw new Error("此 AI 对话尚未关联本地项目，请在生成目标中选择项目");
    const project = this.core.getProject(conversation.projectId);
    if (!sameGenerationTarget(conversation.generationTarget ?? null, projectGenerationTarget(project))) throw new Error("工作台的项目或心影会话已变化；此 AI 对话仍保留原目标，请在生成目标中明确选择会话后重新保存方案，不会自动改绑");
    return project;
  }
  private target(project: Project): AiGenerationTarget {
    return projectGenerationTarget(project);
  }
  workbenchVersion(project: Project): string {
    return createHash("sha256").update(JSON.stringify({ draft: projectDraft(project), references: this.core.listReferences(project.id),
      ...(project.generationExecution ? { generationExecution: project.generationExecution } : {}) })).digest("hex");
  }
  assertWorkbenchContext(conversationId: string, version: string): void {
    if (this.workbenchVersion(this.project(conversationId)) !== version) throw new Error("工作台草稿或素材已变化，请重新get_generation_context核对后再保存；未覆盖现有方案");
  }
  assertCurrent(conversationId: string, revision: number, workbenchVersion?: string): AiGenerationPlan {
    const plan = this.store.generationPlan(conversationId);
    if (!plan || plan.revision !== revision) throw new Error("生成方案已更新，请重新查看后确认");
    if (plan.workbenchRestoredAt) throw new Error("工作台已恢复；原生成方案仍保留，请重新保存方案后再确认填入或生成");
    const project = this.project(conversationId); const target = this.target(project);
    if ((this.store.getConversation(conversationId).targetRevision ?? 0) !== (plan.targetRevision ?? 0)) throw new Error("生成目标已变化，请重新保存方案后确认；旧版确认不再有效");
    if (JSON.stringify(target) !== JSON.stringify(plan.target)) throw new Error("项目或心影会话已变化，请重新保存方案后确认，不会切回旧会话");
    if (!target.sessionId) throw new Error("请先在工作台选择心影会话，再重新保存方案；不会自动新建对话");
    if (this.workbenchVersion(project) !== (workbenchVersion ?? plan.workbenchVersion)) throw new Error("工作台草稿或素材已变化，请重新保存方案后确认，未覆盖现有内容");
    for (const source of plan.sources) {
      const current = this.workspace.generationSource(conversationId, source.path);
      if (current.path !== source.path || current.stamp !== source.stamp) throw new Error("源素材已变化，请重新保存方案后确认");
    }
    return plan;
  }
  context(conversationId: string, cloud = false): AiGenerationContext {
    const project = this.project(conversationId); const target = this.target(project); const plan = this.store.generationPlan(conversationId);
    if (cloud && plan) for (const source of plan.sources) this.workspace.generationSource(conversationId, source.path, true);
    return { target, project, plan, planRevision: plan?.revision ?? 0, notes: [
      "仅保存本地可编辑生成方案；不上传、不授权、不生成，不收费。",
      "用户明确要求生成时，可用request_generation传已保存revision申请Pro原生费用确认；模型不能批准。确认后统一执行，到heart-generating结束，不轮询成片或下载。",
      "Pro管理AI创作对话与生成记录，官方MCP负责生成；不要求任务出现在官网同一对话。AI对话编号不是心影sessionId；目标只使用此对话已绑定的本地项目及官方执行上下文。",
      "target.name只是本地草稿名，不是官网项目名；官网目标以remoteProjectId和sessionId为准，不能按名称推测、更换或新建项目会话。",
      "保留完整提示词和materials数组顺序；图片启用官网自动审核，含人物视频保留独立授权。",
      "图片生成使用mode=image-generation及已适配图片模型；只用图片参考，明确选择图片分辨率。count为独立任务数，单条按模型默认出图，支持张数参数时固定一张；视频时长/声音/格式不传图片任务。官方审核设置不可等效时停止，不关闭审核。",
      "图片背景使用settings.imageBackground：default保留模型默认、transparent要求真实透明通道、opaque要求不透明。仅Seedream 5.5国内/海外及GPT Image 2.5 Flare/Sunburst当前支持显式背景；提交会重查官方契约，不能仅在提示词里要求透明或静默改回默认。",
      ...(!target.sessionId ? ["尚未选择已有心影会话；填入工作台前必须先选择，不会自动新建。"] : []),
    ] };
  }
  /** Human-only reader: resolve a saved entry, not a renderer-provided path.
   * No model, cloud-analysis grant, upload, authorization or job operation. */
  async previewMaterial(conversationId: string, raw: AiGenerationMaterialPreviewInput, signal?: AbortSignal, assertOwner: () => void = () => undefined): Promise<AiGenerationMaterialPreview> {
    const input = aiGenerationMaterialPreviewSchema.parse(raw);
    const plan = this.store.generationPlan(conversationId);
    if (!plan || plan.revision !== input.revision) throw Error("生成方案已更新，请查看当前版本后再预览素材");
    const material = plan.manifest.materials[input.materialIndex];
    if (!material || material.kind !== "file") throw Error("请选择已保存的本地素材；平台人像引用不会自动下载");
    const source = plan.sources.find(item => item.path === material.path);
    if (!source) throw Error("此版素材缺少来源记录，请重新保存方案后再预览");
    const conversation = this.store.getConversation(conversationId);
    const grant = JSON.stringify(conversation.workspace), targetRevision = conversation.targetRevision ?? 0;
    const check = (active: AbortSignal) => {
      throwIfAiAborted(active); assertOwner();
      const current = this.store.generationPlan(conversationId), owner = this.store.getConversation(conversationId);
      if (current?.id !== plan.id || current.revision !== input.revision) throw Error("预览期间生成方案已更新，未返回旧版素材");
      if (JSON.stringify(owner.workspace) !== grant || (owner.targetRevision ?? 0) !== targetRevision || !sameGenerationTarget(owner.generationTarget ?? null, plan.target)) throw Error("工作区权限或生成目标已变化，未返回旧版素材");
      this.project(conversationId);
    };
    return this.workspace.previewGenerationSource(conversationId, source, async active => {
      check(active);
      const kind = referenceMediaKindForPath(source.path);
      if (!kind) throw new Error("此素材格式不能用于生成，请替换为受支持的图片、视频或音频");
      const content = kind === "video" ? { image: await this.workspace.videoEndpoint(conversationId, source.path, "first", false, active) }
        : kind === "audio" ? { media: await this.workspace.inspectMedia(conversationId, source.path, false, active) }
        : { image: await this.workspace.viewImage(conversationId, source.path, false, active) };
      check(active);
      return { planId: plan.id, revision: plan.revision, materialIndex: input.materialIndex, label: plan.materialLabels[input.materialIndex], path: source.path, kind, ...content };
    }, signal);
  }
  save(conversationId: string, value: unknown, expectedRevision: number, cloud = false): AiGenerationPlan {
    z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).parse(expectedRevision);
    const input = aiGenerationPlanInputSchema.parse(value);
    const project = this.project(conversationId); const target = this.target(project);
    const existing = this.store.generationPlan(conversationId);
    if ((existing?.revision ?? 0) !== expectedRevision) throw new Error("生成方案已被修改，请重新加载后再保存，未覆盖新版本");
    // Resolve all files through the conversation grant BEFORE core validation
    // can hash them. Cloud analysis and platform upload are separate grants.
    const sources: AiGenerationPlan["sources"] = [];
    const materials = input.materials.map(material => {
      if (material.kind !== "file") return material;
      const source = this.workspace.generationSource(conversationId, material.path, cloud);
      sources.push(source); return { ...material, path: source.path };
    });
    const base = projectDraft(project); const { name: _name, description: _description, platformUrl: _url, platformWorkspaceId: _space, platformProjectId: _remote, portraitIds: _portraits, materialOrder: _order, historySource: _history, prompt: _prompt, ...settings } = base;
    const manifest = parseDirectorManifest({ version: 1, projectId: project.id, prompt: input.prompt, count: input.count, replaceMaterials: true,
      execution: { conversationScope: "pro-local", webCompatibility: "new-owned-session" },
      settings: { ...settings, ...generationOptions(project), ...input.settings },
      materials });
    const validation = this.core.validateDirectorRun(manifest);
    for (const source of sources) {
      const current = this.workspace.generationSource(conversationId, source.path, cloud);
      if (current.path !== source.path || current.stamp !== source.stamp) throw new Error("素材在校验期间发生变化，请重新保存方案");
    }
    const materialLabels = assignMediaLabels(manifest.materials.map(material => {
      const portrait = material.kind === "platform-portrait" ? this.core.listPlatformPortraits(project.platformWorkspaceId).find(item => item.id === material.portraitId) : undefined;
      const kind = portrait ? portrait.mediaKind : material.kind === "file" ? referenceMediaKindForPath(material.path) : "unknown";
      if (!kind || kind === "unknown") throw new Error("素材媒体类型未知或格式不支持，请先刷新或替换素材");
      return kind;
    }));
    const now = new Date().toISOString();
    const plan: AiGenerationPlan = { id: existing?.id ?? randomUUID(), conversationId, revision: expectedRevision + 1, target, manifest, project,
      workbenchVersion: this.workbenchVersion(project), targetRevision: this.store.getConversation(conversationId).targetRevision ?? 0, sources, materialLabels, authorizationCount: validation.authorizationCount,
      createdAt: existing?.createdAt ?? now, updatedAt: now, appliedAt: null };
    this.store.saveGenerationPlan(plan, expectedRevision); return plan;
  }
  apply(conversationId: string, revision: number, confirm: true): AiGenerationPlanApplication {
    if (confirm !== true) throw new Error("请先确认填入工作台");
    const plan = this.assertCurrent(conversationId, revision);
    if (plan.appliedAt) throw new Error("此版方案已填入工作台；如需再次应用，请先保存新版本");
    // No platform or AI API is called here. Retain previous media copies so
    // both the backup and a DB rollback can still recover the old workbench.
    return this.workbench.withBackup(conversationId, "before-plan", backupId => {
      const prepared = this.core.prepareDirectorRun(plan.manifest, { preserveRemovedFiles: true });
      prepared.project = this.core.recordStudioHandoff(prepared.project.id, { id: backupId, kind: "plan", backupId, count: plan.manifest.count });
      const applied = { ...plan, project: prepared.project, workbenchVersion: this.workbenchVersion(prepared.project), revision: revision + 1, updatedAt: new Date().toISOString(), appliedAt: new Date().toISOString() };
      this.store.saveGenerationPlan(applied, revision);
      return { plan: applied, project: prepared.project, count: plan.manifest.count, backupId, submitted: false as const };
    });
  }
}
