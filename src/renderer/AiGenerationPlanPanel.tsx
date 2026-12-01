import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Clapperboard, Eye, FolderPlus, RefreshCw, Save, Trash2 } from "lucide-react";
import type { AiGenerationPlan, AiGenerationPlanApplication, AiGenerationPlanInput, AiGenerationSubmission, AiWorkbenchRestoration } from "../shared/ai-contracts";
import type { DirectorMaterialInput, ReferenceRole } from "../shared/contracts";
import { assignMediaLabels } from "../shared/media";
import { planMaterialKind, planMaterialOrderChanged, previewPlanReferenceSync } from "../shared/ai-plan-references";
import { nativeImageAuditEnabled } from "../shared/generation-options";
import { projectGenerationSettings, resolveProjectDraft } from "../shared/project-draft";
import { StudioParameters } from "./components/StudioParameters";
import { userFacingError } from "./interaction";
import { AiGenerationSubmissionStatus } from "./AiGenerationSubmissionStatus";
import { AiWorkbenchHistory } from "./AiWorkbenchHistory";
import { registerQuitDraft } from "./quit-drafts";
import { AiGenerationMaterialPreview } from "./AiGenerationMaterialPreview";
import { AiGenerationBindingIdentity } from "./AiGenerationBindingIdentity";

export const aiPlanRecoveryKey = (id: string) => `xinying:ai-plan-draft:v1:${id}`;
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
const roles: Array<[ReferenceRole, string]> = [["first-frame", "首帧"], ["last-frame", "尾帧"], ["character", "人物"], ["scene", "场景"], ["product", "产品"], ["style", "风格"], ["motion", "动作"], ["other", "其他"]];

export function AiGenerationPlanPanel({ plan, busy, onChanged, onApplied, onRestored, submission, onSubmitted, onSubmissionChanged, targetRevision }: {
  plan: AiGenerationPlan; busy: boolean; onChanged(plan: AiGenerationPlan): void;
  onApplied?(result: AiGenerationPlanApplication): void | Promise<void>;
  onRestored?(result: AiWorkbenchRestoration): void | Promise<void>;
  submission?: AiGenerationSubmission | null;
  onSubmitted?(result: AiGenerationSubmission): void | Promise<void>;
  onSubmissionChanged?(result: AiGenerationSubmission): void;
  targetRevision?: number;
}) {
  const [initial] = useState(() => recovery(plan));
  const [base, setBase] = useState(plan);
  const [revision, setRevision] = useState(initial?.revision ?? plan.revision);
  const [value, setValue] = useState<AiGenerationPlanInput>(initial?.input ?? generationPlanInput(plan));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [changedModel, setChangedModel] = useState(false);
  const [preview, setPreview] = useState<{ planId: string; revision: number; index: number } | null>(null);
  const [referencePreview, setReferencePreview] = useState<{ binding: string; prompt: string } | null>(null);
  const referencePreviewId = useId();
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
    if (!mounted.current || operation.current) return false;
    setOperationWorking(true); setError(""); return true;
  };
  const dirty = JSON.stringify(value) !== JSON.stringify(generationPlanInput(base));
  const conflict = plan.revision > revision;
  const targetChanged = targetRevision !== undefined && targetRevision !== (base.targetRevision ?? 0);
  const referenceSync = previewPlanReferenceSync(base, value);
  const referenceBinding = JSON.stringify({ baseId: base.id, conversationId: base.conversationId, revision,
    incomingId: plan.id, incomingRevision: plan.revision, targetRevision, target: base.target,
    prompt: base.manifest.prompt, materials: base.manifest.materials, labels: base.materialLabels, value });
  const referenceDisabled = working || busy || conflict || targetChanged || plan.id !== base.id || plan.conversationId !== base.conversationId;
  const showReferencePreview = !referenceDisabled && referenceSync.status === "ready" && referencePreview?.binding === referenceBinding && referencePreview.prompt === referenceSync.prompt;
  const referenceContext = useRef({ binding: referenceBinding, disabled: referenceDisabled });
  referenceContext.current = { binding: referenceBinding, disabled: referenceDisabled };
  useEffect(() => { referencePreviewGuard.current = null; setReferencePreview(null); }, [referenceBinding, referenceDisabled]);
  const submittedVersion = submission?.planId === plan.id && submission.planRevision === revision;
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
    if (operation.current) return;
    if (plan.revision <= current.current.revision) return;
    if (current.current.dirty) return; // Preserve typing when the AI saves another proposal.
    setBase(plan); setRevision(plan.revision); setValue(generationPlanInput(plan));
  }, [plan.id, plan.revision, working]);
  const edit = (input: AiGenerationPlanInput) => {
    if (!mounted.current) return;
    dismissReferencePreview(); setValue(input); setError(""); setNotice("");
    try { localStorage.setItem(aiPlanRecoveryKey(plan.conversationId), JSON.stringify({ planId: plan.id, revision, input })); }
    catch { setError("本机方案恢复缓存写入失败，请先保存方案后再离开"); }
  };
  const accept = (next: AiGenerationPlan) => {
    // The operation may have committed after this panel was closed. Publish
    // its receipt, but do not erase a reopened editor's newer recovery draft.
    if (!mounted.current) { onChanged(next); return; }
    dismissReferencePreview(); setBase(next); setRevision(next.revision); setValue(generationPlanInput(next)); setError("");
    try { localStorage.removeItem(aiPlanRecoveryKey(plan.conversationId)); }
    catch { setError("方案已保存，但本机旧编辑缓存清理失败；请以当前方案版本为准"); }
    onChanged(next);
  };
  const reload = () => { accept(plan); setNotice("已载入最新方案"); };
  const save = async () => {
    if (conflict || !beginOperation()) return;
    try {
      // Send the settings shown by this editor, not a sparse patch that the
      // service would complete from a possibly newer workbench. Retain any
      // unknown/invalid recovered entries for strict main-process rejection.
      const settings = { ...projectGenerationSettings(resolveProjectDraft(base.project, value.settings ?? {})),
        ...Object.fromEntries(Object.entries(value.settings ?? {}).filter(([, item]) => item !== undefined)) };
      const next = await window.xinying.ai.saveGenerationPlan(plan.conversationId, { ...value, settings }, revision);
      accept(next); setNotice("方案已保存在本机；未上传、未生成");
    }
    catch (cause) { setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const apply = async () => {
    if (dirty || conflict || targetChanged || base.workbenchRestoredAt || !onApplied || !beginOperation()) return;
    try {
      const result = await window.xinying.ai.applyGenerationPlan(plan.conversationId, revision, true);
      accept(result.plan); setNotice("已填入工作台，尚未提交生成");
      await onApplied(result);
    } catch (cause) { setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const submit = async () => {
    if (busy || dirty || conflict || targetChanged || base.workbenchRestoredAt || submittedVersion || !onSubmitted || !beginOperation()) return;
    try {
      const result = await window.xinying.ai.submitGenerationPlan(plan.conversationId, revision, true);
      setNotice("已记录本次生成授权；正在执行，重复点击不会另开一批");
      await onSubmitted(result);
    } catch (cause) { setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const nativeImageAudit = nativeImageAuditEnabled(resolveProjectDraft(base.project, value.settings ?? {}));
  const materialKind = (material: DirectorMaterialInput) => planMaterialKind(material, base);
  const labels = assignMediaLabels(value.materials.map(materialKind));
  const updateMaterial = (index: number, next: DirectorMaterialInput) => edit({ ...value, materials: value.materials.map((item, position) => position === index ? next : item) });
  const move = (index: number, delta: number) => {
    const materials = [...value.materials]; [materials[index], materials[index + delta]] = [materials[index + delta], materials[index]];
    edit({ ...value, materials });
  };
  const add = async () => {
    if (!beginOperation()) return;
    try {
      const paths = await window.xinying.ai.pickGenerationMaterials(plan.conversationId);
      if (!mounted.current) return;
      if (paths.length + value.materials.length > 50) throw new Error("一个方案最多50项素材，具体分类限制保存时校验");
      if (paths.length) edit({ ...value, materials: [...value.materials, ...paths.map(path => ({ kind: "file" as const, path }))] });
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  const replace = async (index: number) => {
    if (!beginOperation()) return;
    try {
      const previous = value.materials[index];
      if (!previous || previous.kind !== "file") throw new Error("请选择本地参考素材进行替换");
      const paths = await window.xinying.ai.pickGenerationMaterials(plan.conversationId, true);
      if (!mounted.current || !paths.length) return;
      if (paths.length !== 1) throw new Error("替换素材时请选择一个文件，原素材保持不变");
      // A new file inherits only the creative role and position, never the
      // old file's person-free judgment, approval, hash or authorization.
      updateMaterial(index, { kind: "file", path: paths[0], role: previous.role });
      setNotice("已替换当前位置的素材；提示词保持原样，请核对并保存方案后生成。");
    } catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
    finally { setOperationWorking(false); }
  };
  return <section className="ai-generation-plan" aria-label="可编辑生成方案" aria-busy={working}>
    <header className="ai-plan-heading"><div><span className="eyebrow">GENERATION PLAN</span><h2><Clapperboard size={20} />生成方案</h2><p className="ai-caption">{submittedVersion ? "已确认生成 · 费用以心影为准" : "本地草稿 · 不上传、不提交、不收费"}</p></div><span className="ai-state">{dirty ? "有未保存修改" : base.appliedAt ? "已填入工作台" : `版本 ${revision}`}</span></header>
    {targetChanged && <p className="ai-target-warning" role="status">此方案显示的是旧生成目标。请先保存方案以核对新的项目／会话；未重新确认前不能填入或生成。</p>}
    <div className="ai-plan-target"><AiGenerationBindingIdentity target={base.target} /><small>{base.manifest.execution ? "以上是此版方案保存的官方执行上下文。记录由 Pro 管理；视频需网页兼容时，经生成确认后在同项目创建本批专用执行会话，批次内复用，不切换原官方绑定。" : "以上是此版方案保存的绑定。本地草稿名不是官网项目名；AI 创作对话与心影生成会话分别保存，不会自动另开对话。"}</small></div>
    {conflict && <div className="ai-plan-conflict" role="alert"><p>有更新的方案。本地编辑已保留；先载入最新版本再修改，避免覆盖新内容。</p><button type="button" disabled={working} onClick={reload}>载入最新方案（放弃本地修改）</button></div>}
    <fieldset disabled={working} className="ai-plan-fields">
      <div className="ai-plan-material-heading"><h3>参考素材 <small>{value.materials.length} 项</small></h3><button type="button" onClick={() => void add()}><FolderPlus size={15} />添加本地素材</button></div>
      <p className="ai-caption">由上至下就是提交顺序。重新排列不会自动改写提示词；可在提示词下方预览并确认同步引用编号。</p>
      {dirty && <p className="ai-caption">保存修改后可预览这一版素材，避免把旧顺序或同名文件当作当前方案。</p>}
      <ol className="ai-plan-materials">{value.materials.map((material, index) => <li key={index}>
        <div className="ai-plan-material-main"><strong>{labels[index]}</strong>{material.kind === "file" ? <input aria-label={`素材${index + 1}路径`} value={material.path} onChange={event => updateMaterial(index, { kind: "file", path: event.target.value, role: material.role })} /> : <span>已授权人像 · {material.portraitId}</span>}<div className="ai-plan-order"><button type="button" aria-label={`上移素材${index + 1}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button><button type="button" aria-label={`下移素材${index + 1}`} disabled={index === value.materials.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button><button type="button" aria-label={`移除素材${index + 1}`} onClick={() => edit({ ...value, materials: value.materials.filter((_, position) => position !== index) })}><Trash2 size={14} /></button></div></div>
        {material.kind === "file" && <div className="ai-plan-material-options"><button type="button" className="ai-plan-preview-button" aria-label={`预览素材${index + 1}`} disabled={dirty || conflict || targetChanged} onClick={() => setPreview({ planId: base.id, revision, index })}><Eye size={14} />本机预览</button><button type="button" className="ai-plan-preview-button" aria-label={`替换素材${index + 1}`} onClick={() => void replace(index)}><RefreshCw size={14} />替换素材</button><label>用途<select aria-label={`素材${index + 1}用途`} value={material.role ?? "other"} onChange={event => updateMaterial(index, { ...material, role: event.target.value as ReferenceRole })}>{roles.map(([role, name]) => <option key={role} value={role}>{name}</option>)}</select></label>{(materialKind(material) === "video" || materialKind(material) === "image" && !nativeImageAudit) && <label>人物检查<select aria-label={`素材${index + 1}人物检查`} value={material.containsPerson === undefined ? "unknown" : material.containsPerson ? "person" : "none"} onChange={event => { const { personCheck: _check, ...rest } = material; updateMaterial(index, { ...rest, containsPerson: event.target.value === "unknown" ? undefined : event.target.value === "person" }); }}><option value="unknown">尚未检查</option><option value="person">包含人物（保留独立授权）</option><option value="none">已检查完整素材，确认无人</option></select></label>}</div>}
      </li>)}</ol>
      {!value.materials.length && <p className="ai-caption">无参考素材。文生视频或图片生成可直接保存方案。</p>}
      <StudioParameters value={value.settings ?? {}} project={base.project} onModelChange={modelName => { edit({ ...value, settings: { ...value.settings, modelName } }); setChangedModel(true); }} onChange={patch => edit({ ...value, settings: { ...value.settings, ...patch } })} />
      {changedModel && <p className="ai-caption">已保留原参数，请检查新模型支持的模式、时长和格式；保存时会统一校验，不会静默改值。</p>}
      <label className="ai-plan-prompt">导演提示词<textarea ref={promptEditor} aria-label="生成方案提示词" rows={5} value={value.prompt} onChange={event => edit({ ...value, prompt: event.target.value })} /></label>
      {planMaterialOrderChanged(base, value) && <section className="ai-plan-reference-sync" aria-label="素材引用编号">
        <header><p className="ai-caption">素材顺序或来源已变。仅在对应关系明确时同步引用，不改写其他文字。</p><button ref={referenceTrigger} type="button" aria-expanded={showReferencePreview} aria-controls={referencePreviewId} disabled={referenceDisabled || referenceSync.status !== "ready"} onClick={() => {
          if (!referenceContext.current.disabled && referenceContext.current.binding === referenceBinding && !operation.current && referenceSync.status === "ready") {
            referencePreviewGuard.current = referenceBinding; setReferencePreview({ binding: referenceBinding, prompt: referenceSync.prompt });
          }
        }}>预览同步引用编号</button></header>
        {referenceSync.status !== "ready" && <p className="ai-caption">{referenceSync.reason}</p>}
        {showReferencePreview && referenceSync.status === "ready" && <div id={referencePreviewId} role="region" aria-label="引用编号同步预览">
          <h3>仅替换引用编号</h3>
          <ul aria-label="引用编号变化">{referenceSync.changes.map(change => <li key={change.from}><strong>{change.from} → {change.to}</strong><span>{change.material}</span><small>{change.occurrences} 处引用</small></li>)}</ul>
          <pre aria-label="同步后提示词">{referenceSync.prompt}</pre>
          <p className="ai-caption">确认仅修改本地编辑内容，仍需保存方案；不会上传、调用模型或提交生成。</p>
          <footer><button type="button" onClick={() => { dismissReferencePreview(); referenceTrigger.current?.focus(); }}>取消同步</button><button type="button" onClick={() => {
            if (!mounted.current || operation.current || referenceContext.current.disabled || referenceContext.current.binding !== referenceBinding || referencePreviewGuard.current !== referenceBinding || referencePreview?.binding !== referenceBinding) return;
            const checked = previewPlanReferenceSync(base, value);
            if (checked.status !== "ready" || checked.prompt !== referencePreview.prompt) { dismissReferencePreview(); return; }
            edit({ ...value, prompt: checked.prompt }); promptEditor.current?.focus(); setNotice("已同步引用编号，其他文字保持原样。请保存方案后再填入或生成。");
          }}>确认同步编号</button></footer>
        </div>}
      </section>}
      <label className="ai-plan-count">生成数量<input aria-label="方案生成数量" type="number" min={1} max={20} value={value.count} onChange={event => edit({ ...value, count: Number(event.target.value) })} /><span className="ai-caption">{submittedVersion ? "本版已确认生成；费用以心影为准" : "仅保存计划，尚未产生生成费用"}</span></label>
    </fieldset>
    {preview && !dirty && !conflict && !targetChanged && preview.planId === base.id && preview.revision === revision && value.materials[preview.index]?.kind === "file" && <AiGenerationMaterialPreview key={`${base.id}:${revision}:${preview.index}`} conversationId={plan.conversationId} planId={base.id} revision={revision} materialIndex={preview.index} label={labels[preview.index]} path={(value.materials[preview.index] as Extract<DirectorMaterialInput, { kind: "file" }>).path} onClose={() => setPreview(null)} />}
    {base.authorizationCount > 0 && <p className="ai-caption">保存时有 {base.authorizationCount} 项素材需要独立授权。填入草稿不会代替授权。</p>}
    {base.workbenchRestoredAt && <p className="ai-target-warning" role="status">工作台已恢复，原生成方案仍保留。请重新保存方案后再确认填入或生成。</p>}
    <AiWorkbenchHistory conversationId={plan.conversationId} revision={revision} disabled={working || busy || dirty || conflict} onWorking={setOperationWorking} onRestored={onRestored ? async result => {
      accept(result.plan); setNotice("");
      try { await onRestored(result); setNotice("工作台已恢复，恢复前草稿另有备份；未上传或生成"); }
      catch (cause) { setError(`工作台已恢复，但页面缓存同步未完成：${userFacingError(cause)}。原方案和备份已保留，请勿重复生成。`); }
    } : undefined} />
    {submission && <AiGenerationSubmissionStatus submission={submission} onChanged={value => onSubmissionChanged?.(value)} />}
    {error && <p className="ai-error" role="alert">{error}</p>}
    <p className="ai-caption" role="status">{submittedVersion ? submission?.status === "submitted" ? "本版已提交，自动执行结束；如需新一批，请保存新版本后重新确认" : submission?.status === "running" ? "正在执行已批准的方案；重复点击不会另开一批" : "本版已有执行记录，请先核对原任务，未自动重提" : notice || (working ? "正在处理方案…" : "填入工作台只修改草稿；确认生成才会上传并提交，可能产生费用")}</p>
    <footer className="ai-plan-actions"><button type="button" disabled={working || conflict} onClick={() => void save()}><Save size={15} />保存方案</button><button type="button" disabled={working || busy || dirty || conflict || targetChanged || Boolean(base.appliedAt) || Boolean(base.workbenchRestoredAt) || submittedVersion || !onApplied} onClick={() => void apply()}>填入工作台</button><button type="button" className="primary" disabled={working || busy || dirty || conflict || targetChanged || Boolean(base.workbenchRestoredAt) || submittedVersion || !onSubmitted} onClick={() => void submit()}><Clapperboard size={16} />{submittedVersion ? "本版已确认" : "确认生成"}</button></footer>
  </section>;
}
