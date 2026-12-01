import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiAttachmentArchive } from "../src/main/ai/attachment-archive";
import { AiAudioTranscription, aiTranscriptionInputSchema } from "../src/main/ai/audio-transcription";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiMediaProcessor, resolveAiMediaBinary, type AiMediaReader } from "../src/main/ai/media";
import type { AiMessage } from "../src/shared/ai-contracts";
import type { AiTranscriptionInput } from "../src/shared/audio-transcription";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function wavFixture(seconds = 0.125) {
  const pcm = Buffer.alloc(seconds * 32000);
  for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE((offset * 17 % 60000) - 30000, offset);
  const header = Buffer.alloc(44); header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return { pcm, bytes: Buffer.concat([header, pcm]) };
}
let actualMediaAvailable = true;
try { resolveAiMediaBinary("ffmpeg"); resolveAiMediaBinary("ffprobe"); } catch { actualMediaAvailable = false; }

describe("historical audio uses the same approved and durable transcription service", () => {
  let root: string, content: string, id: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService;
  let archive: AiAttachmentArchive, transcription: AiAudioTranscription, server: AiToolServer | undefined, active: AiToolContext | null;
  let media: AiMediaReader, approve: ReturnType<typeof vi.fn>, provider: ReturnType<typeof vi.fn>;
  const chunks = [Buffer.from("synthetic-WAV-one"), Buffer.from("synthetic-WAV-two")];
  const grant = (cloudAnalysis = true) => workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis, platformUpload: false });
  const makeService = () => {
    archive = new AiAttachmentArchive(store, workspace, undefined, media);
    transcription = new AiAudioTranscription(store, workspace, provider as typeof fetch, undefined, archive);
    transcription.setConfirmation(approve);
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-archive-audio-test-")); content = path.join(root, "content"); fs.mkdirSync(content);
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(db, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key"); id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, db); grant(); active = { conversationId: id, turnToken: "archived-audio-turn" };
    media = { image: vi.fn(), frame: vi.fn(), probe: vi.fn(), withAudio: vi.fn(async (_file, _range, action) => action({
      sourceDurationSeconds: 600, startSeconds: 0, endSeconds: 600, durationSeconds: 600, completeSource: true,
      encoding: "pcm-s16le-wav", sampleRate: 16000, channels: 1, audioSha256: digest("synthetic-all-PCM"), warnings: [],
      chunks: chunks.map((bytes, index) => ({ index, startSeconds: index * 300, endSeconds: (index + 1) * 300, bytes: bytes.length, sha256: digest(bytes) })),
      readChunk: async index => Buffer.from(chunks[index]),
    })) };
    approve = vi.fn(async () => true); provider = vi.fn(async () => Response.json({ text: "历史附件转写。", languages: [{ code: "zh" }] }));
    makeService(); transcription.configure(true);
  });
  afterEach(async () => {
    server?.close(); server = undefined; await transcription.drain(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    const resolved = fs.realpathSync(root);
    if (resolved !== root || path.dirname(resolved) !== fs.realpathSync(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-archive-audio-test-")) throw Error("Unexpected audio fixture cleanup target");
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const save = async (name = "historical.wav", bytes = Buffer.from("original-synthetic-audio")) => {
    const source = path.join(content, name); fs.writeFileSync(source, bytes); store.update(id, { draftAttachments: [] });
    const attachments = new AiAttachmentService(store, workspace); attachments.add(id, [source]); const messageId = randomUUID();
    const stage = await archive.stage(id, messageId, attachments.forSend(id), new AbortController().signal, () => {});
    const message: AiMessage = { id: messageId, conversationId: id, role: "user", text: "isolated historical audio", status: "completed", attachments: stage.attachments, createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); store.update(id, { draftAttachments: [] }); return message;
  };
  const inputFor = (message: AiMessage): AiTranscriptionInput => ({ requestId: randomUUID(), attachment: { messageId: message.id, attachmentId: message.attachments![0].id } });
  const copyPath = (message: AiMessage) => path.join(root, "ai-chat-attachments", message.id, `${message.attachments![0].id}${path.extname(message.attachments![0].name)}`);
  const stored = (requestId: string) => JSON.parse((db.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get(requestId) as { data_json: string }).data_json);
  const changeSavedIdentity = (message: AiMessage) => {
    const current = store.message(id, message.id); current.attachments![0].archive!.createdAt = "2020-01-01T00:00:00.000Z"; store.saveMessage(current);
    const record = { conversationId: id, attachment: current.attachments![0] };
    db.db.prepare("UPDATE ai_attachment_archives SET data_json = ? WHERE message_id = ? AND attachment_id = ?").run(JSON.stringify(record), message.id, record.attachment.id);
  };

  it.each(["historical.wav", "historical.mp4"])("decodes %s from verified archive after the original is deleted, with exact consent provenance", async name => {
    const message = await save(name), input = inputFor(message); fs.unlinkSync(message.attachments![0].path);
    vi.mocked(media.withAudio!).mockImplementationOnce(async (file, range, action) => {
      expect(file).toBe(copyPath(message)); expect(fs.readFileSync(file, "utf8")).toBe("original-synthetic-audio");
      expect(range).toEqual({ startSeconds: 2, endSeconds: 5 }); return media.withAudio!(file, range, action);
    });
    const result = await transcription.request(id, { ...input, startSeconds: 2, endSeconds: 5 });
    expect(result).toMatchObject({ status: "completed", path: message.attachments![0].path, sourceSha256: message.attachments![0].archive!.sha256,
      archive: { ...input.attachment, createdAt: message.attachments![0].archive!.createdAt, sourceVersion: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    expect(approve).toHaveBeenCalledOnce(); expect(approve.mock.calls[0][0]).toMatchObject({ archive: result.archive, path: result.path, sourceSha256: result.sourceSha256 });
    expect(provider).toHaveBeenCalledTimes(2); expect(result.warnings.join(" ")).toContain("发送时保存");
    expect(JSON.stringify(result)).not.toContain("ai-chat-attachments"); expect(JSON.stringify(result)).not.toContain("fixture-only-not-a-user-key");
    expect(fs.readFileSync(copyPath(message), "utf8")).toBe("original-synthetic-audio"); expect(fs.readdirSync(content)).toEqual([]);
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
  });
  it("never substitutes a current same-name source, even if that source changes during consent", async () => {
    const message = await save(); fs.writeFileSync(message.attachments![0].path, "replacement-source-before-consent");
    approve.mockImplementationOnce(async () => { fs.writeFileSync(message.attachments![0].path, "replacement-source-during-consent"); return true; });
    expect((await transcription.request(id, inputFor(message))).status).toBe("completed");
    expect(fs.readFileSync(copyPath(message), "utf8")).toBe("original-synthetic-audio");
    expect(fs.readFileSync(message.attachments![0].path, "utf8")).toBe("replacement-source-during-consent");
  });
  it("binds retries to message, attachment and range, but reads the paid receipt without decoding or requiring the archived file again", async () => {
    const message = await save(), input = inputFor(message), first = await transcription.request(id, input);
    const other = await save("other.wav"); fs.unlinkSync(message.attachments![0].path); fs.unlinkSync(copyPath(message));
    transcription.configure(false); store.clearKey(); vi.mocked(media.withAudio!).mockClear();
    expect(await transcription.request(id, input)).toEqual(first); expect(media.withAudio).not.toHaveBeenCalled(); expect(provider).toHaveBeenCalledTimes(2);
    for (const changed of [{ ...input, attachment: inputFor(other).attachment }, { ...input, startSeconds: 1 }, { requestId: input.requestId, path: first.path }]) {
      await expect(transcription.request(id, changed)).rejects.toThrow("其他转写");
    }
    expect(transcription.list(id)[0].archive).toEqual(first.archive); expect(transcription.listStorage().items[0].archive).toEqual(first.archive);
    grant(false); await expect(transcription.request(id, input)).rejects.toThrow("云端"); expect(transcription.read(id, input.requestId).text).toBe(first.text);
  });
  it.each(["cloud", "workspace", "other-conversation", "text", "empty", "no-archive-service"])("refuses %s without decoding, consent or upload", async reason => {
    const message = await save(reason === "text" ? "note.txt" : "audio.wav", reason === "empty" ? Buffer.alloc(0) : undefined), input = inputFor(message);
    let owner = id;
    if (reason === "cloud") grant(false); if (reason === "workspace") workspace.revoke(id);
    if (reason === "other-conversation") { owner = store.create().conversation.id; workspace.grant(owner, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }); }
    if (reason === "no-archive-service") { transcription = new AiAudioTranscription(store, workspace, provider as typeof fetch); transcription.setConfirmation(approve); }
    await expect(transcription.request(owner, input)).rejects.toThrow(); expect(media.withAudio).not.toHaveBeenCalled(); expect(approve).not.toHaveBeenCalled(); expect(provider).not.toHaveBeenCalled();
  });
  it("rejects corrupt archived bytes before decoding, with no path fallback or private path in the failure receipt", async () => {
    const message = await save(); fs.writeFileSync(copyPath(message), Buffer.alloc(message.attachments![0].size, 65));
    const result = await transcription.request(id, inputFor(message)); expect(result.status).toBe("failed");
    expect(media.withAudio).not.toHaveBeenCalled(); expect(approve).not.toHaveBeenCalled(); expect(provider).not.toHaveBeenCalled(); expect(JSON.stringify(result)).not.toContain("ai-chat-attachments");
  });
  it.each(["archive-bytes", "record", "revoke", "regrant", "owner"])("withholds late approval after %s changes", async reason => {
    const message = await save(), input = inputFor(message); let current = true;
    approve.mockImplementationOnce(async () => {
      if (reason === "archive-bytes") fs.appendFileSync(copyPath(message), "changed");
      if (reason === "record") changeSavedIdentity(message);
      if (reason === "revoke" || reason === "regrant") workspace.revoke(id);
      if (reason === "regrant") grant(); if (reason === "owner") current = false;
      return true;
    });
    const pending = transcription.request(id, input, undefined, () => { if (!current) throw Error("stale owner"); });
    if (["revoke", "regrant", "owner"].includes(reason)) await expect(pending).rejects.toThrow(); else expect((await pending).status).toBe("failed");
    expect(provider).not.toHaveBeenCalled(); expect(stored(input.requestId).receipt.segments.every((segment: any) => segment.status === "pending")).toBe(true);
  });
  it("checks saved identity before every segment and preserves an already paid response after identity changes", async () => {
    const message = await save(), input = inputFor(message);
    provider.mockImplementationOnce(async () => { changeSavedIdentity(message); return Response.json({ text: "actual first saved response" }); });
    const result = await transcription.request(id, input);
    expect(result).toMatchObject({ status: "partial", text: "actual first saved response" }); expect(provider).toHaveBeenCalledOnce();
    expect(result.segments.map(segment => segment.status)).toEqual(["completed", "pending"]);
  });
  it("retains unknown intent across restart, blocks the same PCM through another archive or current path, and keeps the guard after text cleanup", async () => {
    const message = await save(), input = inputFor(message);
    provider.mockResolvedValueOnce(Response.json({ text: "paid first segment" })).mockRejectedValueOnce(Error("synthetic lost response"));
    expect((await transcription.request(id, input)).status).toBe("unknown");
    const inspection = transcription.inspectStorage(input.requestId); await transcription.clearStorageText(input.requestId, inspection.token, async () => true);
    makeService(); expect(await transcription.request(id, input)).toMatchObject({ status: "unknown", text: "", textClearedAt: expect.any(String) });
    const other = await save("other.wav");
    expect((await transcription.request(id, inputFor(other))).error).toContain("未换编号重复上传");
    const prepare = vi.spyOn(workspace, "withAudioForTranscription").mockImplementation(async (_id, file, range, action, signal) =>
      media.withAudio!(file, range, audio => action(audio, { sha256: digest("current-source"), signal: signal!, assertAccess() {} }), signal));
    expect((await transcription.request(id, { requestId: randomUUID(), path: message.attachments![0].path })).error).toContain("未换编号重复上传");
    expect(prepare).toHaveBeenCalledOnce(); expect(approve).toHaveBeenCalledOnce(); expect(provider).toHaveBeenCalledTimes(2);
  });
  it("cancels without upload, holds archive maintenance exclusion, and drains only after the actual confirmation returns", async () => {
    const message = await save(), input = inputFor(message); let release!: (value: boolean) => void;
    approve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = transcription.request(id, input), rejected = expect(pending).rejects.toThrow("已停止");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(() => archive.withStorageMaintenance(async () => undefined)).toThrow("附件正在");
    let drained = false; const drain = transcription.drain().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(true); await rejected; await drain; expect(provider).not.toHaveBeenCalled();
    await expect(archive.withStorageMaintenance(async () => "idle")).resolves.toBe("idle"); expect(transcription.isBusy()).toBe(false);
  });
  it.each([
    {}, { path: "audio.wav", attachment: { messageId: randomUUID(), attachmentId: randomUUID() } },
    { attachment: { messageId: randomUUID(), attachmentId: randomUUID(), path: "private.wav" } },
    { attachment: { messageId: "../private", attachmentId: randomUUID() } },
    { attachment: { messageId: randomUUID(), attachmentId: randomUUID() }, approved: true },
  ])("strictly rejects ambiguous, malformed or approval-bearing source input %#", async source => {
    const input = { requestId: randomUUID(), ...source }; expect(aiTranscriptionInputSchema.safeParse(input).success).toBe(false);
    await expect(transcription.request(id, input as any)).rejects.toThrow(); expect(approve).not.toHaveBeenCalled(); expect(provider).not.toHaveBeenCalled();
  });
  it("uses the unchanged real MCP tool with archive inputs, scoped history and stale-turn protection", async () => {
    const message = await save(), input = inputFor(message);
    server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private")), () => active, undefined, undefined, archive, undefined, undefined, transcription);
    const call = async (name: string, args: unknown) => {
      const response = await server!.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
      return (await response.json() as any).result;
    };
    expect((await call("transcribe_audio", { ...input, path: message.attachments![0].path })).isError).toBe(true);
    expect(JSON.parse((await call("transcribe_audio", input)).content[0].text)).toMatchObject({ status: "completed", archive: input.attachment });
    expect(JSON.parse((await call("audio_transcriptions", { requestId: input.requestId, maxCharacters: 2 })).content[0].text)).toMatchObject({ text: "历史", nextOffset: 2 });
    approve.mockImplementationOnce(async () => { active = { conversationId: id, turnToken: "next-turn" }; return true; });
    expect((await call("transcribe_audio", inputFor(message))).isError).toBe(true); expect(provider).toHaveBeenCalledTimes(2);
  });
  it.runIf(actualMediaAvailable)("actually decodes the archived WAV and sends sample-identical PCM without its absent original", async () => {
    media = new AiMediaProcessor(); makeService(); const fixture = wavFixture(), message = await save("actual.wav", fixture.bytes);
    fs.unlinkSync(message.attachments![0].path);
    provider.mockImplementationOnce(async (_url, options) => {
      const form = options.body as FormData, upload = form.get("file") as File, bytes = Buffer.from(await upload.arrayBuffer());
      expect(upload.name).toBe("audio-001.wav"); expect(bytes.subarray(44)).toEqual(fixture.pcm); expect(bytes.length).toBe(fixture.bytes.length);
      expect(bytes.readUInt32LE(24)).toBe(16000); return Response.json({ text: "synthetic provider, not speech recognition" });
    });
    const result = await transcription.request(id, inputFor(message));
    expect(result).toMatchObject({ status: "completed", durationSeconds: 0.125, completeSource: true, audioSha256: digest(fixture.pcm), sourceSha256: digest(fixture.bytes) });
    expect(provider).toHaveBeenCalledOnce(); expect(fs.readFileSync(copyPath(message))).toEqual(fixture.bytes); expect(fs.existsSync(message.attachments![0].path)).toBe(false);
  });
});
