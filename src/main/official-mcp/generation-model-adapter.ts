import type { GenerationModelCatalogEntry } from "../../shared/generation-model-catalog";
import type { Job, ProjectMode, ReferenceAsset } from "../../shared/contracts";
import { validDynamicModelProfile, type XinyingModelProfile } from "../../shared/model-profiles";
import { officialNativeReferenceVariant } from "../../shared/generation-reference-policy";
import { officialCreatePlanningContract } from "./documented-history";
import { officialImageConstraints } from "./image-constraints";
import { officialModelAdaptationFailure } from "./model-adaptation-contract";
import { officialDeclaredCategory, officialDeclaredFunction, officialDeclaredModes, officialEffectiveParameters } from "./model-declaration";
import { parseOfficialDurationOptions } from "./duration-options";
import { planOfficialJob, type OfficialContext } from "./plan";
import { preflightOfficialRequest } from "./request-contract";
import type { JsonObject } from "./transport";
import { verifiedOfficialOptionProperty } from "./verified-generation-options";
import { officialLayerProcessingContract } from "./processing-options";

const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] | null => Array.isArray(value) && value.length > 0 && value.length <= 128
  && value.every(item => typeof item === "string" && item.length > 0 && item.length <= 256) ? [...new Set(value)] : null;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 256;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** Read-only exact-model projection. The real mapper and complete CREATE
 * schema are exercised for each exposed mode and scalar option; no upload or
 * generation is performed. Descriptive catalog metadata is not a new API. */
export function inspectGenerationModelCatalog(models: JsonObject[], document: JsonObject): GenerationModelCatalogEntry[] {
  const groups = new Map<string, JsonObject[]>();
  for (const model of models.slice(0, 1000)) {
    if (typeof model?.model_name !== "string" || !model.model_name.trim() || model.model_name.length > 256) continue;
    const group = groups.get(model.model_name) ?? []; group.push(model); groups.set(model.model_name, group);
  }
  const properties = officialCreatePlanningContract(document)?.properties;
  return [...groups].map(([name, variants]): GenerationModelCatalogEntry => {
    const unique = [...new Map(variants.map(model => [JSON.stringify(model), model])).values()];
    const modes = [...new Set(unique.flatMap(officialDeclaredModes))];
    const image = modes.length > 0 && modes.every(mode => mode === "image-generation");
    const kind = modes.length ? image ? "image" : "video" : "unknown";
    const base: GenerationModelCatalogEntry = { name, outputKind: kind, modes, status: "discovered", verifiedGeneration: false };
    const decline = (reason: string): GenerationModelCatalogEntry => ({ ...base, status: "needs-adaptation", reason });
    if (!properties) return decline("官方 CREATE 契约无法完整映射，等待适配；未生成实测");
    if (unique.length === 1 && (!record(unique[0].agent_schema) || !record(unique[0].agent_schema.params))) {
      return { ...base, reason: "已发现模型，完整调用声明尚未取得；未生成实测" };
    }
    if (!modes.length) return decline("该型号的输出类型或专用处理流程尚未接入，未冒充普通生图/生视频");
    if (unique.length !== 1) return decline("同名模型存在多个调用变体，需按模式明确适配，未任取其一");
    const model = unique[0], fn = officialDeclaredFunction(model);
    if (typeof model.model_variant !== "string" || !record(model.agent_schema) || !record(model.agent_schema.params)) {
      return { ...base, reason: "已发现模型，完整调用声明尚未取得；未生成实测" };
    }
    const failure = officialModelAdaptationFailure(model, true);
    if (failure) return decline(failure);
    if (!fn || !record(fn.inputConfig) || !record(fn.outputConfig)) return decline("模型输入或输出契约未唯一确认");
    const nativeAuditSupported = fn.outputConfig.auto_portrait_audit?.supported === true
      && Boolean(verifiedOfficialOptionProperty(properties, model, "auto_portrait_audit", fn.outputConfig.auto_portrait_audit));
    if (image && fn.outputConfig.auto_portrait_audit?.supported === true && !properties.auto_portrait_audit) {
      return decline("图片模型声明了人像审核，但当前请求契约不能明确传递，未关闭审核换取兼容");
    }
    const params = model.agent_schema.params, slots = model.agent_schema.input_slots;
    const documentSlot = slots.find((slot: JsonObject) => slot.slot === "document");
    const limitations: string[] = [];
    const layer = officialLayerProcessingContract(model);
    if (layer.declared && !("failure" in layer)) limitations.push(`图层拆分专用参数当前使用已确认的官方默认值：max_output_images=${layer.maxOutputImages.default}、layer_text_recognition=${layer.textRecognitionDefault}；当前界面未提供这两个专用控件`);
    if (model.model_variant === "happywan-prime:reference2video") limitations.push("视频编辑或延长需在提示词明确操作，并选择自适应比例与官方时长值 -1；未生成实测编辑或延长效果");
    if (documentSlot?.required || documentSlot?.min_count > 0) return decline("该型号要求文档参考，当前素材上传流程尚未接入文档，未冒充图片上传");
    if (documentSlot) limitations.push("文档参考尚未接入；当前仅使用已适配的图片、视频、音频槽位");
    if (slots.some((slot: JsonObject) => !["prompt", "image", "video", "audio", "firstFrame", "tailFrame", "document"].includes(slot.slot))) {
      return decline("模型包含尚未接入的素材槽位（如文档参考），未将其当作图片或静默丢弃");
    }
    if (!image && slots.some((slot: JsonObject) => ["image", "video", "firstFrame", "tailFrame"].includes(slot.slot) && slot.max_count > 0)
      && !nativeAuditSupported) {
      limitations.push(officialNativeReferenceVariant(model.model_variant)
        ? "人像等参考素材由该型号的官方服务端审核；不套用 Seedance 专用自动图片审核参数或角色库编号，官方审核拒绝时仍停止并说明"
        : "该型号的人像专用流程及角色库人像编号授权范围仍须按官方要求核实，未套用其他型号编号或把未审核人物当作无人素材");
    }
    if (new Set(slots.map((slot: JsonObject) => slot.slot)).size !== slots.length) return decline("素材槽位重复，未推断素材上限");
    if (slots.some((slot: JsonObject) => ["image", "firstFrame", "tailFrame"].includes(slot.slot)
      && fn.inputConfig[slot.slot + "Validation"]?.formats?.includes("gif"))) {
      limitations.push("本地图片参考目前支持 PNG/JPG/JPEG/WebP，GIF 参考尚未开放");
    }
    const tail = slots.find((slot: JsonObject) => slot.slot === "tailFrame");
    if (tail && !tail.required && !tail.requires && fn.inputConfig.tailFrameValidation?.is_required_first_frame !== true) {
      limitations.push("当前首尾帧编辑器按首帧或首尾帧提交，尚未提供仅尾帧入口");
    }
    const counts = { image: 0, video: 0, audio: 0 };
    let localReferenceIssue: string | undefined;
    for (const slot of slots) {
      if (slot.slot === "prompt" || slot.slot === "document") continue;
      if (!count(slot.max_count)) return decline("模型未完整声明素材数量上限");
      const media = slot.slot === "firstFrame" || slot.slot === "tailFrame" ? "image" : slot.slot as keyof typeof counts;
      counts[media] += slot.max_count;
      const rule = fn.inputConfig[slot.slot + "Validation"];
      if (slot.max_count && (!record(rule) || !(rule.maxSize === null || positive(rule.maxSize)) || !strings(rule.formats))) {
        if (slot.required) return decline("必填素材的本地上传约束不完整，未猜测限制");
        localReferenceIssue = "本地参考素材上传限制未完整声明；可使用纯提示词，或经官方核实的云端素材";
      }
      if (record(rule) && (rule.minSize != null && rule.minSize !== 0
        || rule.maxCount != null && rule.maxCount !== slot.max_count
        || rule.is_required != null && rule.is_required !== Boolean(slot.required))) {
        return decline("模型素材的双重约束不一致或尚不能完整执行");
      }
    }
    const ratios = params.aspect === undefined || params.aspect.supported === false ? [] : strings(params.aspect.options)?.map(value => value === "adaptive" ? "自适应" : value);
    const sizes = params.resolution === undefined || params.resolution.supported === false ? [] : strings(params.resolution.options);
    if (!ratios || !sizes) return decline("模型比例或分辨率声明不完整");
    const withImage = officialEffectiveParameters(model, true);
    const frameRatios = params.aspect && params.aspect.supported !== false && withImage.aspect?.options !== params.aspect.options
      ? strings(withImage.aspect?.options)?.map(value => value === "adaptive" ? "自适应" : value) : undefined;
    if (params.aspect && params.aspect.supported !== false && withImage.aspect?.options !== params.aspect.options && !frameRatios) return decline("首帧比例联动规则不能完整表达");
    const duration = image || params.duration === undefined ? null : parseOfficialDurationOptions(params.duration);
    if (duration?.failure || duration?.unmapped.length) return decline(duration?.failure ?? "模型包含无法准确表达的时长选项");
    // The shared duration menu currently has no first-frame-specific override.
    // Equal enums are harmless duplicated declarations; differing enums must
    // not be advertised as the text-only range in a first-frame editor.
    if (!image && modes.some(mode => mode === "image-to-video" || mode === "first-last-frame")
      && params.duration !== undefined && JSON.stringify(withImage.duration?.options) !== JSON.stringify(params.duration.options)) {
      return decline("首帧与纯文字的时长选项不同，当前界面尚不能准确表达联动；原参数保留，未冒充兼容");
    }
    const fixed = duration?.fixed.map(item => item.seconds) ?? [];
    const special = duration?.special.map(item => item.value) ?? [];
    if (!image && params.duration !== undefined && !fixed.length && !special.length && !duration?.adaptive) return decline("模型未声明可用时长");
    const imageFormats = image && params.output_format?.supported === true ? strings(params.output_format.options) : undefined;
    if (image && params.output_format?.supported === true && (!imageFormats || imageFormats.some(format => !["png", "gif"].includes(format))
      || !imageFormats.includes(params.output_format.default) || !properties.output_format)) return decline("图片输出格式或请求入口尚未完整映射");
    const formatChoice = !image && params.output_format?.supported === true
      && Boolean(verifiedOfficialOptionProperty(properties, model, "output_format", params.output_format));
    const formats = formatChoice ? strings(params.output_format.options)
      : [params.output_format?.default === "mov" ? "mov" : "mp4"];
    if (!image && params.output_format?.supported === true && !formatChoice) limitations.push("当前通道只能使用模型默认输出格式，不能指定 MOV 等其他容器");
    if (!image && (!formats || formats.some(format => !["mp4", "mov"].includes(format)))) return decline("模型输出格式尚未映射");
    const videoRule = fn.inputConfig.videoValidation, audioRule = fn.inputConfig.audioValidation;
    const videoSeconds = videoRule?.limitTotalDuration ?? videoRule?.maxDuration ?? 0;
    const audioSeconds = audioRule?.maxTotalDuration ?? audioRule?.maxDuration ?? 0;
    if (counts.video && !positive(videoSeconds) || counts.audio && !positive(audioSeconds)) return decline("参考音视频时长限制尚未完整声明");
    // The planner can emit is_draft only through the agent parameter. An
    // output-only true hint is not permission to advertise that request path.
    const parameterDraftSupport = typeof params.is_draft?.supported === "boolean" ? params.is_draft.supported : undefined;
    const outputDraftSupport = typeof fn.outputConfig.is_draft?.supported === "boolean" ? fn.outputConfig.is_draft.supported : undefined;
    const draftModeSupported = parameterDraftSupport === true ? outputDraftSupport !== false
      : parameterDraftSupport === false || outputDraftSupport !== undefined ? false : undefined;
    const declaredDraftDefaults = [...new Set([params.is_draft?.default, fn.outputConfig.is_draft?.default].filter(value => typeof value === "boolean"))];
    const draftModeDefault = draftModeSupported !== undefined && declaredDraftDefaults.length === 1
      && (declaredDraftDefaults[0] === false || draftModeSupported) ? declaredDraftDefaults[0] as boolean : undefined;
    const profile: XinyingModelProfile = {
      name, outputKind: image ? "image" : "video", shortName: name, description: "官方 MCP 当前声明 · 只读兼容检查，未实测生成",
      modes, aspectRatios: ratios, resolutions: sizes, minDuration: fixed.length ? Math.min(...fixed) : 1,
      maxDuration: fixed.length ? Math.max(...fixed) : 30,
      ...(!image && params.duration !== undefined ? { durations: [...new Set(fixed)].sort((a, b) => a - b),
        ...(special.length ? { specialDurations: special } : {}), adaptiveDuration: Boolean(duration?.adaptive) } : {}),
      audioSupported: !image && params.generateAudio?.supported === true,
      networkSearchSupported: false, videoFormats: image ? ["mp4"] : formats as Array<"mp4" | "mov">,
      ...(imageFormats ? { imageOutputFormats: imageFormats, defaultImageOutputFormat: params.output_format.default } : {}),
      materialLimits: { maxTotal: Math.min(50, counts.image + counts.video + counts.audio), ...counts,
        maxVideoDurationSeconds: counts.video ? videoSeconds : 0, maxAudioDurationSeconds: counts.audio ? audioSeconds : 0 },
      officialModelVariant: model.model_variant, officialTaskType: fn.inner_task_type, catalogCategory: officialDeclaredCategory(model),
      ...(model.__catalog ? { officialApiCode: "generation_submit" as const } : {}),
      promptRequired: slots.find((slot: JsonObject) => slot.slot === "prompt")?.required === true,
      parameterSupport: { aspect: params.aspect !== undefined && params.aspect.supported !== false, resolution: params.resolution !== undefined && params.resolution.supported !== false,
        duration: !image && params.duration !== undefined, videoFormat: formatChoice },
      autoPortraitAuditSupported: nativeAuditSupported,
      ...(draftModeSupported !== undefined ? { draftModeSupported } : {}),
      ...(frameRatios ? { imageAspectRatios: frameRatios } : {}), ...(localReferenceIssue ? { localReferenceIssue } : {}),
    };
    // Defaults are evidence, not fallback selections. In particular a base
    // aspect default outside image_options is NOT the first-frame default.
    const declaredStringDefault = (spec: unknown): string | undefined => record(spec) && spec.supported !== false
      && typeof spec.default === "string" && Array.isArray(spec.options) && spec.options.some(value => value === spec.default) ? spec.default : undefined;
    const aspectDefault = declaredStringDefault(params.aspect);
    const imageAspectDefault = !image && modes.some(mode => mode === "image-to-video" || mode === "first-last-frame")
      ? declaredStringDefault(withImage.aspect) : undefined;
    const resolutionDefault = declaredStringDefault(params.resolution);
    const durationDefault = !image && duration && record(params.duration) && Object.hasOwn(params.duration, "default")
      ? duration.fixed.find(option => Object.is(option.canonical, params.duration.default))?.seconds
        ?? duration.special.find(option => Object.is(option.canonical, params.duration.default))?.value
        ?? (duration.adaptive !== undefined && Object.is(duration.adaptive, params.duration.default) ? 0 : undefined) : undefined;
    const formatDefault = !image && record(params.output_format) && (params.output_format.default === "mp4" || params.output_format.default === "mov")
      && (params.output_format.options === undefined || Array.isArray(params.output_format.options) && params.output_format.options.some(value => value === params.output_format.default))
      && profile.videoFormats.includes(params.output_format.default) ? params.output_format.default : undefined;
    const generationDefaults: NonNullable<XinyingModelProfile["generationDefaults"]> = {
      ...(aspectDefault !== undefined ? { aspectRatio: aspectDefault === "adaptive" ? "自适应" : aspectDefault } : {}),
      ...(imageAspectDefault !== undefined ? { imageAspectRatio: imageAspectDefault === "adaptive" ? "自适应" : imageAspectDefault } : {}),
      ...(resolutionDefault !== undefined ? { resolution: resolutionDefault } : {}),
      ...(durationDefault !== undefined ? { duration: durationDefault } : {}),
      ...(formatDefault !== undefined ? { videoFormat: formatDefault } : {}),
      ...(draftModeDefault !== undefined ? { draftMode: draftModeDefault } : {}),
    };
    if (Object.keys(generationDefaults).length) profile.generationDefaults = generationDefaults;
    if (counts.image + counts.video + counts.audio > 50) limitations.push("当前每条任务合计最多 50 项参考素材，各类型仍遵守官方上限");
    if (image) {
      try {
        const limits = officialImageConstraints(model);
        if (limits) { profile.imageConstraints = limits; profile.imageBackgrounds = limits.backgrounds.filter(value => value === "auto" || value === "opaque" || value === "transparent") as Array<"auto" | "opaque" | "transparent">; }
      } catch { return decline("图片尺寸契约损坏或有歧义"); }
    }
    if (!validDynamicModelProfile(profile)) return decline("模型参数尚不能形成完整的本地配置");
    const context: OfficialContext = { context_ref: "catalog-read-only", project_id: "catalog-project", avp_session_id: "catalog-session", mode: "capability" };
    const referencesFor = (mode: ProjectMode, forceSlots: readonly string[] = []): ReferenceAsset[] => {
      const refs: ReferenceAsset[] = [];
      // V7 explicitly requires at least one image or video. Its individual
      // slots are optional alternatives, not permission for text/audio-only.
      // Keep every positive catalog probe within that documented combination.
      const requiredSlots = model.model_variant === "pixverseV7:reference2video" && mode === "reference-to-video"
        && !forceSlots.some(slot => slot === "image" || slot === "video") ? [...forceSlots, "image"] : forceSlots;
      for (const slot of slots) {
        if (slot.slot === "prompt" || slot.slot === "document") continue;
        let required = slot.required === true ? Math.max(1, slot.min_count ?? 0) : slot.min_count ?? 0;
        if (requiredSlots.includes(slot.slot)) required = Math.max(1, required);
        if (mode === "image-to-video" && slot.slot === "firstFrame" || mode === "first-last-frame" && ["firstFrame", "tailFrame"].includes(slot.slot)) required = Math.max(1, required);
        if (!count(required) || required > slot.max_count) throw Error("素材必填数量无效");
        for (let i = 0; i < required; i++) {
          const media = ["firstFrame", "tailFrame"].includes(slot.slot) ? "image" : slot.slot;
          const extension = fn.inputConfig[slot.slot + "Validation"]?.formats?.[0] ?? (media === "image" ? "png" : media === "audio" ? "mp3" : "mp4");
          const id = slot.slot + "-" + i;
          refs.push({ id, projectId: "catalog-local", sourceSharedMediaId: null, name: id + "." + extension,
            filePath: "/not-read/" + id, mimeType: media + "/" + extension, fileSize: 1, position: refs.length,
            role: slot.slot === "firstFrame" ? "first-frame" : slot.slot === "tailFrame" ? "last-frame" : "scene", sha256: id, createdAt: "" });
        }
      }
      return refs;
    };
    const probe = (mode: ProjectMode, patch: JsonObject = {}, forceSlots: readonly string[] = []): string | null => {
      let references: ReferenceAsset[];
      try { references = referencesFor(mode, forceSlots); } catch { return "模型必填素材数量不明确"; }
      const effective = officialEffectiveParameters(model, ["image-to-video", "first-last-frame"].includes(mode));
      const task = { id: "catalog-projection", kind: "generation", promptSnapshot: fn.inner_task_type === "image_upscale" ? "" : "只读参数契约校验", references,
        parameters: { modelName: name, mode, platformUrl: "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session",
          aspectRatio: effective.aspect?.options?.[0] ?? "16:9", resolution: sizes[0] ?? "720p",
          duration: fixed[0] ?? special[0] ?? (duration?.adaptive ? 0 : 5), videoFormat: image ? "mp4" : formats![0],
          ...(imageFormats ? { imageOutputFormat: "default" } : {}),
          audioEnabled: !image && params.generateAudio?.default === true, networkEnabled: false,
          autoPortraitAudit: profile.autoPortraitAuditSupported === true, draftMode: false,
          promptOptimizer: fn.outputConfig.prompt_optimizer?.default === true,
          smartBalance: fn.outputConfig.enhance_video_hd?.default === true, inspiration: {},
          materialOrder: references.map(ref => "reference:" + ref.id), ...patch } } as unknown as Job;
      const result = planOfficialJob(task, context, [model], properties, new Set(references.map(ref => ref.sha256)));
      return result.supported ? preflightOfficialRequest(document.request_schema, result.body, result.materials) : result.reason;
    };
    const optionalReferenceSets = (mode: ProjectMode): string[][] => {
      const eligible = mode === "image-generation" ? ["image"] : mode === "reference-to-video" ? ["image", "video", "audio"]
        : mode === "image-to-video" ? ["firstFrame"] : mode === "first-last-frame" ? ["firstFrame", "tailFrame"] : [];
      const names = slots.filter((slot: JsonObject) => eligible.includes(slot.slot) && slot.max_count > 0
        && !slot.required && !(slot.min_count > 0)).filter((slot: JsonObject) => {
        const rule = fn.inputConfig[slot.slot + "Validation"];
        // An already disclosed incomplete local-upload contract must not
        // remove the safe prompt-only route. Never pretend that path passed.
        return record(rule) && (rule.maxSize === null || positive(rule.maxSize)) && strings(rule.formats);
      }).map((slot: JsonObject) => slot.slot as string);
      return names.length > 1 ? [...names.map((slot: string) => [slot]), names] : names.map((slot: string) => [slot]);
    };
    const probeAllReferences = (mode: ProjectMode, patch: JsonObject = {}): string | null => {
      for (const selected of [[], ...optionalReferenceSets(mode)]) {
        const issue = probe(mode, patch, selected); if (issue) return issue;
      }
      return null;
    };
    for (const mode of modes) {
      const issue = probeAllReferences(mode); if (issue) return decline(issue);
      const effective = officialEffectiveParameters(model, ["image-to-video", "first-last-frame"].includes(mode));
      const effectiveDurations = image || effective.duration === undefined ? null : parseOfficialDurationOptions(effective.duration);
      if (effectiveDurations?.failure || effectiveDurations?.unmapped.length) return decline("首帧时长联动规则尚未适配");
      const scalars: Record<string, unknown[]> = {
        ...(effective.aspect && effective.aspect.supported !== false ? { aspectRatio: effective.aspect.options } : {}),
        ...(params.resolution && params.resolution.supported !== false ? { resolution: sizes } : {}),
        ...(!image && effective.duration !== undefined ? { duration: [...effectiveDurations!.fixed.map(item => item.seconds), ...effectiveDurations!.special.map(item => item.value), ...(effectiveDurations!.adaptive ? [0] : [])] } : {}),
        ...(!image && formatChoice ? { videoFormat: formats! } : {}),
        ...(imageFormats ? { imageOutputFormat: imageFormats } : {}),
        ...(image && profile.imageBackgrounds?.length ? { imageBackground: profile.imageBackgrounds } : {}),
      };
      for (const [field, values] of Object.entries(scalars)) for (const value of values) {
        const problem = probeAllReferences(mode, { [field]: value }); if (problem) return decline(problem);
      }
    }
    const booleanDefault = (spec: JsonObject | undefined): boolean | undefined => typeof spec?.default === "boolean" ? spec.default
      : typeof spec?.value === "boolean" ? spec.value : spec?.supported === false ? false : undefined;
    const defaults = {
      smartBalance: booleanDefault(fn.outputConfig.enhance_video_hd),
      promptOptimizer: booleanDefault(fn.outputConfig.prompt_optimizer),
      audioEnabled: booleanDefault(params.generateAudio),
      autoPortraitAudit: booleanDefault(fn.outputConfig.auto_portrait_audit),
    };
    profile.controlDefaults = {};
    profile.controlSupport = {};
    const controlLabels = { smartBalance: "智能均衡", promptOptimizer: "提示词优化", audioEnabled: "生成声音", autoPortraitAudit: "自动图片审核" };
    for (const field of Object.keys(defaults) as Array<keyof typeof defaults>) {
      const value = defaults[field];
      if (typeof value !== "boolean") continue;
      profile.controlDefaults[field] = value;
      const canChange = modes.every(mode => probeAllReferences(mode, { [field]: true }) === null && probeAllReferences(mode, { [field]: false }) === null);
      profile.controlSupport[field] = canChange;
      if (!canChange) limitations.push(controlLabels[field] + "仅能使用已确认的官方默认值：" + (value ? "开" : "关"));
    }
    profile.networkSearchSupported = modes.every(mode => probeAllReferences(mode, { networkEnabled: true }) === null && probeAllReferences(mode, { networkEnabled: false }) === null);
    if (!validDynamicModelProfile(profile)) return decline("模型控制选项尚不能形成完整配置");
    return { ...base, status: "compatible", profile, reason: "现有生成链路与官方声明通过只读检查；提交时仍校验素材与审核，未生成实测"
      + (limitations.length ? "；" + limitations.join("；") : "")
      + (localReferenceIssue ? "；" + localReferenceIssue : "") };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
