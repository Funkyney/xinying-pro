import { describe, expect, it } from "vitest";
import { AiTextToolApprovalGate } from "../src/main/ai/text-approval";

const args = { path: "C:\\fixture\\script.md", text: "修改后的脚本", expectedVersion: "a".repeat(64) };
const context = { threadId: "thread", turnId: "turn", nativeConfirmationReady: true };
const pending = () => ({ type: "mcpToolCall", id: "call-edit", status: "inProgress", server: "xinying_pro", tool: "edit_text", readOnlyHint: false, arguments: structuredClone(args) });
const request = () => ({ threadId: "thread", turnId: "turn", serverName: "xinying_pro", mode: "form", environmentId: null,
  requestedSchema: { type: "object", properties: {} }, _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "edit_text", persist: ["session", "always"],
    tool_annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }, tool_params: structuredClone(args) } });
const gateWithPending = () => { const gate = new AiTextToolApprovalGate(); gate.observe("item/started", pending()); return gate; };

describe("pinned engine delegates only known local text calls to Pro's real native confirmation", () => {
  it.each(["copy", "download"] as const)("delegates only the identical %s request to the project-media native gate", action => {
    const selection = action === "copy" ? [{ kind: "workbench", id: "reference", token: "a".repeat(64) }] : { id: "result", token: "b".repeat(64) };
    const input = { requestId: "b97d56ef-7f86-4f35-89cf-00f62031a4a5", action, selection };
    const gate = new AiTextToolApprovalGate(); gate.observe("item/started", { ...pending(), tool: "request_project_media", arguments: input });
    const params: any = request(); params._meta.tool_name = "request_project_media"; params._meta.tool_params = input; params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, generationConfirmationReady: true, fileOperationsReady: true })).toBeUndefined();
    params._meta.tool_params = { ...input, approved: true };
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, projectMediaConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = { ...input, requestId: "8f834bb6-5fab-449b-bf40-1eb13170fa4e" };
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, projectMediaConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = input;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, nativeConfirmationReady: false, projectMediaConfirmationReady: true })).toEqual({ action: "accept", content: {} });
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, projectMediaConfirmationReady: true })).toBeUndefined();
  });
  it.each([false, true])("delegates only the identical audio request (archive=%s) to its own native paid-upload gate", historical => {
    const audio = { requestId: "b97d56ef-7f86-4f35-89cf-00f62031a4a5", ...(historical ? { attachment: { messageId: "61ea745d-d7db-4df4-8f36-a5c67351ac90", attachmentId: "a76d68c5-cf7f-43fb-8c4b-31fd77d538c2" } } : { path: "C:\\fixture\\audio.wav" }), startSeconds: 1, endSeconds: 30 };
    const gate = new AiTextToolApprovalGate(); gate.observe("item/started", { ...pending(), tool: "transcribe_audio", arguments: audio });
    const params: any = request(); params._meta.tool_name = "transcribe_audio"; params._meta.tool_params = audio; params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, generationConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = { ...audio, approved: true };
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, transcriptionConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = { ...audio, endSeconds: 60 };
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, transcriptionConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = audio; params._meta.tool_annotations.openWorldHint = false;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, transcriptionConfirmationReady: true })).toBeUndefined();
    params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, nativeConfirmationReady: false, transcriptionConfirmationReady: true })).toEqual({ action: "accept", content: {} });
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, transcriptionConfirmationReady: true })).toBeUndefined();
  });
  it("delegates a generation request only to its independent native fee gate, never accepts model approval or changed revisions", () => {
    const gate = new AiTextToolApprovalGate();
    gate.observe("item/started", { ...pending(), tool: "request_generation", arguments: { revision: 2 } });
    const params: any = request(); params._meta.tool_name = "request_generation"; params._meta.tool_params = { revision: 2 }; params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, fileOperationsReady: true, scriptConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params.confirm = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, generationConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = { revision: 1 };
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, generationConfirmationReady: true })).toBeUndefined();
    params._meta.tool_params = { revision: 2 }; params._meta.tool_annotations.openWorldHint = false;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, generationConfirmationReady: true })).toBeUndefined();
    params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, nativeConfirmationReady: false, generationConfirmationReady: true })).toEqual({ action: "accept", content: {} });
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, generationConfirmationReady: true })).toBeUndefined();
  });
  it("delegates an identical run_script only to its independent native risk confirmation, with truthful open-world metadata", () => {
    const script = { requestId: "b97d56ef-7f86-4f35-89cf-00f62031a4a5", path: "C:\\fixture\\helper.cjs", expectedVersion: args.expectedVersion, args: ["a b"], timeoutMs: 5000 };
    const gate = new AiTextToolApprovalGate(); gate.observe("item/started", { ...pending(), tool: "run_script", arguments: script });
    const params: any = request(); params._meta.tool_name = "run_script"; params._meta.tool_params = script; params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, fileOperationsReady: true })).toBeUndefined();
    params._meta.tool_annotations.openWorldHint = false;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, scriptConfirmationReady: true })).toBeUndefined();
    params._meta.tool_annotations.openWorldHint = true;
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, nativeConfirmationReady: false, scriptConfirmationReady: true })).toEqual({ action: "accept", content: {} });
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, scriptConfirmationReady: true })).toBeUndefined();
  });
  it("delegates organize_file only when its separate native organizer is ready", () => {
    const organize = { requestId: "b97d56ef-7f86-4f35-89cf-00f62031a4a5", action: "trash", path: args.path, expectedVersion: args.expectedVersion };
    const gate = new AiTextToolApprovalGate(); gate.observe("item/started", { ...pending(), tool: "organize_file", arguments: organize });
    const params = request() as any; params._meta.tool_name = "organize_file"; params._meta.tool_params = organize;
    expect(gate.delegate("mcpServer/elicitation/request", params, context)).toBeUndefined();
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, nativeConfirmationReady: false, fileOperationsReady: true })).toEqual({ action: "accept", content: {} });
    expect(gate.delegate("mcpServer/elicitation/request", params, { ...context, fileOperationsReady: true })).toBeUndefined();
  });
  it("delegates once and never grants session/always persistence or filesystem permissions", () => {
    const gate = gateWithPending();
    expect(gate.delegate("mcpServer/elicitation/request", request(), context)).toEqual({ action: "accept", content: {} });
    expect(gate.delegate("mcpServer/elicitation/request", request(), context)).toBeUndefined();
  });
  it("requires an observed identical pending call, not only a claimed tool name", () => {
    expect(new AiTextToolApprovalGate().delegate("mcpServer/elicitation/request", request(), context)).toBeUndefined();
    const params = request(); params._meta.tool_params.text = "与实际调用不同的内容";
    const gate = gateWithPending(); expect(gate.delegate("mcpServer/elicitation/request", params, context)).toBeUndefined();
    expect(gate.delegate("mcpServer/elicitation/request", request(), context)).toBeDefined();
  });
  it.each(["thread", "turn", "server", "url", "schema", "tool", "kind", "annotation", "extra-param", "environment"] as const)("rejects mismatched %s without consuming the real pending call", changed => {
    const gate = gateWithPending(); const params: any = request();
    if (changed === "thread") params.threadId = "different";
    if (changed === "turn") params.turnId = "different";
    if (changed === "server") params.serverName = "ideaswork";
    if (changed === "url") { params.mode = "url"; params.url = "https://example.invalid/"; }
    if (changed === "schema") params.requestedSchema.properties.password = { type: "string" };
    if (changed === "tool") params._meta.tool_name = "submit_generation";
    if (changed === "kind") params._meta.codex_approval_kind = "other";
    if (changed === "annotation") params._meta.tool_annotations.openWorldHint = true;
    if (changed === "extra-param") params._meta.tool_params.approved = true;
    if (changed === "environment") params.environmentId = "external-environment";
    expect(gate.delegate("mcpServer/elicitation/request", params, context)).toBeUndefined();
    expect(gate.delegate("mcpServer/elicitation/request", request(), context)).toBeDefined();
  });
  it("never delegates before a real turn receipt or without the app's native confirmation handler", () => {
    for (const changed of [{ ...context, turnId: "" }, { ...context, nativeConfirmationReady: false }]) {
      expect(gateWithPending().delegate("mcpServer/elicitation/request", request(), changed)).toBeUndefined();
    }
    expect(gateWithPending().delegate("item/fileChange/requestApproval", request(), context)).toBeUndefined();
  });
  it("rejects already-completed, other-server, read-only or malformed pending observations", () => {
    const completed = gateWithPending(); completed.observe("item/completed", { id: "call-edit" });
    expect(completed.delegate("mcpServer/elicitation/request", request(), context)).toBeUndefined();
    for (const item of [{ ...pending(), server: "other" }, { ...pending(), tool: "save_text" }, { ...pending(), tool: { toString: null } }, { ...pending(), readOnlyHint: true }, { ...pending(), arguments: { ...args, approved: true } }]) {
      const gate = new AiTextToolApprovalGate(); gate.observe("item/started", item);
      expect(gate.delegate("mcpServer/elicitation/request", request(), context)).toBeUndefined();
    }
  });
});
