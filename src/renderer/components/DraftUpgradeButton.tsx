import { useEffect, useRef, useState } from "react";
import type { DraftUpgradeResolution, DraftUpgradeSource } from "../../shared/draft-upgrade";
import { draftUpgradeResolutions } from "../../shared/draft-upgrade";
import type { Job } from "../../shared/contracts";
import { userFacingError } from "../interaction";
import { DraftUpgradeStatus, useDraftUpgrades } from "./DraftUpgradeStatus";

/** A result action, not a generation-form resolution change. The native main
 * process owns source verification, payment confirmation and durable dedupe. */
export function DraftUpgradeButton({ source }: { source: DraftUpgradeSource | null }) {
  return source ? <DraftUpgradeAction key={JSON.stringify(source)} source={source} /> : null;
}

function DraftUpgradeAction({ source }: { source: DraftUpgradeSource }) {
  const [pending, setPending] = useState(false), [receipt, setReceipt] = useState<Job | null>(null), [error, setError] = useState("");
  const { jobs, received } = useDraftUpgrades();
  const lock = useRef(false), live = useRef(true), menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (receipt && jobs.some(job => job.id === receipt.id && job.updatedAt >= receipt.updatedAt)) setReceipt(null);
  }, [jobs, receipt]);
  const upgrade = async (resolution: DraftUpgradeResolution) => {
    if (lock.current) return;
    lock.current = true; setPending(true); setError("");
    if (menu.current) menu.current.open = false;
    try {
      const job = await window.xinying.results.upgradeDraft({ projectId: source.projectId, taskId: source.taskId, resolution });
      if (job) { received(job); if (live.current) setReceipt(job); }
    } catch (cause) { if (live.current) setError(userFacingError(cause)); }
    finally { lock.current = false; if (live.current) setPending(false); }
  };
  return <div className="draft-upgrade-action" onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
    <details ref={menu}><summary aria-label="样片升级" className="button ghost" aria-disabled={pending} onClick={event => { if (pending) event.preventDefault(); }}>{pending ? "正在核对样片…" : "样片升级"}</summary>
      <div className="draft-upgrade-menu" aria-label="选择样片升级分辨率">
        {draftUpgradeResolutions(source).map(resolution => <button key={resolution} type="button" className="button ghost" disabled={pending} onClick={() => void upgrade(resolution)}>样片升级到{resolution === "4k" ? "4K" : "1080p"}</button>)}
      </div>
    </details>
    <DraftUpgradeStatus source={source} receipt={receipt} />{error && <small role="alert">{error}</small>}
  </div>;
}
