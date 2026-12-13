import { useEffect, useRef, useState } from "react";
import type { AiMediaPlaybackInput } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { ProductMediaPlayer } from "./components/ProductMediaPlayer";

export function AiLocalMediaPlayer({ conversationId, source, kind, name }: { conversationId: string; source: AiMediaPlaybackInput; kind: "video" | "audio"; name: string }) {
  const [url, setUrl] = useState(""); const [error, setError] = useState("");
  const element = useRef<HTMLMediaElement | null>(null);
  const identity = JSON.stringify(source);
  useEffect(() => {
    let live = true, token: string | undefined; setUrl(""); setError("");
    const close = (value: string) => { void window.xinying.ai.closeMediaPlayback(conversationId, value).catch(() => undefined); };
    void Promise.resolve().then(() => window.xinying.ai.openMediaPlayback(conversationId, JSON.parse(identity))).then(receipt => {
      if (!live) { close(receipt.token); return; }
      token = receipt.token;
      if (!/^xinying-media:\/\/ai-preview\/[0-9a-f-]{36}$/i.test(receipt.url)) throw Error("播放地址无效，未打开外部链接");
      setUrl(receipt.url);
    }).catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => {
      live = false; const media = element.current;
      if (media?.getAttribute("src")) { media.pause(); media.removeAttribute("src"); media.load(); }
      if (token) close(token);
    };
  }, [conversationId, identity]);
  return <div className="ai-local-media-player">
    {error ? <p className="ai-error" role="alert">{error}</p> : !url ? <p className="ai-caption" role="status">正在准备本机{kind === "video" ? "播放" : "试听"}…</p> : kind === "video"
      ? <ProductMediaPlayer kind="video" ref={node => { element.current = node; }} src={url} aria-label={`播放 ${name}`} controls playsInline preload="metadata" onError={() => setError("当前系统无法解码此视频，或文件权限已变化。可在“文件”中抽帧查看，或重新打开预览；不会自动转换、上传或生成。")} />
      : <ProductMediaPlayer kind="audio" ref={node => { element.current = node; }} src={url} aria-label={`试听 ${name}`} controls preload="metadata" onError={() => setError("当前系统无法解码此音频，或文件权限已变化。请重新打开预览或使用系统支持的音频格式。不会自动上传。")} />}
    <p className="ai-caption">仅本机播放 · 不上传、不调用模型</p>
  </div>;
}
