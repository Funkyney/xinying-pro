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
import type { AiMediaReader } from "../src/main/ai/media";
import type { AiTranscriptionInput } from "../src/shared/audio-transcription";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
describe("local transcript redaction keeps paid intent and unknown guards", () => {
  let root: string, content: string, file: string, id: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService;
  let audio: AiAudioTranscription, fetcher: ReturnType<typeof vi.fn>, approval: ReturnType<typeof vi.fn>;
  const bytes = Buffer.from("synthetic-isolated-audio");
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-audio-storage-")); content = path.join(root, "content"); fs.mkdirSync(content);
    file = path.join(content, "原音轨.wav"); fs.writeFileSync(file, "unchanged-original");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(db, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-audio-key-never-list"); id = store.create().conversation.id;
    store.update(id, { title: "本机音轨历史" });
    const media: AiMediaReader = { image: vi.fn(), frame: vi.fn(), probe: vi.fn(), withAudio: async (_file, _range, action) => action({
      sourceDurationSeconds: 600, startSeconds: 0, endSeconds: 600, durationSeconds: 600, completeSource: true,
      audioSha256: digest("same-pcm-content"), encoding: "pcm-s16le-wav", sampleRate: 16000, channels: 1,
      chunks: [0, 1].map(index => ({ index, startSeconds: index * 300, endSeconds: (index + 1) * 300, bytes: bytes.length, sha256: digest(String(index)) })),
      readChunk: async () => bytes, warnings: [],
    }) };
    workspace = new AiWorkspaceService(store, db, undefined, media);
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    fetcher = vi.fn(async () => new Response(JSON.stringify({ text: "秘密台词😀", languages: [{ code: "zh-cn" }] })));
    audio = new AiAudioTranscription(store, workspace, fetcher as typeof fetch); audio.configure(true); audio.setConfirmation(async () => true);
    approval = vi.fn(async () => true);
  });
  afterEach(async () => {
    await audio.drain(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-audio-storage-/);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const input = (): AiTranscriptionInput => ({ requestId: randomUUID(), path: file });
  const raw = (requestId: string) => (db.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get(requestId) as { data_json: string }).data_json;
  const write = (record: any) => db.db.prepare("INSERT INTO ai_audio_transcriptions(request_id, conversation_id, data_json) VALUES (?, ?, ?) ON CONFLICT(request_id) DO UPDATE SET data_json = excluded.data_json")
    .run(record.receipt.requestId, record.receipt.conversationId, JSON.stringify(record));
  const create = async () => { const value = input(); await audio.request(id, value); return value; };
  const clear = (requestId: string) => audio.clearStorageText(requestId, audio.inspectStorage(requestId).token, approval);

  it("lists bounded metadata and exact UTF-8 payload size without returning text, credentials or accessing the source", async () => {
    expect(audio.listStorage()).toEqual({ items: [], nextBefore: null }); const value = await create(); fetcher.mockClear();
    const access = vi.spyOn(workspace, "authorizeAudioTranscript"), info = vi.spyOn(workspace, "fileInfo");
    const page = audio.listStorage();
    expect(page.items[0]).toMatchObject({ requestId: value.requestId, title: "本机音轨历史", textCharacters: "秘密台词😀".length * 2, textBytes: Buffer.byteLength("秘密台词😀") * 2, canClear: true });
    const json = JSON.stringify(page); expect(json).not.toContain("秘密台词"); expect(json).not.toContain("fixture-audio-key"); expect(json).not.toContain("connectionKey");
    expect(access).not.toHaveBeenCalled(); expect(info).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
  });
  it("paginates all older records with stable row keys, unaffected by redaction or a later insertion", async () => {
    const first = await create(), template = JSON.parse(raw(first.requestId)); const ids = [first.requestId];
    for (let index = 1; index < 45; index++) { const next = structuredClone(template); next.receipt.requestId = randomUUID(); ids.push(next.receipt.requestId); write(next); }
    const page1 = audio.listStorage(); expect(page1.items).toHaveLength(20); expect(page1.nextBefore).not.toBeNull();
    await clear(page1.items[0].requestId); const later = structuredClone(template); later.receipt.requestId = randomUUID(); write(later);
    const page2 = audio.listStorage(page1.nextBefore!), page3 = audio.listStorage(page2.nextBefore!);
    expect(page3.nextBefore).toBeNull();
    expect([...page1.items, ...page2.items, ...page3.items].map(item => item.requestId)).toEqual(ids.reverse());
    expect(audio.listStorage().items[0].requestId).toBe(later.receipt.requestId);
  });
  it("clears only selected segment text and retains every receipt identity, status, language and unknown-dedup key", async () => {
    const value = await create(), other = await create(), original = JSON.parse(raw(value.requestId)), otherRaw = raw(other.requestId);
    expect((await clear(value.requestId)).cleared).toBe(true);
    const changed = JSON.parse(raw(value.requestId)); expect(changed.inputKey).toBe(original.inputKey); expect(changed.connectionKey).toBe(original.connectionKey);
    expect(changed.receipt).toEqual({ ...original.receipt, updatedAt: expect.any(String), textClearedAt: expect.any(String), segments: original.receipt.segments.map(({ text: _text, ...part }: any) => part) });
    expect(raw(value.requestId)).not.toContain("秘密台词"); expect(raw(other.requestId)).toBe(otherRaw);
    expect(fs.readFileSync(file, "utf8")).toBe("unchanged-original"); expect(approval).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledTimes(4);
    expect(audio.read(id, value.requestId)).toMatchObject({ status: "completed", text: "", totalCharacters: 0, nextOffset: null });
    expect(audio.read(id, value.requestId).warnings.join()).toContain("不能把空文字视为已经理解声音");
    expect(audio.list(id).find(item => item.requestId === value.requestId)?.textClearedAt).toBeTruthy();
  });
  it("cancels without changing even updatedAt or the stored bytes", async () => {
    const value = await create(), before = raw(value.requestId); approval.mockResolvedValueOnce(false);
    expect((await clear(value.requestId)).cleared).toBe(false); expect(raw(value.requestId)).toBe(before); expect(audio.isBusy()).toBe(false);
  });
  it.each(["before", "during"])("rejects a stale record %s confirmation and leaves the newer text intact", async when => {
    const value = await create(), token = audio.inspectStorage(value.requestId).token;
    const change = () => { const record = JSON.parse(raw(value.requestId)); record.receipt.segments[0].text = "newer transcript"; write(record); };
    if (when === "before") change(); else approval.mockImplementationOnce(async () => { change(); return true; });
    await expect(audio.clearStorageText(value.requestId, token, approval)).rejects.toThrow("已变化");
    expect(approval).toHaveBeenCalledTimes(when === "before" ? 0 : 1); expect(audio.read(id, value.requestId).text).toContain("newer transcript");
    expect(JSON.parse(raw(value.requestId)).receipt.textClearedAt).toBeUndefined(); expect(audio.isBusy()).toBe(false);
  });
  it.each(["preparing", "awaiting-confirmation", "transcribing"] as const)("does not redact a %s receipt even if its previous segments have text", async status => {
    const value = await create(), record = JSON.parse(raw(value.requestId)); record.receipt.status = status; write(record);
    expect(audio.inspectStorage(value.requestId).entry.canClear).toBe(false); await expect(clear(value.requestId)).rejects.toThrow("尚未结束"); expect(approval).not.toHaveBeenCalled();
  });
  it("permits local payload cleanup after source removal and authorization revocation, without enabling cloud reads", async () => {
    const value = await create(); fs.unlinkSync(file); workspace.revoke(id); audio.configure(false); store.clearKey();
    expect(audio.list(id)).toEqual([]); expect(() => audio.read(id, value.requestId)).toThrow();
    expect((await clear(value.requestId)).entry.textBytes).toBe(0); expect(fetcher).toHaveBeenCalledTimes(2);
    expect(() => audio.read(id, value.requestId, true)).toThrow();
  });
  it("re-reading a cleared request after restart, source replacement and key removal does not decode or upload again", async () => {
    const value = await create(); await clear(value.requestId); fs.writeFileSync(file, "replacement-is-not-old-speech"); audio.configure(false); store.clearKey();
    audio = new AiAudioTranscription(store, workspace, fetcher as typeof fetch);
    const info = vi.spyOn(workspace, "fileInfo"); expect(await audio.request(id, value)).toMatchObject({ status: "completed", text: "", textClearedAt: expect.any(String) });
    expect(info).not.toHaveBeenCalled(); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("retains unknown paid intent after cleanup and restart, blocking a new id from reuploading the same audio", async () => {
    fetcher.mockImplementationOnce(async () => new Response(JSON.stringify({ text: "known first segment" }))).mockRejectedValueOnce(Error("lost paid response"));
    const value = await create(); expect(audio.read(id, value.requestId).status).toBe("unknown"); await clear(value.requestId);
    audio = new AiAudioTranscription(store, workspace, fetcher as typeof fetch); audio.setConfirmation(async () => true);
    expect(audio.read(id, value.requestId)).toMatchObject({ status: "unknown", text: "", textClearedAt: expect.any(String) });
    expect(audio.read(id, value.requestId).segments.map(segment => segment.status)).toEqual(["completed", "unknown"]);
    expect((await audio.request(id, input())).error).toContain("未换编号重复上传"); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("holds maintenance until native confirmation actually ends and rejects concurrent upload, settings and clearing", async () => {
    const value = await create(); let release!: (approved: boolean) => void;
    approval.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = clear(value.requestId); expect(audio.status().busy).toBe(true);
    await expect(audio.request(id, input())).rejects.toThrow("文字清理"); expect(() => audio.configure(false)).toThrow("文字清理");
    await expect(clear(value.requestId)).rejects.toThrow("文字清理");
    release(false); await pending; expect(audio.isBusy()).toBe(false); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("refuses cleanup of an older receipt while another audio upload is being approved", async () => {
    const value = await create(); let release!: (approved: boolean) => void;
    audio.setConfirmation(() => new Promise(resolve => { release = resolve; }));
    const pending = audio.request(id, input()); await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await expect(clear(value.requestId)).rejects.toThrow("停止音频转写"); expect(approval).not.toHaveBeenCalled();
    release(false); expect((await pending).status).toBe("cancelled"); expect(audio.read(id, value.requestId).text).toContain("秘密台词");
  });
  it("aborts a pending native approval on shutdown but drains the actual callback before release, without mutation", async () => {
    const value = await create(), before = raw(value.requestId); let release!: (approved: boolean) => void, signal!: AbortSignal;
    approval.mockImplementationOnce((_snapshot, current) => { signal = current; return new Promise(resolve => { release = resolve; }); });
    const pending = clear(value.requestId), rejected = expect(pending).rejects.toThrow(); let drained = false;
    const drain = audio.drain().then(() => { drained = true; }); await Promise.resolve(); expect(signal.aborted).toBe(true); expect(drained).toBe(false);
    release(true); await rejected; await drain; expect(raw(value.requestId)).toBe(before); expect(audio.isBusy()).toBe(false);
  });
  it("rolls back a failed SQLite redaction rather than marking payload cleared", async () => {
    const value = await create(), before = raw(value.requestId);
    db.db.exec("CREATE TRIGGER fixture_audio_no_update BEFORE UPDATE ON ai_audio_transcriptions BEGIN SELECT RAISE(ABORT, 'fixture disk write failure'); END");
    await expect(clear(value.requestId)).rejects.toThrow("fixture disk write failure"); expect(raw(value.requestId)).toBe(before); expect(audio.isBusy()).toBe(false);
  });
  it("validates cursors and tokens, rejects other row identities and refuses already-cleared records before prompting", async () => {
    for (const before of [0, -1, NaN, 1.2, "20"]) expect(() => audio.listStorage(before as number)).toThrow();
    const value = await create(); await expect(audio.clearStorageText(value.requestId, "invalid", approval)).rejects.toThrow();
    expect(() => audio.inspectStorage("invalid")).toThrow(); expect(() => audio.inspectStorage(randomUUID())).toThrow("不存在");
    await clear(value.requestId); approval.mockClear(); await expect(clear(value.requestId)).rejects.toThrow("没有可清理"); expect(approval).not.toHaveBeenCalled();
    const record = JSON.parse(raw(value.requestId)); record.receipt.conversationId = randomUUID();
    db.db.prepare("UPDATE ai_audio_transcriptions SET data_json = ? WHERE request_id = ?").run(JSON.stringify(record), value.requestId);
    expect(() => audio.inspectStorage(value.requestId)).toThrow("登记不一致");
  });
  it("exposes cleared receipts and warnings to the real scoped MCP read tool, but no storage maintenance tools", async () => {
    const value = await create(); await clear(value.requestId);
    const tools = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private")), () => ({ conversationId: id, turnToken: "fixture" }), undefined, undefined, undefined, undefined, undefined, audio);
    const rpc = async (method: string, params = {}) => {
      const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
      return (await response.json() as any).result;
    };
    try {
      const listed = await rpc("tools/list"); expect(listed.tools.some((tool: any) => /clear.*transcription|transcription.*storage/.test(tool.name))).toBe(false);
      const result = await rpc("tools/call", { name: "audio_transcriptions", arguments: { requestId: value.requestId } });
      expect(result.isError).not.toBe(true); const receipt = JSON.parse(result.content[0].text);
      expect(receipt).toMatchObject({ text: "", textClearedAt: expect.any(String), status: "completed" }); expect(receipt.warnings.join()).toContain("不会自动重新上传");
      workspace.revoke(id); expect((await rpc("tools/call", { name: "audio_transcriptions", arguments: { requestId: value.requestId } })).isError).toBe(true);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { tools.close(); }
  });
});
