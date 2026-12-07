import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiMediaPreviewService } from "../src/main/ai/media-preview";

describe("local-only director playback leases", () => {
  let base: string, content: string, file: string, id: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, attachments: AiAttachmentService, service: AiMediaPreviewService;
  beforeEach(() => {
    base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-media-preview-")); content = path.join(base, "素材"); fs.mkdirSync(content);
    file = path.join(content, "video.mp4"); fs.writeFileSync(file, "0123456789abcdef");
    db = new XinyingDatabase(path.join(base, "fixture.sqlite3")); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db); attachments = new AiAttachmentService(store, workspace);
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false }); service = new AiMediaPreviewService(workspace, attachments.archive);
  });
  afterEach(async () => { await service.closeAll(); await workspace.drainPending(); db.close();
    if (path.dirname(base) === fs.realpathSync(os.tmpdir()) && path.basename(base).startsWith("xinying-media-preview-")) fs.rmSync(base, { recursive: true, force: true });
  });
  const open = () => service.open(id, { source: "workspace", path: file, sourceVersion: workspace.fileInfo(id, file).version });
  it("uses an opaque URL and bounded seekable ranges without cloud permission", async () => {
    const lease = await open(); expect(lease.url).toMatch(/^xinying-media:\/\/ai-preview\/[0-9a-f-]{36}$/); expect(lease.url).not.toContain("video.mp4");
    const result = await service.response(new Request(lease.url, { headers: { range: "bytes=3-7" } }));
    expect(result.status).toBe(206); expect(result.headers.get("content-range")).toBe("bytes 3-7/16"); expect(await result.text()).toBe("34567");
    expect(store.getConversation(id).workspace?.cloudAnalysis).toBe(false);
  });
  it("serves suffix and HEAD ranges, rejects malformed or past-EOF requests", async () => {
    const { url } = await open(); const suffix = await service.response(new Request(url, { headers: { range: "bytes=-3" } })); expect(await suffix.text()).toBe("def");
    const head = await service.response(new Request(url, { method: "HEAD" })); expect(await head.text()).toBe(""); expect(head.headers.get("content-length")).toBe("16");
    for (const range of ["bytes=-0", "bytes=99-", "bytes=10-2", "bytes=0-1,4-5", "something", "bytes=9007199254740999-"]) expect((await service.response(new Request(url, { headers: { range } }))).status).toBe(416);
    expect((await service.response(new Request(url, { method: "POST" }))).status).toBe(405);
  });
  it("caps each response at 2 MiB rather than buffering an entire video", async () => {
    fs.writeFileSync(file, Buffer.alloc(3 * 1024 * 1024, 7)); const { url } = await open(); const result = await service.response(new Request(url, { headers: { range: "bytes=0-" } }));
    expect(result.headers.get("content-range")).toBe(`bytes 0-${2 * 1024 * 1024 - 1}/${3 * 1024 * 1024}`); expect((await result.arrayBuffer()).byteLength).toBe(2 * 1024 * 1024);
  });
  it("checks current grants and source identity again on every range", async () => {
    const lease = await open(); workspace.revoke(id); expect((await service.response(new Request(lease.url))).status).toBe(403);
    expect((await service.response(new Request(lease.url))).status).toBe(404);
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false }); const replacement = await open();
    fs.writeFileSync(file, "different bytes!"); expect((await service.response(new Request(replacement.url))).status).toBe(403);
  });
  it("does not open stale versions, sensitive files, or paths outside the grant", async () => {
    await expect(service.open(id, { source: "workspace", path: file, sourceVersion: "old" })).rejects.toThrow("变化");
    const outside = path.join(base, "outside.mp4"); fs.writeFileSync(outside, "outside");
    await expect(service.open(id, { source: "workspace", path: outside, sourceVersion: "any" })).rejects.toThrow("超出");
    await expect(service.open(id, { source: "workspace", path: path.join(content, ".env"), sourceVersion: "any" })).rejects.toThrow("凭据");
  });
  it("cannot close another conversation's lease, closes explicitly and on navigation", async () => {
    const lease = await open(); await service.close(store.create().conversation.id, lease.token); expect((await service.response(new Request(lease.url))).status).toBe(200);
    await service.close(id, lease.token); expect((await service.response(new Request(lease.url))).status).toBe(404);
    const next = await open(); await service.closeAll(); expect((await service.response(new Request(next.url))).status).toBe(404);
  });
  it("plays the verified historical copy even if the original is replaced; never falls back", async () => {
    attachments.add(id, [file]); const items = attachments.forSend(id), messageId = randomUUID();
    const staged = await attachments.archive.stage(id, messageId, items, new AbortController().signal, () => undefined);
    staged.commit(() => store.saveMessage({ id: messageId, conversationId: id, role: "user", text: "fixture", status: "completed", createdAt: "", attachments: staged.attachments })); staged.discard();
    fs.writeFileSync(file, "unrelated new original");
    const lease = await service.open(id, { source: "archive", messageId, attachmentId: items[0].id }); expect(await (await service.response(new Request(lease.url))).text()).toBe("0123456789abcdef");
    const archive = path.join(base, "ai-chat-attachments", messageId, `${items[0].id}.mp4`); fs.writeFileSync(archive, "tampered archive");
    expect((await service.response(new Request(lease.url))).status).toBe(403);
    await expect(service.open(id, { source: "archive", messageId, attachmentId: items[0].id })).rejects.toThrow();
  });
});
