import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context, model, properties } from "./official-mcp-fixture";

describe("pure official client status and model options", () => {
  let temp: string, db: XinyingDatabase, core: XinyingService;
  const save = (key: string, value: unknown) => db.db.prepare("INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run(key, JSON.stringify(value), "fixture");
  beforeEach(() => { temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-client-state-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); save("official_mcp_context_v1", context); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-client-state-")) throw Error("Unexpected cleanup target"); fs.rmSync(temp, { recursive: true, force: true }); });
  function harness() {
    const state = { actor: "test-actor", current: { ...context }, models: [structuredClone(model)], hook: () => {},
      createDocument: { api_code: "t2v_session_task_create", operation: "create", request_schema: { type: "object", properties: structuredClone(properties) } },
      failCreateDocument: false, documentHook: () => {} };
    const oauth = { store: { read: () => state.actor ? { clientId: state.actor } : null, available: () => true }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
    const runtime = { available: vi.fn(), upload: vi.fn(), install: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any): Promise<any> => {
      if (name === "get_current_context") return { active_context: state.current };
      if (name === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query", request_schema: { type: "object", properties: { select_tag_list: { type: "array" } } } } };
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") {
        state.documentHook();
        if (state.failCreateDocument) throw Error("Synthetic document read failure");
        return { data: state.createDocument };
      }
      if (name === "blue_exec_api" && args.api_code === "model_list") { state.hook(); return { data: { models: state.models } }; }
      throw Error("Unexpected platform operation");
    });
    return { state, oauth, runtime, callTool, official: new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() }) };
  }
  it("projects saved MCP authorization without runtime probes, network calls or web session state", () => {
    const h = harness();
    expect(h.official.clientSessionState()).toMatchObject({ source: "official-mcp", status: "logged-in", url: "", reason: expect.stringContaining("不是实时联网检测") });
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["missing-auth", "connecting", "disabled", "missing-context", "malformed-context", "wrong-mode"])("distinguishes local connection state: %s", scenario => {
    const h = harness();
    if (scenario === "missing-auth") h.state.actor = "";
    if (scenario === "connecting") h.oauth.connecting = true;
    if (scenario === "disabled") save("official_mcp_enabled_v1", false);
    if (scenario === "missing-context") save("official_mcp_context_v1", null);
    if (scenario === "malformed-context") save("official_mcp_context_v1", { mode: "capability" });
    if (scenario === "wrong-mode") save("official_mcp_context_v1", { ...context, mode: "runner" });
    const result = h.official.clientSessionState();
    expect(result.status).toBe(scenario === "missing-auth" ? "logged-out" : scenario === "disabled" ? "unknown" : "needs-human");
    expect(result.url).toBe(""); expect(result.reason).toBeTruthy(); expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.available).not.toHaveBeenCalled();
  });
  it("shows a recorded target mismatch without claiming fresh health or switching contexts", async () => {
    const h = harness(); h.state.current.avp_session_id = "different-session";
    await expect(h.official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(h.official.clientSessionState()).toMatchObject({ status: "needs-human", reason: expect.stringContaining("会话与原绑定不一致") });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
  });
  it("reads the official category once and exposes declarations without raw schemas or CREATE claims", async () => {
    const h = harness();
    expect(await h.official.generationCapabilities("reference-to-video")).toMatchObject({ source: "official-mcp", mode: "reference-to-video", inspirations: {}, models: [{
      name: model.model_name, modelVariant: model.model_variant, autoPortraitAudit: true, promptOptimizer: false, draftMode: true, smartBalance: true, inspiration: false,
    }] });
    const dispatch = h.callTool.mock.calls.find(([name]) => name === "blue_exec_api")!;
    expect(dispatch[1]).toEqual({ api_code: "model_list", body: { select_tag_list: ["参考生视频"] }, context_ref: context.context_ref });
    await h.official.generationCapabilities("reference-to-video");
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api")).toHaveLength(1);
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it.each(["image-generation", "text-to-video", "image-to-video", "first-last-frame"] as const)("queries only the selected model category: %s", async mode => {
    const h = harness(); await h.official.generationCapabilities(mode);
    const category = mode === "image-generation" ? "图像生成" : mode === "text-to-video" ? "文生视频" : "首/尾帧生视频";
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api").map(([, args]) => args.body)).toEqual([{ select_tag_list: [category] }]);
  });
  it("does not guess options from duplicated model variants or the first function", async () => {
    const h = harness(); h.state.models.push(structuredClone(model));
    const result = await h.official.generationCapabilities();
    expect(result.models).toEqual([{ name: model.model_name, unavailableReason: expect.stringContaining("未唯一匹配"), autoPortraitAudit: false, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: false,
      optionTransmission: { networkEnabled: { on: "unconfirmed", off: "unconfirmed" }, smartBalance: { on: "unconfirmed", off: "unconfirmed" } } }]);
  });
  it.each(["actor", "context"])("rejects late model declarations after %s changes", async scenario => {
    const h = harness(); h.state.hook = () => {
      if (scenario === "actor") h.state.actor = "new-actor";
      else save("official_mcp_context_v1", { ...context, avp_session_id: "new-session" });
    };
    await expect(h.official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    expect((await h.official.status()).busy).toBe(false); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("rejects missing authorization and invalid modes before remote discovery", async () => {
    const h = harness();
    await expect(h.official.generationCapabilities("invented" as any)).rejects.toMatchObject({ code: "OFFICIAL_MODEL_MODE" });
    h.state.actor = "";
    await expect(h.official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" });
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("exposes both verified network and balance choices without CREATE", async () => {
    const h = harness(), before = structuredClone(h.state.models);
    const result = await h.official.generationCapabilities();
    expect(result.models[0]).toMatchObject({ smartBalance: true, optionTransmission: {
      networkEnabled: { on: "verified-field", off: "verified-field" },
      smartBalance: { on: "verified-field", off: "verified-field" },
    } });
    expect(h.state.models).toEqual(before);
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api").map(([, args]) => args.api_code)).toEqual(["model_list"]);
    expect(JSON.stringify(result)).not.toContain("request_schema"); expect(core.listJobs()).toEqual([]);
  });
  it("keeps a successful catalog read but marks mapping unconfirmed when CREATE documentation fails", async () => {
    const h = harness(); h.state.failCreateDocument = true;
    const result = await h.official.generationCapabilities();
    expect(result.models[0]).toMatchObject({ name: model.model_name, smartBalance: true,
      optionTransmission: { networkEnabled: { on: "unconfirmed", off: "unconfirmed" }, smartBalance: { on: "unconfirmed", off: "unconfirmed" } } });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it.each(["actor", "context"])("discards mapping observations after %s changes during document read", async scenario => {
    const h = harness(); h.state.documentHook = () => {
      if (scenario === "actor") h.state.actor = "another-actor";
      else save("official_mcp_context_v1", { ...context, avp_session_id: "another-session" });
    };
    await expect(h.official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    expect((await h.official.status()).busy).toBe(false); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
});
