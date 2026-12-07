import { useEffect, useRef, useState } from "react";
import type { PlatformResult } from "../../shared/contracts";
type ResultAnnotationUpdate = Pick<PlatformResult, "id" | "marked" | "clipMarkersMs">;
import { userFacingError } from "../interaction";

/** Per-item operations do not borrow the global UI gate. Every optimistic
 * update has a matching rollback and a visible error. */
export function useResultMarks(results: PlatformResult[], onChanged: (updates: ResultAnnotationUpdate[]) => void) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const pending = useRef(new Set<string>()), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    setOverrides(current => Object.fromEntries(Object.entries(current).filter(([id, marked]) => {
      const item = results.find(result => result.id === id);
      return item && (pending.current.has(id) || item.marked !== marked);
    })));
  }, [results]);
  const mark = async (ids: string[], enabled?: boolean) => {
    const items = [...new Set(ids)].map(id => results.find(item => item.id === id)).filter((item): item is PlatformResult => Boolean(item));
    if (!items.length || items.some(item => pending.current.has(item.id))) return;
    const previous = Object.fromEntries(items.map(item => [item.id, overrides[item.id] ?? item.marked]));
    const next = Object.fromEntries(items.map(item => [item.id, enabled ?? !previous[item.id]]));
    items.forEach(item => pending.current.add(item.id)); setError("");
    setOverrides(current => ({ ...current, ...next }));
    try {
      // Batch controls always supply an explicit value; toggle is single-item.
      const updates = await window.xinying.results.mark(items.map(item => item.id), next[items[0].id]);
      if (alive.current) onChanged(updates);
    } catch (cause) {
      if (alive.current) {
        // Reveal the latest persisted state, not a stale pre-request snapshot:
        // a background library refresh may have completed while saving.
        setOverrides(current => Object.fromEntries(Object.entries(current).filter(([id]) => !items.some(item => item.id === id))));
        setError(`标记未保存：${userFacingError(cause)}`);
      }
    } finally { items.forEach(item => pending.current.delete(item.id)); }
  };
  return { overrides, error, mark };
}
