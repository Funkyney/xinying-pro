import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type {
  AiApiProtocol,
  AiHarnessMessageTrace,
  AiHarnessQuestion,
  AiHarnessQuestionAnswer,
  AiHarnessQuestionRequest,
  AiHarnessState,
  AiHarnessSubagentRun,
  AiHarnessTodoItem,
  AiHarnessToolTrace,
} from "../../shared/ai-harness-contracts";
import type { AiMessage } from "../../shared/ai-contracts";
import type { AiToolServer } from "./tool-server";
import type { AiModelRequestObserver } from "./execution";
import { streamHarnessModel, type HarnessContentPart, type HarnessMessage, type HarnessToolCall, type HarnessToolDefinition } from "./harness-llm";

const MAX_HARNESS_STEPS = 24;
const MAX_TOOL_OUTPUT_CHARS = 32_000;
const MAX_HISTORY_MESSAGES = 36;
const MAX_HISTORY_CHARS = 120_000;
const MAX_SUBAGENT_STEPS = 8;

export const HARNESS_SYSTEM_PROMPT_ADDENDUM = [
  "【Harness 增强能力】你可以直接使用以下内置协调工具提升执行质量：",
  "- todo_write：多步骤任务时维护待办列表（全量覆盖），实时向用户展示每步进度（pending/in_progress/completed）。",
  "- plan_mode：复杂改动或需要用户确认方向时可读取/切换规划模式；规划模式下只做只读分析与方案设计，不执行写入/脚本/提交生成。",
  "- ask_user_question：缺少关键偏好、风格或决策时，提出结构化选项让用户在界面上直接点选；用户跳过或拒绝时不要反复追问。",
  "- subagent：遇到独立的调研/文本分析/分镜草稿拆解任务，可委派只读子代理并行或独立完成并返回精炼结论。",
  "遵循按需调用原则：简单问答直接作答，不必机械调用工具；执行工具后向用户清晰呈现结果与结论。",
].join("\n");

export const HARNESS_BUILTIN_TOOLS: HarnessToolDefinition[] = [
  {
    name: "todo_write",
    description: "更新当前对话的 Harness 任务待办列表（全量替换）。用于多步骤任务规划与实时进度展示；单步简单问答无需调用。",
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "可选稳定编号" },
              content: { type: "string", description: "简短祈使句描述待办项" },
              status: { type: "string", enum: ["pending", "in_progress", "completed"] },
            },
            required: ["content", "status"],
          },
        },
      },
      required: ["todos"],
    },
  },
  {
    name: "plan_mode",
    description: "查看或切换当前对话的规划模式（Plan Mode）。开启规划模式后仅执行只读分析与方案设计，待用户确认后再执行修改或生成。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "enter", "exit"], description: "status 查看状态，enter 进入规划模式，exit 退出规划模式" },
        summary: { type: "string", description: "切换时的简短说明" },
      },
      required: ["action"],
    },
  },
  {
    name: "ask_user_question",
    description: "在需要用户做出关键选择、确认方向或补充缺失约束时，向前端弹出结构化提问卡片并等待用户回复。",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "提问卡片标题" },
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              header: { type: "string" },
              question: { type: "string" },
              multiSelect: { type: "boolean" },
              options: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    description: { type: "string" },
                  },
                  required: ["label"],
                },
              },
            },
            required: ["id", "question"],
          },
        },
      },
      required: ["questions"],
    },
  },
  {
    name: "subagent",
    description: "委派独立只读子代理在隔离上下文中完成专项分析（例如长剧本拆解、素材盘点、创意对比），只返回精炼结论。",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "子代理名称，如 script-analyst" },
        description: { type: "string", description: "简短任务描述（5-15字）" },
        prompt: { type: "string", description: "完整自包含的子任务指令" },
        model: { type: "string", description: "可选指定已保存的模型名，默认继承主模型" },
      },
      required: ["description", "prompt"],
    },
  },
];

const READ_ONLY_MCP_TOOLS = new Set([
  "get_agent_context",
  "read_skill",
  "list_directory",
  "search_files",
  "search_content",
  "read_file",
  "read_document",
  "list_text_backups",
  "file_info",
  "folder_info",
  "script_runs",
  "file_operations",
  "view_image",
  "inspect_media",
  "analyze_audio",
  "view_video_frame",
  "view_video_endpoint",
  "view_video_storyboard",
  "get_generation_context",
  "get_generation_options",
  "list_chat_attachments",
  "read_chat_attachment",
  "audio_transcriptions",
  "get_creative_context",
  "list_project_media",
  "project_media_requests",
]);

async function listMcpTools(toolServer: AiToolServer, signal?: AbortSignal): Promise<HarnessToolDefinition[]> {
  const req = new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list", params: {} }),
    signal,
  });
  const resp = await toolServer.handle(req);
  if (!resp.ok) return [];
  const data = await resp.json() as { result?: { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> } };
  const list = Array.isArray(data?.result?.tools) ? data.result!.tools! : [];
  return list.map(item => ({
    name: item.name,
    description: item.description ?? "",
    parameters: sanitizeJsonSchema(item.inputSchema ?? { type: "object", properties: {} }),
  }));
}

function sanitizeJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const clone = structuredClone(schema);
  delete clone.$schema;
  if (!clone.type) clone.type = "object";
  if (clone.type === "object" && !clone.properties) clone.properties = {};
  return clone;
}

async function callMcpTool(toolServer: AiToolServer, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ content: string | HarnessContentPart[]; isError: boolean; summary: string }> {
  const req = new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: { name, arguments: args } }),
    signal,
  });
  const resp = await toolServer.handle(req);
  if (!resp.ok) {
    const text = `本地工具调用失败（HTTP ${resp.status}）`;
    return { content: text, isError: true, summary: text };
  }
  const payload = await resp.json() as {
    error?: { message?: string };
    result?: { isError?: boolean; content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }> };
  };
  if (payload.error) {
    const msg = payload.error.message || "本地工具返回错误";
    return { content: msg, isError: true, summary: msg.slice(0, 180) };
  }
  const isError = Boolean(payload.result?.isError);
  const items = Array.isArray(payload.result?.content) ? payload.result!.content! : [];
  const parts: HarnessContentPart[] = [];
  let textLength = 0;
  for (const item of items) {
    if (item.type === "text" && typeof item.text === "string") {
      const remain = Math.max(0, MAX_TOOL_OUTPUT_CHARS - textLength);
      if (remain > 0) {
        const slice = item.text.length > remain ? `${item.text.slice(0, remain)}\n...[输出已截断，共 ${item.text.length} 字符]` : item.text;
        parts.push({ type: "text", text: slice });
        textLength += slice.length;
      }
    } else if (item.type === "image" && typeof item.data === "string" && typeof item.mimeType === "string") {
      parts.push({ type: "image", data: item.data, mimeType: item.mimeType });
    }
  }
  if (!parts.length) return { content: "{}", isError, summary: isError ? "执行失败" : "完成" };
  const firstText = parts.find(p => p.type === "text") as { type: "text"; text: string } | undefined;
  const imageCount = parts.filter(p => p.type === "image").length;
  const summary = firstText ? firstText.text.replace(/\s+/g, " ").trim().slice(0, 180) : `返回 ${imageCount} 张图像`;
  if (imageCount === 0) {
    return { content: parts.map(p => (p as { text: string }).text).join("\n"), isError, summary };
  }
  return { content: parts, isError, summary };
}

function summarizeArgs(args: Record<string, unknown>): string {
  try {
    const raw = JSON.stringify(args);
    return raw.length > 180 ? `${raw.slice(0, 177)}...` : raw;
  } catch {
    return "{}";
  }
}

export interface HarnessLoopRoute {
  baseUrl: string;
  apiKey: string;
  model: string;
  api: AiApiProtocol;
}

export interface HarnessLoopOptions {
  conversationId: string;
  systemPrompt: string;
  history: AiMessage[];
  userPromptText: string;
  userImages: Array<{ type: "image" | "localImage"; url?: string; path?: string }>;
  readImageBase64?: (item: { type: "image" | "localImage"; url?: string; path?: string }) => Promise<{ mimeType: string; data: string } | null>;
  effort?: string;
  replyRetry?: boolean;
  toolServer: AiToolServer | null;
  state: AiHarnessState;
  resolveRoute: (overrideModel?: string) => HarnessLoopRoute;
  createObserver?: () => AiModelRequestObserver | undefined;
  askUser: (request: AiHarnessQuestionRequest, signal: AbortSignal) => Promise<AiHarnessQuestionAnswer[] | null>;
  drainQueuedMessages: () => string[];
  onStateChange: (state: AiHarnessState) => void;
  onStage: (label: string) => void;
  onTextDelta: (delta: string) => void;
  onThinkingDelta: (delta: string) => void;
  onToolTrace: (trace: AiHarnessToolTrace) => void;
  onObserveTool?: (method: "item/started" | "item/completed", item: unknown) => void;
  signal: AbortSignal;
  request?: typeof fetch;
}

export interface HarnessLoopResult {
  text: string;
  trace: AiHarnessMessageTrace;
  state: AiHarnessState;
}

function buildHistoryMessages(history: AiMessage[]): HarnessMessage[] {
  const eligible = history.filter(m => (m.role === "user" || m.role === "assistant") && m.text.trim() && m.status !== "streaming" && m.operation !== "context-compaction");
  // Find last compaction summary if any so older turns do not bloat context.
  const lastCompactionIdx = [...history].reverse().findIndex(m => m.operation === "context-compaction" && m.status === "completed");
  const slice = lastCompactionIdx >= 0
    ? history.slice(history.length - 1 - lastCompactionIdx).filter(m => (m.role === "user" || m.role === "assistant") && m.text.trim() && m.status !== "streaming")
    : eligible;
  const recent = slice.slice(-MAX_HISTORY_MESSAGES);
  const out: HarnessMessage[] = [];
  let totalChars = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const msg = recent[i];
    const text = msg.text.length > 16_000 ? `${msg.text.slice(0, 15_900)}\n...[历史消息已截断]` : msg.text;
    if (totalChars + text.length > MAX_HISTORY_CHARS && out.length >= 2) break;
    totalChars += text.length;
    out.unshift({ role: msg.role, content: text });
  }
  return out;
}

export async function runHarnessAgentLoop(options: HarnessLoopOptions): Promise<HarnessLoopResult> {
  const state: AiHarnessState = structuredClone(options.state);
  const toolTraces: AiHarnessToolTrace[] = [];
  let fullText = "";
  let fullThinking = "";
  let lastProtocol: Exclude<AiApiProtocol, "auto"> = "openai-completions";
  let lastModel = options.resolveRoute().model;
  let steps = 0;
  const totalUsage = { input: 0, output: 0, cached: 0, hasInput: false, hasOutput: false, hasCached: false };

  const messages: HarnessMessage[] = [
    { role: "system", content: options.systemPrompt },
    ...buildHistoryMessages(options.history),
  ];

  const userParts: HarnessContentPart[] = [{ type: "text", text: options.userPromptText }];
  if (options.userImages.length && options.readImageBase64) {
    for (const img of options.userImages) {
      options.signal.throwIfAborted();
      const loaded = await options.readImageBase64(img);
      if (loaded) userParts.push({ type: "image", mimeType: loaded.mimeType, data: loaded.data });
    }
  }
  messages.push({ role: "user", content: userParts.length > 1 ? userParts : options.userPromptText });

  const mcpTools = !options.replyRetry && options.toolServer ? await listMcpTools(options.toolServer, options.signal) : [];
  const mcpToolNames = new Set(mcpTools.map(t => t.name));

  const activeTools = (): HarnessToolDefinition[] => {
    if (options.replyRetry) return [];
    const baseMcp = state.planMode ? mcpTools.filter(t => READ_ONLY_MCP_TOOLS.has(t.name)) : mcpTools;
    return [...HARNESS_BUILTIN_TOOLS, ...baseMcp];
  };

  const emitState = () => {
    options.onStateChange(structuredClone(state));
  };

  const runSubagent = async (args: Record<string, unknown>, parentRoute: HarnessLoopRoute): Promise<string> => {
    const name = typeof args.name === "string" && args.name.trim() ? args.name.trim().slice(0, 32) : `agent-${state.subagents.length + 1}`;
    const description = typeof args.description === "string" && args.description.trim() ? args.description.trim().slice(0, 80) : "独立分析子任务";
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (!prompt) throw new Error("subagent 缺少 prompt");
    const overrideModel = typeof args.model === "string" && args.model.trim() ? args.model.trim() : undefined;
    const route = overrideModel ? options.resolveRoute(overrideModel) : parentRoute;
    const runRecord: AiHarnessSubagentRun = {
      id: randomUUID(),
      name,
      description,
      model: route.model,
      status: "running",
      startedAt: new Date().toISOString(),
    };
    state.subagents = [...state.subagents.slice(-11), runRecord];
    emitState();
    const readOnlyTools = mcpTools.filter(t => READ_ONLY_MCP_TOOLS.has(t.name));
    const subMessages: HarnessMessage[] = [
      { role: "system", content: `你是心影Pro AI 导演的只读子代理「${name}」。专注完成委派任务并返回精炼、结构化的结论，不进行写操作或提交生成。` },
      { role: "user", content: prompt },
    ];
    let finalOutput = "";
    try {
      for (let subStep = 0; subStep < MAX_SUBAGENT_STEPS; subStep++) {
        options.signal.throwIfAborted();
        const res = await streamHarnessModel({
          baseUrl: route.baseUrl,
          apiKey: route.apiKey,
          model: route.model,
          api: route.api,
          messages: subMessages,
          tools: readOnlyTools,
          signal: options.signal,
          request: options.request,
        });
        if (res.text) finalOutput = res.text;
        if (!res.toolCalls.length) break;
        subMessages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });
        for (const call of res.toolCalls) {
          options.signal.throwIfAborted();
          if (!options.toolServer || !READ_ONLY_MCP_TOOLS.has(call.name)) {
            subMessages.push({ role: "tool", toolCallId: call.id, toolName: call.name, content: "子代理仅允许调用只读工具", isError: true });
            continue;
          }
          const toolRes = await callMcpTool(options.toolServer, call.name, call.arguments, options.signal);
          subMessages.push({ role: "tool", toolCallId: call.id, toolName: call.name, content: toolRes.content, isError: toolRes.isError });
        }
      }
      runRecord.status = "completed";
      runRecord.summary = finalOutput.replace(/\s+/g, " ").trim().slice(0, 220) || "已完成";
      runRecord.finishedAt = new Date().toISOString();
      emitState();
      return finalOutput || "子代理未返回正文。";
    } catch (error) {
      runRecord.status = "failed";
      runRecord.summary = error instanceof Error ? error.message : "子代理执行失败";
      runRecord.finishedAt = new Date().toISOString();
      emitState();
      throw error;
    }
  };

  for (let step = 0; step < MAX_HARNESS_STEPS; step++) {
    options.signal.throwIfAborted();
    // Step-boundary dynamic model resolution & user queue steering (DeepSeek Harness pattern).
    const queued = options.drainQueuedMessages();
    if (queued.length) {
      for (const q of queued) messages.push({ role: "user", content: `[用户中途补充指示]\n${q}` });
      state.queue = [];
      emitState();
    }
    const route = options.resolveRoute();
    lastModel = route.model;
    steps = step + 1;
    const tools = activeTools();
    options.onStage(step === 0 ? (state.planMode ? "规划模式 · 正在分析与推理" : "正在思考与推理") : `第 ${steps} 步 · 继续分析与组织回复`);

    if (state.planMode) {
      const planHint = "[当前处于规划模式（Plan Mode）：仅执行只读分析与方案设计，给出清晰的行动计划供用户确认；不要执行写文件、跑脚本或提交生成。]";
      if (!messages.some(m => m.role === "system" && m.content.includes("当前处于规划模式"))) {
        messages[0] = { role: "system", content: `${(messages[0] as { content: string }).content}\n\n${planHint}` };
      }
    }

    const observer = options.createObserver?.();
    const response = await streamHarnessModel({
      baseUrl: route.baseUrl,
      apiKey: route.apiKey,
      model: route.model,
      api: route.api,
      messages,
      tools,
      effort: options.effort,
      signal: options.signal,
      request: options.request,
      observer,
      onThinkingDelta: delta => {
        fullThinking += delta;
        options.onThinkingDelta(delta);
      },
      onTextDelta: delta => {
        fullText += delta;
        options.onTextDelta(delta);
      },
    });
    lastProtocol = response.protocol;
    if (response.usage.input !== null) { totalUsage.input += response.usage.input; totalUsage.hasInput = true; }
    if (response.usage.output !== null) { totalUsage.output += response.usage.output; totalUsage.hasOutput = true; }
    if (response.usage.cached !== null) { totalUsage.cached += response.usage.cached; totalUsage.hasCached = true; }

    if (!response.toolCalls.length) {
      // Check if user queued a steering message while model was streaming.
      const tailQueued = options.drainQueuedMessages();
      if (tailQueued.length && step + 1 < MAX_HARNESS_STEPS) {
        messages.push({ role: "assistant", content: response.text });
        for (const q of tailQueued) messages.push({ role: "user", content: `[用户补充指示]\n${q}` });
        if (fullText) { fullText += "\n\n"; options.onTextDelta("\n\n"); }
        state.queue = [];
        emitState();
        continue;
      }
      break;
    }

    messages.push({ role: "assistant", content: response.text, reasoning: response.reasoning, toolCalls: response.toolCalls });
    if (response.text.trim()) {
      fullText += "\n\n";
      options.onTextDelta("\n\n");
    }

    const executeOneTool = async (call: HarnessToolCall): Promise<HarnessMessage> => {
      const startedAt = new Date().toISOString();
      const t0 = performance.now();
      const trace: AiHarnessToolTrace = {
        id: call.id,
        name: call.name,
        status: "running",
        argsPreview: summarizeArgs(call.arguments),
        startedAt,
      };
      toolTraces.push(trace);
      options.onToolTrace({ ...trace });
      options.onObserveTool?.("item/started", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "inProgress" });
      options.onStage(`正在执行工具：${call.name}`);
      try {
        if (call.name === "todo_write") {
          const rawList = Array.isArray(call.arguments.todos) ? call.arguments.todos : [];
          const normalized: AiHarnessTodoItem[] = rawList
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
            .slice(0, 50)
            .map((item): AiHarnessTodoItem => ({
              content: typeof item.content === "string" ? item.content.trim().slice(0, 240) : "",
              status: item.status === "in_progress" ? "in_progress" : item.status === "completed" ? "completed" : "pending",
            }))
            .filter(item => Boolean(item.content));
          state.todos = normalized;
          emitState();
          const summary = `已更新 ${normalized.length} 项待办（完成 ${normalized.filter(t => t.status === "completed").length}）`;
          trace.status = "completed"; trace.resultPreview = summary; trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
          options.onToolTrace({ ...trace });
          options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "completed" });
          return { role: "tool", toolCallId: call.id, toolName: call.name, content: JSON.stringify({ todos: normalized }) };
        }
        if (call.name === "plan_mode") {
          const action = call.arguments.action === "enter" || call.arguments.action === "exit" ? call.arguments.action : "status";
          if (action === "enter") state.planMode = true;
          // Only a user action (/plan off or the UI switch) can lift read-only.
          emitState();
          const summary = state.planMode ? "当前为规划模式（只读）；退出需用户使用开关或 /plan off" : "当前为执行模式";
          trace.status = "completed"; trace.resultPreview = summary; trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
          options.onToolTrace({ ...trace });
          options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "completed" });
          return { role: "tool", toolCallId: call.id, toolName: call.name, content: JSON.stringify({ planMode: state.planMode, note: summary }) };
        }
        if (call.name === "ask_user_question") {
          const rawQuestions = Array.isArray(call.arguments.questions) ? call.arguments.questions : [];
          const questions: AiHarnessQuestion[] = rawQuestions
            .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === "object"))
            .slice(0, 4)
            .map((q, idx) => ({
              id: typeof q.id === "string" && q.id.trim() ? q.id.trim() : `q-${idx + 1}`,
              header: typeof q.header === "string" ? q.header.trim().slice(0, 40) : undefined,
              question: typeof q.question === "string" ? q.question.trim().slice(0, 400) : "",
              multiSelect: Boolean(q.multiSelect),
              options: Array.isArray(q.options)
                ? q.options.filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object" && typeof (o as any).label === "string")).slice(0, 6).map(o => ({
                  label: String(o.label).trim().slice(0, 80),
                  description: typeof o.description === "string" ? o.description.trim().slice(0, 200) : undefined,
                }))
                : undefined,
            }))
            .filter(q => Boolean(q.question));
          if (!questions.length) throw new Error("ask_user_question 需要至少一个有效问题");
          const req: AiHarnessQuestionRequest = {
            requestId: randomUUID(),
            conversationId: options.conversationId,
            questions,
            createdAt: new Date().toISOString(),
          };
          state.pendingQuestion = req;
          emitState();
          options.onStage("等待你在界面上确认选择");
          const answers = await options.askUser(req, options.signal);
          state.pendingQuestion = null;
          emitState();
          const summary = answers ? `用户已回复 ${answers.length} 项` : "用户已跳过提问";
          trace.status = "completed"; trace.resultPreview = summary; trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
          options.onToolTrace({ ...trace });
          options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "completed" });
          return { role: "tool", toolCallId: call.id, toolName: call.name, content: JSON.stringify({ skipped: !answers, answers: answers ?? [] }) };
        }
        if (call.name === "subagent") {
          options.onStage(`子代理运行中：${typeof call.arguments.description === "string" ? call.arguments.description : "独立分析"}`);
          const output = await runSubagent(call.arguments, route);
          trace.status = "completed"; trace.resultPreview = output.replace(/\s+/g, " ").trim().slice(0, 180); trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
          options.onToolTrace({ ...trace });
          options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "completed" });
          return { role: "tool", toolCallId: call.id, toolName: call.name, content: output };
        }
        if (state.planMode && !READ_ONLY_MCP_TOOLS.has(call.name)) {
          const denied = `当前处于规划模式（Plan Mode），已阻止写操作工具 ${call.name}。请先向用户呈现计划并待其退出规划模式后再执行。`;
          trace.status = "failed"; trace.resultPreview = denied; trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
          options.onToolTrace({ ...trace });
          options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "failed" });
          return { role: "tool", toolCallId: call.id, toolName: call.name, content: denied, isError: true };
        }
        if (!options.toolServer || !mcpToolNames.has(call.name)) {
          const missing = `未知或当前不可用的工具：${call.name}`;
          trace.status = "failed"; trace.resultPreview = missing; trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
          options.onToolTrace({ ...trace });
          return { role: "tool", toolCallId: call.id, toolName: call.name, content: missing, isError: true };
        }
        const toolResult = await callMcpTool(options.toolServer, call.name, call.arguments, options.signal);
        trace.status = toolResult.isError ? "failed" : "completed";
        trace.resultPreview = toolResult.summary;
        trace.elapsedMs = Math.round(performance.now() - t0);
        trace.finishedAt = new Date().toISOString();
        options.onToolTrace({ ...trace });
        options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: toolResult.isError ? "failed" : "completed" });
        return { role: "tool", toolCallId: call.id, toolName: call.name, content: toolResult.content, isError: toolResult.isError };
      } catch (error) {
        const msg = error instanceof Error ? error.message : "工具执行失败";
        trace.status = "failed"; trace.resultPreview = msg.slice(0, 180); trace.elapsedMs = Math.round(performance.now() - t0); trace.finishedAt = new Date().toISOString();
        options.onToolTrace({ ...trace });
        options.onObserveTool?.("item/completed", { id: call.id, type: "mcpToolCall", server: "xinying_pro", tool: call.name, status: "failed" });
        return { role: "tool", toolCallId: call.id, toolName: call.name, content: msg, isError: true };
      }
    };

    // Parallelize safe read-only / subagent calls just like DeepSeek Harness; run mutating / interactive calls sequentially.
    const allParallelSafe = response.toolCalls.length > 1 && response.toolCalls.every(c => READ_ONLY_MCP_TOOLS.has(c.name) || c.name === "subagent");
    if (allParallelSafe) {
      const results = await Promise.all(response.toolCalls.map(executeOneTool));
      messages.push(...results);
    } else {
      for (const call of response.toolCalls) {
        options.signal.throwIfAborted();
        const result = await executeOneTool(call);
        messages.push(result);
      }
    }
  }

  return {
    text: fullText,
    state,
    trace: {
      engine: "harness",
      protocol: lastProtocol,
      model: lastModel,
      thinking: fullThinking || undefined,
      toolCalls: toolTraces,
      planMode: state.planMode,
    },
  };
}

export async function compactHarnessConversation(options: {
  route: HarnessLoopRoute;
  history: AiMessage[];
  signal: AbortSignal;
  request?: typeof fetch;
  observer?: AiModelRequestObserver;
}): Promise<string> {
  const transcript = options.history
    .filter(m => (m.role === "user" || m.role === "assistant") && m.text.trim())
    .slice(-40)
    .map(m => `${m.role === "user" ? "用户" : "AI导演"}：${m.text.slice(0, 4000)}`)
    .join("\n\n");
  if (!transcript.trim()) return "当前对话暂无可压缩历史。";
  const res = await streamHarnessModel({
    baseUrl: options.route.baseUrl,
    apiKey: options.route.apiKey,
    model: options.route.model,
    api: options.route.api,
    messages: [
      { role: "system", content: "你是上下文压缩器。请将以下导演对话历史浓缩为结构化中文工作备忘，严格保留：用户总体目标与约束、已确定的角色/镜头/风格/参数决策、已读取的关键文件路径与素材编号、尚未完成的待办项。去除寒暄和冗长过程。" },
      { role: "user", content: transcript.slice(0, 60_000) },
    ],
    maxTokens: 2048,
    signal: options.signal,
    request: options.request,
    observer: options.observer,
  });
  return res.text.trim() || "上下文摘要已生成。";
}

