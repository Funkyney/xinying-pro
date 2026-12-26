import { useEffect, useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical, ImagePlus, RefreshCw, Send, Trash2 } from "lucide-react";
import type { GenerationBatch, PlatformResult, Project, ReferenceAsset, ResultReuseInput } from "../../shared/contracts";
import { resultReferenceReviewKey } from "../../shared/result-reuse";
import { modelAspectRatios, modelProfile } from "../../shared/model-profiles";
import { generationModelDisabled, generationModelSuffix, useGenerationModelProfiles } from "../generation-model-store";
import { clearImageEditDraft, loadImageEditDraft, saveImageEditDraft, type ImageEditDraft } from "../image-result-edit-draft";
import { userFacingError } from "../interaction";
import { ImageBackgroundControl } from "./ImageBackgroundControl";
import { ImageOutputFormatControl } from "./ImageOutputFormatControl";
import { registerQuitDraft } from "../quit-drafts";
import { assignMediaLabels, mediaKindFromMime } from "../../shared/media";
import { AdvancedGenerationControls } from "./AdvancedGenerationControls";
import { AI_CHAT_RESULT_MIME, parseChatImageReference, type AiChatImageReference } from "../../shared/ai-chat-references";
import { imageConstraints, imageFileIssue, imageGenerationIssues, imageNetworkAvailable } from "../../shared/image-generation-constraints";
import { ImageModelLimits } from "./ImageModelLimits";
import { GenerationDurationControl } from "./GenerationDurationControl";
import { useImageCapabilities } from "../hooks/use-image-capabilities";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue } from "../../shared/promptless-image-processing";
import { adaptGenerationModelSettings } from "../../shared/generation-model-switch";
import { generationModelAdaptationNote } from "../generation-model-adaptation-note";

function ImageReference({ id, reference, label, index, count, disabled, loading, move, replace, remove }: {
  id: string; reference?: ReferenceAsset; label: string; index: number; count: number; disabled: boolean; loading: boolean;
  move(offset: number): void; replace(): void; remove(): void;
}) {
  const sortable = useSortable({ id, disabled });
  return <li ref={sortable.setNodeRef} className={`image-edit-reference ${sortable.isDragging ? "is-dragging" : ""}`}
    style={{ transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }}>
    <button type="button" className="icon-button" disabled={disabled} aria-label={`拖动参考图 ${index + 1}`} {...sortable.attributes} {...sortable.listeners}><GripVertical size={16} /></button>
    {reference ? reference.mimeType.startsWith("image/") ? <img draggable={false} src={window.xinying.references.mediaUrl(reference.filePath)} alt={reference.name} />
      : reference.mimeType.startsWith("video/") ? <video style={{ width: 56, height: 56, objectFit: "contain" }} src={window.xinying.references.mediaUrl(reference.filePath)} muted playsInline preload="metadata" /> : <span className="image-edit-missing">音频</span>
      : <span className="image-edit-missing">缺失</span>}
    <span className="image-edit-reference-name"><b>{label}</b><small title={reference?.name}>{reference?.name ?? (loading ? "正在恢复本机素材…" : "素材缓存不可用，请替换或移除")}</small></span>
    <div className="image-edit-reference-actions">
      <button type="button" className="icon-button" disabled={disabled || index === 0} aria-label={`上移参考图 ${index + 1}`} onClick={() => move(-1)}><ArrowUp size={14} /></button>
      <button type="button" className="icon-button" disabled={disabled || index === count - 1} aria-label={`下移参考图 ${index + 1}`} onClick={() => move(1)}><ArrowDown size={14} /></button>
      <button type="button" className="icon-button" disabled={disabled} aria-label={`替换参考图 ${index + 1}`} onClick={replace}><RefreshCw size={14} /></button>
      <button type="button" className="icon-button danger" disabled={disabled} aria-label={`移除参考图 ${index + 1}`} onClick={remove}><Trash2 size={14} /></button>
    </div>
  </li>;
}

/** Owns a durable request and a private reference selection, never the workbench. */
export function ImageResultEditor({ result, initial, onClose, onSubmitted, onImportChatImage, submission }: {
  result: PlatformResult; initial: ResultReuseInput; onClose(): void; onSubmitted(count: number): void;
  onImportChatImage?(reference: AiChatImageReference, requestId: string): Promise<ReferenceAsset[]>;
  submission?: { submit(input: ResultReuseInput): Promise<GenerationBatch>; state(requestId: string): Promise<{ batch: GenerationBatch | null; pending: boolean }> };
}) {
  const { models } = useGenerationModelProfiles();
  const image = result.mediaKind === "image", title = image ? "图片" : "视频";
  const [loaded] = useState(() => {
    try { return { draft: loadImageEditDraft(localStorage, result, initial), error: "" }; }
    catch (error) { return { draft: null, error: userFacingError(error) }; }
  });
  const [draft, setDraft] = useState<ImageEditDraft | null>(loaded.draft);
  const [targets, setTargets] = useState<Project[]>([]);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const capabilities = useImageCapabilities(image);
  useEffect(() => {
    let live = true;
    const read = window.xinying.projects?.list;
    if (read) void read().then(items => { if (live) { setTargets(items); setTargetsLoaded(true); } }).catch(() => {});
    return () => { live = false; };
  }, []);
  const current = useRef(draft), alive = useRef(true), working = useRef(false);
  const [imports, setImports] = useState<ReferenceAsset[]>([]);
  const [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const [error, setError] = useState(loaded.error), [cacheError, setCacheError] = useState(false), [queued, setQueued] = useState(0);
  const [dragging, setDragging] = useState(false), [importNote, setImportNote] = useState("");
  const [modelSwitchNote, setModelSwitchNote] = useState("");
  useEffect(() => registerQuitDraft(() => {
    if (working.current) throw Error(`${title}编辑仍在处理，请稍后退出`);
    if (!queued && current.current) saveImageEditDraft(localStorage, current.current);
  }), [queued]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function persist(next: ImageEditDraft) {
    current.current = next; setDraft(next);
    try { saveImageEditDraft(localStorage, next); setCacheError(false); return true; }
    catch { setCacheError(true); setError("本地草稿保存失败；当前输入仍在本窗口，未允许提交。请重试保存后再关闭。"); return false; }
  }
  function change(patch: Partial<ResultReuseInput>) {
    if (!current.current || working.current || current.current.attempted || queued) return;
    persist({ ...current.current, input: { ...current.current.input, ...patch } as ImageEditDraft["input"] });
  }
  async function finish(batch: GenerationBatch) {
    if (!alive.current || !current.current) return;
    setQueued(batch.count);
    try { clearImageEditDraft(localStorage, current.current); }
    catch { setError(`已加入 ${batch.count} 条任务，但草稿清理失败。不会重复提交；可关闭并稍后核对。`); return; }
    // New jobs already own independent snapshots. Cache cleanup cannot alter them.
    await window.xinying.results.discardEditReferences(result.id, current.current.input.requestId).catch(() => undefined);
    if (alive.current) onSubmitted(batch.count);
  }
  async function check() {
    const value = current.current;
    if (!value) return;
    const state = await (submission ? submission.state(value.input.requestId) : window.xinying.results.reuseState(result.id, value.input.requestId));
    if (!alive.current) return;
    if (state.batch) { await finish(state.batch); return; }
    if (state.pending) { setError(`本次${title}编辑仍在确认或导入中，请稍后核对；未创建另一请求。`); return; }
    if (value.attempted) persist({ ...value, attempted: false });
    const references = await window.xinying.results.editReferences(result.id, value.input.requestId);
    if (alive.current) { setImports(references); setReady(true); }
  }
  useEffect(() => {
    alive.current = true;
    void check().catch(cause => { if (alive.current) setError(userFacingError(cause)); });
    return () => { alive.current = false; };
  }, []);
  async function pick(replaceId?: string) {
    const value = current.current;
    if (!value || working.current || !ready || value.attempted) return;
    working.current = true; setBusy(true); setError("");
    try {
      const selected = await window.xinying.results.importEditReferences(result.id, value.input.requestId, Boolean(replaceId));
      if (!alive.current || !selected.length) return;
      setImports(items => [...items, ...selected]);
      const ids = replaceId ? value.input.referenceIds.map(id => id === replaceId ? selected[0].id : id) : [...value.input.referenceIds, ...selected.map(item => item.id)];
      persist({ ...value, input: { ...value.input, referenceIds: ids } });
    } catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { working.current = false; if (alive.current) setBusy(false); }
  }
  async function importChatImage(reference: AiChatImageReference) {
    const value = current.current;
    if (!value || !onImportChatImage || working.current || !ready || value.attempted || queued) return;
    working.current = true; setBusy(true); setError(""); setImportNote("正在添加会话原图…");
    try {
      const selected = await onImportChatImage(reference, value.input.requestId);
      if (!alive.current) return;
      setImports(items => [...items, ...selected]);
      const referenceIds = [...new Set([...value.input.referenceIds, ...selected.map(item => item.id)])];
      if (persist({ ...value, input: { ...value.input, referenceIds } })) setImportNote(`已追加 ${selected.length} 张参考图，可继续拖入或调整顺序。`);
      else setImportNote("");
    } catch (cause) { if (alive.current) { setImportNote(""); setError(userFacingError(cause)); } }
    finally { working.current = false; if (alive.current) setBusy(false); }
  }
  async function submit() {
    const value = current.current;
    if (!value || working.current || !ready || cacheError || value.attempted || queued) return;
    if (image) {
      const issues = imageGenerationIssues(value.input, value.input.referenceIds.length, capabilities);
      const limits = imageConstraints(value.input.modelName, capabilities);
      const selected = new Map([...(result.references ?? []), ...imports].map(item => [item.id, item]));
      if (limits) for (const id of value.input.referenceIds) { const ref = selected.get(id); if (ref) { const issue = imageFileIssue(ref, limits); if (issue) issues.push(issue); } }
      if (issues.length) { setError(issues.join("；")); return; }
    }
    if (!persist({ ...value, attempted: true })) return;
    working.current = true; setBusy(true); setError("");
    try { await finish(await (submission ? submission.submit(value.input) : window.xinying.results.reuse(result.id, value.input))); }
    catch (cause) {
      if (!alive.current) return;
      setError(userFacingError(cause));
      // Local queue insertion is transactional. A read, not a retry, resolves a lost IPC reply.
      try { await check(); } catch { setError(`${userFacingError(cause)}；提交状态尚未核实，请核对本次提交，不要新建请求。`); }
    } finally { working.current = false; if (alive.current) setBusy(false); }
  }
  async function discard() {
    const value = current.current;
    if (!value || busy || value.attempted || queued || !window.confirm("放弃这份重新编辑草稿？原结果、原图和工作台不会改变。")) return;
    try {
      clearImageEditDraft(localStorage, value);
      await window.xinying.results.discardEditReferences(result.id, value.input.requestId);
      if (alive.current) onClose();
    } catch (cause) { if (alive.current) setError(userFacingError(cause)); }
  }
  if (!draft) return <section className="image-result-editor"><p role="alert" className="danger-text">{error}</p><button className="button ghost" onClick={onClose}>收起编辑</button></section>;
  const value = draft.input, disabled = busy || !ready || draft.attempted || Boolean(queued);
  const reviewKey = resultReferenceReviewKey(result, value);
  const reviewPending = Boolean(reviewKey && value.referenceReview !== reviewKey);
  const selectedTarget = targets.find(item => item.id === (value.targetProjectId ?? result.projectId));
  const targetUrl = value.targetProjectId ? value.targetPlatformUrl : String(result.parameters?.platformUrl ?? "");
  const targetChanged = targetsLoaded && (!selectedTarget || selectedTarget.platformUrl !== targetUrl);
  const references = new Map([...(result.references ?? []), ...imports].map(item => [item.id, item]));
  const profile = modelProfile(value.modelName);
  const materialKinds = value.referenceIds.map(id => references.has(id) ? mediaKindFromMime(references.get(id)!.mimeType) : "unknown" as const);
  const limits = image ? imageConstraints(value.modelName, capabilities) : undefined;
  const compatibilityIssues = image ? imageGenerationIssues(value, value.referenceIds.length, capabilities) : [];
  compatibilityIssues.push(...adaptGenerationModelSettings(value, value.modelName, { materialKinds, platformUrl: targetUrl }).blockers);
  const processingIssue = imageProcessingPromptIssue(value, value.prompt);
  if (processingIssue) compatibilityIssues.push(processingIssue);
  const promptAllowed = profile?.officialTaskType === "image_upscale"
    ? !value.prompt.trim() && allowsPromptlessImageProcessing(value, value.referenceIds.map(id => references.has(id) ? mediaKindFromMime(references.get(id)!.mimeType) : null), targetUrl)
    : profile?.promptRequired === false || Boolean(value.prompt.trim());
  if (limits) for (const id of value.referenceIds) { const ref = references.get(id); if (ref) { const issue = imageFileIssue(ref, limits); if (issue) compatibilityIssues.push(issue); } }
  const hasFirstFrame = (value.mode === "image-to-video" || value.mode === "first-last-frame") && value.referenceIds.some(id => references.get(id)?.mimeType.startsWith("image/"));
  const aspectRatios = limits?.aspectRatios ?? modelAspectRatios(profile, value.mode, hasFirstFrame) ?? [];
  const resolutions = limits?.resolutions ?? profile?.resolutions ?? [];
  const catalog = capabilities?.models.find(item => item.name === value.modelName);
  const modelIssue = image ? catalog?.unavailableReason ?? (value.referenceIds.length ? catalog?.localReferenceIssue : undefined)
    ?? (capabilities && !catalog ? "当前官方目录未提供此模型" : undefined) : undefined;
  const labels = assignMediaLabels(value.referenceIds.map(id => references.has(id) ? mediaKindFromMime(references.get(id)!.mimeType) : "unknown"));
  const move = (from: number, to: number) => change({ referenceIds: arrayMove(value.referenceIds, from, to) });
  return <div className="image-result-editor" aria-label={image ? "图片重新编辑" : "视频重新编辑"}>
    <section className="result-detail-section"><span className="eyebrow">PROMPT</span><h3>生成提示词</h3>
      <textarea aria-label="重新编辑提示词" disabled={disabled} value={value.prompt} onChange={event => change({ prompt: event.target.value })} />
    </section>
    <section className={`result-detail-section${onImportChatImage ? " image-edit-dropzone" : ""}`} aria-label="重新编辑参考素材" data-dragging={dragging && !disabled} aria-busy={busy}
      onDragOver={onImportChatImage ? event => {
        if (!event.dataTransfer.types.includes(AI_CHAT_RESULT_MIME)) return;
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = disabled ? "none" : "copy"; setDragging(!disabled);
      } : undefined}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
      onDrop={onImportChatImage ? event => {
        event.preventDefault(); event.stopPropagation(); setDragging(false);
        if (disabled || working.current) return;
        try {
          if (!event.dataTransfer.types.includes(AI_CHAT_RESULT_MIME)) throw Error("请拖入当前会话中已生成的图片；电脑图片仍可点击“添加参考图”选择。");
          void importChatImage(parseChatImageReference(event.dataTransfer.getData(AI_CHAT_RESULT_MIME)));
        } catch (cause) { setError(userFacingError(cause)); }
      } : undefined}><span className="eyebrow">REFERENCES</span><h3>参考素材 <small>{value.referenceIds.length} 项</small></h3>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id || disabled) return;
        const from = value.referenceIds.indexOf(String(active.id)), to = value.referenceIds.indexOf(String(over.id));
        if (from >= 0 && to >= 0) move(from, to);
      }}><SortableContext items={value.referenceIds} strategy={verticalListSortingStrategy}>
        <ol className="image-edit-references" aria-label="重新编辑参考图顺序">{value.referenceIds.map((id, index) => <ImageReference key={id} id={id} reference={references.get(id)} label={labels[index]} index={index} count={value.referenceIds.length} disabled={disabled} loading={!ready}
          move={offset => move(index, index + offset)} replace={() => void pick(id)} remove={() => change({ referenceIds: value.referenceIds.filter(item => item !== id) })} />)}</ol>
      </SortableContext></DndContext>
      <button className="button secondary" disabled={disabled} onClick={() => void pick()}><ImagePlus size={15} />{image ? "添加参考图" : "添加参考素材"}</button>
      {image && <ImageModelLimits modelName={value.modelName} count={value.referenceIds.length} capabilities={capabilities} />}
      {onImportChatImage && <p className="image-edit-drop-hint">{dragging && !disabled ? "松开以追加这张原图" : "也可将会话图片拖到这里添加为参考图"}</p>}
      {importNote && <p className="image-edit-import-note" role="status">{importNote}</p>}
      <p className="result-detail-empty">拖动或用上下箭头排序，替换保留当前位置。提示词不自动改写，改动素材后请核对编号。新增文件仅缓存在本机；有人视频仍须独立授权。</p>
      {reviewKey && <label className="result-audio-toggle"><input type="checkbox" aria-label="确认素材引用" disabled={disabled}
        checked={!reviewPending} onChange={event => change({ referenceReview: event.target.checked ? reviewKey : undefined })} />已核对每个素材编号与提示词的对应关系</label>}
    </section>
    <section className="result-detail-section"><h3>生成目标</h3>
      <label>项目与已绑定会话<select aria-label="重新编辑生成目标" disabled={disabled} value={value.targetProjectId ?? ""} onChange={event => {
        const target = targets.find(item => item.id === event.target.value);
        change({ targetProjectId: target?.id, targetPlatformUrl: target?.platformUrl });
      }}><option value="">原生成会话</option>{targets.filter(item => item.platformUrl).map(item => <option key={item.id} value={item.id}>{item.name} · 当前绑定会话</option>)}</select></label>
      <p className="result-detail-empty" style={{ overflowWrap: "anywhere" }}>{targetUrl}</p>
      {targetChanged && <p role="status">此目标的绑定已变化，请在上方明确选择当前目标后再提交。</p>}
      <p className="result-detail-empty">只读取原结果的素材和参数；新任务发往上述目标。不自动切换官方 MCP 绑定，绑定不一致时会在上传前停止。</p>
    </section>
    <section className="result-detail-section"><span className="eyebrow">PARAMETERS</span><h3>生成参数</h3>
      <fieldset className="result-reuse-form" disabled={disabled} aria-label="重新编辑参数">
        <label>{image ? "图片模型" : "视频模型"}<select aria-label={image ? "图片模型" : "视频模型"} value={value.modelName} onChange={event => {
          if (disabled || event.target.value === value.modelName) return;
          const adapted = adaptGenerationModelSettings(value, event.target.value, { materialKinds, platformUrl: targetUrl });
          change(adapted.settings); setModelSwitchNote(generationModelAdaptationNote(adapted));
        }}>{!models.some(item => item.name === value.modelName) && <option value={value.modelName} disabled>{value.modelName} · 原选择保留</option>}{models.filter(item => image ? item.outputKind === "image" : item.outputKind !== "image").map(item => <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name)}>{item.name}{generationModelSuffix(item.name)}</option>)}</select></label>
        {!image && <label>生成模式<select aria-label="生成模式" value={value.mode} onChange={event => change({ mode: event.target.value as ResultReuseInput["mode"] })}>{[...new Set([...(profile?.modes ?? []), value.mode])].map(mode => <option key={mode} value={mode}>{{ "text-to-video": "文生视频", "image-to-video": "图生视频", "reference-to-video": "全能参考", "first-last-frame": "首尾帧", "image-generation": "生图" }[mode]}</option>)}</select></label>}
        <label>比例<select aria-label="比例" disabled={profile?.parameterSupport?.aspect === false} value={value.aspectRatio} onChange={event => change({ aspectRatio: event.target.value })}>{!aspectRatios.includes(value.aspectRatio) && <option value={value.aspectRatio} disabled>{value.aspectRatio}（原参数保留，需核对）</option>}{aspectRatios.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>分辨率<select aria-label="分辨率" disabled={profile?.parameterSupport?.resolution === false} value={value.resolution} onChange={event => change({ resolution: event.target.value })}>{!resolutions.includes(value.resolution) && <option value={value.resolution} disabled>{value.resolution}（原参数保留，需核对）</option>}{resolutions.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>独立任务数<input aria-label="独立任务数" type="number" min="1" max="20" value={value.count} onChange={event => change({ count: Number(event.target.value) })} /></label>
        {image ? <><ImageBackgroundControl modelName={value.modelName} value={value.imageBackground} capabilities={capabilities} onChange={imageBackground => change({ imageBackground })} /><ImageOutputFormatControl modelName={value.modelName} value={value.imageOutputFormat} onChange={imageOutputFormat => change({ imageOutputFormat })} /></> : <>
          <label>时长（秒）<GenerationDurationControl profile={profile} value={value.duration} onChange={duration => change({ duration })} /></label>
          <label>视频格式<select aria-label="视频格式" disabled={profile?.parameterSupport?.videoFormat === false && value.videoFormat === "mp4"} value={value.videoFormat} onChange={event => change({ videoFormat: event.target.value as ResultReuseInput["videoFormat"] })}>{profile?.parameterSupport?.videoFormat === false ? <>{value.videoFormat !== "mp4" && <option value={value.videoFormat} disabled>{value.videoFormat.toUpperCase()}（原参数保留，需核对）</option>}<option value="mp4">模型默认输出</option></> : [...new Set([...(profile?.videoFormats ?? []), value.videoFormat])].map(format => <option key={format}>{format}</option>)}</select></label>
          <label className="result-audio-toggle"><input type="checkbox" disabled={profile?.controlSupport?.audioEnabled === false} checked={value.audioEnabled} onChange={event => change({ audioEnabled: event.target.checked })} />生成声音</label>
          <AdvancedGenerationControls value={value} onChange={change} />
        </>}
        <label className="result-audio-toggle"><input type="checkbox" checked={value.networkEnabled} disabled={image && !value.networkEnabled && !imageNetworkAvailable(value.modelName, capabilities)} onChange={event => change({ networkEnabled: event.target.checked })} />联网搜索{image && !imageNetworkAvailable(value.modelName, capabilities) && "（当前通道不可开启）"}</label>
        {image && <><p className="result-reuse-note">参考图按所选图片模型的官方规则处理，无需先注册视频角色库；官方内容审核仍生效。</p>
        <label className="result-audio-toggle"><input type="checkbox" checked={value.promptOptimizer} disabled={profile?.controlSupport?.promptOptimizer === false || !value.promptOptimizer && catalog?.promptOptimizer !== true} onChange={event => change({ promptOptimizer: event.target.checked })} />提示词优化{profile?.controlSupport?.promptOptimizer === false ? "（仅支持官方默认）" : catalog?.promptOptimizer !== true && "（当前模型未确认支持）"}</label>
        <AdvancedGenerationControls value={value} onChange={change} showInspiration={false} defaultsOnly /></>}
        <p className="result-reuse-note">在所选目标创建新任务，不改动原结果和工作台。每条出图数量以官方契约为准；审核或参数无法等效传递时停止。</p>
      </fieldset>
      {modelSwitchNote && <p className="result-reuse-note" role="status">{modelSwitchNote}</p>}
      {modelIssue && <p className="result-reuse-note" role="status">{modelIssue}；未上传或自动替换模型。</p>}
      {compatibilityIssues.length > 0 && <div role="status" aria-label={image ? "图片参数需要调整" : "视频参数需要调整"}>{[...new Set(compatibilityIssues)].map(issue => <p className="result-reuse-note" key={issue}>{issue}</p>)}</div>}
    </section>
    {error && <p role="alert" className="danger-text">{error}</p>}
    {queued > 0 && <p role="status">已加入 {queued} 条任务，不代表官方已开始生成；请在任务队列查看实际状态。</p>}
    {cacheError && <button className="button secondary" disabled={busy} onClick={() => { if (current.current && persist(current.current)) setError(""); }}>重试保存草稿</button>}
    {(draft.attempted || (!ready && !busy)) && !queued && <button className="button secondary" disabled={busy} onClick={() => { void check().catch(cause => setError(userFacingError(cause))); }}>核对本次提交</button>}
    <div className="result-reuse-actions">
      <button className="button ghost" disabled={busy} onClick={onClose}>收起编辑</button>
      <button className="button primary" disabled={disabled || cacheError || reviewPending || targetChanged || Boolean(modelIssue) || compatibilityIssues.length > 0 || !promptAllowed || !Number.isInteger(value.count) || value.count < 1 || value.count > 20 || value.referenceIds.some(id => !references.has(id))} onClick={() => void submit()}><Send size={16} />{busy ? "正在准备素材与提交…" : `提交生成 ${value.count} 条`}</button>
      <button className="button ghost image-edit-discard" disabled={disabled || cacheError} onClick={() => void discard()}>放弃草稿</button>
    </div>
    <p className="result-detail-empty">草稿已独立保存在本机；收起或关闭结果后可继续编辑。移除参考图不会删除原文件。</p>
  </div>;
}
