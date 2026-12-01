import type { PlatformConversation } from "./contracts";

/** Only enrich with a server-confirmed saved binding; never fabricate a session ID. */
export function mergeOfficialConversation(items: PlatformConversation[], official: PlatformConversation | null, projectId: string): PlatformConversation[] {
  if (!official || official.projectId !== projectId || official.source !== "official-mcp") return items;
  const indexed = items.find(item => item.id === official.id && item.projectId === projectId);
  return [{ ...official, ...indexed, source: "official-mcp" }, ...items.filter(item => item.id !== official.id)];
}
