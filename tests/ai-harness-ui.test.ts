// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { AiSettings } from "../src/renderer/AiSettings";
import { AiModelPickerMenu } from "../src/renderer/AiModelPickerMenu";
import { AiHarnessMessageTraceView, AiHarnessQuestionCard, AiHarnessStatusBar } from "../src/renderer/AiHarnessPanel";
import type { AiStatus } from "../src/shared/ai-contracts";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeStatus(overrides: Partial<AiStatus> = {}): AiStatus {
  return {
    configured: true,
    baseUrl: "https://relay.example.test/v1",
    maskedKey: "••••gg34",
    model: "gemini-4-neon",
    availableModels: ["gemini-4-neon", "gpt-6.2-sol", "claude-opus-5-5"],
    supportedEfforts: ["low", "medium", "high"],
    secureStorageAvailable: true,
    runtimeAvailable: true,
    runtimeVersion: "0.172.0",
    running: false,
    operationInProgress: false,
    verificationNote: "ok",
    apiProtocol: "auto",
    activeProtocol: "openai-completions",
    engineMode: "harness",
    activeProviderId: "default",
    savedModels: [
      { id: "gemini-4-neon", api: "openai-completions", providerId: "default" },
      { id: "gpt-6.2-sol", api: "openai-responses", providerId: "default" },
    ],
    discoveredModels: [
      { id: "gemini-4-neon", suggestedApi: "openai-completions" },
      { id: "gpt-6.2-sol", suggestedApi: "openai-responses" },
      { id: "claude-opus-5-5", suggestedApi: "openai-completions" },
    ],
    providers: [
      {
        id: "default",
        name: "主中转",
        baseUrl: "https://relay.example.test/v1",
        maskedKey: "••••gg34",
        hasKey: true,
        api: "auto",
        models: [
          { id: "gemini-4-neon", api: "openai-completions", providerId: "default" },
          { id: "gpt-6.2-sol", api: "openai-responses", providerId: "default" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("AI Harness UI components", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("renders AiModelPickerMenu popover, filters saved models and invokes onSelect with providerId", async () => {
    const onSelect = vi.fn();
    const status = makeStatus();
    await act(async () => {
      root.render(createElement(AiModelPickerMenu, { status, onSelect }));
    });

    const trigger = host.querySelector<HTMLButtonElement>(".ai-model-switcher-trigger")!;
    expect(trigger.textContent).toContain("gemini-4-neon");
    expect(trigger.textContent).toContain("Chat");

    await act(async () => trigger.click());
    const options = host.querySelectorAll<HTMLButtonElement>('[role="option"]');
    expect(options.length).toBeGreaterThanOrEqual(2);

    const gptBtn = [...options].find(btn => btn.textContent?.includes("gpt-6.2-sol"))!;
    await act(async () => gptBtn.click());
    expect(onSelect).toHaveBeenCalledWith("gpt-6.2-sol", "default");
  });

  it("renders AiHarnessStatusBar, AiHarnessMessageTraceView and submits AiHarnessQuestionCard answers", async () => {
    const onTogglePlanMode = vi.fn();
    const onClearQueue = vi.fn();
    const onSubmit = vi.fn();

    await act(async () => {
      root.render(createElement("div", null,
        createElement(AiHarnessStatusBar, {
          state: {
            planMode: true,
            todos: [{ content: "检查素材", status: "completed" }, { content: "编写提示词", status: "in_progress" }],
            pendingQuestion: null,
            subagents: [{ id: "s1", name: "sub", description: "分析镜头", status: "running", model: "gemini-4-neon", startedAt: new Date().toISOString() }],
            queue: [{ id: "q1", text: "补充雨夜细节", createdAt: new Date().toISOString() }],
          },
          onTogglePlanMode,
          onClearQueue,
        }),
        createElement(AiHarnessMessageTraceView, {
          trace: {
            thinking: "正在权衡色调与运镜",
            model: "gemini-4-neon",
            protocol: "openai-completions",
            toolCalls: [{ id: "t1", name: "todo_write", argsPreview: "2 items", status: "completed", startedAt: new Date().toISOString(), elapsedMs: 12 }],
          },
        }),
        createElement(AiHarnessQuestionCard, {
          request: {
            requestId: "req-1",
            conversationId: "c1",
            createdAt: new Date().toISOString(),
            questions: [{ id: "q1", question: "画风偏好", options: [{ label: "电影写实" }, { label: "国风水墨" }] }],
          },
          onSubmit,
        }),
      ));
    });

    expect(host.textContent).toContain("规划模式（只读）");
    expect(host.textContent).toContain("任务清单 1/2");
    expect(host.textContent).toContain("1 个子代理分析中");
    expect(host.textContent).toContain("待插入队列 1 条");
    expect(host.textContent).toContain("todo_write");

    const optBtn = [...host.querySelectorAll<HTMLButtonElement>(".ai-harness-question-opt")].find(b => b.textContent?.includes("国风水墨"))!;
    await act(async () => optBtn.click());
    const submitBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("提交回答"))!;
    await act(async () => submitBtn.click());
    expect(onSubmit).toHaveBeenCalledWith([{ id: "q1", selected: ["国风水墨"] }]);
  });

  it("allows pulling, checking multiple models and saving them in AiSettings", async () => {
    const initial = makeStatus({ savedModels: [{ id: "gemini-4-neon", api: "openai-completions", providerId: "default" }] });
    const afterSave = makeStatus();
    const saveModels = vi.fn().mockResolvedValue(afterSave);
    const pullModels = vi.fn().mockResolvedValue(initial);

    (window as any).xinying = {
      ai: {
        status: vi.fn().mockResolvedValue(initial),
        pullModels,
        saveModels,
        configure: vi.fn().mockResolvedValue(initial),
        selectModel: vi.fn().mockResolvedValue(initial),
        saveProvider: vi.fn().mockResolvedValue(initial),
        removeProvider: vi.fn().mockResolvedValue(initial),
        setEngineMode: vi.fn().mockResolvedValue(initial),
        clearKey: vi.fn().mockResolvedValue(initial),
        test: vi.fn().mockResolvedValue(initial),
        apiDiagnostics: vi.fn().mockResolvedValue(null),
        audioStatus: vi.fn().mockResolvedValue({ configured: false, enabled: false, baseUrl: "", model: "", maskedKey: "", secureStorageAvailable: true }),
        skills: vi.fn().mockResolvedValue([]),
        pythonCacheStatus: vi.fn().mockResolvedValue({ supported: false, path: null, exists: false, token: null, bytes: 0, files: 0, directories: 0, environments: 0, staging: 0 }),
        attachmentStorage: vi.fn().mockResolvedValue({ totalBytes: 0, totalFiles: 0, entries: [] }),
        onEvent: vi.fn().mockReturnValue(() => undefined),
      },
      backup: {
        status: vi.fn().mockResolvedValue({ supported: false, items: [] }),
        inspectionState: vi.fn().mockResolvedValue({ active: false, phase: "idle" }),
        onInspectionState: vi.fn().mockReturnValue(() => undefined),
      },
    };

    await act(async () => {
      root.render(createElement(AiSettings));
    });
    await act(async () => { await Promise.resolve(); });

    const pullBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("拉取模型"))!;
    await act(async () => pullBtn.click());
    expect(pullModels).toHaveBeenCalledWith("default");

    const claudeCheckbox = [...host.querySelectorAll<HTMLLabelElement>(".ai-model-picker-option")]
      .find(el => el.textContent?.includes("claude-opus-5-5"))?.querySelector<HTMLInputElement>("input")!;
    expect(claudeCheckbox).toBeTruthy();
    await act(async () => claudeCheckbox.click());

    const saveBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("保存已选模型"))!;
    await act(async () => saveBtn.click());
    expect(saveModels).toHaveBeenCalledTimes(1);
    const savedArg = saveModels.mock.calls[0][0] as Array<{ id: string }>;
    expect(savedArg.map(m => m.id)).toContain("claude-opus-5-5");
  });
});

