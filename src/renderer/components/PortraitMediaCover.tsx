import { useState } from "react";
import { Film, Image as ImageIcon } from "lucide-react";
import "./portrait-media-cover.css";

type Props = {
  src: string;
  name: string;
  mediaKind?: "image" | "video" | "unknown";
  /** Only a known local MIME supplies video. A shared preview URL is not
   * reinterpreted from a filename or the underlying portrait's asset type. */
  sourceType?: "image" | "video";
};

export function PortraitMediaCover(props: Props) {
  return <Cover key={`${props.sourceType ?? "image"}\n${props.src}`} {...props} />;
}

function Cover({ src, name, mediaKind = "unknown", sourceType = "image" }: Props) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    const video = mediaKind === "video";
    const label = video ? "视频封面暂不可用" : "封面暂不可用";
    return <div className="portrait-cover-fallback" role="img" aria-label={`${name}，${label}`}>
      {video ? <Film size={28} aria-hidden="true" /> : <ImageIcon size={28} aria-hidden="true" />}
      <span>{label}</span><small>授权状态以卡片标记为准</small>
    </div>;
  }
  return sourceType === "video"
    ? <video src={src} muted playsInline preload="metadata" aria-label={name} onError={() => setFailed(true)} />
    : <img loading="lazy" src={src} alt={name} onError={() => setFailed(true)} />;
}
