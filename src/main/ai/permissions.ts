import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AiWorkspaceGrant } from "../../shared/ai-contracts";

export function isTrustedAiFrame(input: { senderId: number; expectedSenderId: number; frameIsMain: boolean; url: string; entryPath: string; devUrl?: string }): boolean {
  if (input.senderId !== input.expectedSenderId || !input.frameIsMain) return false;
  try {
    const url = new URL(input.url);
    if (input.devUrl) {
      const dev = new URL(input.devUrl);
      return url.origin === dev.origin && url.pathname === dev.pathname;
    }
    return url.protocol === "file:" && path.resolve(fileURLToPath(url)) === path.resolve(input.entryPath);
  } catch { return false; }
}

export function expandsWorkspacePermission(previous: AiWorkspaceGrant | null, next: AiWorkspaceGrant): boolean {
  const rank = { "read-only": 0, "workspace-write": 1, "full-access": 2 };
  return !previous || path.resolve(previous.root) !== path.resolve(next.root)
    || rank[next.mode] > rank[previous.mode]
    || (next.cloudAnalysis && !previous.cloudAnalysis)
    || (next.platformUpload && !previous.platformUpload);
}

/** Fail closed using the installed App Server's distinct response schemas. */
export function deniedEngineRequest(method: string): unknown | undefined {
  if (method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn" };
  if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") return { decision: "decline" };
  if (method === "mcpServer/elicitation/request") return { action: "decline", content: null };
  if (method === "item/tool/requestUserInput") return { answers: {} };
  return undefined;
}
