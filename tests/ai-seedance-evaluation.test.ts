import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiSeedanceEvaluation, type SeedanceEvaluationOptions } from "../src/main/ai/seedance-evaluation";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiRuntime } from "../src/main/ai/runtime";
import { AI_MODEL } from "../src/shared/ai-contracts";
import { XinyingDatabase } from "../src/core/database";
import { SeedanceEvaluationJournal } from "../src/main/ai/seedance-evaluation-journal";
import type { SeedanceEvaluationReport } from "../src/shared/seedance-evaluation";
import { seedanceCase, seedanceJudgment, seedanceResponse, writeSeedanceFixture } from "./fixtures/seedance-evaluation";

let evaluator: AiSeedanceEvaluation | undefined;
const databases: XinyingDatabase[] = [];
afterEach(async () => { evaluator?.cancelPending(); await evaluator?.drain(); evaluator = undefined; for (const database of databases.splice(0)) if (database.db.open) database.close(); vi.restoreAllMocks(); });
function setup(request: typeof fetch = vi.fn(), options: SeedanceEvaluationOptions = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-seedance-eval-engine-"));
  const source = path.join(root, "source"); writeSeedanceFixture(source);
  const manager = new AiSkillManager(path.join(root, "private")); manager.importDirectory(source);
  const settings = { baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-not-a-user-credential" };
  const reports: SeedanceEvaluationReport[] = [], calls: Array<{ method: string; params: any }> = [], roots: string[] = [];
  const database = new XinyingDatabase(path.join(root, "reports.sqlite3")); databases.push(database);
  const journal = new SeedanceEvaluationJournal(database);
  let closes = 0;
  evaluator = new AiSeedanceEvaluation(journal, path.join(root, "private"), manager, () => ({ ...settings }), report => { if (report) reports.push(report); }, {
    request, turnTimeoutMs: 15_000, runtime: directory => {
      roots.push(directory); const runtime = new AiRuntime(directory), launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => {
        expect(connection.toolsEnabled).toBe(false); const rpc = launch(connection), send = rpc.request.bind(rpc);
        vi.spyOn(rpc, "request").mockImplementation((method, params, timeout) => { calls.push({ method, params }); return send(method, params, timeout); });
        rpc.once("processClosed", () => closes++); return rpc;
      }); return runtime;
    }, ...options,
  });
  const preview = evaluator.preview(), input = { token: preview.token, requestId: randomUUID(), caseIds: preview.cases.map(item => item.id) };
  const restart = () => {
    evaluator = new AiSeedanceEvaluation(new SeedanceEvaluationJournal(database), path.join(root, "private"), manager, () => ({ ...settings }), () => {}, { request });
    return evaluator;
  };
  return { evaluator, root, source, manager, preview, input, settings, reports, calls, roots, journal, database, restart, closes: () => closes };
}
function provider(tweak?: (number: number, body: any) => Response | undefined) {
  const bodies: any[] = [];
  const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)), number = bodies.push(body);
    expect(body.model).toBe(AI_MODEL); expect(body.max_output_tokens).toBe(4096); expect(body.store).toBe(false); expect(body.tool_choice).toBe("none");
    expect(body.tools ?? []).toHaveLength(0); expect(init?.headers).toMatchObject({ Authorization: "Bearer fixture-not-a-user-credential" });
    return tweak?.(number, body) ?? seedanceResponse(number % 2 ? "Image1 performs one action; observed endpoint retained. No real upload was performed." : JSON.stringify(seedanceJudgment(seedanceCase(number === 4))));
  });
  return { request: request as typeof fetch, bodies };
}
describe("opt-in Seedance20 responder/judge through actual private App Server, memory-only provider", () => {
  it("does no engine/network work before human approval; a rejected run is idempotent", async () => {
    const runtime = vi.fn(), request = vi.fn(), fixture = setup(request, { runtime });
    expect(fixture.evaluator.status()).toBeNull();
    const report = await fixture.evaluator.run(fixture.input, async () => false);
    expect(report).toMatchObject({ status: "cancelled", requests: 0, aggregate: null }); expect(report.results.every(item => item.status === "skipped")).toBe(true);
    expect(request).not.toHaveBeenCalled(); expect(runtime).not.toHaveBeenCalled();
    expect(await fixture.evaluator.run(fixture.input, async () => true)).toEqual(report); expect(request).not.toHaveBeenCalled();
  });
  it("runs both scales using four isolated threads and fixed-model receipts, preserving original and imported Skill bytes", async () => {
    const fake = provider(), fixture = setup(fake.request);
    const original = fs.readFileSync(path.join(fixture.source, "scripts/eval_run.py")), imported = fs.readFileSync(path.join(fixture.manager.skillRoot, "seedance-20/scripts/eval_run.py"));
    const report = await fixture.evaluator.run(fixture.input, async view => { expect(view.maxRequests).toBe(4); return true; });
    expect(report, JSON.stringify(report)).toMatchObject({ status: "completed", scope: "all-cases", requests: 4, maxRequests: 4, inputTokens: 80, outputTokens: 32, usageRequests: 4,
      aggregate: { passed: true, legacyAverage: 3, sequenceAverage: 4 } });
    expect(report.results.map(item => item.status)).toEqual(["completed", "completed"]); expect(fixture.closes()).toBe(1); expect(fixture.evaluator.isBusy()).toBe(false);
    const starts = fixture.calls.filter(item => item.method === "thread/start"), turns = fixture.calls.filter(item => item.method === "turn/start");
    expect(starts).toHaveLength(4); expect(turns).toHaveLength(4); expect(new Set(turns.map(item => item.params.threadId)).size).toBe(4);
    expect(starts.every(item => item.params.model === AI_MODEL && item.params.sandbox === "read-only")).toBe(true);
    expect(starts[0].params.developerInstructions).toContain("seedance-prompt"); expect(starts[2].params.developerInstructions).toContain("ignored_path");
    expect(turns[1].params.outputSchema).toMatchObject({ type: "object", additionalProperties: false }); expect(turns[0].params.outputSchema).toBeUndefined();
    expect(fake.bodies[1].text.format).toMatchObject({ type: "json_schema" });
    expect(JSON.stringify(fake.bodies)).not.toContain("fixture-not-a-user-credential"); expect(JSON.stringify(fixture.reports)).not.toContain("fixture-not-a-user-credential");
    expect(fs.readFileSync(path.join(fixture.source, "scripts/eval_run.py"))).toEqual(original); expect(fs.readFileSync(path.join(fixture.manager.skillRoot, "seedance-20/scripts/eval_run.py"))).toEqual(imported);
    expect(fixture.roots.every(directory => fs.existsSync(directory))).toBe(true); // evidence intentionally retained
    expect((await fixture.evaluator.run(fixture.input, async () => { throw Error("must not ask twice"); })).requests).toBe(4); expect(fake.bodies).toHaveLength(4);
  }, 30_000);
  it("labels a subset as a selection, not a full suite, and honors judge failure despite maximal numeric score", async () => {
    const fake = provider(number => number === 2 ? seedanceResponse(JSON.stringify(seedanceJudgment(seedanceCase(), { pass: false }))) : undefined), fixture = setup(fake.request);
    const report = await fixture.evaluator.run({ ...fixture.input, caseIds: [fixture.input.caseIds[0]] }, async () => true);
    expect(report).toMatchObject({ status: "completed", scope: "selection", requests: 2, aggregate: { passed: false, legacyAverage: 3 } });
    expect(report.results[0].verdict).toMatchObject({ score: 3, judgePassed: false, passed: false });
  }, 30_000);
  it.each(["other-model", null])("does not judge or replace a response lacking the exact model identity (%s)", async model => {
    const fake = provider(() => seedanceResponse("a plausible prompt", model)), fixture = setup(fake.request);
    const report = await fixture.evaluator.run(fixture.input, async () => true);
    expect(report.status).toBe("failed"); expect(report.requests).toBe(1); expect(report.results[0].verdict).toBeUndefined(); expect(report.results[1].status).toBe("skipped"); expect(fake.bodies).toHaveLength(1);
  }, 30_000);
  it("stops on malformed judge data without manufacturing score zero or sending remaining cases", async () => {
    const fake = provider(number => number === 2 ? seedanceResponse("I rate this 3, trust me") : undefined), fixture = setup(fake.request);
    const report = await fixture.evaluator.run(fixture.input, async () => true);
    expect(report.status).toBe("failed"); expect(report.requests).toBe(2); expect(report.aggregate).toBeNull(); expect(report.results[0].response).toContain("Image1");
    expect(report.results[0].verdict).toBeUndefined(); expect(report.results[1].status).toBe("skipped"); expect(report.note).toContain("严格JSON");
  }, 30_000);
  it("retains completed cases when a later API call fails, without retrying any paid step", async () => {
    const fake = provider(number => number === 3 ? new Response("private-provider-error", { status: 429 }) : undefined), fixture = setup(fake.request);
    const report = await fixture.evaluator.run(fixture.input, async () => true);
    expect(report).toMatchObject({ status: "failed", requests: 3, aggregate: null }); expect(report.results[0].status).toBe("completed"); expect(report.results[0].verdict?.passed).toBe(true);
    expect(report.results[1].status).toBe("failed"); expect(fake.bodies).toHaveLength(3); expect(JSON.stringify(report)).not.toContain("private-provider-error");
  }, 30_000);
  it("cancels in-flight HTTP and waits for actual engine close; duplicate runs do not add requests", async () => {
    let entered = false;
    const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
      entered = true; return new Promise<Response>((_resolve, reject) => { init!.signal!.addEventListener("abort", () => reject(Error("synthetic stop")), { once: true }); });
    });
    const fixture = setup(request as typeof fetch), pending = fixture.evaluator.run(fixture.input, async () => true);
    expect(fixture.evaluator.run(fixture.input, async () => false)).toBe(pending);
    await vi.waitFor(() => expect(entered).toBe(true), { timeout: 15_000 });
    await expect(fixture.evaluator.run({ ...fixture.input, requestId: randomUUID() }, async () => true)).rejects.toThrow("尚未释放");
    const stopped = await fixture.evaluator.stop(fixture.input.requestId); await pending;
    expect(stopped).toMatchObject({ status: "cancelled", requests: 1 }); expect(request).toHaveBeenCalledOnce(); expect(fixture.closes()).toBe(1); expect(fixture.evaluator.isBusy()).toBe(false);
  }, 30_000);
  it("rejects changed package versions after approval before launching or charging", async () => {
    const runtime = vi.fn(), request = vi.fn(), fixture = setup(request, { runtime });
    const report = await fixture.evaluator.run(fixture.input, async () => { fs.appendFileSync(path.join(fixture.manager.skillRoot, "seedance-20/scripts/eval_run.py"), "# changed\n"); return true; });
    expect(report.status).toBe("failed"); expect(report.note).toContain("完整技能版本已变化"); expect(runtime).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it("rejects expired previews, foreign IDs and mutated selections before confirmation", async () => {
    let now = 10_000; const fixture = setup(vi.fn(), { now: () => now }), confirm = vi.fn(async () => true);
    await expect(fixture.evaluator.run({ ...fixture.input, caseIds: ["not-in-this-suite"] }, confirm)).rejects.toThrow("不属于");
    now += 600_000; await expect(fixture.evaluator.run(fixture.input, confirm)).rejects.toThrow("过期"); expect(confirm).not.toHaveBeenCalled();
    fixture.evaluator.preview(); const next = { ...fixture.input, requestId: randomUUID(), token: fixture.evaluator.preview().token };
    await fixture.evaluator.run(next, async () => false);
    await expect(fixture.evaluator.run({ ...next, caseIds: [next.caseIds[0]] }, confirm)).rejects.toThrow("不能更改");
  });
  it("does not use a late approval after cancellation or a silently changed connection", async () => {
    const runtime = vi.fn(), fixture = setup(vi.fn(), { runtime });
    let approve!: (value: boolean) => void; const pending = fixture.evaluator.run(fixture.input, () => new Promise(resolve => { approve = resolve; }));
    await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    const stop = fixture.evaluator.stop(fixture.input.requestId); approve(true); expect((await pending).status).toBe("cancelled"); await stop; expect(runtime).not.toHaveBeenCalled();
    const next = { ...fixture.input, requestId: randomUUID() };
    const report = await fixture.evaluator.run(next, async () => { fixture.settings.apiKey = "changed-fixture-key"; return true; });
    expect(report.status).toBe("failed"); expect(report.note).toContain("连接配置已变化"); expect(runtime).not.toHaveBeenCalled();
  });
  it("restores the latest result without model requests and rejects old IDs across reset and restart", async () => {
    const fake = provider(), fixture = setup(fake.request);
    const completed = await fixture.evaluator.run(fixture.input, async () => true);
    const later = { ...fixture.input, requestId: randomUUID() };
    await fixture.evaluator.run(later, async () => false);
    const restarted = fixture.restart(), confirm = vi.fn(async () => true);
    expect(restarted.status()).toMatchObject({ id: later.requestId, status: "cancelled", requests: 0 });
    expect(await restarted.run(fixture.input, confirm)).toEqual(completed);
    restarted.reset(); expect(restarted.status()).toBeNull();
    expect(await restarted.run(fixture.input, confirm)).toEqual(completed);
    await expect(restarted.run({ ...fixture.input, caseIds: [fixture.input.caseIds[0]] }, confirm)).rejects.toThrow("不能更改");
    expect(confirm).not.toHaveBeenCalled(); expect(fake.bodies).toHaveLength(4);
  }, 30_000);
  it("does not ask for approval or run an engine when the initial durable intent cannot be saved", async () => {
    const request = vi.fn(), runtime = vi.fn(), fixture = setup(request, { runtime }), confirm = vi.fn(async () => true);
    vi.spyOn(fixture.journal, "create").mockImplementation(() => { throw Error("synthetic disk full"); });
    expect(() => fixture.evaluator.run(fixture.input, confirm)).toThrow("disk full");
    expect(fixture.evaluator.isBusy()).toBe(false); expect(fixture.evaluator.status()).toBeNull();
    expect(confirm).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled(); expect(runtime).not.toHaveBeenCalled();
  });
  it("fails closed before HTTP dispatch when its request intent cannot be committed", async () => {
    const fake = provider(), fixture = setup(fake.request), save = fixture.journal.save.bind(fixture.journal);
    vi.spyOn(fixture.journal, "save").mockImplementation(report => { if (report.requests) throw Error("synthetic disk failure"); save(report); });
    const result = await fixture.evaluator.run(fixture.input, async () => true);
    expect(result.status).toBe("failed"); expect(result.note).toContain("保存失败"); expect(fixture.evaluator.isBusy()).toBe(false);
    expect(fake.bodies).toHaveLength(0); expect(fixture.closes()).toBe(1);
    await expect(fixture.evaluator.run({ ...fixture.input, requestId: randomUUID() }, async () => true)).rejects.toThrow("保存失败");
    fixture.evaluator.reset(); await expect(fixture.evaluator.run(fixture.input, async () => true)).rejects.toThrow("保存失败");
    const recovered = fixture.restart(); expect(recovered.status()).toMatchObject({ status: "interrupted", requests: 0 });
    expect((await recovered.run(fixture.input, async () => { throw Error("no second approval"); })).status).toBe("interrupted"); expect(fake.bodies).toHaveLength(0);
  }, 30_000);
  it("preserves the dispatched intent and never judges or replays after response persistence fails", async () => {
    const fake = provider(), fixture = setup(fake.request), save = fixture.journal.save.bind(fixture.journal);
    vi.spyOn(fixture.journal, "save").mockImplementation(report => { if (report.results.some(item => item.response)) throw Error("synthetic disk failure"); save(report); });
    const result = await fixture.evaluator.run(fixture.input, async () => true);
    expect(result.status).toBe("failed"); expect(result.results[0].response).toContain("Image1"); expect(fake.bodies).toHaveLength(1);
    const restarted = fixture.restart(); expect(restarted.status()).toMatchObject({ status: "interrupted", requests: 1, usageRequests: 1 });
    expect((await restarted.run(fixture.input, async () => { throw Error("must not approve again"); })).requests).toBe(1); expect(fake.bodies).toHaveLength(1);
  }, 30_000);
  it("isolates corrupt recovery records to evaluation instead of failing normal application startup", async () => {
    const request = vi.fn(), runtime = vi.fn(), fixture = setup(request, { runtime });
    await fixture.evaluator.run(fixture.input, async () => false);
    fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET data_json = ?").run("{private corrupt data");
    const restarted = fixture.restart(); expect(restarted.isBusy()).toBe(false); expect(() => restarted.status()).toThrow("已禁用评测发送");
    expect(() => restarted.preview()).toThrow("记录不可用");
    await expect(restarted.run(fixture.input, async () => true)).rejects.toThrow("保存失败");
    expect(request).not.toHaveBeenCalled(); expect(runtime).not.toHaveBeenCalled();
    expect(fixture.database.db.prepare("SELECT count(*) AS count FROM projects").get()).toEqual({ count: 0 });
  });
});
