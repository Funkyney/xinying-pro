import { useEffect, useRef, useState } from "react";
import { Film, ImageOff, Image as ImageIcon, Music2, UserRound } from "lucide-react";
import type { AiGenerationMaterialPreviewInput } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

// Decode only one visible thumbnail at a time. Leave the other IPC/decoder
// slot free for a deliberate full preview; never create 50 video players.
let running = false;
const queue: Array<() => Promise<void>> = [];
function pump() {
  if (running || !queue.length) return;
  running = true;
  void queue.shift()!().finally(() => { running = false; pump(); });
}

export function AiPlanMaterialThumbnail({ conversationId, planId, revision, index, label, path, kind, enabled, onImageReady }: {
  conversationId: string; planId: string; revision: number; index: number; label: string;
  path?: string; kind: string; enabled: boolean;
  onImageReady?(url: string | null): void;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [image, setImage] = useState<{ binding: string; url: string } | null>(null);
  const [error, setError] = useState<{ binding: string; text: string } | null>(null);
  // The component's stable material key travels with a reorder. Pixels belong
  // to the exact path + saved version, not the changing display index/label.
  const binding = JSON.stringify([conversationId, planId, revision, path]);
  const request = useRef({ index, label }); request.current = { index, label };
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: "100px" });
    observer.observe(element.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || !enabled || !path || kind !== "image" && kind !== "video" || image?.binding === binding) return;
    let live = true, pending = false;
    const requestId = crypto.randomUUID();
    const task = async () => {
      if (!live) return;
      const current = request.current;
      const input: AiGenerationMaterialPreviewInput = { requestId, revision, materialIndex: current.index, thumbnail: true, draft: { path, label: current.label } };
      try {
        pending = true;
        const value = await window.xinying.ai.previewGenerationMaterial(conversationId, input);
        if (!live) return;
        if (value.planId !== planId || value.revision !== revision || value.materialIndex !== current.index || value.path !== path || value.label !== current.label || !value.draft || value.kind !== kind || !value.image) throw Error("缩略图与当前素材不一致");
        setImage({ binding, url: `data:${value.image.mimeType};base64,${value.image.data}` }); setError(null);
      } catch (cause) { if (live) setError({ binding, text: userFacingError(cause) }); }
      finally { pending = false; }
    };
    queue.push(task); pump();
    return () => {
      live = false;
      const position = queue.indexOf(task); if (position >= 0) queue.splice(position, 1);
      if (pending) void window.xinying.ai.cancelGenerationMaterialPreview?.(conversationId, requestId).catch(() => undefined);
    };
  }, [binding, visible, enabled, kind]);
  const url = image?.binding === binding ? image.url : null;
  useEffect(() => { onImageReady?.(url); }, [url, onImageReady]);
  const failure = error?.binding === binding ? error.text : null;
  const Icon = failure ? ImageOff : !path ? UserRound : kind === "video" ? Film : kind === "audio" ? Music2 : ImageIcon;
  return <span ref={element} className={`ai-plan-thumbnail-content ai-plan-thumbnail-${kind}`} title={failure ?? undefined}>
    {url ? <img src={url} alt="" draggable={false} /> : <span className="ai-plan-thumbnail-fallback"><Icon size={26} strokeWidth={1.4} /><small>{failure ? "预览不可用" : !path ? "已授权人像" : kind === "audio" ? "音频" : enabled && visible ? "载入预览…" : "本机素材"}</small></span>}
    {url && kind === "video" && <Film className="ai-plan-thumbnail-kind" size={15} />}
  </span>;
}
