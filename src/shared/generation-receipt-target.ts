import { officialReceiptContextSession } from "./official-receipt";
import { webCompatibilitySession } from "./web-compatibility-session";

/** Identity evidence only. This does not query the platform, prove acceptance,
 * change a binding, or authorize retrying an already-sent task. */
export interface GenerationReceiptIdentity { projectId: string; sessionId: string }
export interface GenerationReceiptTargetCheck {
  status: "matched" | "mismatched" | "unverified";
  expected: GenerationReceiptIdentity | null;
  actual: GenerationReceiptIdentity | null;
  /** For Pro-owned history, actual.sessionId names the execution context,
   * never a claimed website conversation containing the generated task. */
  association?: "pro-local";
  webExecution?: GenerationReceiptIdentity;
}

const identityPart = (value: unknown): value is string => typeof value === "string"
  && /^[A-Za-z0-9_-]{1,512}$/.test(value) && value !== "uninitialized";
const identity = (projectId: unknown, sessionId: unknown): GenerationReceiptIdentity | null =>
  identityPart(projectId) && identityPart(sessionId) ? { projectId, sessionId } : null;

/** A missing session is an explicit new-conversation request, NOT permission
 * to adopt a saved/current MCP session. An empty or repeated session is invalid. */
export function generationRequestIdentity(platformUrl: unknown): { projectId: string; sessionId: string | null } | null {
  if (typeof platformUrl !== "string") return null;
  try {
    const url = new URL(platformUrl);
    if (url.protocol !== "https:" || !["blueaivideo.com", "www.blueaivideo.com"].includes(url.hostname)
      || url.port || url.username || url.password || url.hash
      || url.searchParams.getAll("projectId").length !== 1 || url.searchParams.getAll("sessionId").length > 1) return null;
    const projectId = url.searchParams.get("projectId"), sessionId = url.searchParams.get("sessionId");
    return identityPart(projectId) && (sessionId === null || identityPart(sessionId)) ? { projectId, sessionId } : null;
  } catch { return null; }
}

export function generationTargetIdentity(platformUrl: unknown): GenerationReceiptIdentity | null {
  const target = generationRequestIdentity(platformUrl);
  return target?.sessionId ? { projectId: target.projectId, sessionId: target.sessionId } : null;
}

export function inspectGenerationReceiptTarget(
  receipt: { platformTaskId: string | null; officialReceipt?: unknown; parameters?: Record<string, unknown> }, platformUrl: unknown,
): GenerationReceiptTargetCheck {
  const expected = generationTargetIdentity(platformUrl);
  let actual: GenerationReceiptIdentity | null = null;
  const chat = /^chat:([A-Za-z0-9_-]{1,512}):([A-Za-z0-9_-]{1,512}):([0-9]{1,16})$/.exec(receipt.platformTaskId ?? "");
  if (chat && Number.isSafeInteger(Number(chat[3]))) actual = identity(chat[1], chat[2]);
  const declared = receipt.officialReceipt;
  let webExecution: GenerationReceiptIdentity | undefined;
  if (chat && actual && receipt.parameters && receipt.parameters.platformUrl === platformUrl) {
    const owned = webCompatibilitySession(receipt.parameters, expected);
    if (owned?.state === "ready" && owned.projectId === actual.projectId && owned.sessionId === actual.sessionId) {
      webExecution = actual;
      actual = identity(owned.projectId, owned.contextSessionId);
    } else if (receipt.parameters.generationExecution !== undefined || receipt.parameters.webCompatibilitySession !== undefined) {
      // A legacy-looking context receipt cannot bypass a missing/corrupt owned target.
      return { status: "mismatched", expected, actual };
    }
  }
  if (declared && typeof declared === "object" && !Array.isArray(declared)) {
    const value = declared as Record<string, unknown>;
    // Do not infer an official destination from an unrelated input/pending ID.
    const contextSession = officialReceiptContextSession(value);
    if (contextSession && receipt.platformTaskId === `official:${value.taskId}`) actual = identity(value.projectId, contextSession);
  }
  return { status: expected && actual ? expected.projectId === actual.projectId && expected.sessionId === actual.sessionId
    ? "matched" : "mismatched" : "unverified", expected, actual,
    ...(actual && (webExecution || (declared as Record<string, unknown> | undefined)?.conversationScope === "pro-local") ? { association: "pro-local" as const } : {}),
    ...(webExecution ? { webExecution } : {}) };
}
