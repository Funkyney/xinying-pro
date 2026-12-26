import { useCallback, useEffect, useId, useRef, useState } from "react";
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, horizontalListSortingStrategy } from "@dnd-kit/sortable";
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, Clapperboard, FolderPlus, Plus, RefreshCw, Save, X } from "lucide-react";
import type { AiGenerationPlan, AiGenerationPlanApplication, AiGenerationPlanInput, AiGenerationSubmission, AiWorkbenchRestoration } from "../shared/ai-contracts";
import type { DirectorMaterialInput } from "../shared/contracts";
import { assignMediaLabels } from "../shared/media";
import { planMaterialKind, planMaterialOrderChanged, planReferenceBaseline, previewPlanReferenceSync } from "../shared/ai-plan-references";
import { usesDirectImageReferences } from "../shared/generation-options";
import { selectedAiGenerationModel, type AiGenerationModels } from "../shared/ai-generation-models";
import { canRepeatAiGenerationSubmission } from "../shared/ai-generation-repeat";
import { projectGenerationSettings, resolveProjectDraft } from "../shared/project-draft";
import { StudioParameters } from "./components/StudioParameters";
import { userFacingError } from "./interaction";
import { AiGenerationSubmissionStatus } from "./AiGenerationSubmissionStatus";
import { AiWorkbenchHistory } from "./AiWorkbenchHistory";
import { registerQuitDraft } from "./quit-drafts";
import { AiGenerationMaterialPreview, type AiPlanPreviewSelection } from "./AiGenerationMaterialPreview";
import { AiGenerationBindingIdentity } from "./AiGenerationBindingIdentity";
import { AiPlanSortableMaterial } from "./AiPlanSortableMaterial";
import { AiPlanMaterialThumbnail } from "./AiPlanMaterialThumbnail";
import { imageGenerationIssues } from "../shared/image-generation-constraints";
import { useImageCapabilities } from "./hooks/use-image-capabilities";
import { VideoAuthorizationStatus } from "./components/VideoAuthorizationStatus";
import type { VideoReferenceAuthorization } from "../shared/video-reference-authorization";
import { referenceMediaKindForPath } from "../shared/reference-formats";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "../shared/generation-model-switch";
import { generationModelAdaptationNote } from "./generation-model-adaptation-note";

export const aiPlanRecoveryKey = (id: string) => `xinying:ai-plan-draft:v1:${id}`;
export interface AiPlanTargetDraft {
  revision: number; input: AiGenerationPlanInput;
  accept(plan: AiGenerationPlan): void;
}
export function generationPlanInput(plan: AiGenerationPlan): AiGenerationPlanInput {
  const { prompt, count, materials, settings } = plan.manifest;
  return { prompt, count, materials, settings };
}
function recovery(plan: AiGenerationPlan): { input: AiGenerationPlanInput; revision: number } | null {
  try {
    const value = JSON.parse(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId)) ?? "null");
    if (value?.planId !== plan.id || !Number.isSafeInteger(value.revision) || typeof value.input?.prompt !== "string" || !Number.isInteger(value.input.count) || !Array.isArray(value.input.materials) || value.input.materials.length > 50) return null;
    if (value.input.materials.some((item: any) => item?.kind === "file" ? typeof item.path !== "string" : item?.kind !== "platform-portrait" || typeof item.portraitId !== "string")) return null;
    if (value.input.settings !== undefined && (!value.input.settings || typeof value.input.settings !== "object" || Array.isArray(value.input.settings))) return null;
    return { input: value.input, revision: value.revision };
  } catch { return null; }
}

export function AiGenerationPlanPanel({ plan, busy, onChanged, onApplied, onRestored, submission, onSubmitted, onSubmissionChanged, targetRevision, onMaterialPreview, registerForChat, modelSelectionLocked = false, generationModels, generationModelsRevision }: {
  plan: AiGenerationPlan; busy: boolean; onChanged(plan: AiGenerationPlan): void;
  onApplied?(result: AiGenerationPlanApplication): void | Promise<void>;
  onRestored?(result: AiWorkbenchRestoration): void | Promise<void>;
  submission?: AiGenerationSubmission | null;
  onSubmitted?(result: AiGenerationSubmission): void | Promise<void>;
  onSubmissionChanged?(result: AiGenerationSubmission): void;
  targetRevision?: number;
  modelSelectionLocked?: boolean;
  generationModels?: AiGenerationModels;
  generationModelsRevision?: number;
  onMaterialPreview?(input: AiPlanPreviewSelection): void;
  registerForChat?(conversationId: string, flush: () => Promise<void>, forTarget?: () => AiPlanTargetDraft): () => void;
}) {
  const [initial] = useState(() => recovery(plan));
  const [base, setBase] = useState(plan);
  const [revision, setRevision] = useState(initial?.revision ?? plan.revision);
  const [value, setValue] = useState<AiGenerationPlanInput>(initial?.input ?? generationPlanInput(plan));
  const materialScope = useId();
  const materialSequence = useRef(0);
  const newMaterialKeys = (length: number) => Array.from({ length }, () => `${materialScope}-material-${materialSequence.current++}`);
  const [materialKeys, setMaterialKeys] = useState(() => newMaterialKeys(value.materials.length));
  const [dragging, setDragging] = useState(false);
  const dragSession = useRef<{ binding: string; active: string } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [videoSnapshot, setVideoSnapshot] = useState<{ scope: string; states: Record<string, VideoReferenceAuthorization>; queryError: string } | null>(null);
  const videoPaths = value.materials.flatMap(material => material.kind === "file" && referenceMediaKindForPath(material.path) === "video" ? [material.path] : []);
  const videoKey = JSON.stringify(videoPaths);
  // An approval belongs to an exact conversation/project/model scope. A read
  // failure may retain known states only inside that same scope, never rebind it.
  const videoScope = JSON.stringify([plan.conversationId, plan.target, plan.targetRevision, targetRevision,
    generationModelsRevision, generationModels, value.settings?.modelName ?? plan.project.modelName]);
  const videoStates = videoSnapshot?.scope === videoScope ? videoSnapshot.states : {};
  const videoQueryError = videoSnapshot?.scope === videoScope ? videoSnapshot.queryError : "";
  const videoContext = useRef(videoScope); videoContext.current = videoScope;
  const videoRequest = useRef(0);
  useEffect(() => {
    if (!videoPaths.length || !window.xinying.ai.videoReferenceAuthorization) { ++videoRequest.current; setVideoSnapshot(null); return; }
    let active = true, pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true; const request = ++videoRequest.current;
      void window.xinying.ai.videoReferenceAuthorization(plan.conversationId, videoPaths).then(states => {
        if (active && videoContext.current === videoScope && request === videoRequest.current) setVideoSnapshot({ scope: videoScope, states, queryError: "" });
      }).catch(cause => {
        // IPC/connection errors are not official audit results. In particular,
        // do not turn every already-authorized reference into needs-human.
        if (active && videoContext.current === videoScope && request === videoRequest.current) setVideoSnapshot(current => ({ scope: videoScope,
          states: current?.scope === videoScope ? current.states : {}, queryError: userFacingError(cause) }));
      }).finally(() => { pending = false; });
    };
    refresh(); const timer = window.setInterval(refresh, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [videoKey, videoScope]);
  const [changedModel, setChangedModel] = useState(false);
  const [preview, setPreview] = useState<AiPlanPreviewSelection | null>(null);
  const [referencePreview, setReferencePreview] = useState<{ binding: string; prompt: string } | null>(null);
  const referencePreviewId = useId();
  const referenceReviewStatusId = useId();
  const referenceTrigger = useRef<HTMLButtonElement>(null);
  const promptEditor = useRef<HTMLTextAreaElement>(null);
  const referencePreviewGuard = useRef<string | null>(null);
  const dismissReferencePreview = () => { referencePreviewGuard.current = null; setReferencePreview(null); };
  const mounted = useRef(true);
  const operation = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const setOperationWorking = (next: boolean) => {
    operation.current = next;
    if (next) dismissReferencePreview();
    if (mounted.current) setWorking(next);
  };
  const beginOperation = () => {
    if (!mounted.current || operation.current || dragSession.current || dragging) return false;
    setOperationWorking(true); setError(""); return true;
  };
  const dirty = JSON.stringify(value) !== JSON.stringify(generationPlanInput(base));
  const effectiveSettings = resolveProjectDraft(base.project, value.settings ?? {});
  const image = effectiveSettings.mode === "image-generation";
  const floatingInspector = document.documentElement.dataset.design === "floating";
  const coverIndex = value.materials.findIndex(material => material.kind === "file" && ["image", "video"].includes(planMaterialKind(material, base)));
  const coverMaterial = value.materials[coverIndex];
  const coverBinding = JSON.stringify([base.conversationId, base.id, revision, coverIndex, coverMaterial?.kind === "file" ? coverMaterial.path : null]);
  const [coverImage, setCoverImage] = useState<{ binding: string; url: string } | null>(null);
  const onCoverImageReady = useCallback((url: string | null) => {
    setCoverImage(current => url ? current?.binding === coverBinding && current.url === url ? current : { binding: coverBinding, url } : current === null ? current : null);
  }, [coverBinding]);
  useEffect(() => { setCoverImage(current => current?.binding === coverBinding ? current : null); }, [coverBinding]);
  const coverUrl = coverImage?.binding === coverBinding ? coverImage.url : null;
  const imageCapabilities = useImageCapabilities(image);
  const imageIssues = image ? imageGenerationIssues(effectiveSettings, value.materials.length, imageCapabilities) : [];
  imageIssues.push(...adaptGenerationModelSettings(effectiveSettings, effectiveSettings.modelName, {
    materialKinds: value.materials.map(material => planMaterialKind(material, base)), platformUrl: base.target.platformUrl,
  }).blockers);
  const conflict = plan.revision > revision;
  const targetChanged = targetRevision !== undefined && targetRevision !== (base.targetRevision ?? 0);
  const selectedModel = generationModels ? selectedAiGenerationModel(generationModels, value.settings?.mode ?? base.project.mode) : undefined;
  const modelChanged = Boolean(generationModels && (base.generationModelsRevision !== generationModelsRevision || (value.settings?.modelName ?? base.project.modelName) !== selectedModel));
  const settingsForSave = (saved: AiGenerationPlan, input: AiGenerationPlanInput, models?: AiGenerationModels) => {
    const settings = { ...projectGenerationSettings(resolveProjectDraft(saved.project, input.settings ?? {})),
      ...Object.fromEntries(Object.entries(input.settings ?? {}).filter(([, item]) => item !== undefined)) };
    return models ? adaptGenerationModelSettings(settings, selectedAiGenerationModel(models, settings.mode), {
      materialKinds: input.materials.map(material => planMaterialKind(material, saved)), platformUrl: saved.target.platformUrl,
    }).settings : settings;
  };
  const switchModel = (modelName: string) => {
    const settings = { ...projectGenerationSettings(resolveProjectDraft(base.project, value.settings ?? {})), ...value.settings };
    if (settings.modelName === modelName) return;
    const kinds = value.materials.map(material => planMaterialKind(material, base));
    const adapted = adaptGenerationModelSettings(settings, modelName, { materialKinds: kinds, platformUrl: base.target.platformUrl });
    const roles = adaptGenerationModelMaterialRoles(value.materials, adapted.settings.mode, kinds);
    edit({ ...value, settings: adapted.settings, materials: value.materials.map((material, index) => material.kind === "file" ? roles[index] : material) });
    setChangedModel(true); setNotice(generationModelAdaptationNote(adapted));
  };
  const referenceBaseline = planReferenceBaseline(base);
  const referenceSync = previewPlanReferenceSync(referenceBaseline, value);
  const referenceBinding = JSON.stringify({ baseId: base.id, conversationId: base.conversationId, revision,
    incomingId: plan.id, incomingRevision: plan.revision, targetRevision, target: base.target,
    prompt: base.manifest.prompt, materials: base.manifest.materials, labels: base.materialLabels, value });
  const referenceDisabled = working || busy || conflict || targetChanged || plan.id !== base.id || plan.conversationId !== base.conversationId;
  const showReferencePreview = !referenceDisabled && referenceSync.status === "ready" && referencePreview?.binding === referenceBinding && referencePreview.prompt === referenceSync.prompt;
  const referenceContext = useRef({ binding: referenceBinding, disabled: referenceDisabled });
  referenceContext.current = { binding: referenceBinding, disabled: referenceDisabled };
  const referenceReviewContext = useRef({ binding: referenceBinding, dirty, disabled: referenceDisabled });
  referenceReviewContext.current = { binding: referenceBinding, dirty, disabled: referenceDisabled };
  useEffect(() => { referencePreviewGuard.current = null; setReferencePreview(null); }, [referenceBinding, referenceDisabled]);
  const submittedVersion = submission?.planId === plan.id && submission.planRevision === revision;
  const repeatable = Boolean(submittedVersion && submission && canRepeatAiGenerationSubmission(submission));
  const repeatLabel = submission?.status === "submitted" ? "再生成一批" : "重新生成";
  const current = useRef({ dirty, revision }); current.current = { dirty, revision };
  const quitState = useRef({ dirty, revision, value, working }); quitState.current = { dirty, revision, value, working };
  useEffect(() => registerQuitDraft(() => {
    const state = quitState.current;
    if (operation.current || state.working) throw Error("生成方案仍在处理，请稍后退出");
    if (state.dirty) localStorage.setItem(aiPlanRecoveryKey(plan.conversationId), JSON.stringify({ planId: plan.id, revision: state.revision, input: state.value }));
  }), [plan.id, plan.conversationId]);
  useEffect(() => {
    // Native pickers and save/apply receipts belong to the visible revision.
    // Defer incoming AI proposals until they settle, then retain local changes
    // as a conflict or adopt the latest clean version. Never mix both silently.
    if (operation.current || dragging) return;
    if (plan.revision <= current.current.revision) return;
    if (current.current.dirty) return; // Preserve typing when the AI saves another proposal.
    setBase(plan); setRevision(plan.revision); setValue(generationPlanInput(plan)); setMaterialKeys(newMaterialKeys(plan.manifest.materials.length));
  }, [plan.id, plan.revision, working, dragging]);
  const edit = (input: AiGenerationPlanInput, keys?: string[]) => {
    if (!mounted.current) return;
    // A click queued in the same event batch must not confirm the saved
    // revision after the creator has already changed the visible draft.
    referenceReviewContext.current.dirty = true;
    dismissReferencePreview(); setPreview(null); setValue(input); setError(""); setNotice("");
    if (keys) setMaterialKeys(keys);
    const paths = input.materials.flatMap(material => material.kind === "file" && referenceMediaKindForPath(material.path) === "video" ? [material.path] : []);
    if (JSON.stringify(paths.slice().sort()) !== JSON.stringify(videoPaths.slice().sort()) && window.xinying.ai.videoReferenceAuthorization) {
      const request = ++videoRequest.current;
      setVideoSnapshot({ scope: videoScope, states: Object.fromEntries(paths.flatMap(path => videoStates[path] ? [[path, videoStates[path]]] : [])), queryError: "" });
      void window.xinying.ai.videoReferenceAuthorization(plan.conversationId, paths, true).then(states => {
        if (mounted.current && videoContext.current === videoScope && request === videoRequest.current) setVideoSnapshot({ scope: videoScope, states, queryError: "" });
      }).catch(cause => {
        if (mounted.current && videoContext.current === videoScope && request === videoRequest.current) setVideoSnapshot(current => ({ scope: videoScope,
          states: current?.scope === videoScope ? current.states : {}, queryError: userFacingError(cause) }));
      });
    }
    try { localStorage.setItem(aiPlanRecoveryKey(plan.conversationId), JSON.stringify({ planId: plan.id, revision, input })); }
    catch { setError("本机方案恢复缓存写入失败，请先保存方案后再离开"); }
  };
  const accept = (next: AiGenerationPlan) => {
    // The operation may have committed after this panel was closed. Publish
    // its receipt, but do not erase a reopened editor's newer recovery draft.
    if (!mounted.current) { onChanged(next); return; }
    dismissReferencePreview(); setBase(next); setRevision(next.revision); setValue(generationPlanInput(next)); setMaterialKeys(newMaterialKeys(next.manifest.materials.length)); setError("");
    try { localStorage.removeItem(aiPlanRecoveryKey(plan.conversationId)); }
    catch { setError("方案已保存，但本机旧编辑缓存清理失败；请以当前方案版本为准"); }
    onChanged(next);
  };
  const reload = () => { accept(plan); setNotice("已载入最新方案"); };
  const chatSave = useRef({ dirty, value, base, revision, conflict, targetChanged, dragging, generationModels });
  chatSave.current = { dirty, value, base, revision, conflict, targetChanged, dragging, generationModels };
  useEffect(() => registerForChat?.(plan.conversationId, async () => {
    const state = chatSave.current;
    if (operation.current || state.dragging) throw Error("生成方案仍在处理，请稍后发送对话");
    if (!state.dirty) return;
    if (state.conflict || state.targetChanged) throw Error("右侧方案有尚未合并的版本或目标变化；请先核对，未发送本轮消息或覆盖素材");
    if (!beginOperation()) throw Error("生成方案仍在处理，请稍后发送对话");
    try {
      const settings = settingsForSave(state.base, state.value, state.generationModels);
      const next = await window.xinying.ai.saveGenerationPlan(state.base.conversationId, { ...state.value, settings }, state.revision);
      accept(next); setNotice("已自动保存你的方案编辑，导演将基于此版本继续调整");
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); throw cause; }
    finally { setOperationWorking(false); }
  }, () => {
    const state = chatSave.current;
    if (operation.current || state.dragging) throw Error("生成方案仍在处理，请稍后绑定");
    if (state.conflict) throw Error("生成方案有新版本，请先合并后再绑定；原编辑保留");
    const captured = JSON.stringify(state.value), capturedRevision = state.revision;
    return { revision: capturedRevision, input: { ...state.value, settings: settingsForSave(state.base, state.value, state.generationModels) },
      accept: next => {
        // A delayed binding receipt must not erase edits made while it waited.
        if (chatSave.current.revision === capturedRevision && JSON.stringify(chatSave.current.value) === captured) accept(next);
        else onChanged(next);
      } };
  }), [plan.id, plan.conversationId, registerForChat]);
  const save = async () => {
    if (busy || conflict || !beginOperation()) return;
    try {
      // Send the settings shown by this editor, not a sparse patch that the
      // service would complete from a possibly newer workbench. Retain any
      // unknown/invalid recovered entries for strict main-process rejection.
      const settings = settingsForSave(base, value, generationModels);
      const next = await window.xinying.ai.saveGenerationPlan(plan.conversationId, { ...value, settings }, revision);
      accept(next); setNotice("方案已保存在本机；未上传、未生成");
    }
    catch (cause) { setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const confirmReferences = async () => {
    const context = referenceReviewContext.current;
    if (!base.referenceReview || context.binding !== referenceBinding || context.dirty || context.disabled || !beginOperation()) return;
    try {
      const confirmed = await window.xinying.ai.confirmGenerationPlanReferences(base.conversationId, revision);
      if (mounted.current && (referenceReviewContext.current.binding !== referenceBinding || referenceReviewContext.current.dirty)) {
        // Confirmation may commit for the saved revision, never for edits or
        // a newer proposal that arrived while its IPC receipt was pending.
        // Publish that receipt without erasing the current recovery draft.
        onChanged(confirmed); setNotice("原保存版本已确认；当前新编辑已保留，请先合并并保存，再核对当前引用。"); return;
      }
      accept(confirmed); setNotice(`已确认第 ${revision} 版素材与提示词引用；当前为第 ${confirmed.revision} 版，未提交生成`);
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const apply = async () => {
    if (imageIssues.length || dirty || conflict || targetChanged || modelChanged || base.referenceReview || base.workbenchRestoredAt || !onApplied || !beginOperation()) return;
    try {
      const result = await window.xinying.ai.applyGenerationPlan(plan.conversationId, revision, true);
      accept(result.plan); setNotice("已填入工作台，尚未提交生成");
      await onApplied(result);
    } catch (cause) { setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const submit = async () => {
    if (imageIssues.length || busy || dirty || conflict || targetChanged || modelChanged || base.referenceReview || base.workbenchRestoredAt || (submittedVersion && !repeatable) || !onSubmitted || !beginOperation()) return;
    try {
      const result = repeatable && submission
        ? await window.xinying.ai.repeatGenerationPlan(plan.conversationId, revision, submission.id, true)
        : { submission: await window.xinying.ai.submitGenerationPlan(plan.conversationId, revision, true) };
      if ("plan" in result) accept(result.plan);
      setNotice("已记录本次生成授权；正在执行，重复点击不会另开一批");
      await onSubmitted(result.submission);
    } catch (cause) { setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const nativeImageAudit = usesDirectImageReferences(resolveProjectDraft(base.project, value.settings ?? {}));
  const materialKind = (material: DirectorMaterialInput) => planMaterialKind(material, base);
  const labels = assignMediaLabels(value.materials.map(materialKind));
  const updateMaterial = (index: number, next: DirectorMaterialInput) => edit({ ...value, materials: value.materials.map((item, position) => position === index ? next : item) });
  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= value.materials.length || to >= value.materials.length) return;
    edit({ ...value, materials: arrayMove(value.materials, from, to) }, arrayMove(materialKeys, from, to));
  };
  const finishDrag = ({ active, over }: DragEndEvent) => {
    const session = dragSession.current; dragSession.current = null; setDragging(false);
    // A gesture belongs to the exact editor/binding it started in. New AI
    // proposals, target changes or concurrent edits cannot redirect its drop.
    if (!session || session.active !== active.id || session.binding !== referenceContext.current.binding || referenceContext.current.disabled || !over) return;
    reorder(materialKeys.indexOf(String(active.id)), materialKeys.indexOf(String(over.id)));
  };
  const add = async () => {
    if (!beginOperation()) return;
    try {
      const paths = await window.xinying.ai.pickGenerationMaterials(plan.conversationId);
      if (!mounted.current) return;
      if (paths.length + value.materials.length > 50) throw new Error("一个方案最多50项素材，具体分类限制保存时校验");
      if (paths.length) edit({ ...value, materials: [...value.materials, ...paths.map(path => ({ kind: "file" as const, path }))] }, [...materialKeys, ...newMaterialKeys(paths.length)]);
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const replace = async (index: number) => {
    if (!beginOperation()) return;
    try {
      const previous = value.materials[index];
      if (!previous) throw new Error("请选择要替换的参考素材");
      const paths = await window.xinying.ai.pickGenerationMaterials(plan.conversationId, true);
      if (!mounted.current || !paths.length) return;
      if (paths.length !== 1) throw new Error("替换素材时请选择一个文件，原素材保持不变");
      // Replacing an official portrait is a new local source, not a change to
      // the cloud portrait. Inherit only an existing file's creative role and
      // position; never carry over portrait IDs or any review/approval claim.
      updateMaterial(index, { kind: "file", path: paths[0], ...(previous.kind === "file" && previous.role !== undefined ? { role: previous.role } : {}) });
      setNotice("已替换当前位置的素材；提示词保持原样，请核对并保存方案后生成。");
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const parameterControls = <StudioParameters presentation={floatingInspector ? "inspector" : undefined} modelSelectionLocked={modelSelectionLocked} hideImageLimits hasFirstFrame={value.materials.some(material => planMaterialKind(material, base) === "image")} value={value.settings ?? {}} project={base.project} onModelChange={switchModel} onChange={patch => edit({ ...value, settings: { ...value.settings, ...patch } })} />;
  const secondaryActions = <><button type="button" disabled={working || dragging || busy || conflict} onClick={() => void save()}><Save size={15} />保存方案</button><button type="button" disabled={imageIssues.length > 0 || working || dragging || busy || dirty || conflict || targetChanged || modelChanged || Boolean(base.referenceReview) || Boolean(base.appliedAt) || Boolean(base.workbenchRestoredAt) || submittedVersion || !onApplied} onClick={() => void apply()}>填入工作台</button></>;
  const countControl = <label className="ai-plan-count">生成数量<input aria-label="方案生成数量" type="number" min={1} max={20} value={value.count} onChange={event => edit({ ...value, count: Number(event.target.value) })} /></label>;
  const bindingControl = <details className="ai-plan-target"><summary className="ai-plan-target-summary"><span>生成目标：{base.target.name}</span><small>{floatingInspector && `版本 ${revision} · `}{base.target.sessionId ? "会话 " + base.target.sessionId.slice(0, 8) : "未选会话"}</small></summary><AiGenerationBindingIdentity target={base.target} /><small>{base.manifest.execution ? "以上是此版方案保存的官方执行上下文。记录由 Pro 管理；生成只使用官方 MCP，不自动新建网页会话，不切换原官方绑定。" : "以上是此版方案保存的绑定。本地草稿名不是官网项目名；AI 创作对话与心影生成会话分别保存，不会自动另开对话。生成只使用官方 MCP，不会改走网页。"}</small></details>;
  const workbenchHistory = <AiWorkbenchHistory conversationId={plan.conversationId} revision={revision} disabled={working || dragging || busy || dirty || conflict} onWorking={setOperationWorking} onRestored={onRestored ? async result => {
    accept(result.plan); setNotice("");
    try { await onRestored(result); setNotice("工作台已恢复，恢复前草稿另有备份；未上传或生成"); }
    catch (cause) { setError(`工作台已恢复，但页面缓存同步未完成：${userFacingError(cause)}。原方案和备份已保留，请勿重复生成。`); }
  } : undefined} />;
  return <section className="ai-generation-plan" data-inspector={floatingInspector || undefined} data-dirty={dirty || undefined} aria-label="可编辑生成方案" aria-busy={working}>
    <header className="ai-plan-heading"><div><span className="eyebrow">GENERATION PLAN</span><h2><Clapperboard size={20} />生成方案</h2></div><span className="ai-state">{dirty ? "有未保存修改" : base.appliedAt ? "已填入工作台" : `版本 ${revision}`}</span></header>
    {floatingInspector && <figure className="ai-plan-cover" data-has-cover={Boolean(coverUrl)}>
      <button type="button" className="ai-plan-cover-visual" aria-label="查看方案预览素材" title={`版本 ${revision} · ${base.target.name}`} disabled={coverIndex < 0 || referenceDisabled} onClick={() => {
        const material = value.materials[coverIndex];
        if (material?.kind !== "file" || referenceDisabled) return;
        const selection: AiPlanPreviewSelection = { planId: base.id, revision, materialIndex: coverIndex, label: labels[coverIndex], path: material.path, ...(dirty ? { draft: true } : {}) };
        if (onMaterialPreview) onMaterialPreview(selection); else setPreview(selection);
      }}>{coverUrl ? <img src={coverUrl} alt="当前方案的参考素材预览" draggable={false} /> : <span className="ai-plan-cover-empty"><Clapperboard size={28} strokeWidth={1.3} /><span>{coverIndex < 0 ? "暂无图片或视频参考" : "正在准备参考预览"}</span></span>}<span className="ai-plan-cover-duration">{image ? "图片" : effectiveSettings.duration ? `${effectiveSettings.duration}s` : "自适应"}</span></button>
      <figcaption>{base.project.name}</figcaption>
    </figure>}
    {targetChanged && <p className="ai-target-warning" role="status">此方案显示的是旧生成目标。请先保存方案以核对新的项目／会话；未重新确认前不能填入或生成。</p>}
    {modelChanged && <p className="ai-caption" role="status">模型正在同步为：{selectedModel}。将按新模型适配参数；提示词与素材顺序保留，未提交生成。</p>}
    {!floatingInspector && bindingControl}
    {conflict && <div className="ai-plan-conflict" role="alert"><p>有更新的方案。本地编辑已保留；先载入最新版本再修改，避免覆盖新内容。</p><button type="button" disabled={working} onClick={reload}>载入最新方案（放弃本地修改）</button></div>}
    <fieldset disabled={working} className="ai-plan-fields">
      <div className="ai-plan-material-heading"><h3>参考素材 <small>{value.materials.length} 项</small></h3><button type="button" disabled={dragging} title="添加本地素材" aria-label="添加本地素材" onClick={() => void add()}>{floatingInspector ? <Plus size={18} /> : <FolderPlus size={15} />}<span className={floatingInspector ? "sr-only" : undefined}>添加本地素材</span></button></div>
      {value.materials.length > 0 && <p className="ai-caption ai-plan-material-hint">点击预览 · 拖动调整顺序</p>}
      <DndContext sensors={sensors} collisionDetection={pointerWithin}
        accessibility={{ screenReaderInstructions: { draggable: "点击缩略图查看，拖动缩略图排序，Escape 取消；聚焦后按左右方向键也可直接排序。" }, announcements: {
          onDragStart: ({ active }) => `已拾起素材${materialKeys.indexOf(String(active.id)) + 1}。拖动以调整位置，Escape 取消。`,
          onDragOver: ({ over }) => over ? `目标位置${materialKeys.indexOf(String(over.id)) + 1}` : "当前在素材列表外，放下将取消排序。",
          onDragEnd: ({ over }) => over ? `已放到位置${materialKeys.indexOf(String(over.id)) + 1}，请核对提示词并保存。` : "已取消排序，顺序未变。",
          onDragCancel: () => "已取消排序，顺序未变。",
        } }}
        onDragStart={({ active }) => { if (!referenceContext.current.disabled && !operation.current) { dragSession.current = { active: String(active.id), binding: referenceBinding }; setDragging(true); dismissReferencePreview(); } }}
        onDragCancel={() => { dragSession.current = null; setDragging(false); }} onDragEnd={finishDrag}>
      <SortableContext items={materialKeys} strategy={horizontalListSortingStrategy}>
      <ol className="ai-plan-materials" aria-label="生成方案素材">{value.materials.map((material, index) => <AiPlanSortableMaterial key={materialKeys[index]} id={materialKeys[index]} index={index} disabled={referenceDisabled} keyboardDisabled={dragging} onMove={delta => reorder(index, index + delta)}
        previewDisabled={material.kind !== "file" || conflict || targetChanged}
        onPreview={() => {
          if (material.kind !== "file" || referenceDisabled) return;
          const selection: AiPlanPreviewSelection = { planId: base.id, revision, materialIndex: index, label: labels[index], path: material.path, ...(dirty ? { draft: true } : {}) };
          if (onMaterialPreview) onMaterialPreview(selection); else setPreview(selection);
        }}
        thumbnail={<AiPlanMaterialThumbnail conversationId={plan.conversationId} planId={base.id} revision={revision} index={index} label={labels[index]} path={material.kind === "file" ? material.path : undefined} kind={materialKind(material)} enabled={!referenceDisabled} onImageReady={floatingInspector && index === coverIndex ? onCoverImageReady : undefined} />}>
        {thumbnail => <>
          <div className="ai-plan-material-visual">{thumbnail}<span className="ai-plan-material-label">{labels[index]}</span>
            <button type="button" className="ai-plan-material-action ai-plan-material-replace" disabled={dragging || referenceDisabled} aria-label={`替换素材${index + 1}`} title="替换素材" onClick={() => void replace(index)}><RefreshCw size={14} /></button>
            <button type="button" className="ai-plan-material-action ai-plan-material-remove" disabled={dragging || referenceDisabled} aria-label={`移除素材${index + 1}`} title="从方案移除，不删除原文件" onClick={() => edit({ ...value, materials: value.materials.filter((_, position) => position !== index) }, materialKeys.filter((_, position) => position !== index))}><X size={15} /></button>
          </div>
          <details className="ai-plan-material-details"><summary title={material.kind === "file" ? material.path : material.portraitId}>{material.kind === "file" ? material.path.split(/[\\/]/).at(-1) : "已授权人像"}</summary>
            <div className="ai-plan-material-main">{material.kind === "file" ? <input aria-label={`素材${index + 1}路径`} value={material.path} onChange={event => updateMaterial(index, { kind: "file", path: event.target.value, role: material.role })} /> : <span>{material.portraitId}</span>}
              <div className="ai-plan-order"><button type="button" aria-label={`上移素材${index + 1}`} title="向前移一位" disabled={dragging || index === 0} onClick={() => reorder(index, index - 1)}><ArrowLeft size={14} /></button><button type="button" aria-label={`下移素材${index + 1}`} title="向后移一位" disabled={dragging || index === value.materials.length - 1} onClick={() => reorder(index, index + 1)}><ArrowRight size={14} /></button></div>
            </div>
          </details>
          {material.kind === "file" && materialKind(material) === "video" && <VideoAuthorizationStatus state={videoStates[material.path]} queryError={videoQueryError} />}
          {material.kind === "file" && materialKind(material) === "image" && !nativeImageAudit && <label className="ai-plan-person-check" title="检查完整素材后选择；含人物素材保留独立授权"><span>人物检查</span><select aria-label={`素材${index + 1}人物检查`} value={material.containsPerson === undefined ? "unknown" : material.containsPerson ? "person" : "none"} onChange={event => { const { personCheck: _check, ...rest } = material; updateMaterial(index, { ...rest, containsPerson: event.target.value === "unknown" ? undefined : event.target.value === "person" }); }}><option value="unknown">待检查</option><option value="person">含人物 · 需授权</option><option value="none">已确认无人</option></select></label>}
        </>}
      </AiPlanSortableMaterial>)}</ol>
      </SortableContext></DndContext>
      {!floatingInspector && parameterControls}
      {changedModel && <p className="ai-caption">参数已按所选模型自动适配；提示词、素材与顺序保持不变，保存后仍会执行官方校验。</p>}
      <label className="ai-plan-prompt">{floatingInspector ? "提示词" : "导演提示词"}<textarea ref={promptEditor} aria-label="生成方案提示词" rows={5} value={value.prompt} onChange={event => edit({ ...value, prompt: event.target.value })} /></label>
      {floatingInspector && parameterControls}
      {(base.referenceReview || planMaterialOrderChanged(base, value)) && <section className="ai-plan-reference-sync" aria-label="素材引用编号">
        <header><p className="ai-caption">素材顺序或来源已变。仅在对应关系明确时同步引用，不改写其他文字。</p><button ref={referenceTrigger} type="button" aria-expanded={showReferencePreview} aria-controls={referencePreviewId} disabled={referenceDisabled || referenceSync.status !== "ready"} onClick={() => {
          if (!referenceContext.current.disabled && referenceContext.current.binding === referenceBinding && !operation.current && referenceSync.status === "ready") {
            referencePreviewGuard.current = referenceBinding; setReferencePreview({ binding: referenceBinding, prompt: referenceSync.prompt });
          }
        }}>预览同步引用编号</button></header>
        {referenceSync.status !== "ready" && <p className="ai-caption">{referenceSync.reason}</p>}
        {base.referenceReview && <p id={referenceReviewStatusId} role="status">引用待核对（第 {revision} 版）。请核对上方素材与提示词，在底部确认当前版本；保存或重新打开不会代替确认。</p>}
        {showReferencePreview && referenceSync.status === "ready" && <div id={referencePreviewId} role="region" aria-label="引用编号同步预览">
          <h3>仅替换引用编号</h3>
          <ul aria-label="引用编号变化">{referenceSync.changes.map(change => <li key={change.from}><strong>{change.from} → {change.to}</strong><span>{change.material}</span><small>{change.occurrences} 处引用</small></li>)}</ul>
          <pre aria-label="同步后提示词">{referenceSync.prompt}</pre>
          <p className="ai-caption">确认仅修改本地编辑内容，仍需保存方案；不会上传、调用模型或提交生成。</p>
          <footer><button type="button" onClick={() => { dismissReferencePreview(); referenceTrigger.current?.focus(); }}>取消同步</button><button type="button" onClick={() => {
            if (!mounted.current || operation.current || referenceContext.current.disabled || referenceContext.current.binding !== referenceBinding || referencePreviewGuard.current !== referenceBinding || referencePreview?.binding !== referenceBinding) return;
            const checked = previewPlanReferenceSync(referenceBaseline, value);
            if (checked.status !== "ready" || checked.prompt !== referencePreview.prompt) { dismissReferencePreview(); return; }
            edit({ ...value, prompt: checked.prompt }); promptEditor.current?.focus(); setNotice("已同步引用编号，其他文字保持原样。请保存方案后再填入或生成。");
          }}>确认同步编号</button></footer>
        </div>}
      </section>}
      {!floatingInspector && countControl}
    </fieldset>
    {preview && !conflict && !targetChanged && preview.planId === base.id && preview.revision === revision && <AiGenerationMaterialPreview key={`${base.id}:${revision}:${preview.materialIndex}:${preview.path}`} {...preview} conversationId={plan.conversationId} onClose={() => setPreview(null)} />}
    {base.authorizationCount > 0 && <p className="ai-caption">视频参考会提前自动申请授权，状态见素材卡片；通过后自动复用，无需手动点击授权。</p>}
    {base.workbenchRestoredAt && <p className="ai-target-warning" role="status">工作台已恢复，原生成方案仍保留。请重新保存方案后再确认填入或生成。</p>}
    {!floatingInspector && workbenchHistory}
    {submission && <AiGenerationSubmissionStatus submission={submission} onChanged={value => onSubmissionChanged?.(value)} />}
    {error && <p className="ai-error" role="alert">{error}</p>}
    <p className={working || notice || (submittedVersion && !repeatable) ? "ai-caption ai-plan-status-note" : "sr-only"} role="status">{working ? "正在处理本次请求，请勿重复点击…" : submittedVersion ? repeatable ? `点击“${repeatLabel}”沿用当前方案，无需先保存；原任务保留，每批独立生成。` : "正在提交当前批次，请稍后；无需等待成片。" : notice || "填入工作台只修改草稿；点击立即生成将直接上传并提交（无需确认弹窗）"}</p>
    {!!imageIssues.length && <div role="status" aria-label={image ? "生图提交前检查" : "视频提交前检查"}>{imageIssues.map(issue => <p className="ai-caption" key={issue}>{issue}</p>)}</div>}
    <footer className="ai-plan-actions">{floatingInspector ? <details className="ai-plan-secondary-actions" open={dirty || undefined}><summary><span>{dirty ? "保存修改后继续" : "更多操作"}</span><ChevronDown size={13} aria-hidden="true" /></summary><div className="ai-plan-secondary-content"><div className="ai-plan-secondary-buttons">{secondaryActions}</div><fieldset disabled={working} className="ai-plan-extra-fields">{countControl}</fieldset>{bindingControl}{workbenchHistory}</div></details> : secondaryActions}
      {base.referenceReview && <div className="ai-plan-reference-review-action"><small>{dirty ? "请先保存当前编辑，再核对引用。" : `第 ${revision} 版 · 仅确认素材引用，不会提交生成`}</small><button type="button" aria-describedby={referenceReviewStatusId} disabled={referenceDisabled || dirty} onClick={() => void confirmReferences()}>已逐项核对，确认当前引用</button></div>}
      <button type="button" className="primary" disabled={imageIssues.length > 0 || working || dragging || busy || dirty || conflict || targetChanged || modelChanged || Boolean(base.referenceReview) || Boolean(base.workbenchRestoredAt) || (submittedVersion && !repeatable) || !onSubmitted} onClick={() => void submit()}>{floatingInspector ? <ArrowUpRight size={17} /> : <Clapperboard size={16} />}{submittedVersion ? repeatable ? repeatLabel : "正在提交…" : floatingInspector ? image ? "生成图片" : effectiveSettings.draftMode ? "生成样片" : "生成视频" : "确认生成"}</button></footer>
  </section>;
}
