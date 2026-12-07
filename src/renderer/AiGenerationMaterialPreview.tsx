import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { AiGenerationMaterialPreview as Preview } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiLocalMediaPlayer } from "./AiLocalMediaPlayer";
import { ImageDetailPreview } from "./components/ImageDetailViewer";

export interface AiPlanPreviewSelection { planId: string; revision: number; materialIndex: number; label: string; path: string; draft?: boolean }

/** One explicit local read; never mounted for every material or given a remote URL. */
export function AiGenerationMaterialPreview({ conversationId, planId, revision, materialIndex, label, path, onClose, docked = false, draft = false }: {
  conversationId: string; planId: string; revision: number; materialIndex: number; label: string; path: string; onClose(): void; docked?: boolean; draft?: boolean;
}) {
  const [content, setContent] = useState<Preview | null>(null), [error, setError] = useState("");
  const panel = useRef<HTMLElement>(null), heading = useId(), close = useRef(onClose); close.current = onClose;
  const name = path.split(/[\\/]/).at(-1) ?? path;
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.target instanceof Element && event.target.closest(".image-detail-viewer")) return;
      if (docked && !panel.current?.contains(document.activeElement)) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current(); }
      if (!docked && event.key === "Tab") { event.preventDefault(); panel.current?.querySelector<HTMLButtonElement>("button")?.focus(); }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); if ((!docked || panel.current?.contains(document.activeElement)) && previous instanceof HTMLElement && previous.isConnected && !previous.matches(":disabled")) previous.focus(); };
  }, [docked]);
  useEffect(() => {
    const requestId = crypto.randomUUID(); let live = true;
    setContent(null); setError("");
    void window.xinying.ai.previewGenerationMaterial(conversationId, { requestId, revision, materialIndex, ...(draft ? { draft: { path, label } } : {}) }).then(value => {
      if (!live) return;
      if (value.planId !== planId || value.revision !== revision || value.materialIndex !== materialIndex || value.path !== path || value.label !== label || Boolean(value.draft) !== draft) throw Error("素材预览与当前方案不一致，请关闭后重新查看");
      setContent(value);
    }).catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => { live = false; void window.xinying.ai.cancelGenerationMaterialPreview(conversationId, requestId).catch(() => undefined); };
  }, [conversationId, planId, revision, materialIndex, label, path, draft]);
  const contents = <section ref={panel} tabIndex={-1} className={`ai-plan-material-preview${docked ? " ai-plan-material-preview-docked" : ""}`} role={docked ? "region" : "dialog"} aria-modal={docked ? undefined : true} aria-labelledby={heading} aria-busy={!content && !error}>
      <header><div><h2 id={heading}>{label} · {name}</h2><p className="ai-caption">{draft ? "未保存的本地草稿" : `方案版本 ${revision}`} · 仅本机预览，不发送模型、不上传、不审核、不生成</p></div><button type="button" aria-label="关闭素材预览" onClick={onClose}><X size={18} /></button></header>
      <div className="ai-plan-preview-content">
        {error ? <p className="ai-error" role="alert">{error}</p> : !content ? <p role="status">正在读取这一项本地素材…</p> : <>
          {content.sourceVersion && content.kind !== "image" && <AiLocalMediaPlayer conversationId={conversationId} source={{ source: "workspace", path, sourceVersion: content.sourceVersion }} kind={content.kind} name={name} />}
          {content.image && <><ImageDetailPreview src={`data:${content.image.mimeType};base64,${content.image.data}`} name={`${label} ${name}`} caption={`分析预览 · 原素材 ${content.image.originalWidth} × ${content.image.originalHeight}`} /><p className="ai-caption">{content.image.originalWidth} × {content.image.originalHeight} · {content.kind === "video" ? "视频第一张解码画面；不是完整播放，不能据此判断全片人物或授权状态" : "适屏分析预览，原文件及提交顺序不变"}</p>{content.image.warnings.map((warning, index) => <p className="ai-caption" key={index}>{warning}</p>)}</>}
          {content.media && <><p>音频 · {content.media.format}{content.media.durationSeconds !== undefined ? ` · ${content.media.durationSeconds.toFixed(1)} 秒` : ""} · {(content.media.size / 1024 / 1024).toFixed(1)} MB</p><p className="ai-caption">仅查看规格，未播放、转写或分析声音。</p>{content.media.warnings.map((warning, index) => <p className="ai-caption" key={index}>{warning}</p>)}</>}
        </>}
        <p className="ai-caption ai-plan-preview-path">{path}</p>
      </div>
    </section>;
  return docked ? contents : createPortal(<div className="ai-plan-preview-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>{contents}</div>, document.body);
}
