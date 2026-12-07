import { useEffect, useRef, useState } from "react";
import { PublicPortraitBrowser, type PublicPortraitBrowserState } from "../public-portrait-browser";

export function usePublicPortraits(projectId: string | null, query: string, identity: string) {
  const empty: PublicPortraitBrowserState = { portraits: [], total: null, nextCursor: null, loading: false, loaded: false, error: null };
  const key = JSON.stringify([projectId, query.trim(), identity]), selectedKey = useRef("");
  const [snapshot, setSnapshot] = useState({ key: "", state: empty });
  const browser = useRef<PublicPortraitBrowser | null>(null);
  if (!browser.current) browser.current = new PublicPortraitBrowser((id, input) => window.xinying.portraits.publicPage(id, input),
    state => setSnapshot({ key: selectedKey.current, state }));
  useEffect(() => {
    const current = browser.current!;
    selectedKey.current = key;
    // Immediately invalidate previous-target reads; debounce only the new query.
    current.select(null, "", identity);
    const timer = window.setTimeout(() => current.select(projectId, query, identity), 250);
    return () => { window.clearTimeout(timer); current.select(null, "", identity); };
  }, [projectId, query, identity]);
  return { ...(snapshot.key === key ? snapshot.state : empty), more: () => browser.current!.more(), retry: () => browser.current!.retry() };
}
