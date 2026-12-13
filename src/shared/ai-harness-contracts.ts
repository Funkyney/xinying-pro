export type AiApiProtocol = "auto" | "openai-completions" | "openai-responses" | "anthropic-messages" | "google-genai";
export type AiEngineMode = "harness" | "codex";
export type AiReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh";

export interface AiSavedModelEntry {
  id: string;
  label?: string;
  api?: AiApiProtocol;
  providerId?: string;
  baseUrl?: string;
  reasoning?: boolean;
  efforts?: AiReasoningEffort[];
  contextWindow?: number;
  maxTokens?: number;
  vision?: boolean;
}

export interface AiProviderProfile {
  id: string;
  name: string;
  baseUrl: string;
  maskedKey: string;
  hasKey: boolean;
  api: AiApiProtocol;
  models: AiSavedModelEntry[];
}

export interface AiProviderProfileInput {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  api: AiApiProtocol;
  models: AiSavedModelEntry[];
}

export interface AiDiscoveredModel {
  id: string;
  label?: string;
  suggestedApi: Exclude<AiApiProtocol, "auto">;
  reasoning?: boolean;
  vision?: boolean;
  contextWindow?: number;
}

export interface AiHarnessTodoItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

export interface AiHarnessToolTrace {
  id: string;
  name: string;
  argsPreview: string;
  status: "running" | "completed" | "failed";
  resultPreview?: string;
  elapsedMs?: number;
  startedAt: string;
  finishedAt?: string;
}

export interface AiHarnessQuestionOption {
  label: string;
  description?: string;
}

export interface AiHarnessQuestion {
  id: string;
  header?: string;
  question: string;
  options?: AiHarnessQuestionOption[];
  multiSelect?: boolean;
}

export interface AiHarnessQuestionRequest {
  requestId: string;
  conversationId: string;
  questions: AiHarnessQuestion[];
  createdAt: string;
}

export interface AiHarnessQuestionAnswer {
  id: string;
  selected: string[];
  custom?: string;
}

export interface AiHarnessSubagentRun {
  id: string;
  name: string;
  description: string;
  status: "running" | "completed" | "failed" | "interrupted";
  model: string;
  summary?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface AiHarnessQueuedMessage {
  id: string;
  text: string;
  createdAt: string;
}

export interface AiHarnessState {
  planMode: boolean;
  planSummary?: string;
  todos: AiHarnessTodoItem[];
  pendingQuestion: AiHarnessQuestionRequest | null;
  subagents: AiHarnessSubagentRun[];
  queue: AiHarnessQueuedMessage[];
}

export interface AiHarnessMessageTrace {
  thinking?: string;
  toolCalls?: AiHarnessToolTrace[];
  engine?: AiEngineMode;
  protocol?: Exclude<AiApiProtocol, "auto">;
  providerId?: string;
  model?: string;
  effort?: string;
  planMode?: boolean;
}

export interface AiSlashCommandDescriptor {
  name: string;
  usage: string;
  description: string;
}

export const AI_SLASH_COMMANDS: readonly AiSlashCommandDescriptor[] = [
  { name: "/model", usage: "/model [模型ID]", description: "切换当前导演推理模型（支持部分匹配）" },
  { name: "/effort", usage: "/effort <low|medium|high|xhigh|default>", description: "设置本对话推理强度" },
  { name: "/plan", usage: "/plan [on|off]", description: "切换或查看规划模式（只读分析与方案推演）" },
  { name: "/todo", usage: "/todo", description: "查看当前对话的任务清单" },
  { name: "/compact", usage: "/compact", description: "整理压缩上下文，释放 token 预算" },
  { name: "/engine", usage: "/engine <harness|codex>", description: "切换原生 Harness 引擎或兼容 Codex 引擎" },
  { name: "/clear", usage: "/clear", description: "清空当前待办与提问状态（保留聊天记录）" },
  { name: "/help", usage: "/help", description: "显示全部可用斜杠命令与快捷键" },
] as const;

export function inferApiProtocolForModel(modelId: string, baseUrl = ""): Exclude<AiApiProtocol, "auto"> {
  const id = modelId.trim().toLowerCase();
  const url = baseUrl.trim().toLowerCase();
  if (url.includes("generativelanguage.googleapis.com")) return "google-genai";
  if (url.includes("api.anthropic.com")) return "anthropic-messages";
  if (id.startsWith("gemini-") || id.includes("/gemini") || id.startsWith("deepseek") || id.includes("deepseek") || id.startsWith("claude") || id.includes("claude") || id.startsWith("qwen") || id.startsWith("glm-") || id.startsWith("kimi") || id.startsWith("moonshot") || id.startsWith("doubao") || id.startsWith("minimax") || id.startsWith("llama") || id.startsWith("mistral")) {
    return "openai-completions";
  }
  if (/^(gpt-5|gpt-6|o1|o3|o4|codex)/i.test(id)) return "openai-responses";
  return "openai-completions";
}

export function inferModelReasoningEfforts(modelId: string): AiReasoningEffort[] {
  const id = modelId.trim().toLowerCase();
  if (/^(gpt-5|gpt-6|o1|o3|o4|codex)/i.test(id)) return ["low", "medium", "high", "xhigh"];
  if (id.includes("gemini-4") || id.includes("gemini-3") || id.includes("gemini-2.5") || id.includes("claude") || id.includes("deepseek")) {
    return ["low", "medium", "high"];
  }
  return [];
}

