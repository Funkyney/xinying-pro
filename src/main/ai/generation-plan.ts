import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { directorManifestShapeSchema, parseDirectorManifest } from "../../core/director-manifest";
import type { XinyingService } from "../../core/service";
import type { AiGenerationContext, AiGenerationMaterialPreview, AiGenerationMaterialPreviewInput, AiGenerationPlan, AiGenerationPlanApplication, AiGenerationTarget } from "../../shared/ai-contracts";
import type { DirectorManifest, Project, ReferenceMediaKind } from "../../shared/contracts";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "../../shared/generation-model-switch";
import { modelGenerationControlDefaults, resolveGenerationOptionsForOutput } from "../../shared/generation-options";
import { modelAspectRatios, modelProfile, seedance25Edition, generationModelProfiles } from "../../shared/model-profiles";
import { projectDraft } from "../../shared/project-draft";
import { assignMediaLabels } from "../../shared/media";
import { referenceMediaKindForPath } from "../../shared/reference-formats";
import { AiStore } from "./store";
import { AiWorkspaceService } from "./workspace";
import { pinnedGenerationConversation, projectGenerationTarget, sameGenerationTarget } from "./generation-target";
import { AiGenerationWorkbenchService } from "./generation-workbench";
import { throwIfAiAborted } from "./cancellation";
import sharp from "sharp";
import { pendingPlanReferenceReview } from "../../shared/ai-plan-references";
import { assertAiGenerationModel, selectedAiGenerationModel } from "../../shared/ai-generation-models";
import type { VideoReferenceAuthorization } from "../../shared/video-reference-authorization";
import { AppError } from "../../core/errors";
import { modelReferencePolicyKey, modelUsesNativeReferenceModeration } from "../../shared/generation-reference-policy";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue } from "../../shared/promptless-image-processing";

export const aiGenerationMaterialPreviewSchema = z.object({ requestId: z.string().uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1), materialIndex: z.number().int().min(0).max(49),
  draft: z.object({ path: z.string().min(1).max(2048), label: z.string().regex(/^@(图|视频|音频)([1-9]|[1-4]\d|50)$/) }).strict().optional(),
  thumbnail: z.literal(true).optional() }).strict();

// Model-created proposals cannot retarget a project/session, rename projects,
// grant permissions, append hidden references, or authorize paid generation.
export const aiGenerationPlanInputSchema = directorManifestShapeSchema.omit({ version: true, projectId: true, replaceMaterials: true, execution: true }).extend({
  prompt: z.string().max(100_000),
  settings: directorManifestShapeSchema.shape.settings.unwrap().omit({ name: true, description: true }).optional(),
}).strict().superRefine((value, context) => {
  const processingIssue = imageProcessingPromptIssue(value.settings, value.prompt);
  if (processingIssue) context.addIssue({ code: "custom", path: ["prompt"], message: processingIssue });
  if (!value.prompt.trim() && !allowsPromptlessImageProcessing(value.settings,
    value.materials.map(material => material.kind === "file" ? referenceMediaKindForPath(material.path) : null))) {
    context.addIssue({ code: "custom", path: ["prompt"], message: "提示词不能为空；仅已适配图片高清可凭 1–14 张图片直接处理" });
  }
});

function assertPromptlessProcessingTarget(prompt: string, settings: NonNullable<DirectorManifest["settings"]>,
  materials: DirectorManifest["materials"], platformUrl: unknown): void {
  const processingIssue = imageProcessingPromptIssue(settings, prompt);
  if (processingIssue) throw new AppError("IMAGE_PROCESSING_PROMPT_UNSUPPORTED", processingIssue);
  if (!prompt.trim() && !allowsPromptlessImageProcessing(settings,
    materials.map(material => material.kind === "file" ? referenceMediaKindForPath(material.path) : null), platformUrl)) {
    throw new AppError("DIRECTOR_PROMPT_EMPTY", "图片高清空提示词仅适用于当前项目与对话已适配的图片模型及 1–14 张图片");
  }
}

/** Keep the full local snapshots for UI/recovery, not repeated model context. */
export function generationContextForModel(value: AiGenerationContext, choiceModelName?: string, includeModels = false, includeWorkbenchDraft = true) {
  const selectedMode = value.plan?.manifest.settings?.mode ?? value.project.mode;
  choiceModelName ??= value.generationModels ? selectedAiGenerationModel(value.generationModels, selectedMode) : value.plan?.manifest.settings?.modelName ?? value.project.modelName;
  const proposal = value.plan ? (() => {
    const { project: _snapshot, sources: _sources, workbenchVersion: _fingerprint, ...plan } = value.plan;
    return plan;
  })() : null;
  const profile = modelProfile(choiceModelName);
  const hasFirstFrame = value.plan ? value.plan.manifest.materials.some((material, index) => material.kind === "file"
    ? referenceMediaKindForPath(material.path) === "image" : value.plan!.materialLabels[index]?.startsWith("@图")) : undefined;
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
    ...(includeModels ? { models: generationModelProfiles().map(item => ({ modelName: item.name, outputKind: item.outputKind ?? "video" })) } : {}),
    modelName: choiceModelName,
    settings: profile ? {
      modes: [...profile.modes],
      materialsByMode: Object.fromEntries(profile.modes.map(mode => [mode,
        mode === "text-to-video" ? "forbidden" : mode === "image-generation" ? "optional-images-only" : "required"])),
      aspectRatios: [...(modelAspectRatios(profile, profile.modes.includes(selectedMode) ? selectedMode : profile.modes[0], hasFirstFrame) ?? [])], resolutions: [...profile.resolutions],
      ...(profile.outputKind === "image"
        ? { imageBackgrounds: ["default", ...(profile.imageBackgrounds ?? [])], imageOutputFormats: ["default", ...(profile.imageOutputFormats ?? [])] }
        : { duration: { ...(profile.durations ? { options: [...profile.durations] } : { min: profile.minDuration, max: profile.maxDuration, step: 1 }),
            ...(profile.specialDurations ? { specialValues: [...profile.specialDurations], specialValuesNote: "官方明确时长值，按原值传递；不能把0换算为-1" } : {}),
            ...(profile.durations !== undefined || profile.specialDurations !== undefined ? { adaptiveSupported: profile.adaptiveDuration === true } : {}) },
          videoFormats: profile.parameterSupport?.videoFormat === false ? [] : [...profile.videoFormats],
          ...(profile.parameterSupport?.videoFormat === false ? { outputFormat: "model-default" } : {}), audioSupported: profile.audioSupported }),
      networkSearchSupported: profile.networkSearchSupported, materialLimits: { ...profile.materialLimits },
      ...(profile.officialModelVariant ? { officialModelVariant: profile.officialModelVariant } : {}),
      ...(profile.officialTaskType ? { officialTaskType: profile.officialTaskType } : {}),
      ...(profile.imageAspectRatios ? { firstFrameAspectRatios: [...profile.imageAspectRatios] } : {}),
      ...(profile.parameterSupport ? { parameterSupport: { ...profile.parameterSupport } } : {}),
      ...(profile.promptRequired !== undefined ? { promptRequired: profile.promptRequired } : {}),
      ...(profile.autoPortraitAuditSupported !== undefined ? { autoPortraitAuditSupported: profile.autoPortraitAuditSupported } : {}),
      ...(profile.controlDefaults ? { controlDefaults: { ...profile.controlDefaults } } : {}),
      ...(profile.controlSupport ? { controlSupport: { ...profile.controlSupport }, controlRestriction: "false表示当前通道仅确认官方声明默认。不得擅自把用户已有设置改为默认；请说明差异，由用户在生成方案明确采用。" } : {}),
    } : null,
  };
  // Explicitly opt in to a plan-only read. The canonical saved proposal stays
  // complete; the workbench and its concurrency fingerprint remain local. With
  // no proposal there is no equivalent creative basis, so keep the full draft.
  const workbenchDraftIncluded = includeWorkbenchDraft || !proposal;
  return { target: value.target, project: { id: value.project.id, ...(workbenchDraftIncluded ? projectDraft(value.project) : {}) }, workbenchDraftIncluded,
    plan: proposal, planRevision: value.planRevision, modelSelection, choices, notes: value.notes,
    ...(value.generationModels ? { generationModelLock: { ...value.generationModels, revision: value.generationModelsRevision,
      source: "human-composer", automaticModelSwitching: false, note: "图片使用imageModel，视频使用videoModel；保存及提交强制校验。查询其他模型不改变选择；不能从Skill或聊天文字擅自换模型。" } } : {}) };
}

interface VideoReferenceSelection {
  projectId: string;
  projectScope: string;
  target: string;
  targetRevision: number;
  sources: Array<{ path: string; stamp: string; requestedPath: string }> | null;
}

export class AiGenerationPlanService {
  private readonly videoSelections = new Map<string, VideoReferenceSelection>();
  private videoModelName(conversationId: string, project: Project): string {
    const conversation = this.store.getConversation(conversationId);
    return conversation.generationModels?.videoModel ?? this.store.generationPlan(conversationId)?.manifest.settings?.modelName ?? project.modelName;
  }
  private videoProjectScope(project: Project, modelName = project.modelName): string {
    return JSON.stringify([project.id, project.platformWorkspaceId, project.platformProjectId, project.platformUrl, modelReferencePolicyKey(modelName)]);
  }
  /** Trusted reference-use action, separate from analysis attachments. Reads
   * never start an upload, and a model cannot manufacture a platform grant. */
  async videoReferences(conversationId: string, paths: string[], start = false, assertSourceSelection?: () => void): Promise<Record<string, VideoReferenceAuthorization>> {
    assertSourceSelection?.();
    const project = this.project(conversationId), conversation = this.store.getConversation(conversationId);
    const grant = JSON.stringify(conversation.workspace), target = JSON.stringify(conversation.generationTarget);
    const modelName = this.videoModelName(conversationId, project);
    const modelRevision = conversation.generationModelsRevision ?? 0;
    const projectScope = this.videoProjectScope(project, modelName), targetRevision = conversation.targetRevision ?? 0;
    // Record even an empty/invalid fresh choice before reading sources. A
    // later permission grant may not resurrect an older saved selection.
    const selection: VideoReferenceSelection | null = start ? { projectId: project.id, projectScope, target, targetRevision, sources: null } : null;
    if (selection) this.videoSelections.set(conversationId, selection);
    const sources = paths.filter(file => referenceMediaKindForPath(file) === "video").map(file => ({ ...this.workspace.generationSource(conversationId, file), requestedPath: file }));
    if (selection) selection.sources = sources;
    const readGuard = () => {
      assertSourceSelection?.();
      const current = this.store.getConversation(conversationId);
      if (JSON.stringify(current.workspace) !== grant || JSON.stringify(current.generationTarget) !== target || current.projectId !== project.id
        || (current.generationModelsRevision ?? 0) !== modelRevision
        || (current.targetRevision ?? 0) !== targetRevision
        || this.videoProjectScope(this.core.getProject(project.id), this.videoModelName(conversationId, this.core.getProject(project.id))) !== projectScope
        || selection && this.videoSelections.get(conversationId) !== selection) {
        throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频读取权限或生成目标已变化，已停止准备");
      }
      for (const source of sources) {
        const actual = this.workspace.generationSource(conversationId, source.path);
        if (actual.path !== source.path || actual.stamp !== source.stamp) throw new AppError("VIDEO_AUTHORIZATION_SOURCE_CHANGED", "视频在准备期间变化，请重新加入参考");
      }
    };
    // Hash off-thread first. Only genuinely new, permitted applications need
    // portrait/snapshot copies; editing the prompt or polling must not copy a
    // large video twice again merely to observe its existing authorization.
    await this.core.prepareMedia(sources.map(source => source.path), 0, () => undefined, readGuard);
    readGuard();
    const fresh = start && conversation.workspace?.platformUpload && this.core.videoAuthorizations.isEnabled
      ? sources.filter(source => this.core.videoAuthorizations.state(project.id, source.path, modelName).status === "idle") : [];
    return this.core.prepareMedia(fresh.map(source => source.path), 2, () => { readGuard(); return Object.fromEntries(sources.map(source => {
      const check = () => {
        assertSourceSelection?.();
        const current = this.store.getConversation(conversationId);
        const selected = this.videoSelections.get(conversationId);
        if (!current.workspace?.platformUpload || JSON.stringify(current.workspace) !== grant
          || (current.generationModelsRevision ?? 0) !== modelRevision
          || JSON.stringify(current.generationTarget) !== target || current.projectId !== project.id
          || (current.targetRevision ?? 0) !== targetRevision || selected?.projectId !== project.id || selected.projectScope !== projectScope
          || this.videoProjectScope(this.core.getProject(project.id), this.videoModelName(conversationId, this.core.getProject(project.id))) !== projectScope
          || selected.target !== target || selected.targetRevision !== targetRevision
          || !selected.sources?.some(item => item.path === source.path && item.stamp === source.stamp)
          || this.workspace.generationSource(conversationId, source.path).path !== source.path
          || this.workspace.generationSource(conversationId, source.path).stamp !== source.stamp) throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频已移除、替换，或文件权限与生成目标已变化，提前授权已暂停");
        this.project(conversationId);
      };
      const waitingPermission: VideoReferenceAuthorization = { status: "idle", message: "尚未开启向心影上传素材权限；未上传视频", jobId: null };
      if (start && !conversation.workspace?.platformUpload) return [source.requestedPath, waitingPermission];
      try {
        const state = start ? this.core.videoAuthorizations.start(project.id, source.path, check, modelName) : this.core.videoAuthorizations.state(project.id, source.path, modelName);
        return [source.requestedPath, state.status === "idle" && !conversation.workspace?.platformUpload ? waitingPermission : state];
      } catch (error) { return [source.requestedPath, this.core.videoAuthorizations.failed(project.id, source.path, error, modelName)]; }
    })); }, readGuard);
  }
  /** Called only after the trusted host has explicitly obtained a new upload
   * grant. It resumes current generation references, never chat attachments,
   * panel reads, app startup, failed reviews or unknown write receipts. */
  async resumeVideoReferencesAfterUploadGrant(conversationId: string, assertOwner: () => void): Promise<Record<string, VideoReferenceAuthorization>> {
    assertOwner();
    const project = this.project(conversationId), conversation = this.store.getConversation(conversationId);
    if (!conversation.workspace?.platformUpload) return {};
    const target = JSON.stringify(conversation.generationTarget), projectScope = this.videoProjectScope(project, this.videoModelName(conversationId, project)), targetRevision = conversation.targetRevision ?? 0;
    const live = this.videoSelections.get(conversationId);
    let sources: Array<{ path: string; stamp: string; requestedPath: string }>;
    if (live) {
      if (live.projectId !== project.id || live.projectScope !== projectScope || live.target !== target || live.targetRevision !== targetRevision || !live.sources) {
        throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "当前视频参考或生成目标已变化，未沿用旧选择自动送审");
      }
      sources = live.sources;
    } else {
      const plan = this.store.generationPlan(conversationId);
      if (!plan || !sameGenerationTarget(plan.target, projectGenerationTarget(project)) || (plan.targetRevision ?? 0) !== targetRevision) return {};
      sources = plan.sources.filter(source => referenceMediaKindForPath(source.path) === "video").map(source => ({ ...source, requestedPath: source.path }));
    }
    if (!sources.length) return {};
    const grant = JSON.stringify(conversation.workspace);
    const assertCurrent = () => {
      assertOwner();
      const current = this.store.getConversation(conversationId);
      if (!current.workspace?.platformUpload || JSON.stringify(current.workspace) !== grant || current.projectId !== project.id
        || JSON.stringify(current.generationTarget) !== target || (current.targetRevision ?? 0) !== targetRevision
        || this.videoProjectScope(this.core.getProject(project.id), this.videoModelName(conversationId, this.core.getProject(project.id))) !== projectScope) {
        throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频上传权限或生成目标已变化，自动送审已暂停");
      }
      for (const source of sources) {
        const actual = this.workspace.generationSource(conversationId, source.requestedPath);
        if (actual.path !== source.path || actual.stamp !== source.stamp) throw new AppError("VIDEO_AUTHORIZATION_SOURCE_CHANGED", "视频在授权前发生变化，请重新加入生成参考");
      }
    };
    assertCurrent();
    return this.videoReferences(conversationId, sources.map(source => source.requestedPath), true, assertCurrent);
  }
  readonly workbench: AiGenerationWorkbenchService;
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService, private readonly core: XinyingService, assertIdle?: () => void) {
    this.workbench = new AiGenerationWorkbenchService(store, core, id => this.workbenchVersion(core.getProject(id)), assertIdle);
  }
  private project(conversationId: string): Project {
    const conversation = pinnedGenerationConversation(this.store, this.core, conversationId);
    if (!conversation.projectId) throw new Error("此 AI 对话尚未关联本地项目，请在生成目标中选择项目");
    const project = this.core.getProject(conversation.projectId);
    const shared = this.core.currentGenerationProject();
    if (shared && !sameGenerationTarget(conversation.generationTarget ?? null, projectGenerationTarget(shared))) throw new Error("当前项目已切换，正在同步 AI 导演目标；原方案保留，请等待同步后再继续");
    if (!sameGenerationTarget(conversation.generationTarget ?? null, projectGenerationTarget(project))) throw new Error("工作台的项目或心影会话已变化；此 AI 对话仍保留原目标，请在生成目标中明确选择会话后重新保存方案，不会自动改绑");
    return project;
  }
  private target(project: Project): AiGenerationTarget {
    return projectGenerationTarget(project);
  }
  workbenchVersion(project: Project): string {
    return createHash("sha256").update(JSON.stringify({ draft: projectDraft(project), references: this.core.listReferences(project.id).map(({ videoAuthorization: _status, ...ref }) => ref),
      ...(project.generationExecution ? { generationExecution: project.generationExecution } : {}) })).digest("hex");
  }
  assertWorkbenchContext(conversationId: string, version: string): void {
    if (this.workbenchVersion(this.project(conversationId)) !== version) throw new Error("工作台草稿或素材已变化，请重新get_generation_context核对后再保存；未覆盖现有方案");
  }
  assertCurrent(conversationId: string, revision: number, workbenchVersion?: string): AiGenerationPlan {
    const plan = this.store.generationPlan(conversationId);
    if (!plan || plan.revision !== revision) throw new Error("生成方案已更新，请重新查看后确认");
    const conversation = this.store.getConversation(conversationId);
    if (conversation.generationModels) {
      assertAiGenerationModel(conversation.generationModels, plan.manifest.settings?.mode ?? plan.project.mode, plan.manifest.settings?.modelName ?? plan.project.modelName);
      if (plan.generationModelsRevision !== conversation.generationModelsRevision) throw Error("聊天栏的模型选择已变化，请保留提示词和素材，重新保存方案后确认；未上传或生成");
    }
    if (plan.referenceReview) throw new Error("素材顺序或来源已变化，请先在生成方案中核对并确认提示词引用；未填入、上传或生成");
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
  /** Repeating explicitly reuses this saved proposal, not the current workbench
   * contents (the previous executor may have filled it). Capture its version
   * now and reject subsequent edits during native consent. No write until approved. */
  snapshotForRepeat(conversationId: string, revision: number): AiGenerationPlan {
    const project = this.project(conversationId), workbenchVersion = this.workbenchVersion(project);
    const plan = this.assertCurrent(conversationId, revision, workbenchVersion);
    return { ...plan, revision: revision + 1, project, workbenchVersion, appliedAt: null, updatedAt: new Date().toISOString() };
  }
  context(conversationId: string, cloud = false): AiGenerationContext {
    const project = this.project(conversationId); const target = this.target(project); const plan = this.store.generationPlan(conversationId);
    if (cloud && plan) for (const source of plan.sources) this.workspace.generationSource(conversationId, source.path, true);
    const conversation = this.store.getConversation(conversationId);
    return { target, project, plan, planRevision: plan?.revision ?? 0,
      ...(conversation.generationModels ? { generationModels: conversation.generationModels, generationModelsRevision: conversation.generationModelsRevision } : {}), notes: [
      "保存本地可编辑方案不会提交图片或视频生成任务；已有素材上传权限时，所选视频参考会提前在后台上传并申请独立审核。排队或上传不等于审核通过，结果以实际回执为准。",
      "用户明确要求生成时，用request_generation传已保存revision直接提交，可能计费，不等待额外弹窗确认；模型不能更换已选目标或提供批准标记。统一执行到heart-generating结束，不轮询成片或下载。",
      "Pro管理AI创作对话与生成记录，官方MCP负责生成；不要求任务出现在官网同一对话。AI对话编号不是心影sessionId；目标只使用此对话已绑定的本地项目及官方执行上下文。",
      "target.name只是本地草稿名，不是官网项目名；官网目标以remoteProjectId和sessionId为准，不能按名称推测、更换或新建项目会话。",
      "保留完整提示词和materials数组顺序；Seedance视频中的参考图片启用官网自动人像审核，含人物视频保留独立授权。",
      "图片生成使用mode=image-generation及已适配图片模型；图片模型直接接受图片参考并执行自身内容审核，不需提前注册Seedance视频角色库，也不要求视频autoPortraitAudit字段。只用图片参考，明确选择图片分辨率。count为独立任务数，单条按模型默认出图，支持张数参数时固定一张；视频时长/声音/格式不传图片任务。官方实际拒绝时停止，不换通道或绕过审核。",
      "从视频切换到图片时，不复制旧视频的draftMode和smartBalance；省略这两个字段会由Pro自动隔离继承值，保存回执中为false。图片显式传true会被明确拒绝，不能降低图片分辨率或要求用户每次手工补字段来掩盖问题。",
      "图片背景使用settings.imageBackground：default保留模型默认、transparent要求真实透明通道、opaque要求不透明。以当前模型菜单声明为准；提交会重查官方契约，不能仅在提示词里要求透明或静默改回默认。图片输出格式使用独立settings.imageOutputFormat（default/png/gif），不得写入视频videoFormat。GPT Image 2.6 Flare/Sunburst支持PNG和GIF，透明背景仅支持PNG；不支持或组合冲突时停止，不自动换格式。",
      ...(!target.sessionId ? ["尚未选择已有心影会话；填入工作台前必须先选择，不会自动新建。"] : []),
    ] };
  }
  /** Human-only reader: resolve a saved entry or workspace-constrained draft.
   * No model, cloud-analysis grant, upload, authorization or job operation. */
  async previewMaterial(conversationId: string, raw: AiGenerationMaterialPreviewInput, signal?: AbortSignal, assertOwner: () => void = () => undefined): Promise<AiGenerationMaterialPreview> {
    const input = aiGenerationMaterialPreviewSchema.parse(raw);
    const plan = this.store.generationPlan(conversationId);
    if (!plan || plan.revision !== input.revision) throw Error("生成方案已更新，请查看当前版本后再预览素材");
    const material = input.draft ? { kind: "file" as const, path: input.draft.path } : plan.manifest.materials[input.materialIndex];
    if (!material || material.kind !== "file") throw Error("请选择已保存的本地素材；平台人像引用不会自动下载");
    // A saved source retains its pinned identity even in an unsaved reorder.
    // New picks are local draft reads under the existing workspace grant, not
    // additions to the saved plan or permission to upload/generate anything.
    const draftSource = input.draft ? this.workspace.generationSource(conversationId, material.path) : undefined;
    const source = plan.sources.find(item => item.path === (draftSource?.path ?? material.path)) ?? draftSource;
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
      const label = input.draft?.label ?? plan.materialLabels[input.materialIndex];
      if (input.draft && !label.startsWith(kind === "image" ? "@图" : kind === "video" ? "@视频" : "@音频")) throw Error("素材类型与预览编号不一致");
      const content = kind === "video" ? { image: await this.workspace.videoEndpoint(conversationId, source.path, "first", false, active) }
        : kind === "audio" ? input.thumbnail ? {} : { media: await this.workspace.inspectMedia(conversationId, source.path, false, active) }
        : { image: await this.workspace.viewImage(conversationId, source.path, false, active) };
      if (input.thumbnail && content.image) {
        const resized = await sharp(Buffer.from(content.image.data, "base64"), { limitInputPixels: 4_000_000 }).resize({ width: 240, height: 240, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer({ resolveWithObject: true });
        content.image = { ...content.image, data: resized.data.toString("base64"), width: resized.info.width, height: resized.info.height };
      }
      check(active);
      const sourceVersion = this.workspace.fileInfo(conversationId, source.path).version;
      return { planId: plan.id, revision: plan.revision, materialIndex: input.materialIndex, label, path: source.path, sourceVersion, kind, ...(input.draft ? { draft: true as const } : {}), ...content };
    }, signal);
  }
  /** Prompt-only/partial saves edit this proposal, not an unrelated workbench.
   * Saved settings are reusable only inside the same human-selected target
   * revision. Only an explicit new-model selection adapts incompatible fields;
   * same-model edits and historical snapshots keep their exact values. */
  private effectiveSaveSettings(project: Project, existing: AiGenerationPlan | null, explicit: AiGenerationPlan["manifest"]["settings"],
    expectedRevision: number, targetRevision: number, materials: DirectorManifest["materials"]): NonNullable<AiGenerationPlan["manifest"]["settings"]> {
    z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).parse(expectedRevision);
    if ((existing?.revision ?? 0) !== expectedRevision) throw new Error("生成方案已被修改，请重新加载后再保存，未覆盖新版本");
    const base = projectDraft(project);
    const { name: _name, description: _description, platformUrl: _url, platformWorkspaceId: _space, platformProjectId: _remote,
      portraitIds: _portraits, materialOrder: _order, historySource: _history, prompt: _prompt, ...workbenchSettings } = base;
    const saved = existing && sameGenerationTarget(existing.target, this.target(project)) && (existing.targetRevision ?? 0) === targetRevision
      ? existing.manifest.settings : undefined;
    const defined = (value: object | undefined) => Object.fromEntries(Object.entries(value ?? {}).filter(([, item]) => item !== undefined));
    const inherited = { ...workbenchSettings, ...defined(saved) };
    if (saved?.modelName) {
      // Legacy plans may predate one of these controls. An absent control on
      // that plan's model is not permission to inherit another model's flag.
      for (const [field, fallback] of Object.entries(modelGenerationControlDefaults(saved.modelName))) {
        if (saved[field as keyof typeof saved] === undefined) Object.assign(inherited, { [field]: fallback });
      }
    }
    let requested = { ...inherited, ...defined(explicit) };
    if (explicit?.modelName && explicit.modelName !== inherited.modelName) {
      const adapted = adaptGenerationModelSettings({ ...requested, modelName: inherited.modelName }, explicit.modelName,
        { materialKinds: this.materialKinds(project, materials), platformUrl: project.platformUrl });
      if (!adapted.supported) throw new AppError("MODEL_SWITCH_MATERIALS_UNSUPPORTED", adapted.blockers.join("；"));
      requested = adapted.settings;
    }
    const output = resolveGenerationOptionsForOutput(inherited, requested);
    if (!output.supported) throw new AppError("IMAGE_VIDEO_OPTION_UNSUPPORTED", output.reason, { field: output.field });
    return { ...requested, ...output.options };
  }
  private materialKinds(project: Project, materials: DirectorManifest["materials"]): Array<ReferenceMediaKind | "unknown"> {
    return materials.map(material => material.kind === "file" ? referenceMediaKindForPath(material.path) ?? "unknown"
      : this.core.listPlatformPortraits(project.platformWorkspaceId).find(item => item.id === material.portraitId)?.mediaKind ?? "unknown");
  }
  save(conversationId: string, value: unknown, expectedRevision: number, cloud = false): AiGenerationPlan {
    z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).parse(expectedRevision);
    const input = aiGenerationPlanInputSchema.parse(value);
    const project = this.project(conversationId); const target = this.target(project);
    const existing = this.store.generationPlan(conversationId);
    if ((existing?.revision ?? 0) !== expectedRevision) throw new Error("生成方案已被修改，请重新加载后再保存，未覆盖新版本");
    const conversation = this.store.getConversation(conversationId);
    if (conversation.generationModels) {
      const requestedModel = input.settings?.modelName ?? existing?.manifest.settings?.modelName ?? project.modelName;
      const requestedProfile = modelProfile(requestedModel);
      assertAiGenerationModel(conversation.generationModels, requestedProfile ? requestedProfile.outputKind === "image" ? "image-generation" : "text-to-video"
        : input.settings?.mode ?? existing?.manifest.settings?.mode ?? project.mode, requestedModel);
    }
    const settings = this.effectiveSaveSettings(project, existing, input.settings, expectedRevision, conversation.targetRevision ?? 0, input.materials);
    assertPromptlessProcessingTarget(input.prompt, settings, input.materials, project.platformUrl);
    if (conversation.generationModels) assertAiGenerationModel(conversation.generationModels, settings.mode ?? project.mode, settings.modelName ?? project.modelName);
    // Resolve all files through the conversation grant BEFORE core validation
    // can hash them. Cloud analysis and platform upload are separate grants.
    const sources: AiGenerationPlan["sources"] = [];
    const previousModel = existing?.manifest.settings?.modelName ?? project.modelName;
    const modelSwitched = settings.modelName !== previousModel;
    const selectedMaterials = modelSwitched ? adaptGenerationModelMaterialRoles(input.materials, settings.mode, this.materialKinds(project, input.materials)) : input.materials;
    const materials = selectedMaterials.map(material => {
      if (material.kind !== "file") return material;
      const source = this.workspace.generationSource(conversationId, material.path, cloud);
      sources.push(source); return { ...material, path: source.path,
        ...(referenceMediaKindForPath(source.path) === "video" && material.containsPerson !== false
          && !modelUsesNativeReferenceModeration(settings.modelName ?? project.modelName) ? { authorizeAsPortrait: true } : {}) };
    });
    const manifest = parseDirectorManifest({ version: 1, projectId: project.id, prompt: input.prompt, count: input.count, replaceMaterials: true,
      execution: { conversationScope: "pro-local", webCompatibility: "new-owned-session" },
      settings,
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
      workbenchVersion: this.workbenchVersion(project), targetRevision: this.store.getConversation(conversationId).targetRevision ?? 0,
      ...(conversation.generationModels ? { generationModelsRevision: conversation.generationModelsRevision } : {}), sources, materialLabels, authorizationCount: validation.authorizationCount,
      createdAt: existing?.createdAt ?? now, updatedAt: now, appliedAt: null };
    plan.referenceReview = pendingPlanReferenceReview(existing, manifest);
    if (modelSwitched) {
      const previous = { ...projectDraft(project), ...existing?.manifest.settings };
      plan.modelAdaptation = { fromModel: previousModel, toModel: settings.modelName!,
        changes: Object.entries(settings).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(previous[field as keyof typeof previous]))
          .map(([field, to]) => ({ field, from: previous[field as keyof typeof previous], to })) };
    }
    this.store.saveGenerationPlan(plan, expectedRevision);
    // Retain validated exact-byte checks now, not only at final generation.
    // Unknown remains unknown; an existing positive check cannot be downgraded.
    this.core.rememberDirectorMediaAnalyses(manifest);
    return plan;
  }
  async saveAsync(conversationId: string, value: unknown, expectedRevision: number, cloud = false, beforeSave: () => void = () => undefined): Promise<AiGenerationPlan> {
    const input = aiGenerationPlanInputSchema.parse(value);
    const conversation = this.store.getConversation(conversationId), project = this.project(conversationId);
    if (conversation.generationModels) {
      const requestedModel = input.settings?.modelName ?? this.store.generationPlan(conversationId)?.manifest.settings?.modelName ?? project.modelName;
      const requestedProfile = modelProfile(requestedModel);
      assertAiGenerationModel(conversation.generationModels, requestedProfile ? requestedProfile.outputKind === "image" ? "image-generation" : "text-to-video"
        : input.settings?.mode ?? this.store.generationPlan(conversationId)?.manifest.settings?.mode ?? project.mode, requestedModel);
    }
    const settings = this.effectiveSaveSettings(project, this.store.generationPlan(conversationId), input.settings, expectedRevision, conversation.targetRevision ?? 0, input.materials);
    assertPromptlessProcessingTarget(input.prompt, settings, input.materials, project.platformUrl);
    if (conversation.generationModels) assertAiGenerationModel(conversation.generationModels, settings.mode ?? project.mode, settings.modelName ?? project.modelName);
    const target = this.target(project);
    const guard = () => {
      beforeSave(); const current = this.store.getConversation(conversationId);
      if (current.generationModelsRevision !== conversation.generationModelsRevision) throw Error("准备期间模型选择已变化，未保存或生成，请重新读取方案");
      if ((current.targetRevision ?? 0) !== (conversation.targetRevision ?? 0) || !sameGenerationTarget(current.generationTarget ?? null, target)
        || !sameGenerationTarget(this.target(this.project(conversationId)), target)) throw Error("准备期间生成目标已变化，未沿用旧目标方案设置，请重新读取方案");
    };
    const sources = input.materials.flatMap(item => item.kind === "file" ? [this.workspace.generationSource(conversationId, item.path, cloud)] : []);
    const plan = await this.core.prepareMedia(sources.map(item => item.path), 0, () => { guard(); return this.save(conversationId, { ...input, settings }, expectedRevision, cloud); }, () => {
      guard();
      for (const source of sources) if (this.workspace.generationSource(conversationId, source.path, cloud).stamp !== source.stamp) throw new Error("准备期间素材或工作区权限已变化，未保存方案");
    });
    // A new saved generation proposal is reference use, not a directory read.
    // Keep saving independent of remote success; each card owns its status.
    await this.videoReferences(conversationId, plan.sources.map(source => source.path), true);
    return plan;
  }
  /** Human IPC only. The model's proposal tool cannot acknowledge this review. */
  confirmReferences(conversationId: string, revision: number): AiGenerationPlan {
    const current = this.store.generationPlan(conversationId);
    if (!current || current.revision !== revision) throw new Error("生成方案已变化，请重新查看后核对引用");
    this.project(conversationId);
    if (!current.referenceReview) return current;
    const { referenceReview: _review, ...rest } = current;
    const next = { ...rest, revision: revision + 1, updatedAt: new Date().toISOString() };
    this.store.saveGenerationPlan(next, revision); return next;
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
  async applyAsync(conversationId: string, revision: number, confirm: true): Promise<AiGenerationPlanApplication> {
    const plan = this.assertCurrent(conversationId, revision);
    const files = [...plan.sources.map(item => item.path), ...this.core.listReferences(plan.project.id).map(item => item.filePath)];
    return this.core.prepareMedia(files, 2, () => this.apply(conversationId, revision, confirm), () => { this.assertCurrent(conversationId, revision); });
  }
}
