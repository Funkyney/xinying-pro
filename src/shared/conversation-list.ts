import type { PlatformConversation } from "./contracts";

/** Only enrich with a server-confirmed saved binding; never fabricate a session ID. */
export function mergeOfficialConversation(items: PlatformConversation[], official: PlatformConversation | null, projectId: string): PlatformConversation[] {
  if (!official || official.projectId !== projectId || official.source !== "official-mcp") return items;
  const indexed = items.find(item => item.id === official.id && item.projectId === projectId);
  return [{ ...official, ...indexed, source: "official-mcp" }, ...items.filter(item => item.id !== official.id)];
}

export interface ProjectConversationRow extends PlatformConversation {
  hasWebsiteHistory: boolean;
  /** A website ID or a title is not evidence of an executable MCP context. */
  canContinue: boolean;
}

export function mergeProjectConversations(website: PlatformConversation[], known: PlatformConversation[], projectId: string): ProjectConversationRow[] {
  const verified = new Map(known.filter(row => row.projectId === projectId).map(row => [row.id, row]));
  const rows = new Map<string, ProjectConversationRow>();
  for (const row of website) {
    if (row.projectId !== projectId || rows.has(row.id)) continue;
    rows.set(row.id, { ...row, source: verified.has(row.id) ? "official-mcp" : undefined,
      hasWebsiteHistory: true, canContinue: verified.has(row.id) });
  }
  for (const row of verified.values()) {
    if (!rows.has(row.id)) rows.set(row.id, { ...row, hasWebsiteHistory: false, canContinue: true });
  }
  return [...rows.values()];
}
