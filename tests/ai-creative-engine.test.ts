import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { AiApiBridge } from "../src/main/ai/api-bridge";
import { AI_MODEL } from "../src/shared/ai-contracts";

function response(text: string, tool?: { name: string; args: unknown }) {
  const suffix = randomUUID();
  const item = tool ? { id: `fc_${suffix}`, type: "function_call", namespace: "mcp__xinying_pro", name: tool.name, call_id: `call_${tool.name}`, arguments: JSON.stringify(tool.args), status: "completed" }
    : { id: `msg_${suffix}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  return new Response([
    { type: "response.created", response: { id: `resp_${suffix}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item },
    ...(!tool ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${suffix}`, object: "response", model: AI_MODEL, status: "completed", output: [item], usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 } } },
  ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}
const toolResult = (body: any, name: string) => body.input.filter((item: any) => item.type === "function_call_output" && item.call_id === `call_${name}`).flatMap((item: any) => item.output).map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).filter(Boolean).at(-1);
describe("actual private engine creative continuity, synthetic API only", () => {
  let root = "", db: XinyingDatabase | undefined, service: AiDirectorService | undefined;
  afterEach(async () => {
    await service?.shutdown(); db?.close(); vi.restoreAllMocks();
    if (root) { expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-creative-engine-/); await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); }
  });
  it("persists a model proposal without confirming it, compacts actual history, then reopens the same thread and rereads the human correction", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-creative-engine-")); const databasePath = path.join(root, "fixture.sqlite3");
    db = new XinyingDatabase(databasePath);
    const codec = { available: () => true, encrypt: (value: string) => `fixture:${value}`, decrypt: (value: string) => value.slice(8) };
    let store = new AiStore(db, codec); store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
    const proposal = { decisions: "克制纪实", characters: "AI建议的蓝衣角色", shots: "镜头左向右", materials: "@图片1 产品；@图片2 角色" };
    const marker = `HUMAN_CORRECTION_${randomUUID()}`, confirmed = { ...proposal, characters: marker, materials: "@图片1 角色；@图片2 产品；必须按用户纠正后的编号" };
    const requests: any[] = [], notifications: any[] = []; let phase = "proposal", calls = 0;
    const provider = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)); requests.push(body); expect(body.model).toBe(AI_MODEL); calls++;
      if (phase === "proposal") {
        if (calls === 1) return response("", { name: "get_creative_context", args: {} });
        if (calls === 2) { expect(toolResult(body, "get_creative_context")).toMatchObject({ revision: 0, confirmed: null }); return response("", { name: "propose_creative_context", args: { expectedRevision: 0, content: proposal } }); }
        expect(toolResult(body, "propose_creative_context")).toMatchObject({ revision: 1, confirmed: null, proposal: { content: proposal } });
        return response("已整理待确认建议，没有提交任务。");
      }
      if (phase === "compact") {
        expect(body.tools).toEqual([]); expect(body.tool_choice).toBe("none");
        expect(body.input.filter((item: any) => item.type === "additional_tools")).toEqual([]);
        return response("此前完成了一轮创作讨论。摘要省略所有角色和素材编号；请按需查询持久备忘。");
      }
      if (phase === "resume") {
        if (calls === 1) {
          const latestUser = JSON.stringify(body.input.filter((item: any) => item.role === "user").at(-1));
          expect(latestUser).toContain(marker); expect(latestUser).toContain("用户纠正后的编号");
          return response("", { name: "get_creative_context", args: {} });
        }
        expect(toolResult(body, "get_creative_context")).toMatchObject({ revision: 2, proposal: null, confirmed: { content: confirmed } });
        return response("已重新读取用户确认备忘，保留纠正后的角色和编号。");
      }
      throw Error("Unexpected synthetic request");
    });
    let rpc: ReturnType<AiRuntime["launch"]> | undefined;
    const create = () => {
      const runtime = new AiRuntime(path.join(root, "private")), launch = runtime.launch.bind(runtime);
      vi.spyOn(runtime, "launch").mockImplementation(connection => { rpc = launch(connection); rpc.on("notification", event => notifications.push(structuredClone(event))); return rpc; });
      return new AiDirectorService(store, runtime, (url, key, tools) => new AiApiBridge(url, key, provider, tools), undefined, null);
    };
    service = create(); const id = store.create().conversation.id;
    await service.send({ conversationId: id, text: "请整理本次创作设定为待确认建议。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(calls).toBe(3); expect(service.creativeContext.get(id).confirmed).toBeNull();
    service.changeCreativeContext(id, { action: "confirm", expectedRevision: 1, enabled: true, content: confirmed });
    expect(JSON.stringify(requests)).not.toContain(marker); // The human correction has not been sent yet.
    phase = "compact"; calls = 0;
    await rpc!.request("thread/compact/start", { threadId: store.getConversation(id).engineThreadId });
    await vi.waitFor(() => expect(notifications.some(event => event.method === "item/completed" && event.params?.item?.type === "contextCompaction")).toBe(true), { timeout: 30_000 });
    await vi.waitFor(() => expect(calls).toBe(1), { timeout: 10_000 });
    const threadId = store.getConversation(id).engineThreadId;
    await service.shutdown(); db.close(); db = new XinyingDatabase(databasePath); store = new AiStore(db, codec); service = create();
    phase = "resume"; calls = 0;
    await service.send({ conversationId: id, text: "继续上一镜，重新核对已确认的角色和素材编号。", skillName: null });
    await vi.waitFor(() => expect(store.get(id).messages.at(-1)?.status).toBe("completed"), { timeout: 30_000 });
    expect(calls).toBe(2); expect(store.getConversation(id).engineThreadId).toBe(threadId);
    expect(service.creativeContext.get(id).confirmed?.content).toEqual(confirmed); expect(store.getConversation(id).workspace).toBeNull();
    expect(store.generationPlan(id)).toBeNull(); expect(store.latestSubmission(id)).toBeNull();
    expect(JSON.stringify(requests)).not.toContain("fixture-only-not-a-user-key");
  }, 90_000);
});
