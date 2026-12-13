import { performance } from "node:perf_hooks";
import { AI_MODEL, type AiExecutionRecord, type AiExecutionStageName, type AiTokenCounter, type AiRequestPayloadShape } from "../../shared/ai-contracts";
import type { AiStore } from "./store";
import { AI_TOOL_NAMES } from "./tool-server";
import { AI_REQUEST_PAYLOAD_FIELDS, numericAiRequestPayload } from "./request-payload";

export interface AiModelRequestResult {
  status: "completed" | "failed" | "interrupted" | "unknown";
  elapsedMs: number;
  usage: { input: number | null; output: number | null; cached: number | null } | null;
}
export interface AiModelRequestObserver {
  start(): void; finish(result: AiModelRequestResult): void;
  /** Protocol evidence only; never response text, tool arguments or image bytes. */
  event?(value: { streamDelta: boolean; modelMatched: boolean }): void;
  /** Already-filtered request shape only; no prompt, tool arguments or images. */
  payload?(value: AiRequestPayloadShape): void;
}
export type AiModelRequestObserverFactory = () => AiModelRequestObserver | undefined;
const counter = (): AiTokenCounter => ({ tokens: null, reportedRequests: 0 });
const elapsed = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

/** One user send, including preparation. Every async observer captures this instance. */
export class AiExecution {
  readonly record: AiExecutionRecord;
  private readonly started: number;
  private stageStarted: number;
  private readonly calls = new Map<string, { name: string; started: number | null; done: boolean }>();
  private timer?: NodeJS.Timeout;
  private readonly pulse: NodeJS.Timeout;
  constructor(private readonly store: AiStore, conversationId: string, id: string,
    private readonly changed: (record: AiExecutionRecord) => void, private readonly clock = () => performance.now(), model: string = AI_MODEL) {
    this.started = this.stageStarted = clock();
    const stamp = new Date().toISOString();
    this.record = { id, conversationId, model, revision: 0, status: "running", startedAt: stamp, updatedAt: stamp, elapsedMs: 0,
      stages: [{ name: "prepare", elapsedMs: 0 }], modelRequests: { attempted: 0, completed: 0, failed: 0, interrupted: 0, unknown: 0, pending: 0, elapsedMs: 0, input: counter(), output: counter(), cached: counter() }, tools: [] };
    this.publish();
    this.pulse = setInterval(() => this.publish(), 5000); this.pulse.unref?.();
  }
  stage(name: AiExecutionStageName): void {
    if (this.record.status !== "running" || this.record.stages.at(-1)?.name === name) return;
    this.updateTime(); this.stageStarted = this.clock(); this.record.stages.push({ name, elapsedMs: 0 }); this.publish();
  }
  /** Timer is a UI/persistence throttle, not a model or platform polling loop. */
  private schedule(): void {
    if (!this.timer) this.timer = setTimeout(() => { this.timer = undefined; this.publish(); }, 250);
  }
  private updateTime(): void {
    if (this.record.status !== "running") return;
    const now = this.clock(); this.record.elapsedMs = elapsed(now - this.started);
    this.record.stages.at(-1)!.elapsedMs = elapsed(now - this.stageStarted);
  }
  private publish(): void {
    clearTimeout(this.timer); this.timer = undefined; this.updateTime(); this.record.updatedAt = new Date().toISOString();
    this.record.revision++;
    try { this.store.saveExecution(this.record); } catch { this.record.persistenceUnavailable = true; }
    // Diagnostics must never change a network/tool operation or expose storage errors.
    try { this.changed(structuredClone(this.record)); } catch { /* UI may already be gone. */ }
  }
  finish(status: Exclude<AiExecutionRecord["status"], "running">): void {
    if (this.record.status !== "running") return;
    this.updateTime(); this.record.status = status;
    clearInterval(this.pulse);
    // Unfinished engine calls remain explicitly incomplete. No fabricated duration/status.
    this.calls.clear(); this.publish();
  }
  modelRequest(): AiModelRequestObserver {
    let started = false; let done = false; let payloadObserved = false;
    return {
      start: () => {
        if (started || done || this.record.status !== "running") return;
        started = true; this.record.modelRequests.attempted++; this.record.modelRequests.pending++; this.schedule();
      },
      payload: value => {
        if (!started || done || payloadObserved) return;
        const shape = numericAiRequestPayload(value); if (!shape) return;
        const previous = this.record.modelRequests.payload;
        const totals = {} as AiRequestPayloadShape;
        for (const key of AI_REQUEST_PAYLOAD_FIELDS) {
          const total = (previous?.[key] ?? 0) + shape[key];
          if (!Number.isSafeInteger(total)) return;
          totals[key] = total;
        }
        const reportedRequests = (previous?.reportedRequests ?? 0) + 1;
        if (!Number.isSafeInteger(reportedRequests)) return;
        payloadObserved = true;
        this.record.modelRequests.payload = { ...totals, reportedRequests, maxRequestBytes: Math.max(previous?.maxRequestBytes ?? 0, shape.bytes) };
        this.schedule();
      },
      finish: result => {
        if (!started || done) return; done = true;
        const requests = this.record.modelRequests;
        requests.pending--; requests[result.status]++; requests.elapsedMs += elapsed(result.elapsedMs);
        for (const key of ["input", "output", "cached"] as const) {
          const value = result.usage?.[key];
          if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) continue;
          const total = (requests[key].tokens ?? 0) + value;
          if (!Number.isSafeInteger(total)) continue;
          requests[key].tokens = total; requests[key].reportedRequests++;
        }
        // A late HTTP close may update its original terminal record, never the next turn.
        this.publish();
      },
    };
  }
  observeTool(method: string, item: any): void {
    if (this.record.status !== "running" || !["item/started", "item/completed"].includes(method) || item?.type !== "mcpToolCall" || item.server !== "xinying_pro") return;
    if (typeof item.id !== "string" || !item.id || item.id.length > 256) return;
    const name = (AI_TOOL_NAMES as readonly string[]).includes(item.tool) ? item.tool : "other";
    let call = this.calls.get(item.id);
    if (!call) {
      if (this.calls.size >= 1000) { this.record.toolsTruncated = true; return; }
      call = { name, started: method === "item/started" ? this.clock() : null, done: false }; this.calls.set(item.id, call);
      let tool = this.record.tools.find(tool => tool.name === name);
      if (!tool) { tool = { name, calls: 0, completed: 0, failed: 0, pending: 0, timedCalls: 0, elapsedMs: null }; this.record.tools.push(tool); }
      tool.calls++; tool.pending++;
    }
    if (!call.done && method === "item/completed") {
      call.done = true;
      const tool = this.record.tools.find(tool => tool.name === call!.name)!;
      tool.pending--;
      if (item.status === "completed" && !item.error && !item.result?.isError) tool.completed++; else tool.failed++;
      // Native duration is optional. A missing start is not a zero-duration call.
      const duration = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0 ? item.durationMs : call.started === null ? null : this.clock() - call.started;
      if (duration !== null) { tool.elapsedMs = (tool.elapsedMs ?? 0) + elapsed(duration); tool.timedCalls++; }
    }
    this.schedule();
  }
}
