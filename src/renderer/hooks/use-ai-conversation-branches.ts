import { useCallback, useEffect, useRef, useState } from "react";
import type { AiConversationHistoryPage } from "../../shared/ai-contracts";
import { userFacingError } from "../interaction";

interface Branch extends AiConversationHistoryPage { loading: boolean; error: string }
export const conversationBranchKey = (id: string | null) => id ?? "ungrouped";

/** Each expanded folder has its own bounded, scope-bound cursor. A global
 * recent page cannot establish that an older folder is empty. No eager walk
 * over all conversations, and no official/MCP or model calls are involved. */
export function useAiConversationBranches(revision: number) {
  const [branches, setBranches] = useState<Record<string, Branch>>({});
  const snapshot = useRef(branches), epoch = useRef(0), live = useRef(true);
  const commit = (value: Record<string, Branch>) => { snapshot.current = value; setBranches(value); };
  useEffect(() => { live.current = true; return () => { live.current = false; epoch.current++; }; }, []);
  useEffect(() => { epoch.current++; commit({}); }, [revision]);
  const load = useCallback(async (id: string | null, more = false, retry = false) => {
    const key = conversationBranchKey(id), before = snapshot.current[key];
    if (before?.loading || !more && before && !retry || more && !before?.nextCursor) return;
    const generation = epoch.current;
    commit({ ...snapshot.current, [key]: { items: before?.items ?? [], nextCursor: before?.nextCursor ?? null, loading: true, error: "" } });
    try {
      const result = await window.xinying.ai.conversationHistory({ query: "", groupId: id, ...(more ? { cursor: before!.nextCursor! } : {}) });
      if (!live.current || generation !== epoch.current) return;
      const items = more ? [...before!.items, ...result.items.filter(item => !before!.items.some(old => old.id === item.id))] : result.items;
      commit({ ...snapshot.current, [key]: { ...result, items, loading: false, error: "" } });
    } catch (cause) {
      if (live.current && generation === epoch.current) commit({ ...snapshot.current, [key]: { items: before?.items ?? [], nextCursor: before?.nextCursor ?? null, loading: false, error: userFacingError(cause) } });
    }
  }, []);
  return { branches, load };
}
