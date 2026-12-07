import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import { AiAudioAnalysisService } from "../src/main/ai/audio-analysis";
import type { AiMediaReader } from "../src/main/ai/media";
import { AI_AGENT_WORKFLOW_INSTRUCTIONS } from "../src/main/ai/agent-workflow";
import { preparedAudio } from "./fixtures/ai-prepared-audio";

describe("agent-owned capability selection and local analysis through real MCP", () => {
  let root: string, folder: string, file: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, skills: AiSkillManager, tools: AiToolServer, context: AiToolContext | null, media: AiMediaReader, id: string;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-agent-workflow-")); folder = path.join(root, "materials"); fs.mkdirSync(folder);
    file = path.join(folder, "source.wav"); fs.writeFileSync(file, await preparedAudio(0.5, () => 0).readChunk(0));
    db = new XinyingDatabase(":memory:"); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create().conversation.id;
    media = { image: vi.fn(), frame: vi.fn(), probe: vi.fn(), withAudio: vi.fn(async (_file, _options, action) => action(preparedAudio())) };
    workspace = new AiWorkspaceService(store, db, undefined, media); skills = new AiSkillManager(path.join(root, "private-ai"));
    const source = path.join(root, "source-skill"); fs.mkdirSync(path.join(source, "references"), { recursive: true }); fs.mkdirSync(path.join(source, "skills", "camera"), { recursive: true });
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: fixture-skill\ndescription: Creative fixture\n---\nRead [ref:recipe] and [skill:fixture-camera] only as needed.\n" + "camera ".repeat(20));
    fs.writeFileSync(path.join(source, "references", "recipe.md"), "reference-only fixture recipe");
    fs.writeFileSync(path.join(source, "skills", "camera", "SKILL.md"), "---\nname: fixture-camera\ndescription: camera only\n---\nStable framing.");
    skills.importDirectory(source); context = { conversationId: id, turnToken: "original-turn", skillNames: [] };
    tools = new AiToolServer(workspace, skills, () => context);
  });
  afterEach(async () => {
    tools.close(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-agent-workflow-/); await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const grant = () => workspace.grant(id, { root: folder, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false });
  const call = async (name: string, args: unknown = {}) => {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    return (await response.json() as any).result;
  };
  it("reports actual permissions and installed metadata, never inventing provider support or grants", async () => {
    const value = JSON.parse((await call("get_agent_context")).content[0].text);
    expect(value.access).toMatchObject({ fullAccess: false, mode: "not-granted", nativeShell: false });
    expect(value.audio).toMatchObject({ referenceNeedsTranscript: false, localSignalAnalysis: true, transcription: null });
    expect(value.skills[0]).toMatchObject({ name: "fixture-skill", enabled: true, selected: false }); expect(value.tools).toContain("analyze_audio");
    expect(store.getConversation(id).workspace).toBeNull(); expect(media.withAudio).not.toHaveBeenCalled();
    grant(); expect(JSON.parse((await call("get_agent_context")).content[0].text).access).toMatchObject({ fullAccess: true, platformUpload: false });
  });
  it("autonomously reads an enabled Skill and its child/reference without selecting or executing it", async () => {
    const first = JSON.parse((await call("read_skill", { name: "fixture-skill", maxCharacters: 10 })).content[0].text);
    expect(first).toMatchObject({ ownerName: "fixture-skill", offset: 0, nextOffset: 10, scope: "read-only-enabled-skill", readyForEdit: false });
    expect((await call("read_skill", { name: "fixture-skill", offset: 10 })).isError).toBe(true);
    const next = JSON.parse((await call("read_skill", { name: "fixture-skill", offset: 10, sourceVersion: first.sourceVersion })).content[0].text); expect(next.offset).toBe(10);
    expect(JSON.parse((await call("read_skill", { name: "fixture-skill", reference: "[ref:recipe]" })).content[0].text).text).toBe("reference-only fixture recipe");
    expect(JSON.parse((await call("read_skill", { name: "fixture-skill", reference: "[skill:fixture-camera]" })).content[0].text).text).toContain("Stable framing");
    expect(store.getConversation(id).workspace).toBeNull(); expect(context?.skillNames).toEqual([]);
  });
  it("rejects disabled skills, external paths, stale versions and model-supplied approval", async () => {
    const first = JSON.parse((await call("read_skill", { name: "fixture-skill" })).content[0].text);
    expect((await call("read_skill", { name: "fixture-skill", sourceVersion: "0".repeat(64) })).isError).toBe(true);
    expect((await call("read_skill", { name: "fixture-skill", reference: file })).isError).toBe(true);
    expect((await call("read_skill", { name: "fixture-skill", approved: true })).isError).toBe(true);
    skills.setEnabled("fixture-skill", false); expect((await call("read_skill", { name: "fixture-skill", sourceVersion: first.sourceVersion })).isError).toBe(true);
  });
  it("measures authorized audio with no configured API and leaves its source untouched", async () => {
    grant(); const before = fs.readFileSync(file); expect(store.settings().apiKey).toBe("");
    const result = await call("analyze_audio", { path: file }); expect(result.isError).not.toBe(true);
    const value = JSON.parse(result.content[0].text); expect(value).toMatchObject({ path: file, method: "local-pcm-energy-v1", completeSource: true, analyzedSamples: 32582 });
    expect(fs.readFileSync(file)).toEqual(before); expect(workspace.audit(id).some(x => x.operation === "audio-signal-analysis")).toBe(true);
  });
  it("keeps file and cloud permissions enforced instead of using local analysis as a bypass", async () => {
    expect((await call("analyze_audio", { path: file })).isError).toBe(true); expect(media.withAudio).not.toHaveBeenCalled();
    workspace.grant(id, { root: folder, mode: "read-only", cloudAnalysis: false, platformUpload: false }); expect((await call("analyze_audio", { path: file })).isError).toBe(true); expect(media.withAudio).not.toHaveBeenCalled();
  });
  it("does not return a stale analysis after revocation or owner change", async () => {
    grant();
    (media.withAudio as any).mockImplementation(async (_file: string, _range: unknown, action: any) => { workspace.revoke(id); return action(preparedAudio()); });
    expect((await call("analyze_audio", { path: file })).isError).toBe(true);
    grant(); (media.withAudio as any).mockImplementation(async (_file: string, _range: unknown, action: any) => { context = { ...context!, turnToken: "new-turn" }; return action(preparedAudio()); });
    expect((await call("analyze_audio", { path: file })).isError).toBe(true);
  });
  it("will not use a current same-name file for a missing archive source", async () => {
    grant(); const service = new AiAudioAnalysisService(workspace);
    await expect(service.analyze(id, { attachment: { messageId: "00000000-0000-4000-8000-000000000001", attachmentId: "00000000-0000-4000-8000-000000000002" } })).rejects.toThrow("不会改读"); expect(media.withAudio).not.toHaveBeenCalled();
  });
  it("removes all tools during reply-only retry, and rejects direct calls anyway", async () => {
    grant(); context = { ...context!, replyRetry: true }; expect(tools.modelPolicy().names).toEqual([]);
    for (const name of ["get_agent_context", "read_skill", "analyze_audio"]) expect((await call(name, name === "read_skill" ? { name: "fixture-skill" } : name === "analyze_audio" ? { path: file } : {})).isError).toBe(true);
    expect(media.withAudio).not.toHaveBeenCalled();
  });
  it("keeps a real workflow, optional transcription and original generation-order boundaries in host instructions", () => {
    expect(AI_AGENT_WORKFLOW_INSTRUCTIONS).toContain("不要求先识别歌词"); expect(AI_AGENT_WORKFLOW_INSTRUCTIONS).toContain("保留用户编辑后的素材顺序");
    expect(AI_AGENT_WORKFLOW_INSTRUCTIONS).toContain("不退回网页操作"); expect(AI_AGENT_WORKFLOW_INSTRUCTIONS).toContain("不自动换编号重做");
  });
});
