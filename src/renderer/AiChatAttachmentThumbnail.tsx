import { useEffect, useRef, useState } from "react";
import { Image, Music, Video } from "lucide-react";
import type { AiAttachment } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

// One visible local decode at a time; no model, network upload or media player.
let decoding = false;
const queue: Array<() => Promise<void>> = [];
function pump() {
  if (decoding || !queue.length) return;
  decoding = true;
  void queue.shift()!().finally(() => { decoding = false; pump(); });
}

export function AiChatAttachmentThumbnail({ conversationId, item, scope }: { conversationId: string; item: AiAttachment; scope?: string }) {
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<{ binding: string; url?: string; error?: string } | null>(null);
  const binding = JSON.stringify([conversationId, item.id, item.path, item.sourceVersion, scope]);
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: "60px" });
    observer.observe(element.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || item.kind !== "image" && item.kind !== "video") return;
    let live = true;
    const load = async () => {
      if (!live) return;
      try {
        const api = window.xinying.ai;
        const check = async () => {
          const info = await api.fileInfo(conversationId, item.path);
          if (info.path !== item.path || info.version !== item.sourceVersion) throw Error("原附件已变化，请移除后重新添加");
        };
        await check(); if (!live) return;
        const image = item.kind === "video" ? await api.videoFrame(conversationId, item.path, 0) : await api.viewImage(conversationId, item.path);
        if (!live) return;
        await check();
        if (image.path !== item.path) throw Error("缩略图与当前附件不一致");
        if (live) setPreview({ binding, url: `data:${image.mimeType};base64,${image.data}` });
      } catch (cause) { if (live) setPreview({ binding, error: userFacingError(cause) }); }
    };
    queue.push(load); pump();
    return () => { live = false; const position = queue.indexOf(load); if (position >= 0) queue.splice(position, 1); };
  }, [binding, visible, item.kind]);
  const current = preview?.binding === binding ? preview : null;
  const Icon = item.kind === "video" ? Video : item.kind === "audio" ? Music : Image;
  return <span ref={element} className={`ai-attachment-thumbnail ai-attachment-thumbnail-${item.kind}`} title={current?.error}>
    {current?.url ? <img src={current.url} alt="" draggable={false} /> : <Icon size={26} strokeWidth={1.4} />}
    {item.kind === "video" && current?.url && <Video className="ai-attachment-kind" size={14} />}
    {current?.error && <span className="ai-attachment-thumbnail-error" aria-label={`缩略图不可用：${current.error}`}>!</span>}
  </span>;
}
