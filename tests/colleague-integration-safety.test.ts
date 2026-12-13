import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { streamHarnessModel } from "../src/main/ai/harness-llm";
import { runHarnessAgentLoop } from "../src/main/ai/harness-loop";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { mobileChannelAllowed } from "../src/main/mobile-access/policy";

const sse = (...data: unknown[]) => new Response(data.map(item => `data: ${JSON.stringify(item)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
const request = (fetcher: typeof fetch) => streamHarnessModel({ baseUrl: "https://relay.example.test/v1", apiKey: "fixture-only", model: "gpt-6.2-sol", api: "openai-completions", messages: [{ role: "user", content: "测试" }], request: fetcher });

describe("colleague integration safety boundaries", () => {
  it("does not silently change engine or credentials for pre-Harness settings", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-legacy-engine-"));
    const db = new XinyingDatabase(path.join(directory, "fixture.sqlite"));
    const codec = { available: () => true, encrypt: (value: string) => value, decrypt: (value: string) => value };
    try {
      const store = new AiStore(db, codec);
      expect(store.engineMode()).toBe("harness");
      db.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run("ai_director_api_v1", JSON.stringify({ baseUrl: "https://relay.example.test/v1", encryptedKey: "fixture-only" }), new Date().toISOString());
      expect(store.engineMode()).toBe("codex");
      store.configure("https://relay.example.test/v1");
      expect(store.engineMode()).toBe("codex");
      expect(store.settings().apiKey).toBe("fixture-only");
      store.setEngineMode("harness"); expect(store.engineMode()).toBe("harness");
    } finally { db.close(); fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("never replays unknown server failures or changes an explicit protocol", async () => {
    for (const status of [404, 502, 503, 504]) {
      const fetcher = vi.fn<typeof fetch>(async () => new Response("unsupported endpoint or overloaded", { status }));
      await expect(request(fetcher)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("rejects truncated streams, malformed tool arguments, absent model receipts and reroutes", async () => {
    const cases = [
      [{ model: "gpt-6.2-sol", choices: [{ delta: { content: "部分" } }] }],
      [{ model: "gpt-6.2-sol", choices: [{ delta: { tool_calls: [{ index: 0, id: "call", function: { name: "write_file", arguments: "{" } }] }, finish_reason: "tool_calls" }] }],
      [{ choices: [{ delta: { content: "无回执" }, finish_reason: "stop" }] }],
      [{ model: "unselected-model", choices: [{ delta: { content: "被换模型" }, finish_reason: "stop" }] }],
    ];
    for (const data of cases) {
      const fetcher = vi.fn<typeof fetch>(async () => sse(...data));
      await expect(request(fetcher)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("supports complete native Responses, Anthropic and Google stream receipts", async () => {
    const base = { baseUrl: "https://provider.example.test/v1", apiKey: "fixture", messages: [{ role: "user" as const, content: "hi" }] };
    const response = await streamHarnessModel({ ...base, model: "gpt-6.2-sol", api: "openai-responses", request: async () => sse({ type: "response.output_text.delta", delta: "OK" }, { type: "response.completed", response: { model: "gpt-6.2-sol", status: "completed" } }) });
    expect(response.text).toBe("OK");
    const anthropic = await streamHarnessModel({ ...base, model: "claude-test", api: "anthropic-messages", request: async () => sse({ type: "message_start", message: { model: "claude-test" } }, { type: "content_block_delta", delta: { type: "text_delta", text: "OK" } }, { type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" }) });
    expect(anthropic.text).toBe("OK");
    const google = await streamHarnessModel({ ...base, model: "gemini-test", api: "google-genai", request: async () => sse({ modelVersion: "gemini-test", candidates: [{ content: { parts: [{ text: "OK" }] }, finishReason: "STOP" }] }) });
    expect(google.text).toBe("OK");
  });

  it("does not allow the model to exit user-selected read-only planning", async () => {
    let turn = 0;
    const result = await runHarnessAgentLoop({
      conversationId: "fixture", systemPrompt: "只读", history: [], userPromptText: "查看", userImages: [], toolServer: null,
      state: { planMode: true, todos: [], subagents: [], queue: [], pendingQuestion: null },
      resolveRoute: () => ({ baseUrl: "https://relay.example.test/v1", apiKey: "fixture", model: "fixture", api: "openai-completions" }),
      askUser: async () => null, drainQueuedMessages: () => [], onStateChange: () => {}, onStage: () => {}, onTextDelta: () => {}, onThinkingDelta: () => {}, onToolTrace: () => {}, signal: new AbortController().signal,
      request: async () => ++turn === 1
        ? sse({ model: "fixture", choices: [{ delta: { tool_calls: [{ index: 0, id: "p", function: { name: "plan_mode", arguments: JSON.stringify({ action: "exit" }) } }] }, finish_reason: "tool_calls" }] })
        : sse({ model: "fixture", choices: [{ delta: { content: "仍只读" }, finish_reason: "stop" }] }),
    });
    expect(result.state.planMode).toBe(true);
  });

  it("does not expose new desktop handlers, credentials or native file/script access to mobile", () => {
    for (const channel of ["ai:configure", "ai:full-access", "ai:script-run", "ai:attachments-add", "dsh-extension:install", "update:install", "new:desktop-handler"]) expect(mobileChannelAllowed(channel)).toBe(false);
    expect(mobileChannelAllowed("ai:send")).toBe(true);
  });
});
