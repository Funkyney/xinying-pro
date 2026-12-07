import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiAudioTranscription } from "../src/main/ai/audio-transcription";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiStore } from "../src/main/ai/store";
import { AiToolServer } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import { XinyingDatabase } from "../src/core/database";
import { AI_MODEL } from "../src/shared/ai-contracts";
import type { AiMediaReader } from "../src/main/ai/media";
import type { AiTranscriptionInput } from "../src/shared/audio-transcription";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
describe("durable optional paid audio transcription", () => {
  let root: string, file: string, project: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, id: string;
  let transcription: AiAudioTranscription, fetcher: ReturnType<typeof vi.fn>, confirm: ReturnType<typeof vi.fn>, media: AiMediaReader;
  const audioBytes = [Buffer.from("synthetic-WAV-chunk-one"), Buffer.from("synthetic-WAV-chunk-two")];
  const grant = () => ({ root: project, mode: "read-only" as const, cloudAnalysis: true, platformUpload: false });
  const request = (): AiTranscriptionInput => ({ requestId: randomUUID(), path: file });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-transcription-test-")); project = path.join(root, "资料"); fs.mkdirSync(project);
    file = path.join(project, "不应出现在上传文件名中的私有名称.wav"); fs.writeFileSync(file, "original audio only in local workspace");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(db, { available: () => true, encrypt: value => `encrypted:${value}`, decrypt: value => value.slice(10) });
    store.configure("https://fixture.invalid/v1", "fixture-secret-never-return-to-model"); id = store.create().conversation.id;
    media = { image: vi.fn(), frame: vi.fn(), probe: vi.fn(), withAudio: async (_path, _range, action) => action({
      sourceDurationSeconds: 600, startSeconds: 0, endSeconds: 600, durationSeconds: 600, completeSource: true,
      encoding: "pcm-s16le-wav", sampleRate: 16000, channels: 1, audioSha256: digest("all PCM"), warnings: [],
      chunks: audioBytes.map((bytes, index) => ({ index, startSeconds: index * 300, endSeconds: (index + 1) * 300, bytes: bytes.length, sha256: digest(bytes) })),
      readChunk: async index => Buffer.from(audioBytes[index]),
    }) };
    workspace = new AiWorkspaceService(store, db, undefined, media); workspace.grant(id, grant());
    fetcher = vi.fn(async () => new Response(JSON.stringify({ text: "中文转写。", languages: [{ code: "zh-cn" }] }), { headers: { "content-type": "application/json" } }));
    transcription = new AiAudioTranscription(store, workspace, fetcher as typeof fetch);
    confirm = vi.fn(async () => true); transcription.setConfirmation(confirm);
  });
  afterEach(async () => {
    await transcription.drain(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-transcription-test-/);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const enable = () => transcription.configure(true);
  const stored = (requestId: string) => JSON.parse((db.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get(requestId) as any).data_json);
  it("allows explicit unified analysis consent without globally enabling the auxiliary service", async () => {
    workspace.grant(id, { ...grant(), mode: "full-access", automaticAnalysis: true });
    expect(transcription.status().enabled).toBe(false);
    const result = await transcription.request(id, request()); expect(result.status).toBe("completed");
    expect(confirm.mock.calls[0][0].conversationId).toBe(id); expect(fetcher).toHaveBeenCalledTimes(2);
    expect(transcription.status().enabled).toBe(false);
  });
  it("does not treat legacy full access as auxiliary upload consent", async () => {
    workspace.grant(id, { ...grant(), mode: "full-access" });
    await expect(transcription.request(id, request())).rejects.toThrow("尚未启用"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("revoking unified analysis between chunks stops the remaining audio upload", async () => {
    workspace.grant(id, { ...grant(), mode: "full-access", automaticAnalysis: true });
    fetcher.mockImplementationOnce(async () => { workspace.revoke(id); return new Response(JSON.stringify({ text: "received before revoke" })); });
    const input = request(); await expect(transcription.request(id, input)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce(); expect(stored(input.requestId).receipt.status).not.toBe("completed");
  });
  it("defaults off without model changes or network calls; configuring is a separate explicit local setting", async () => {
    expect(transcription.status()).toMatchObject({ enabled: false, configured: true, model: "gpt-transcribe", busy: false });
    await expect(transcription.request(id, request())).rejects.toThrow("尚未启用"); expect(fetcher).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    enable(); expect(transcription.status().enabled).toBe(true); expect(AI_MODEL).toBe("gpt-6.1-sol");
    expect(store.settings()).toEqual({ baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-secret-never-return-to-model" });
    expect(() => transcription.configure("true" as any)).toThrow();
  });
  it("requires independent cloud analysis and native confirmation; neither platform upload nor write access is needed", async () => {
    enable(); workspace.grant(id, { ...grant(), cloudAnalysis: false });
    await expect(transcription.request(id, request())).rejects.toThrow("云端"); expect(confirm).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    workspace.grant(id, grant()); const cancel = transcription.setConfirmation(async () => false); cancel();
    await expect(transcription.request(id, request())).rejects.toThrow("原生");
    transcription.setConfirmation(confirm); confirm.mockResolvedValue(false);
    const result = await transcription.request(id, request()); expect(result.status).toBe("cancelled"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("binds one approval to exact bytes/service/range, submits sequential multipart files, and persists intent before every send", async () => {
    enable(); const input = request();
    fetcher.mockImplementation(async (url, options) => {
      const index = fetcher.mock.calls.length - 1, record = stored(input.requestId).receipt;
      expect(record.status).toBe("transcribing"); expect(record.segments[index].status).toBe("sending");
      expect(record.segments.slice(0, index).every((part: any) => part.status === "completed")).toBe(true);
      expect(url).toBe("https://fixture.invalid/v1/audio/transcriptions"); expect(options).toMatchObject({ method: "POST", redirect: "error", headers: { authorization: "Bearer fixture-secret-never-return-to-model" } });
      const form = options.body as FormData, file = form.get("file") as File;
      expect([...form.keys()].sort()).toEqual(["file", "model"]); expect(form.get("model")).toBe("gpt-transcribe");
      expect(file.name).toBe(`audio-00${index + 1}.wav`); expect(file.type).toBe("audio/wav");
      expect(Buffer.from(await file.arrayBuffer())).toEqual(audioBytes[index]);
      return new Response(JSON.stringify({ text: `第${index + 1}段。`, languages: [{ code: "cmn" }] }));
    });
    const result = await transcription.request(id, input);
    expect(confirm).toHaveBeenCalledOnce(); expect(confirm.mock.calls[0][0]).toMatchObject({ path: file, sourceSha256: digest(fs.readFileSync(file)), audioSha256: digest("all PCM"), model: "gpt-transcribe", baseUrl: "https://fixture.invalid/v1", durationSeconds: 600, chunks: 2, uploadBytes: audioBytes[0].length + audioBytes[1].length });
    expect(result).toMatchObject({ status: "completed", text: "第1段。\n\n第2段。", nextOffset: null });
    expect(result.segments.map(segment => segment.status)).toEqual(["completed", "completed"]);
    expect(JSON.stringify(result)).not.toContain("fixture-secret"); expect(JSON.stringify(stored(input.requestId))).not.toContain("fixture-secret");
    expect(fs.readFileSync(file, "utf8")).toBe("original audio only in local workspace");
    expect(workspace.audit(id).some(row => row.operation === "audio-transcription" && row.allowed)).toBe(true);
  });
  it("reuses a request id without another prompt or upload and refuses different contents/owner using it", async () => {
    enable(); const input = request(), result = await transcription.request(id, input);
    expect(await transcription.request(id, input)).toEqual(result); expect(confirm).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(transcription.request(id, { ...input, startSeconds: 1 })).rejects.toThrow("其他转写");
    const other = store.create().conversation.id; workspace.grant(other, grant());
    await expect(transcription.request(other, input)).rejects.toThrow("其他转写");
    expect(() => transcription.read(other, input.requestId)).toThrow("不属于");
    expect(transcription.list(other)).toEqual([]);
  });
  it("paginates only stored transcript text, can read after the original is removed, and rechecks cloud permission", async () => {
    enable(); const input = request(); await transcription.request(id, input); fs.unlinkSync(file);
    const first = transcription.read(id, input.requestId, false, 0, 3); expect(first.text).toBe("中文转"); expect(first.nextOffset).toBe(3);
    expect(transcription.read(id, input.requestId, false, 3).text).toBe("写。\n\n中文转写。");
    expect(transcription.list(id)[0]).toMatchObject({ requestId: input.requestId, segments: 2, completedSegments: 2 });
    workspace.grant(id, { ...grant(), cloudAnalysis: false }); expect(transcription.read(id, input.requestId).status).toBe("completed");
    expect(() => transcription.read(id, input.requestId, true)).toThrow("云端"); expect(transcription.list(id, true)).toEqual([]);
    workspace.revoke(id); expect(() => transcription.read(id, input.requestId)).toThrow(); expect(transcription.list(id)).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("retries a completed request from its receipt after the source is moved, without requiring the service or preparing bytes again", async () => {
    enable(); const input = request(), result = await transcription.request(id, input);
    fs.renameSync(file, path.join(project, "已经移动的原件.wav")); transcription.configure(false); store.clearKey();
    const info = vi.spyOn(workspace, "fileInfo"), prepare = vi.spyOn(media, "withAudio");
    expect(await transcription.request(id, { ...input, path: path.relative(project, file) })).toEqual(result);
    expect(info).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(transcription.request(id, { ...input, endSeconds: 1 })).rejects.toThrow("其他转写");
  });
  it("returns the original receipt rather than reading replacement bytes, but cannot bypass current cloud or workspace authorization", async () => {
    enable(); const input = request(), result = await transcription.request(id, input);
    fs.writeFileSync(file, "replacement bytes are not the old transcript"); const info = vi.spyOn(workspace, "fileInfo");
    expect(await transcription.request(id, input)).toEqual(result); expect(info).not.toHaveBeenCalled();
    workspace.grant(id, { ...grant(), cloudAnalysis: false });
    await expect(transcription.request(id, input)).rejects.toThrow("云端"); expect(transcription.read(id, input.requestId)).toEqual(result);
    workspace.revoke(id); await expect(transcription.request(id, input)).rejects.toThrow("授权");
    expect(fetcher).toHaveBeenCalledTimes(2); expect(confirm).toHaveBeenCalledOnce();
  });
  it.each(["source", "revoke", "regrant", "connection", "confirmation", "owner"])("does not send a late native approval after %s changes", async change => {
    enable(); const input = request(); let current = true;
    confirm.mockImplementation(async () => {
      if (change === "source") fs.writeFileSync(file, "source changed while dialog open");
      if (change === "revoke" || change === "regrant") workspace.revoke(id);
      if (change === "regrant") workspace.grant(id, grant());
      if (change === "connection") store.configure("https://different.invalid/v1", "another-fixture-secret");
      if (change === "confirmation") transcription.setConfirmation(async () => true);
      if (change === "owner") current = false;
      return true;
    });
    const operation = transcription.request(id, input, undefined, () => { if (!current) throw Error("old owner"); });
    if (["revoke", "regrant", "owner"].includes(change)) await expect(operation).rejects.toThrow(); else expect((await operation).status).toBe("failed");
    expect(fetcher).not.toHaveBeenCalled(); expect(stored(input.requestId).receipt.segments.every((segment: any) => segment.status === "pending")).toBe(true);
  });
  it("blocks duplicate dialogs/configuration and waits for the actual cancelled dialog to return before drain resolves", async () => {
    enable(); let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const input = request(), pending = transcription.request(id, input), rejected = expect(pending).rejects.toThrow("已停止");
    await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    expect((await transcription.request(id, input)).status).toBe("awaiting-confirmation");
    await expect(transcription.request(id, request())).rejects.toThrow("已有"); expect(() => transcription.configure(false)).toThrow("停止");
    let drained = false; const drain = transcription.drain().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    expect(confirm.mock.calls[0][1].aborted).toBe(true); approve(true); await rejected; await drain;
    expect(fetcher).not.toHaveBeenCalled(); expect(transcription.isBusy()).toBe(false);
  });
  it("stops on unknown response, retains successful prior text, and will not repeat the request under a fresh id", async () => {
    enable(); fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ text: "已完成第一段" }))).mockRejectedValueOnce(Error("fixture-secret-never-return-to-model"));
    const input = request(), result = await transcription.request(id, input);
    expect(result.status).toBe("unknown"); expect(result.text).toBe("已完成第一段"); expect(result.segments.map(segment => segment.status)).toEqual(["completed", "unknown"]);
    expect(result.error).toContain("可能已经收费"); expect(JSON.stringify(result)).not.toContain("fixture-secret");
    expect((await transcription.request(id, input)).status).toBe("unknown");
    expect((await transcription.request(id, request())).status).toBe("failed"); expect(confirm).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it.each([400, 401, 403, 404, 413, 415, 422, 429, 500, 502, 503, 504])("does not retry HTTP %i or persist an echoed provider body", async status => {
    enable(); fetcher.mockResolvedValueOnce(new Response("fixture-secret-never-return-to-model and echoed private request", { status }));
    const result = await transcription.request(id, request());
    expect(result.status).toBe(status >= 500 ? "unknown" : "failed"); expect(result.segments[0].status).toBe(status >= 500 ? "unknown" : "rejected");
    expect(result.error).toContain(String(status)); expect(JSON.stringify(result)).not.toContain("fixture-secret"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("returns a typed optional-analysis recovery path on 503 while preserving the unknown paid receipt", async () => {
    enable(); fetcher.mockResolvedValueOnce(new Response("private provider detail", { status: 503 }));
    const input = request(), result = await transcription.request(id, input);
    expect(result).toMatchObject({ status: "unknown", recovery: { kind: "service-unavailable", automaticResend: false, originalAudioCanStillBeReferenced: true, localSignalAnalysisAvailable: true, completeTranscriptAvailable: false } });
    expect(result.segments[0].httpStatus).toBe(503); expect(fetcher).toHaveBeenCalledOnce();
    const legacy = stored(input.requestId); delete legacy.receipt.segments[0].httpStatus;
    db.db.prepare("UPDATE ai_audio_transcriptions SET data_json = ? WHERE request_id = ?").run(JSON.stringify(legacy), input.requestId);
    expect(transcription.read(id, input.requestId).recovery?.kind).toBe("service-unavailable");
    expect((await transcription.request(id, input)).status).toBe("unknown"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(["invalid-json", "missing-text", "oversize", "bad-language", "bad-utf8"])("treats %s returned data as unknown, not a success to replay", async kind => {
    enable(); const response = kind === "invalid-json" ? "invalid" : kind === "missing-text" ? "{}" : kind === "oversize" ? "x".repeat(300_000)
      : kind === "bad-language" ? JSON.stringify({ text: "first", languages: [{ code: "<script>" }] }) : Buffer.from([0xff, 0xfe]);
    fetcher.mockResolvedValueOnce(new Response(response));
    expect((await transcription.request(id, request())).status).toBe("unknown"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("cancels an active network request, waits for it, preserves unknown intent and never starts the next segment", async () => {
    enable(); let release!: () => void; fetcher.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
      release = () => reject(Error("fixture request actually closed")); expect(options.signal).toBeInstanceOf(AbortSignal);
    }));
    const input = request(), pending = transcription.request(id, input), rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    let stopped = false; const stop = transcription.stop(id, input.requestId).then(value => { stopped = true; return value; });
    await Promise.resolve(); expect(stopped).toBe(false); expect((fetcher.mock.calls[0] as any)[1].signal.aborted).toBe(true);
    release(); await rejected; expect((await stop).status).toBe("unknown"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("cancels a stalled response body on the real request deadline and keeps its paid intent unknown", async () => {
    enable(); let bodyCancelled = false;
    fetcher.mockImplementationOnce(async () => new Response(new ReadableStream({ cancel() { bodyCancelled = true; } })));
    transcription = new AiAudioTranscription(store, workspace, fetcher as typeof fetch, 25); transcription.setConfirmation(confirm);
    const result = await transcription.request(id, request());
    expect(result.status).toBe("unknown"); expect(bodyCancelled).toBe(true); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("waits for preparation to exit when workspace authorization is revoked before an upload capability exists", async () => {
    enable(); const prepare = media.withAudio!.bind(media); let release!: () => void;
    media.withAudio = async (...args) => { await new Promise<void>(resolve => { release = resolve; }); return prepare(...args); };
    const input = request(), pending = transcription.request(id, input), rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(release).toBeTypeOf("function")); workspace.revoke(id); workspace.grant(id, grant());
    release(); await rejected; expect(fetcher).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    expect(stored(input.requestId).receipt.status).toBe("cancelled");
  });
  it("records a response that genuinely arrived late, but does not leak it after revocation or send another segment", async () => {
    enable(); let reply!: (value: Response) => void; fetcher.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    const input = request(), pending = transcription.request(id, input), rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(reply).toBeTypeOf("function")); workspace.revoke(id);
    reply(new Response(JSON.stringify({ text: "late private transcript" })));
    await rejected;
    expect(stored(input.requestId).receipt.status).toBe("unknown");
    expect(() => transcription.read(id, input.requestId)).toThrow(); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("recovers interrupted persisted requests without network, changing only live sending segments to unknown", async () => {
    enable(); const input = request(); await transcription.request(id, input); const record = stored(input.requestId);
    record.receipt.status = "transcribing"; record.receipt.segments[1].status = "sending"; delete record.receipt.segments[1].text;
    db.db.prepare("UPDATE ai_audio_transcriptions SET data_json = ? WHERE request_id = ?").run(JSON.stringify(record), input.requestId);
    fetcher.mockClear(); const recovered = new AiAudioTranscription(store, workspace, fetcher as typeof fetch);
    expect(recovered.read(id, input.requestId)).toMatchObject({ status: "unknown", recovered: true }); expect(fetcher).not.toHaveBeenCalled();
    expect(recovered.read(id, input.requestId).segments.map(segment => segment.status)).toEqual(["completed", "unknown"]);
  });
  it("registers scoped real MCP tools, does not accept model-supplied approvals, and preserves text pagination", async () => {
    enable(); const input = request(), tools = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private")), () => ({ conversationId: id, turnToken: "fixture" }), undefined, undefined, undefined, undefined, undefined, transcription);
    const call = async (name: string, args: unknown) => {
      const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
      return (await response.json() as any).result;
    };
    try {
      expect((await call("transcribe_audio", { ...input, approved: true })).isError).toBe(true); expect(confirm).not.toHaveBeenCalled();
      const result = await call("transcribe_audio", input); expect(JSON.parse(result.content[0].text).status).toBe("completed");
      const history = await call("audio_transcriptions", {}); expect(JSON.parse(history.content[0].text)[0].requestId).toBe(input.requestId);
      const page = await call("audio_transcriptions", { requestId: input.requestId, maxCharacters: 2 }); expect(JSON.parse(page.content[0].text)).toMatchObject({ text: "中文", nextOffset: 2 });
      workspace.grant(id, { ...grant(), cloudAnalysis: false }); expect((await call("audio_transcriptions", { requestId: input.requestId })).isError).toBe(true);
    } finally { tools.close(); }
  });
});
