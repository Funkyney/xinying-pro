import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { pullDirectorModelsDetailed } from "../src/main/ai/model-catalog";
import { probeHarnessModel, streamHarnessModel } from "../src/main/ai/harness-llm";
import { runHarnessAgentLoop } from "../src/main/ai/harness-loop";
import { AiDirectorService } from "../src/main/ai/service";
import { inferApiProtocolForModel, type AiHarnessState } from "../src/shared/ai-harness-contracts";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "xinying-harness-test-"));
}

const plainCodec = {
  available: () => true,
  encrypt: (value: string) => Buffer.from(`enc:${value}`, "utf8").toString("base64"),
  decrypt: (value: string) => Buffer.from(value, "base64").toString("utf8").replace(/^enc:/, ""),
};

function sseResponse(events: string[]): Response {
  const payload = events.join("");
  return new Response(payload, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

describe("AI Harness multi-protocol, multi-model & agent loop", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it("infers openai-completions for Gemini 4 / Claude / DeepSeek and openai-responses for GPT-6", () => {
    expect(inferApiProtocolForModel("gemini-4-neon")).toBe("openai-completions");
    expect(inferApiProtocolForModel("gemini-4-hydrogen")).toBe("openai-completions");
    expect(inferApiProtocolForModel("claude-opus-5-5")).toBe("openai-completions");
    expect(inferApiProtocolForModel("DeepSeek-V4.1-Flash")).toBe("openai-completions");
    expect(inferApiProtocolForModel("gpt-6.2-sol")).toBe("openai-responses");
    expect(inferApiProtocolForModel("gemini-4-neon", "https://generativelanguage.googleapis.com/v1beta")).toBe("google-genai");
  });

  it("discovers models from OpenAI data[], Google models[] (stripping models/ prefix) and surfaces safe HTTP errors", async () => {
    const openaiFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: [
        { id: "gemini-4-neon" },
        { id: "gpt-6.2-sol" },
        { id: "claude-opus-5-5" },
      ],
    }));
    const openaiList = (await pullDirectorModelsDetailed("https://relay.example.test/v1", "sk-test-token", openaiFetch)).models;
    expect(openaiList.map(m => m.id)).toEqual(["claude-opus-5-5", "gemini-4-neon", "gpt-6.2-sol"]);
    expect(openaiList.find(m => m.id === "gemini-4-neon")?.suggestedApi).toBe("openai-completions");
    expect(openaiList.find(m => m.id === "gpt-6.2-sol")?.suggestedApi).toBe("openai-responses");

    const googleFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      models: [
        { name: "models/gemini-4-neon", displayName: "Gemini 4 Neon" },
        { name: "models/gemini-4-argon", displayName: "Gemini 4 Argon" },
      ],
    }));
    const googleList = (await pullDirectorModelsDetailed("https://generativelanguage.googleapis.com/v1beta", "AIza-test", googleFetch, { api: "google-genai" })).models;
    expect(googleList.map(m => m.id)).toEqual(["gemini-4-argon", "gemini-4-neon"]);

    const errorFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("echoed sk-secret-123456", { status: 401 }));
    const err = await pullDirectorModelsDetailed("https://relay.example.test/v1", "sk-secret-123456", errorFetch).catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("无法读取 AI 服务模型目录");
    expect(err.message).toContain("401");
    expect(err.message).not.toContain("sk-secret-123456");
  });

  it("persists multiple providers and multiple saved models in SQLite store and resolves model routes", () => {
    const dir = makeTempDir();
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, "test.sqlite3");
    const db = new XinyingDatabase(dbPath);
    cleanups.push(() => db.close());
    const store = new AiStore(db, plainCodec);

    store.configure("https://relay.example.test/v1", "sk-main-123456", { api: "auto" });
    store.saveModels([
      { id: "gemini-4-neon", api: "openai-completions" },
      { id: "gpt-6.2-sol", api: "openai-responses" },
      { id: "DeepSeek-V4.1-Flash", api: "openai-completions" },
    ]);

    const added = store.saveProvider({
      name: "Anthropic Direct",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "sk-ant-999999",
      api: "anthropic-messages",
      models: [{ id: "claude-opus-5-5", api: "anthropic-messages" }],
    });

    expect(store.savedModels().map(m => m.id)).toEqual(
      expect.arrayContaining(["gemini-4-neon", "gpt-6.2-sol", "DeepSeek-V4.1-Flash", "claude-opus-5-5"]),
    );

    const geminiRoute = store.resolveModelRoute("gemini-4-neon");
    expect(geminiRoute?.api).toBe("openai-completions");
    expect(geminiRoute?.apiKey).toBe("sk-main-123456");

    const gptRoute = store.resolveModelRoute("gpt-6.2-sol");
    expect(gptRoute?.api).toBe("openai-responses");

    const claudeRoute = store.resolveModelRoute("claude-opus-5-5", added.id);
    expect(claudeRoute?.api).toBe("anthropic-messages");
    expect(claudeRoute?.apiKey).toBe("sk-ant-999999");

    // Persistence across reopen
    db.close();
    const db2 = new XinyingDatabase(dbPath);
    cleanups.push(() => db2.close());
    const reopened = new AiStore(db2, plainCodec);
    expect(reopened.savedModels().length).toBeGreaterThanOrEqual(4);
    expect(reopened.providerProfiles().length).toBe(2);
  });

  it("streams Gemini 4 via openai-completions and respects an explicitly selected protocol", async () => {
    let completionsAttempts = 0;
    const hitUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      hitUrls.push(url);
      if (url.includes("/responses")) {
        return new Response(JSON.stringify({ error: { message: "Responses endpoint not supported for this model" } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      completionsAttempts += 1;
      return sseResponse([
        `data: ${JSON.stringify({ model: "gemini-4-neon", choices: [{ delta: { reasoning_content: "先分析镜头节奏。" } }] })}\n\n`,
        `data: ${JSON.stringify({ model: "gemini-4-neon", choices: [{ delta: { content: "好的，Gemini 4 已就绪。" } }] })}\n\n`,
        `data: ${JSON.stringify({ model: "gemini-4-neon", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } })}\n\n`,
        "data: [DONE]\n\n",
      ]);
    });

    const thinkingChunks: string[] = [];
    const textChunks: string[] = [];
    const result = await streamHarnessModel({
      baseUrl: "https://relay.example.test/v1",
      apiKey: "sk-test",
      model: "gemini-4-neon",
      api: "openai-completions",
      messages: [{ role: "user", content: "你好" }],
      request: mockFetch,
      onThinkingDelta: d => thinkingChunks.push(d),
      onTextDelta: d => textChunks.push(d),
    });

    expect(hitUrls[0]).toContain("/chat/completions");
    expect(hitUrls.some(p => p.includes("/chat/completions"))).toBe(true);
    expect(completionsAttempts).toBe(1);
    expect(result.protocol).toBe("openai-completions");
    expect(thinkingChunks.join("")).toBe("先分析镜头节奏。");
    expect(textChunks.join("")).toBe("好的，Gemini 4 已就绪。");
    expect(result.usage.input).toBe(12);
    expect(result.usage.output).toBe(8);

    // Quick probe succeeds cleanly
    const probe = await probeHarnessModel({
      baseUrl: "https://relay.example.test/v1",
      apiKey: "sk-test",
      model: "gemini-4-neon",
      api: "auto",
      request: mockFetch,
    });
    expect(probe.protocol).toBe("openai-completions");
    expect(probe.responseModel).toBe("gemini-4-neon");
  });

  it("runs Harness Agent Loop with todo_write, plan_mode, ask_user_question, mid-turn model switch and queue injection", async () => {
    const modelsSeen: string[] = [];
    let turn = 0;

    const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      modelsSeen.push(body.model);
      turn += 1;

      if (turn === 1) {
        return sseResponse([
          `data: ${JSON.stringify({
            model: body.model,
            choices: [{
              delta: {
                tool_calls: [
                  { index: 0, id: "call_todo", type: "function", function: { name: "todo_write", arguments: JSON.stringify({ todos: [{ content: "检查素材", status: "in_progress" }, { content: "出分镜", status: "pending" }] }) } },
                  { index: 1, id: "call_plan", type: "function", function: { name: "plan_mode", arguments: JSON.stringify({ action: "enter", summary: "先只读规划" }) } },
                ],
              },
            }],
          })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      }
      if (turn === 2) {
        return sseResponse([
          `data: ${JSON.stringify({
            model: body.model,
            choices: [{
              delta: {
                tool_calls: [
                  { index: 0, id: "call_ask", type: "function", function: { name: "ask_user_question", arguments: JSON.stringify({ questions: [{ id: "q1", question: "选择风格", options: [{ label: "写实" }, { label: "水墨" }] }] }) } },
                ],
              },
            }],
          })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      }
      const serialized = JSON.stringify(body.messages);
      const hasInjected = serialized.includes("加一个雨夜镜头");
      const hasAnswer = serialized.includes("水墨");
      return sseResponse([
        `data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: `完成：injected=${hasInjected}, answer=${hasAnswer}, model=${body.model}` } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
        "data: [DONE]\n\n",
      ]);
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(mockFetch);

    let currentModel = "gemini-4-neon";
    const queue: string[] = [];
    let state: AiHarnessState = { planMode: false, todos: [], pendingQuestion: null, subagents: [], queue: [] };

    const result = await runHarnessAgentLoop({
      conversationId: "conv-1",
      systemPrompt: "你是导演",
      history: [],
      userPromptText: "帮我策划短片",
      userImages: [],
      toolServer: null,
      state,
      resolveRoute: () => ({
        providerId: "default",
        baseUrl: "https://relay.example.test/v1",
        apiKey: "sk-test",
        model: currentModel,
        api: "openai-completions",
      }),
      askUser: async req => req.questions.map(q => ({ id: q.id, selected: ["水墨"] })),
      drainQueuedMessages: () => {
        if (turn < 2 || !queue.length) return [];
        return queue.splice(0, queue.length);
      },
      onStateChange: next => {
        state = next;
        if (next.planMode && currentModel === "gemini-4-neon") {
          currentModel = "DeepSeek-V4.1-Flash";
          queue.push("加一个雨夜镜头");
        }
      },
      onTextDelta: () => undefined,
      onThinkingDelta: () => undefined,
      onToolTrace: () => undefined,
      onStage: () => undefined,
      signal: new AbortController().signal,
    });

    expect(state.planMode).toBe(true);
    expect(state.todos).toHaveLength(2);
    expect(modelsSeen[0]).toBe("gemini-4-neon");
    expect(modelsSeen.at(-1)).toBe("DeepSeek-V4.1-Flash");
    expect(result.text).toContain("injected=true");
    expect(result.text).toContain("answer=true");
    expect(result.text).toContain("model=DeepSeek-V4.1-Flash");
  });

  it("supports multi-model storage and slash commands (/help, /plan, /model, /engine) directly through AiDirectorService", async () => {
    const dir = makeTempDir();
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const db = new XinyingDatabase(path.join(dir, "svc.sqlite3"));
    cleanups.push(() => db.close());
    const store = new AiStore(db, plainCodec);

    const fakeRuntime = {
      root: () => dir,
      status: () => ({ available: false, version: null, binaryPath: null, error: null }),
      start: vi.fn(),
      stop: vi.fn(),
    } as any;

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ data: [{ id: "gemini-4-neon" }, { id: "gpt-6.2-sol" }] }),
    );

    const service = new AiDirectorService(store, fakeRuntime, undefined);
    cleanups.push(() => service.close());

    await service.configure({ baseUrl: "https://relay.example.test/v1", apiKey: "sk-test-1234", api: "auto" });
    const pulled = await service.pullModels();
    expect(pulled.discoveredModels?.map(m => m.id)).toEqual(["gemini-4-neon", "gpt-6.2-sol"]);

    const saved = await service.saveModels([
      { id: "gemini-4-neon", api: "openai-completions" },
      { id: "gpt-6.2-sol", api: "openai-responses" },
    ]);
    expect(saved.savedModels?.length).toBe(2);

    const conv = store.create().conversation;
    await service.send({ conversationId: conv.id, text: "/plan on" });
    let detail = service.conversation(conv.id);
    expect(detail.harnessState?.planMode).toBe(true);

    await service.send({ conversationId: conv.id, text: "/model gemini-4-neon" });
    expect(service.status().model).toBe("gemini-4-neon");

    await service.send({ conversationId: conv.id, text: "/help" });
    detail = service.conversation(conv.id);
    expect(detail.messages.at(-1)?.text).toContain("/model");
    expect(detail.messages.at(-1)?.text).toContain("/plan");
  });
});

