import type { ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

/** Shared presentation for local and reused references; no upload or audit owner. */
export function ReferenceTile({ name, label, media, grip, tools, children }: {
  name: string; label: string; media: ReactNode; grip: ReactNode; tools: ReactNode; children?: ReactNode;
}) {
  return <>
    <div className="reference-preview reference-tile-preview">
      {media}<span className="reference-index">{label}</span>{grip}
      <div className="reference-tile-tools">{tools}</div>
    </div>
    {children ? <details className="reference-tile-options"><summary aria-label={`素材设置：${name}`} title={name}><span className="reference-tile-name">{name}</span><MoreHorizontal size={13} aria-hidden="true" /></summary><div className="reference-tile-settings">{children}</div></details>
      : <div className="reference-tile-caption"><span className="reference-tile-name" title={name}>{name}</span></div>}
  </>;
}
