import { useState } from "react";
import {
  Bot, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock, Compass,
  ListChecks, Loader2, MessageSquarePlus, Sparkles, Terminal, Trash2, Wrench, XCircle,
} from "lucide-react";
import type {
  AiHarnessMessageTrace, AiHarnessQuestionAnswer, AiHarnessQuestionRequest,
  AiHarnessQueuedMessage, AiHarnessState, AiHarnessSubagentRun, AiHarnessTodoItem,
  AiHarnessToolTrace,
} from "../shared/ai-harness-contracts";

const PROTOCOL_TAG: Record<string, string> = {
  "openai-completions": "Chat",
  "openai-responses": "Responses",
  "anthropic-messages": "Anthropic",
  "google-genai": "Gemini",
};

function formatTraceDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function AiHarnessMessageTraceView({ trace, streaming }: { trace?: AiHarnessMessageTrace; streaming?: boolean }) {
  const [thinkingOpen, setThinkingOpen] = useState(Boolean(streaming && trace?.thinking));
  const [toolsOpen, setToolsOpen] = useState(Boolean(streaming));

  if (!trace) return null;
  const toolCalls = trace.toolCalls ?? [];
  const hasThinking = Boolean(trace.thinking?.trim());
  const hasTools = toolCalls.length > 0;
  if (!hasThinking && !hasTools && !trace.model) return null;

  const runningTools = toolCalls.filter(t => t.status === "running").length;
  const failedTools = toolCalls.filter(t => t.status === "failed").length;
  const totalElapsedMs = toolCalls.reduce((sum, tool) => {
    const ms = tool.elapsedMs !== undefined
      ? tool.elapsedMs
      : tool.finishedAt && tool.startedAt
        ? Math.max(0, Date.parse(tool.finishedAt) - Date.parse(tool.startedAt))
        : 0;
    return sum + ms;
  }, 0);

  return (
    <div className="ai-harness-trace">
      {hasThinking && (
        <div className="ai-harness-block ai-harness-thinking">
          <button
            type="button"
            className="ai-harness-block-toggle"
            aria-expanded={thinkingOpen}
            onClick={() => setThinkingOpen(v => !v)}
          >
            <Sparkles size={13} className="ai-harness-toggle-icon" />
            <span className="ai-harness-block-title">
              {streaming ? "正在思考" : "已完成思考"} · {trace.thinking!.length} 字
            </span>
            <span className="ai-harness-toggle-chevron" aria-hidden="true">
              {thinkingOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
          </button>
          {thinkingOpen && <pre className="ai-harness-thinking-body">{trace.thinking}</pre>}
        </div>
      )}

      {hasTools && (
        <div className="ai-harness-block ai-harness-tools">
          <button
            type="button"
            className="ai-harness-block-toggle"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen(v => !v)}
          >
            <Wrench size={13} className="ai-harness-toggle-icon" />
            <span className="ai-harness-block-title">
              {runningTools > 0
                ? `正在调用工具 · ${toolCalls.length} 次（${runningTools} 进行中）`
                : `已完成工具调用 · ${toolCalls.length} 次${totalElapsedMs > 0 ? `，用时 ${formatTraceDuration(totalElapsedMs)}` : ""}`}
              {failedTools ? ` · ${failedTools} 失败` : ""}
            </span>
            {!toolsOpen && (
              <span className="ai-harness-block-preview">
                {toolCalls.slice(0, 3).map(t => t.name).join(" · ")}{toolCalls.length > 3 ? ` +${toolCalls.length - 3}` : ""}
              </span>
            )}
            <span className="ai-harness-toggle-chevron" aria-hidden="true">
              {toolsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
          </button>
          {toolsOpen && (
            <ul className="ai-harness-tool-list">
              {toolCalls.map(tool => <ToolTraceRow key={tool.id} tool={tool} />)}
            </ul>
          )}
        </div>
      )}

      {(trace.model || trace.effort || trace.planMode) && !streaming && (
        <div className="ai-harness-stats">
          {trace.model && <span className="ai-harness-stat-pill">{trace.model}</span>}
          {trace.protocol && <span className="ai-harness-stat-pill">{PROTOCOL_TAG[trace.protocol] ?? trace.protocol}</span>}
          {trace.effort && <span className="ai-harness-stat-pill">推理 · {trace.effort}</span>}
          {trace.planMode && <span className="ai-harness-stat-pill">规划模式</span>}
        </div>
      )}
    </div>
  );
}

function ToolTraceRow({ tool }: { tool: AiHarnessToolTrace }) {
  const [expanded, setExpanded] = useState(false);
  const duration = tool.elapsedMs !== undefined
    ? tool.elapsedMs
    : tool.finishedAt && tool.startedAt
      ? Math.max(0, Date.parse(tool.finishedAt) - Date.parse(tool.startedAt))
      : null;

  return (
    <li className={`ai-harness-tool-item is-${tool.status}${expanded ? " is-expanded" : ""}`}>
      <button type="button" className="ai-harness-tool-row" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        <span className="ai-harness-tool-icon">
          {tool.status === "running" ? <Loader2 size={13} className="spin" />
            : tool.status === "failed" ? <XCircle size={13} />
              : <CheckCircle2 size={13} />}
        </span>
        <span className="ai-harness-tool-name">{tool.name}</span>
        {tool.name === "subagent" && <span className="ai-harness-inline-tag">Subagent</span>}
        {["todo_write", "plan_mode", "ask_user_question"].includes(tool.name) && <span className="ai-harness-inline-tag">Harness</span>}
        {tool.argsPreview && <span className="ai-harness-tool-args">{tool.argsPreview}</span>}
        {duration !== null && <span className="ai-harness-tool-time">{formatTraceDuration(duration)}</span>}
        <span className="ai-harness-tool-chevron" aria-hidden="true">
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
      </button>
      {expanded && (
        <div className="ai-harness-tool-detail">
          {tool.argsPreview && <div><strong>参数</strong><code>{tool.argsPreview}</code></div>}
          {tool.resultPreview && <div><strong>结果</strong><pre>{tool.resultPreview}</pre></div>}
        </div>
      )}
    </li>
  );
}

export function AiHarnessStatusBar({
  state,
  onTogglePlanMode,
  onClearQueue,
  disabled,
}: {
  state?: AiHarnessState;
  onTogglePlanMode?: (next: boolean) => void;
  onClearQueue?: () => void;
  disabled?: boolean;
}) {
  const [todoExpanded, setTodoExpanded] = useState(false);
  if (!state) return null;

  const todos = state.todos ?? [];
  const queue = state.queue ?? [];
  const subagents = state.subagents ?? [];
  const completedCount = todos.filter(t => t.status === "completed").length;
  const inProgress = todos.find(t => t.status === "in_progress");
  const runningSubs = subagents.filter(s => s.status === "running");

  if (!state.planMode && !todos.length && !queue.length && !runningSubs.length) return null;

  return (
    <div className="ai-harness-bar" aria-label="Harness 运行状态">
      <div className="ai-harness-bar-pills">
        {state.planMode && (
          <span className="ai-harness-pill is-plan" role="status">
            <Compass size={13} /> 规划模式（只读）
            {onTogglePlanMode && (
              <button type="button" disabled={disabled} onClick={() => onTogglePlanMode(false)}>退出</button>
            )}
          </span>
        )}
        {todos.length > 0 && (
          <button
            type="button"
            className="ai-harness-pill is-todo"
            aria-expanded={todoExpanded}
            onClick={() => setTodoExpanded(v => !v)}
          >
            <ListChecks size={13} />
            <span>任务清单 {completedCount}/{todos.length}</span>
            {inProgress && <span className="ai-harness-pill-current">· {inProgress.content}</span>}
          </button>
        )}
        {runningSubs.length > 0 && (
          <span className="ai-harness-pill is-subagent">
            <Bot size={13} /> {runningSubs.length} 个子代理分析中
          </span>
        )}
        {queue.length > 0 && (
          <span className="ai-harness-pill is-queue">
            <MessageSquarePlus size={13} /> 待插入队列 {queue.length} 条
            {onClearQueue && (
              <button type="button" title="清空排队消息" onClick={onClearQueue}><Trash2 size={11} /></button>
            )}
          </span>
        )}
      </div>

      {todoExpanded && todos.length > 0 && (
        <ul className="ai-harness-todo-list">
          {todos.map((item: AiHarnessTodoItem, index: number) => (
            <li key={`${index}:${item.content}`} className={`is-${item.status}`}>
              {item.status === "completed" ? <CheckCircle2 size={13} />
                : item.status === "in_progress" ? <Loader2 size={13} className="spin" />
                  : <Circle size={13} />}
              <span>{item.content}</span>
            </li>
          ))}
        </ul>
      )}

      {queue.length > 0 && (
        <div className="ai-harness-queue-preview">
          {queue.map((item: AiHarnessQueuedMessage, index: number) => (
            <div key={item.id} className="ai-harness-queue-item">
              <Clock size={12} />
              <span>排队 #{index + 1}：{item.text}</span>
            </div>
          ))}
        </div>
      )}

      {runningSubs.length > 0 && (
        <div className="ai-harness-subagents">
          {runningSubs.map((run: AiHarnessSubagentRun) => (
            <div key={run.id} className="ai-harness-subagent-row">
              <Loader2 size={12} className="spin" />
              <span>{run.description}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AiHarnessQuestionCard({
  request,
  onSubmit,
  disabled,
}: {
  request: AiHarnessQuestionRequest;
  onSubmit: (answers: AiHarnessQuestionAnswer[]) => void | Promise<void>;
  disabled?: boolean;
}) {
  const [selectedMap, setSelectedMap] = useState<Record<string, string[]>>({});
  const [customMap, setCustomMap] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const toggleOption = (qId: string, label: string, multi: boolean) => {
    setSelectedMap(prev => {
      const current = prev[qId] ?? [];
      if (!multi) return { ...prev, [qId]: [label] };
      return {
        ...prev,
        [qId]: current.includes(label) ? current.filter(v => v !== label) : [...current, label],
      };
    });
  };

  const handleSubmit = async (skip = false) => {
    setSubmitting(true);
    try {
      const answers: AiHarnessQuestionAnswer[] = request.questions.map(q => ({
        id: q.id,
        selected: skip ? [] : (selectedMap[q.id] ?? []),
        ...(skip ? {} : customMap[q.id]?.trim() ? { custom: customMap[q.id].trim() } : {}),
      }));
      await onSubmit(answers);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ai-harness-question-card" role="dialog" aria-label="AI 导演等待确认">
      <div className="ai-harness-question-head">
        <Terminal size={15} />
        <strong>AI 导演需要你的决定</strong>
      </div>
      <div className="ai-harness-question-body">
        {request.questions.map(q => (
          <div key={q.id} className="ai-harness-question-item">
            {q.header && <span className="ai-harness-question-header">{q.header}</span>}
            <p className="ai-harness-question-prompt">{q.question}</p>
            {Boolean(q.options?.length) && (
              <div className="ai-harness-question-options">
                {q.options!.map(opt => {
                  const chosen = (selectedMap[q.id] ?? []).includes(opt.label);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      className={`ai-harness-question-opt${chosen ? " is-selected" : ""}`}
                      disabled={disabled || submitting}
                      onClick={() => toggleOption(q.id, opt.label, Boolean(q.multiSelect))}
                    >
                      <strong>{opt.label}</strong>
                      {opt.description && <span>{opt.description}</span>}
                    </button>
                  );
                })}
              </div>
            )}
            <input
              type="text"
              className="ai-harness-question-custom"
              placeholder="或输入补充说明…"
              value={customMap[q.id] ?? ""}
              disabled={disabled || submitting}
              onChange={event => setCustomMap(prev => ({ ...prev, [q.id]: event.target.value }))}
            />
          </div>
        ))}
      </div>
      <div className="ai-harness-question-actions">
        <button type="button" className="primary" disabled={disabled || submitting} onClick={() => void handleSubmit(false)}>
          {submitting ? "提交中…" : "提交回答并继续"}
        </button>
        <button type="button" disabled={disabled || submitting} onClick={() => void handleSubmit(true)}>
          跳过（由导演自行决定）
        </button>
      </div>
    </div>
  );
}

