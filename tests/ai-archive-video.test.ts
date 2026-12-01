import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiAttachmentArchive } from "../src/main/ai/attachment-archive";
import { AiMediaProcessor, resolveAiMediaBinary, type AiMediaReader } from "../src/main/ai/media";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import type { AiArchivedVideoReadOptions, AiMessage, AiVideoStoryboard } from "../src/shared/ai-contracts";
import mediaFixtures from "./fixtures/ai-media.json";

const pixels = { mimeType: "image/jpeg" as const, data: "/9j/2Q==", width: 90, height: 160, originalWidth: 180, originalHeight: 320, warnings: ["单帧不能代替全片审核"] };
const timeline = { durationSeconds: 4, startSeconds: 0, endSeconds: 4, sampling: "uniform-midpoints" as const,
  frames: [0.5, 1.5, 2.5, 3.5].map(seconds => ({ ...pixels, seconds })), warnings: ["抽样不是全片理解，未转写声音"] };
let actualMediaAvailable = true;
try { resolveAiMediaBinary("ffmpeg"); resolveAiMediaBinary("ffprobe"); } catch { actualMediaAvailable = false; }

describe("historical video analysis uses verified originals and current permissions", () => {
  let root: string, content: string, id: string, sequence: number;
  let database: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, archive: AiAttachmentArchive, server: AiToolServer;
  let active: AiToolContext | null;
  let media: AiMediaReader;
  const configure = (reader = media) => {
    server?.close(); archive = new AiAttachmentArchive(store, workspace, undefined, reader);
    server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active, undefined, undefined, archive);
  };
  const grant = (cloudAnalysis = true) => workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis, platformUpload: false });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-archive-video-")); content = path.join(root, "content"); fs.mkdirSync(content);
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, database); grant(); active = { conversationId: id, turnToken: "historical-video-turn" }; sequence = 0;
    media = { image: vi.fn(), probe: vi.fn(async () => ({ kind: "video" as const, format: "mp4", durationSeconds: 4, width: 180, height: 320, warnings: [] })),
      frame: vi.fn(async () => ({ ...pixels })), endpoint: vi.fn(async (_file, endpoint) => ({ ...pixels, endpoint, extraction: endpoint === "last" ? "decode-to-eof" as const : "first-decoded-frame" as const })),
      storyboard: vi.fn(async () => structuredClone(timeline)) }; configure();
  });
  afterEach(async () => {
    server.close(); await workspace.drainPending(); database.close(); vi.restoreAllMocks();
    const resolved = fs.realpathSync(root);
    if (resolved !== root || path.dirname(resolved) !== fs.realpathSync(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-archive-video-")) throw Error("Unexpected video fixture cleanup target");
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const save = async (name = "reference.mp4", bytes = Buffer.from("synthetic-original-video")) => {
    const source = path.join(content, name); fs.writeFileSync(source, bytes); store.update(id, { draftAttachments: [] });
    const attachments = new AiAttachmentService(store, workspace); attachments.add(id, [source]); const messageId = randomUUID();
    const stage = await archive.stage(id, messageId, attachments.forSend(id), new AbortController().signal, () => {});
    const message: AiMessage = { id: messageId, conversationId: id, role: "user", text: "synthetic historical video", status: "completed", attachments: stage.attachments, createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); store.update(id, { draftAttachments: [] }); return message;
  };
  const ids = (message: AiMessage) => ({ messageId: message.id, attachmentId: message.attachments![0].id });
  const file = (message: AiMessage) => path.join(root, "ai-chat-attachments", message.id, `${message.attachments![0].id}${path.extname(message.attachments![0].name)}`);
  const read = (message: AiMessage, options: AiArchivedVideoReadOptions = { kind: "storyboard" }, cloud = true, signal?: AbortSignal) => archive.readVideo(id, message.id, message.attachments![0].id, options, { cloud, signal });
  const call = async (message: AiMessage, options: unknown) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name: "read_chat_attachment", arguments: { ...ids(message), ...options as object } } }) }));
    expect(response.status).toBe(200); return (await response.json() as any).result;
  };

  it("reads a specified frame from the saved original, never a replaced source", async () => {
    const saved = await save(); fs.writeFileSync(path.join(content, "reference.mp4"), "replacement-must-not-be-read");
    const frame = vi.mocked(media.frame); frame.mockImplementationOnce(async source => { expect(source).toBe(file(saved)); expect(fs.readFileSync(source, "utf8")).toBe("synthetic-original-video"); return pixels; });
    const result = await read(saved, { kind: "frame", seconds: 1.25 });
    expect(frame).toHaveBeenCalledWith(file(saved), 1.25, expect.any(AbortSignal));
    expect(result).toMatchObject({ source: "archive", ...ids(saved), sha256: saved.attachments![0].archive!.sha256, video: { kind: "frame", seconds: 1.25, image: { path: path.join(content, "reference.mp4"), ...pixels } } });
    expect(JSON.stringify(result)).not.toContain("ai-chat-attachments"); expect(result).not.toHaveProperty("version");
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
  });
  it("requests true last/first endpoints without seeking nearby or using the generic frame decoder", async () => {
    const saved = await save(); fs.unlinkSync(path.join(content, "reference.mp4"));
    for (const endpoint of ["first", "last"] as const) {
      const result = await read(saved, { kind: "endpoint", endpoint });
      expect(result.video).toMatchObject({ kind: "endpoint", image: { endpoint, extraction: endpoint === "last" ? "decode-to-eof" : "first-decoded-frame" } });
    }
    expect(media.endpoint).toHaveBeenCalledTimes(2); expect(media.frame).not.toHaveBeenCalled();
  });
  it("passes selected sample ranges through one archive read and preserves default spec-only previews", async () => {
    const saved = await save(); fs.unlinkSync(path.join(content, "reference.mp4"));
    const result = await read(saved, { kind: "storyboard", count: 2, startSeconds: 1, endSeconds: 3 });
    expect(media.storyboard).toHaveBeenCalledWith(file(saved), { count: 2, startSeconds: 1, endSeconds: 3 }, expect.any(AbortSignal));
    expect(result.video).toMatchObject({ kind: "storyboard", storyboard: { size: saved.attachments![0].size, sampling: "uniform-midpoints" } });
    expect((await archive.preview(id, saved.id, saved.attachments![0].id, { cloud: true })).media?.kind).toBe("video"); expect(media.probe).toHaveBeenCalledOnce();
    expect(media.storyboard).toHaveBeenCalledOnce();
  });
  it("rechecks the exact archived SHA before each decode and never falls back after corruption", async () => {
    const saved = await save(); await read(saved); vi.mocked(media.storyboard!).mockClear();
    fs.writeFileSync(file(saved), Buffer.alloc(saved.attachments![0].size, 65));
    await expect(read(saved)).rejects.toThrow("校验失败"); expect(media.storyboard).not.toHaveBeenCalled(); expect(fs.existsSync(path.join(content, "reference.mp4"))).toBe(true);
  });
  it.each(["voice.mp3", "still.png", "script.txt"])("rejects non-video attachment %s without invoking a decoder", async name => {
    const saved = await save(name); await expect(read(saved)).rejects.toThrow("只有非空视频"); expect(media.storyboard).not.toHaveBeenCalled();
  });
  it("does not borrow another conversation, missing IDs or another workspace", async () => {
    const saved = await save(), other = store.create().conversation.id;
    workspace.grant(other, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(archive.readVideo(other, saved.id, saved.attachments![0].id, { kind: "storyboard" })).rejects.toThrow();
    await expect(archive.readVideo(id, randomUUID(), saved.attachments![0].id, { kind: "storyboard" })).rejects.toThrow();
    const otherRoot = path.join(root, "other"); fs.mkdirSync(otherRoot); workspace.grant(id, { root: otherRoot, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(read(saved)).rejects.toThrow("超出"); expect(media.storyboard).not.toHaveBeenCalled();
  });
  it("keeps local reading independent from cloud permission and rejects a missing optional decoder", async () => {
    const saved = await save(); grant(false); await expect(read(saved)).rejects.toThrow("云端"); expect(media.storyboard).not.toHaveBeenCalled();
    expect((await read(saved, { kind: "storyboard" }, false)).source).toBe("archive");
    configure({ image: media.image, frame: media.frame, probe: media.probe });
    await expect(read(saved, { kind: "storyboard" }, false)).rejects.toThrow("未返回规格或单帧冒充");
    await expect(read(saved, { kind: "endpoint", endpoint: "last" }, false)).rejects.toThrow("未用附近抽样替代"); expect(media.frame).not.toHaveBeenCalled();
  });
  it.each(["revoke", "stop", "archive-change", "archive-replace", "record-change"])("withholds delayed pixels after %s and awaits actual decoder work", async action => {
    let finish!: () => void; let signal: AbortSignal | undefined;
    vi.mocked(media.storyboard!).mockImplementationOnce(async (_file, _options, activeSignal) => { signal = activeSignal; await new Promise<void>(resolve => { finish = resolve; }); return structuredClone(timeline); });
    const saved = await save(), pending = read(saved); const rejected = expect(pending).rejects.toThrow(); await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(() => archive.withStorageMaintenance(async () => {})).toThrow("正在保存");
    if (action === "revoke") { grant(false); expect(signal?.aborted).toBe(true); }
    if (action === "stop") { workspace.cancelPending(id); expect(signal?.aborted).toBe(true); }
    if (action === "archive-change") fs.writeFileSync(file(saved), "different saved video");
    if (action === "archive-replace") { const original = file(saved); fs.renameSync(original, `${original}.old`); fs.writeFileSync(original, "synthetic-original-video"); }
    if (action === "record-change") {
      const row = database.db.prepare("SELECT data_json FROM ai_attachment_archives WHERE message_id = ?").get(saved.id) as { data_json: string };
      const changed = JSON.parse(row.data_json); changed.attachment.path = path.join(content, "different.mp4");
      database.db.prepare("UPDATE ai_attachment_archives SET data_json = ? WHERE message_id = ?").run(JSON.stringify(changed), saved.id);
      saved.attachments![0].path = changed.attachment.path; store.saveMessage(saved);
    }
    let drained = false; const draining = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    finish(); await rejected; await draining; expect(drained).toBe(true);
  });
  it("keeps the two-operation archive limit until actual work has settled", async () => {
    const releases: Array<() => void> = [];
    vi.mocked(media.storyboard!).mockImplementation(async () => { await new Promise<void>(resolve => releases.push(resolve)); return structuredClone(timeline); });
    const saved = await save(), first = read(saved), second = read(saved); await vi.waitFor(() => expect(releases).toHaveLength(2));
    await expect(read(saved)).rejects.toThrow("已有两个附件"); releases.forEach(release => release()); await Promise.all([first, second]);
  });
  it("returns actual MCP image blocks with public provenance, not raw video or private paths", async () => {
    const saved = await save(); fs.unlinkSync(path.join(content, "reference.mp4"));
    const sampled = await call(saved, { video: { kind: "storyboard" } }); expect(sampled.isError).not.toBe(true);
    expect(sampled.content.filter((item: any) => item.type === "image")).toHaveLength(4);
    expect(JSON.parse(sampled.content[0].text)).toMatchObject({ source: "archive", ...ids(saved), readyForEdit: false, frameCount: 4 });
    const frame = await call(saved, { video: { kind: "frame", seconds: 1.5 } }); expect(frame.content[1]).toEqual({ type: "image", data: pixels.data, mimeType: "image/jpeg" });
    expect(JSON.parse(frame.content[0].text).seconds).toBe(1.5);
    const last = await call(saved, { video: { kind: "endpoint", endpoint: "last" } }); expect(JSON.parse(last.content[0].text).extraction).toBe("decode-to-eof");
    expect(JSON.stringify([sampled, frame, last])).not.toContain("ai-chat-attachments"); expect(JSON.stringify([sampled, frame, last])).not.toContain("synthetic-original-video");
    expect((database.db.prepare("SELECT count(*) AS count FROM jobs").get() as { count: number }).count).toBe(0);
  });
  it.each([
    { video: {} }, { video: { kind: "frame", seconds: -1 } }, { video: { kind: "frame", seconds: 86_401 } },
    { video: { kind: "endpoint", endpoint: "near-tail" } }, { video: { kind: "storyboard", count: 9 } },
    { video: { kind: "storyboard", count: 1 } }, { video: { kind: "storyboard", approved: true } },
    { video: { kind: "storyboard", path: "private.mp4" } }, { video: { kind: "storyboard" }, document: {} },
    { video: { kind: "storyboard" }, offset: 0 }, { video: { kind: "storyboard" }, maxCharacters: 5 },
  ])("rejects malformed/mixed/privileged video arguments: %j", async input => {
    const saved = await save(); expect((await call(saved, input)).isError).toBe(true);
    expect(media.storyboard).not.toHaveBeenCalled(); expect(media.frame).not.toHaveBeenCalled(); expect(media.endpoint).not.toHaveBeenCalled();
  });
  it("does not return pixels to a later AI turn or leak native missing-file paths", async () => {
    let finish!: () => void;
    vi.mocked(media.storyboard!).mockImplementationOnce(async () => { await new Promise<void>(resolve => { finish = resolve; }); return structuredClone(timeline); });
    const saved = await save(), pending = call(saved, { video: { kind: "storyboard" } }); await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    active = { ...active!, turnToken: "later-turn" }; finish(); const delayed = await pending;
    expect(delayed.isError).toBe(true); expect(delayed.content.some((item: any) => item.type === "image")).toBe(false);
    fs.unlinkSync(file(saved)); const missing = await call(saved, { video: { kind: "storyboard" } }); expect(missing.isError).toBe(true); expect(JSON.stringify(missing)).not.toContain("ai-chat-attachments");
  });
  it.runIf(actualMediaAvailable)("decodes real archived portrait video after the source is deleted and SQLite is reopened", async () => {
    const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/image-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const processor = new AiMediaProcessor({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) }); configure(processor);
    const saved = await save("portrait.mp4", Buffer.from(mediaFixtures.portrait4, "base64")), before = fs.readFileSync(file(saved));
    fs.unlinkSync(path.join(content, "portrait.mp4"));
    const sampled = await read(saved); expect(sampled.video.kind).toBe("storyboard");
    const storyboard = (sampled.video as { kind: "storyboard"; storyboard: AiVideoStoryboard }).storyboard;
    expect(storyboard.frames.map(item => item.seconds)).toEqual([0.5, 1.5, 2.5, 3.5]); expect(new Set(storyboard.frames.map(item => item.data)).size).toBe(4);
    for (const frame of storyboard.frames) {
      const image = sharp(Buffer.from(frame.data, "base64")); expect((await image.metadata()).format).toBe("jpeg");
      expect((await image.stats()).channels.every(channel => channel.stdev < 3)).toBe(true); expect(frame.width / frame.height).toBeCloseTo(180 / 320, 2);
    }
    const state = store.get(id); server.close(); await workspace.drainPending(); database.close();
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3")); store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    workspace = new AiWorkspaceService(store, database); configure(processor); expect(store.get(id)).toEqual(state);
    const endpoint = await read(saved, { kind: "endpoint", endpoint: "last" }); expect(endpoint.video).toMatchObject({ kind: "endpoint", image: { extraction: "decode-to-eof" } });
    const lastImage = Buffer.from((endpoint.video as { kind: "endpoint"; image: typeof pixels }).image.data, "base64");
    expect((await sharp(lastImage).metadata()).height! / (await sharp(lastImage).metadata()).width!).toBeCloseTo(320 / 180, 2);
    expect(fs.readFileSync(file(saved))).toEqual(before); expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
  }, 30_000);
});
