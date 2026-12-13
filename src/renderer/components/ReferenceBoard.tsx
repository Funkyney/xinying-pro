import { useMemo } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CheckCircle2, FileAudio2, GripVertical, ImagePlus, LoaderCircle, RefreshCw, ShieldAlert, Trash2, UserRoundCheck, Video } from "lucide-react";
import type { PlatformPortrait, ReferenceAsset, ReferenceRole } from "../../shared/contracts";
import { parseMaterialKey, portraitMaterialKey, referenceMaterialKey } from "../../shared/material-order";
import { assignMediaLabels, mediaKindFromMime } from "../../shared/media";
import type { XinyingModelProfile } from "../../shared/model-profiles";
import { VideoAuthorizationStatus } from "./VideoAuthorizationStatus";
import { ReferenceTile } from "./ReferenceTile";

const roleLabels: Record<ReferenceRole, string> = {
  "first-frame": "首帧",
  "last-frame": "尾帧",
  character: "角色",
  scene: "场景",
  product: "产品",
  style: "风格",
  motion: "动作",
  other: "其他",
};

function sortableStyle(sortable: ReturnType<typeof useSortable>) {
  return {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
    opacity: sortable.isDragging ? 0.55 : 1,
    zIndex: sortable.isDragging ? 5 : undefined,
  };
}

interface ReferenceCardProps {
  asset: ReferenceAsset;
  label: string;
  onRole: (id: string, role: ReferenceRole) => void;
  onReplace: (id: string) => void;
  onAuthorize: (asset: ReferenceAsset) => void;
  onRemove: (id: string) => void;
  authorizationState: ReferenceAuthorizationState;
  nativeImageAudit?: boolean;
  imageGeneration?: boolean;
  tiles?: boolean;
}

export interface ReferenceAuthorizationState {
  status: "idle" | "authorizing" | "authorized" | "needs-human" | "failed";
  message?: string;
}

function ReferenceCard({ asset, label, onRole, onReplace, onAuthorize, onRemove, authorizationState, nativeImageAudit, imageGeneration, tiles }: ReferenceCardProps) {
  const sortable = useSortable({ id: referenceMaterialKey(asset.id) });
  const stopPointerPropagation = (event: React.PointerEvent<HTMLButtonElement>) => event.stopPropagation();
  const kind = mediaKindFromMime(asset.mimeType);
  const nativeAudit = kind === "image" && (nativeImageAudit || imageGeneration);
  const canAuthorize = !nativeAudit && kind !== "audio" && (authorizationState.status === "idle" || authorizationState.status === "failed");
  const authorizationLabel = nativeAudit ? imageGeneration ? "图片参考 · 官方审核" : "提交后官方自动审核" : authorizationState.status === "authorizing" ? "授权中"
    : authorizationState.status === "authorized" ? "已授权"
      : authorizationState.status === "needs-human" ? "需要处理"
        : authorizationState.status === "failed" ? "重新授权"
          : "授权为虚拟人像";
  const AuthorizationIcon = nativeAudit ? UserRoundCheck : authorizationState.status === "authorizing" ? LoaderCircle
    : authorizationState.status === "authorized" ? CheckCircle2
      : authorizationState.status === "needs-human" ? ShieldAlert
        : UserRoundCheck;
  if (tiles) return <article ref={sortable.setNodeRef} style={sortableStyle(sortable)} className="reference-card" data-presentation="tiles">
    <ReferenceTile name={asset.name} label={label}
      media={kind === "video" ? <video src={window.xinying.references.mediaUrl(asset.filePath)} muted preload="metadata" /> : kind === "audio" ? <div className="reference-tile-audio"><FileAudio2 size={30} /></div> : <img src={window.xinying.references.mediaUrl(asset.filePath)} alt={asset.name} />}
      grip={<button type="button" className="drag-handle" {...sortable.attributes} {...sortable.listeners} title="拖动调整最终参考素材顺序"><GripVertical size={17} /></button>}
      tools={<><button type="button" className="reference-tile-replace" onPointerDown={stopPointerPropagation} onClick={() => onReplace(asset.id)} aria-label={`替换素材：${asset.name}`} title="替换但保留编号"><RefreshCw size={14} /></button><button type="button" className="reference-tile-remove" onPointerDown={stopPointerPropagation} onClick={() => onRemove(asset.id)} aria-label={`移除素材：${asset.name}`} title="从当前项目移除"><Trash2 size={14} /></button></>}
    >
      {kind === "audio" ? <audio src={window.xinying.references.mediaUrl(asset.filePath)} controls preload="metadata" /> : <label>素材用途<select aria-label={`${label} 素材用途`} value={asset.role} onChange={event => onRole(asset.id, event.target.value as ReferenceRole)}>{Object.entries(roleLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>}
      {!asset.videoAuthorization && canAuthorize && <button type="button" className="button ghost" onClick={() => onAuthorize(asset)}>人物素材授权</button>}
    </ReferenceTile>
  </article>;
  return (
    <article ref={sortable.setNodeRef} style={sortableStyle(sortable)} className="reference-card">
      <div className="reference-preview">
        {kind === "video" ? <video src={window.xinying.references.mediaUrl(asset.filePath)} muted preload="metadata" />
          : kind === "audio" ? <div className="audio-reference-preview"><FileAudio2 size={34} /><audio src={window.xinying.references.mediaUrl(asset.filePath)} controls preload="metadata" /></div>
            : <img src={window.xinying.references.mediaUrl(asset.filePath)} alt={asset.name} />}
        <span className="reference-index">{label}</span>
        <button className="drag-handle" {...sortable.attributes} {...sortable.listeners} title="拖动调整最终参考素材顺序">
          <GripVertical size={17} />
        </button>
      </div>
      <div className="reference-meta">
        <strong title={asset.name}>{asset.name}</strong>
        {kind === "audio" ? <span className="media-role-chip">音频参考</span>
          : <select value={asset.role} onChange={(event) => onRole(asset.id, event.target.value as ReferenceRole)}>
              {Object.entries(roleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>}
      </div>
      <div className="reference-actions">
        {kind === "video" && asset.videoAuthorization ? <VideoAuthorizationStatus state={asset.videoAuthorization} /> : <button type="button" className={`authorize-reference-button authorization-${nativeAudit ? "idle" : authorizationState.status}`} disabled={!canAuthorize} onPointerDown={stopPointerPropagation} onClick={() => onAuthorize(asset)} title={nativeAudit ? imageGeneration ? "按所选图片模型的参考规则提交，无需先注册视频角色库；官方内容审核仍会生效" : "图片会作为参考图直接上传，提交时由官网自动审核；不代表已经审核通过" : kind === "audio" ? "音频不能授权为虚拟人像" : authorizationState.message || (canAuthorize ? "将这项图片或视频素材加入虚拟人像库并完成授权" : authorizationLabel)}><AuthorizationIcon size={14} className={!nativeAudit && authorizationState.status === "authorizing" ? "spinning" : undefined} />{kind === "audio" ? "不可授权" : authorizationLabel}</button>}
        <button type="button" className="icon-button" onPointerDown={stopPointerPropagation} onClick={() => onReplace(asset.id)} title="替换但保留编号"><RefreshCw size={15} /></button>
        <button type="button" className="icon-button danger" onPointerDown={stopPointerPropagation} onClick={() => onRemove(asset.id)} title="从当前项目删除这项参考素材"><Trash2 size={15} /></button>
      </div>
    </article>
  );
}

function PortraitReferenceCard({ portrait, label, onRemove, tiles }: { portrait: PlatformPortrait; label: string; onRemove: (id: string) => void; tiles?: boolean }) {
  const sortable = useSortable({ id: portraitMaterialKey(portrait.id) });
  if (tiles) return <article ref={sortable.setNodeRef} style={sortableStyle(sortable)} className="reference-card portrait-reference-card" data-presentation="tiles"><ReferenceTile name={portrait.displayName} label={label} media={<img src={portrait.previewUrl} alt={portrait.displayName} />} grip={<button type="button" className="drag-handle" {...sortable.attributes} {...sortable.listeners} title="拖动调整最终 @图顺序"><GripVertical size={17} /></button>} tools={<button type="button" className="reference-tile-remove" onPointerDown={event => event.stopPropagation()} onClick={() => onRemove(portrait.id)} aria-label={`移除素材：${portrait.displayName}`} title="从参考素材移除，不删除心影角色"><Trash2 size={14} /></button>} /></article>;
  return (
    <article ref={sortable.setNodeRef} style={sortableStyle(sortable)} className="reference-card portrait-reference-card">
      <div className="reference-preview">
        <img src={portrait.previewUrl} alt={portrait.displayName} />
        <span className="reference-index">{label}</span>
        {portrait.mediaKind === "video" && <span className="portrait-video-badge"><Video size={12} />视频角色</span>}
        <span className="authorized-material-badge"><UserRoundCheck size={12} />已授权</span>
        <button className="drag-handle" {...sortable.attributes} {...sortable.listeners} title="拖动调整最终 @图顺序">
          <GripVertical size={17} />
        </button>
      </div>
      <div className="reference-meta portrait-reference-meta">
        <strong title={portrait.displayName}>{portrait.displayName}</strong>
        <span>心影虚拟人像</span>
      </div>
      <div className="reference-actions portrait-reference-actions">
        <span>无需重复上传</span>
        <button type="button" className="icon-button danger" onPointerDown={(event) => event.stopPropagation()} onClick={() => onRemove(portrait.id)} title="从上方参考素材中移除（不会删除心影角色）"><Trash2 size={15} /></button>
      </div>
    </article>
  );
}

interface ReferenceBoardProps {
  presentation?: "tiles";
  assets: ReferenceAsset[];
  portraits: PlatformPortrait[];
  materialOrder: string[];
  onAdd: () => void;
  onBatchReplace: () => void;
  onReorder: (ids: string[]) => void;
  onRole: (id: string, role: ReferenceRole) => void;
  onReplace: (id: string) => void;
  onAuthorize: (asset: ReferenceAsset) => void;
  onRemove: (id: string) => void;
  onRemovePortrait: (id: string) => void;
  authorizationStates: Record<string, ReferenceAuthorizationState>;
  materialLimits?: XinyingModelProfile["materialLimits"];
  nativeImageAudit?: boolean;
  imageGeneration?: boolean;
}

export function ReferenceBoard(props: ReferenceBoardProps) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const referencesById = useMemo(() => new Map(props.assets.map((asset) => [asset.id, asset])), [props.assets]);
  const portraitsById = useMemo(() => new Map(props.portraits.map((portrait) => [portrait.id, portrait])), [props.portraits]);
  const ids = useMemo(() => props.materialOrder.filter((key) => {
    const item = parseMaterialKey(key);
    return item?.kind === "reference" ? referencesById.has(item.id) : item?.kind === "portrait" ? portraitsById.has(item.id) : false;
  }), [props.materialOrder, referencesById, portraitsById]);
  const counts = useMemo(() => ids.reduce((result, key) => {
    const item = parseMaterialKey(key);
    const kind = item?.kind === "portrait"
      ? portraitsById.get(item.id)?.mediaKind ?? "image"
      : item?.kind === "reference"
        ? mediaKindFromMime(referencesById.get(item.id)?.mimeType ?? "")
        : "image";
    result[kind === "unknown" ? "image" : kind] += 1;
    return result;
  }, { image: 0, video: 0, audio: 0 }), [ids, portraitsById, referencesById]);
  const exceedsLimits = Boolean(props.materialLimits && (
    ids.length > props.materialLimits.maxTotal
    || counts.image > props.materialLimits.image
    || counts.video > props.materialLimits.video
    || counts.audio > props.materialLimits.audio
  ));

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    props.onReorder(arrayMove(ids, from, to));
  };

  return (
    <section className="panel reference-board" data-presentation={props.presentation}>
      <div className="panel-heading">
        <div>
          <span className="eyebrow">APP CREATIVE ORDER</span>
          <h2>{props.presentation === "tiles" ? "参考素材" : "参考素材 · APP 创作编号"}</h2>
          {props.presentation !== "tiles" && <p>本地素材与已授权人像可混合排序；图片、视频、音频分别编号，官方 MCP 按明确映射提交。</p>}
        </div>
        <div className="heading-actions">
          {props.materialLimits && <span className={`material-limit-counter ${exceedsLimits ? "over" : ""}`} title={`上限：${props.materialLimits.image} 图 / ${props.materialLimits.video} 视频 / ${props.materialLimits.audio} 音频`}><strong>{ids.length} / {props.materialLimits.maxTotal}</strong><small>{counts.image} 图 · {counts.video} 视频 · {counts.audio} 音频</small></span>}
          <button className="button ghost" disabled={!props.assets.length} onClick={props.onBatchReplace}><RefreshCw size={16} />批量替换本地素材</button>
          <button className="button secondary" onClick={props.onAdd}><ImagePlus size={16} />添加图片/视频/音频</button>
        </div>
      </div>
      {props.presentation !== "tiles" && props.portraits.length > 1 && <div className="platform-order-notice"><ShieldAlert size={16} /><span><strong>已授权人像也按当前创作顺序绑定</strong>提交前核对各类编号与提示词；无法确认素材映射时会停止，不依赖官网卡片的显示顺序。</span></div>}
      {ids.length ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={ids} strategy={rectSortingStrategy}>
            <div className="reference-grid">
              {(() => {
                const labels = assignMediaLabels(ids.map((key) => {
                  const item = parseMaterialKey(key);
                  if (item?.kind === "portrait") return portraitsById.get(item.id)?.mediaKind ?? "unknown";
                  const asset = item?.kind === "reference" ? referencesById.get(item.id) : undefined;
                  return asset ? mediaKindFromMime(asset.mimeType) : "unknown";
                }));
                return ids.map((key, index) => {
                const item = parseMaterialKey(key);
                if (item?.kind === "portrait") {
                  const portrait = portraitsById.get(item.id);
                  return portrait ? <PortraitReferenceCard key={key} portrait={portrait} label={labels[index]} onRemove={props.onRemovePortrait} tiles={props.presentation === "tiles"} /> : null;
                }
                const asset = item?.kind === "reference" ? referencesById.get(item.id) : undefined;
                return asset ? <ReferenceCard tiles={props.presentation === "tiles"} nativeImageAudit={props.nativeImageAudit} imageGeneration={props.imageGeneration} key={key} asset={asset} label={labels[index]} onRole={props.onRole} onReplace={props.onReplace} onAuthorize={props.onAuthorize} onRemove={props.onRemove} authorizationState={props.authorizationStates[asset.id] ?? { status: "idle" }} /> : null;
              });
              })()}
            </div>
          </SortableContext>
        </DndContext>
      ) : (
        <button className="empty-drop" onClick={props.onAdd}>
          <ImagePlus size={28} />
          <strong>添加图片、视频、音频，或点击下方已授权虚拟人像</strong>
          <span>加入后会按媒体类型分别编号，并支持任意混排</span>
        </button>
      )}
    </section>
  );
}
