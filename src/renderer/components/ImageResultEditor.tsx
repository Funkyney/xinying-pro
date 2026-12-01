import { useEffect, useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical, ImagePlus, RefreshCw, Send, Trash2 } from "lucide-react";
import type { GenerationBatch, PlatformResult, ReferenceAsset, ResultReuseInput } from "../../shared/contracts";
import { modelProfile, XINYING_MODEL_PROFILES } from "../../shared/model-profiles";
import { clearImageEditDraft, loadImageEditDraft, saveImageEditDraft, type ImageEditDraft } from "../image-result-edit-draft";
import { userFacingError } from "../interaction";
import { ImageBackgroundControl } from "./ImageBackgroundControl";
import { registerQuitDraft } from "../quit-drafts";

function ImageReference({ id, reference, index, count, disabled, loading, move, replace, remove }: {
  id: string; reference?: ReferenceAsset; index: number; count: number; disabled: boolean; loading: boolean;
  move(offset: number): void; replace(): void; remove(): void;
}) {
  const sortable = useSortable({ id, disabled });
  return <li ref={sortable.setNodeRef} className={`image-edit-reference ${sortable.isDragging ? "is-dragging" : ""}`}
    style={{ transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }}>
    <button type="button" className="icon-button" disabled={disabled} aria-label={`拖动参考图 ${index + 1}`} {...sortable.attributes} {...sortable.listeners}><GripVertical size={16} /></button>
    {reference ? <img draggable={false} src={window.xinying.references.mediaUrl(reference.filePath)} alt={reference.name} /> : <span className="image-edit-missing">缺失</span>}
    <span className="image-edit-reference-name"><b>@图{index + 1}</b><small title={reference?.name}>{reference?.name ?? (loading ? "正在恢复本机素材…" : "素材缓存不可用，请替换或移除")}</small></span>
    <div className="image-edit-reference-actions">
      <button type="button" className="icon-button" disabled={disabled || index === 0} aria-label={`上移参考图 ${index + 1}`} onClick={() => move(-1)}><ArrowUp size={14} /></button>
      <button type="button" className="icon-button" disabled={disabled || index === count - 1} aria-label={`下移参考图 ${index + 1}`} onClick={() => move(1)}><ArrowDown size={14} /></button>
      <button type="button" className="icon-button" disabled={disabled} aria-label={`替换参考图 ${index + 1}`} onClick={replace}><RefreshCw size={14} /></button>
      <button type="button" className="icon-button danger" disabled={disabled} aria-label={`移除参考图 ${index + 1}`} onClick={remove}><Trash2 size={14} /></button>
    </div>
  </li>;
}

/** Owns a durable request and a private reference selection, never the workbench. */
export function ImageResultEditor({ result, initial, onClose, onSubmitted }: {
  result: PlatformResult; initial: ResultReuseInput; onClose(): void; onSubmitted(count: number): void;
}) {
  const [loaded] = useState(() => {
    try { return { draft: loadImageEditDraft(localStorage, result, initial), error: "" }; }
    catch (error) { return { draft: null, error: userFacingError(error) }; }
  });
  const [draft, setDraft] = useState<ImageEditDraft | null>(loaded.draft);
  const current = useRef(draft), alive = useRef(true), working = useRef(false);
  const [imports, setImports] = useState<ReferenceAsset[]>([]);
  const [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const [error, setError] = useState(loaded.error), [cacheError, setCacheError] = useState(false), [queued, setQueued] = useState(0);
  useEffect(() => registerQuitDraft(() => {
    if (working.current) throw Error("图片编辑仍在处理，请稍后退出");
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
    const state = await window.xinying.results.reuseState(result.id, value.input.requestId);
    if (!alive.current) return;
    if (state.batch) { await finish(state.batch); return; }
    if (state.pending) { setError("本次图片编辑仍在确认或导入中，请稍后核对；未创建另一请求。"); return; }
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
  async function submit() {
    const value = current.current;
    if (!value || working.current || !ready || cacheError || value.attempted || queued) return;
    if (!persist({ ...value, attempted: true })) return;
    working.current = true; setBusy(true); setError("");
    try { await finish(await window.xinying.results.reuse(result.id, value.input)); }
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
  const references = new Map([...(result.references ?? []), ...imports].map(item => [item.id, item]));
  const profile = modelProfile(value.modelName);
  const move = (from: number, to: number) => change({ referenceIds: arrayMove(value.referenceIds, from, to) });
  return <div className="image-result-editor" aria-label="图片重新编辑">
    <section className="result-detail-section"><span className="eyebrow">PROMPT</span><h3>生成提示词</h3>
      <textarea aria-label="重新编辑提示词" disabled={disabled} value={value.prompt} onChange={event => change({ prompt: event.target.value })} />
    </section>
    <section className="result-detail-section"><span className="eyebrow">REFERENCES</span><h3>参考素材 <small>{value.referenceIds.length} 项</small></h3>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id || disabled) return;
        const from = value.referenceIds.indexOf(String(active.id)), to = value.referenceIds.indexOf(String(over.id));
        if (from >= 0 && to >= 0) move(from, to);
      }}><SortableContext items={value.referenceIds} strategy={verticalListSortingStrategy}>
        <ol className="image-edit-references" aria-label="重新编辑参考图顺序">{value.referenceIds.map((id, index) => <ImageReference key={id} id={id} reference={references.get(id)} index={index} count={value.referenceIds.length} disabled={disabled} loading={!ready}
          move={offset => move(index, index + offset)} replace={() => void pick(id)} remove={() => change({ referenceIds: value.referenceIds.filter(item => item !== id) })} />)}</ol>
      </SortableContext></DndContext>
      <button className="button secondary" disabled={disabled} onClick={() => void pick()}><ImagePlus size={15} />添加参考图</button>
      <p className="result-detail-empty">拖动或用上下箭头排序，替换保留当前位置。编号会更新，提示词不自动改写，请核对 @图N。新增图片仅缓存在本机，提交后才按已确认的官方审核能力处理。</p>
    </section>
    <section className="result-detail-section"><span className="eyebrow">PARAMETERS</span><h3>生成参数</h3>
      <fieldset className="result-reuse-form" disabled={disabled} aria-label="重新编辑参数">
        <label>图片模型<select aria-label="图片模型" value={value.modelName} onChange={event => change({ modelName: event.target.value })}>{XINYING_MODEL_PROFILES.filter(item => item.outputKind === "image").map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
        <label>比例<select aria-label="比例" value={value.aspectRatio} onChange={event => change({ aspectRatio: event.target.value })}>{[...new Set([...(profile?.aspectRatios ?? []), value.aspectRatio])].map(item => <option key={item}>{item}</option>)}</select></label>
        <label>分辨率<select aria-label="分辨率" value={value.resolution} onChange={event => change({ resolution: event.target.value })}>{[...new Set([...(profile?.resolutions ?? []), value.resolution])].map(item => <option key={item}>{item}</option>)}</select></label>
        <label>独立任务数<input aria-label="独立任务数" type="number" min="1" max="20" value={value.count} onChange={event => change({ count: Number(event.target.value) })} /></label>
        <ImageBackgroundControl modelName={value.modelName} value={value.imageBackground} onChange={imageBackground => change({ imageBackground })} />
        <label className="result-audio-toggle"><input type="checkbox" checked={value.networkEnabled} onChange={event => change({ networkEnabled: event.target.checked })} />联网搜索</label>
        <label className="result-audio-toggle"><input type="checkbox" checked={value.autoPortraitAudit} onChange={event => change({ autoPortraitAudit: event.target.checked })} />自动图片人像审核</label>
        <label className="result-audio-toggle"><input type="checkbox" checked={value.promptOptimizer} onChange={event => change({ promptOptimizer: event.target.checked })} />提示词优化</label>
        <p className="result-reuse-note">在原项目／会话中创建新任务，不改动原结果和工作台。每条出图数量以官方契约为准；审核或参数无法等效传递时停止，不关闭审核兜底。</p>
      </fieldset>
    </section>
    {error && <p role="alert" className="danger-text">{error}</p>}
    {queued > 0 && <p role="status">已加入 {queued} 条任务，不代表官方已开始生成；请在任务队列查看实际状态。</p>}
    {cacheError && <button className="button secondary" disabled={busy} onClick={() => { if (current.current && persist(current.current)) setError(""); }}>重试保存草稿</button>}
    {(draft.attempted || (!ready && !busy)) && !queued && <button className="button secondary" disabled={busy} onClick={() => { void check().catch(cause => setError(userFacingError(cause))); }}>核对本次提交</button>}
    <div className="result-reuse-actions">
      <button className="button ghost" disabled={busy} onClick={onClose}>收起编辑</button>
      <button className="button primary" disabled={disabled || cacheError || !value.prompt.trim() || !Number.isInteger(value.count) || value.count < 1 || value.count > 20 || value.referenceIds.some(id => !references.has(id))} onClick={() => void submit()}><Send size={16} />{busy ? "处理中…" : `提交生成 ${value.count} 条`}</button>
      <button className="button ghost image-edit-discard" disabled={disabled || cacheError} onClick={() => void discard()}>放弃草稿</button>
    </div>
    <p className="result-detail-empty">草稿已独立保存在本机；收起或关闭结果后可继续编辑。移除参考图不会删除原文件。</p>
  </div>;
}
