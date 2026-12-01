import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiExecution } from "../src/main/ai/execution";
import { summarizeAiRequestPayload } from "../src/main/ai/request-payload";

describe("bounded per-send execution accounting", () => {
  let directory: string; let db: XinyingDatabase; let store: AiStore; let id: string; let clock: number;
  const live: AiExecution[] = [];
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const create = () => { const execution = new AiExecution(store, id, randomUUID(), () => {}, () => clock); live.push(execution); return execution; };
  const saved = (execution: AiExecution) => store.get(id).executions!.find(record => record.id === execution.record.id)!;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-execution-")); db = new XinyingDatabase(path.join(directory, "fixture.sqlite3")); store = new AiStore(db, codec); id = store.create().conversation.id; clock = 0;
  });
  afterEach(() => {
    live.splice(0).forEach(execution => execution.finish("interrupted")); vi.useRealTimers(); vi.restoreAllMocks(); db.close();
    expect(path.dirname(directory)).toBe(os.tmpdir()); expect(path.basename(directory)).toMatch(/^xinying-ai-execution-/); fs.rmSync(directory, { recursive: true, force: true });
  });
  it("records nonoverlapping monotonic stages and terminal elapsed time, not app downtime", () => {
    const execution = create(); clock = 20; execution.stage("engine"); clock = 80; execution.stage("thread"); clock = 90; execution.stage("agent"); clock = 250; execution.finish("completed");
    expect(saved(execution)).toMatchObject({ status: "completed", elapsedMs: 250, stages: [{ name: "prepare", elapsedMs: 20 }, { name: "engine", elapsedMs: 60 }, { name: "thread", elapsedMs: 10 }, { name: "agent", elapsedMs: 160 }] });
    clock = 99_999; execution.finish("failed"); execution.stage("archive"); expect(saved(execution).elapsedMs).toBe(250); expect(saved(execution).status).toBe("completed");
  });
  it("adds every real request once, preserves partial coverage and distinguishes explicit zero", () => {
    const execution = create(); const first = execution.modelRequest(); first.start(); first.start();
    first.finish({ status: "completed", elapsedMs: 20, usage: { input: 80, output: 10, cached: 0 } });
    first.finish({ status: "completed", elapsedMs: 20, usage: { input: 999, output: 999, cached: 999 } });
    const second = execution.modelRequest(); second.start(); second.finish({ status: "completed", elapsedMs: 30, usage: { input: 40, output: 0, cached: null } });
    const failed = execution.modelRequest(); failed.start(); failed.finish({ status: "failed", elapsedMs: 5, usage: null }); execution.finish("completed");
    expect(saved(execution).modelRequests).toEqual({ attempted: 3, completed: 2, failed: 1, interrupted: 0, unknown: 0, pending: 0, elapsedMs: 55, input: { tokens: 120, reportedRequests: 2 }, output: { tokens: 10, reportedRequests: 2 }, cached: { tokens: 0, reportedRequests: 1 } });
  });
  it("late model completion belongs only to the original record and does not extend terminal elapsed time", () => {
    const first = create(); const request = first.modelRequest(); request.start(); clock = 100; first.finish("interrupted");
    const second = create(); clock = 900; request.finish({ status: "completed", elapsedMs: 250, usage: { input: 12, output: 2, cached: null } });
    expect(first.record).toMatchObject({ status: "interrupted", elapsedMs: 100, modelRequests: { attempted: 1, completed: 1 } });
    expect(saved(second).modelRequests.attempted).toBe(0); expect(saved(second).modelRequests.input.tokens).toBeNull();
    const invalidLate = first.modelRequest(); invalidLate.start(); invalidLate.finish({ status: "completed", elapsedMs: 1, usage: null }); expect(first.record.modelRequests.attempted).toBe(1);
  });
  it("adds each numeric payload once, ignores unstarted/invalid/late observations and preserves old records", () => {
    const execution = create(), first = execution.modelRequest();
    const body = { input: "synthetic-private-prompt" }, shape = summarizeAiRequestPayload(body, JSON.stringify(body));
    first.payload!(shape); expect(execution.record.modelRequests.payload).toBeUndefined();
    first.start(); first.payload!({ ...shape, bytes: -1 }); first.payload!({ ...shape, secret: "do-not-persist" } as any); first.payload!(shape);
    first.finish({ status: "completed", elapsedMs: 1, usage: null }); first.payload!(shape);
    const second = execution.modelRequest(); second.start(); second.payload!(shape); second.finish({ status: "failed", elapsedMs: 2, usage: null });
    execution.finish("completed"); const metrics = saved(execution).modelRequests;
    expect(metrics.payload).toEqual(Object.fromEntries([...Object.entries(shape).map(([key, value]) => [key, value * 2]), ["reportedRequests", 2], ["maxRequestBytes", shape.bytes]]));
    expect(metrics.input.tokens).toBeNull(); expect(metrics.attempted).toBe(2);
    expect(JSON.stringify(metrics)).not.toMatch(/synthetic-private|secret|do-not-persist/);
    expect(saved(create()).modelRequests.payload).toBeUndefined();
  });
  it("keeps an in-flight original payload on its own terminal execution, not the next send", () => {
    const first = create(), request = first.modelRequest(); request.start(); first.finish("interrupted"); const second = create();
    const body = { input: "only numerical shape" }; request.payload!(summarizeAiRequestPayload(body, JSON.stringify(body)));
    request.finish({ status: "interrupted", elapsedMs: 2, usage: null });
    const persisted = JSON.parse((db.db.prepare("SELECT data_json FROM ai_executions WHERE id = ?").get(first.record.id) as { data_json: string }).data_json);
    expect(persisted.modelRequests.payload?.reportedRequests).toBe(1); expect(saved(second).modelRequests.payload).toBeUndefined();
  });
  it("ignores usage without a dispatched request and invalid or overflowing counters", () => {
    const execution = create(); execution.modelRequest().finish({ status: "completed", elapsedMs: 20, usage: { input: 50, output: 5, cached: 0 } });
    const request = execution.modelRequest(); request.start(); request.finish({ status: "completed", elapsedMs: NaN, usage: { input: -1, output: Infinity, cached: 0.2 } }); execution.finish("completed");
    expect(saved(execution).modelRequests).toMatchObject({ attempted: 1, elapsedMs: 0, input: { tokens: null }, output: { tokens: null }, cached: { tokens: null } });
  });
  it("counts only local MCP engine events, deduplicates IDs and stores no arguments/results", () => {
    const execution = create();
    execution.observeTool("item/started", { id: "one", type: "mcpToolCall", server: "xinying_pro", tool: "read_file", arguments: { path: "secret-path", text: "private-content" } });
    execution.observeTool("item/started", { id: "one", type: "mcpToolCall", server: "xinying_pro", tool: "read_file" }); clock = 60;
    const completed = { id: "one", type: "mcpToolCall", server: "xinying_pro", tool: "read_file", status: "completed", result: { content: "private-content" } };
    execution.observeTool("item/completed", completed); execution.observeTool("item/completed", completed);
    execution.observeTool("item/completed", { ...completed, id: "two", durationMs: 10, result: { isError: true } });
    execution.observeTool("item/completed", { ...completed, id: "three", durationMs: 20, tool: "secret-tool-name" });
    execution.observeTool("item/completed", { ...completed, id: "untrusted", server: "other" });
    execution.observeTool("item/completed", { ...completed, id: "untrusted", type: "agentMessage" }); execution.finish("completed");
    expect(saved(execution).tools).toEqual([{ name: "read_file", calls: 2, completed: 1, failed: 1, pending: 0, timedCalls: 2, elapsedMs: 70 }, { name: "other", calls: 1, completed: 1, failed: 0, pending: 0, timedCalls: 1, elapsedMs: 20 }]);
    expect(JSON.stringify(saved(execution))).not.toMatch(/secret-path|private-content|secret-tool-name|arguments|result/);
  });
  it("does not invent a zero duration when neither native timing nor a start was observed", () => {
    const execution = create(); execution.observeTool("item/completed", { id: "missing-start", type: "mcpToolCall", server: "xinying_pro", tool: "read_file", status: "completed" }); execution.finish("completed");
    expect(saved(execution).tools[0]).toMatchObject({ calls: 1, completed: 1, timedCalls: 0, elapsedMs: null });
  });
  it("bounds deduplication memory and tool names at 1000 calls", () => {
    const execution = create();
    for (let i = 0; i < 1005; i++) execution.observeTool("item/completed", { id: `id-${i}`, type: "mcpToolCall", server: "xinying_pro", tool: `unknown-name-${i}`, status: "completed", durationMs: 1 });
    execution.finish("completed"); expect(saved(execution).toolsTruncated).toBe(true); expect(saved(execution).tools).toHaveLength(1); expect(saved(execution).tools[0].calls).toBe(1000);
    expect(JSON.stringify(saved(execution)).length).toBeLessThan(2500);
  });
  it("saves stopped preparation even without assistant messages and isolates conversation queries", () => {
    const execution = create(); clock = 30; execution.finish("failed");
    expect(store.get(id).messages).toEqual([]); expect(saved(execution).status).toBe("failed");
    expect(store.get(store.create().conversation.id).executions).toBeUndefined();
  });
  it("loads metrics with their exact paginated messages, with no full history scan", () => {
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) { const execution = create(); execution.finish("completed"); ids.push(execution.record.id); store.saveMessage({ id: execution.record.id, conversationId: id, role: "assistant", text: String(i), status: "completed", createdAt: new Date().toISOString() }); }
    const latest = store.get(id); expect(latest.executions).toHaveLength(50); expect(new Set(latest.executions!.map(record => record.id))).toEqual(new Set(ids.slice(10)));
    const older = store.get(id, latest.olderCursor!); expect(older.executions).toHaveLength(10); expect(new Set(older.executions!.map(record => record.id))).toEqual(new Set(ids.slice(0, 10)));
  });
  it("recovers unfinished records without invented downtime, usage, or automatic retries", () => {
    const execution = create(); clock = 250; execution.stage("agent"); const request = execution.modelRequest(); request.start(); clock = 300; execution.stage("archive");
    const restored = new AiStore(db, codec).get(id).executions![0]; expect(restored).toMatchObject({ status: "interrupted", recovered: true, elapsedMs: 300, modelRequests: { attempted: 1, pending: 1, input: { tokens: null } } });
    execution.finish("interrupted");
  });
  it("publishes bounded local heartbeats and cancels every timer at the terminal boundary", () => {
    vi.useFakeTimers(); const execution = create(); clock = 5000; vi.advanceTimersByTime(5000); expect(saved(execution).elapsedMs).toBe(5000);
    execution.finish("interrupted"); const revision = saved(execution).revision; clock = 80_000; vi.advanceTimersByTime(80_000); expect(saved(execution).revision).toBe(revision); expect(vi.getTimerCount()).toBe(0);
  });
  it("does not turn diagnostics storage or UI failures into generation retries or inference failures", () => {
    vi.spyOn(store, "saveExecution").mockImplementation(() => { throw new Error("sensitive-storage-path"); });
    const execution = new AiExecution(store, id, randomUUID(), () => { throw new Error("UI gone"); }); live.push(execution);
    expect(() => execution.finish("failed")).not.toThrow(); expect(execution.record.persistenceUnavailable).toBe(true); expect(JSON.stringify(execution.record)).not.toContain("sensitive-storage-path");
  });
});
