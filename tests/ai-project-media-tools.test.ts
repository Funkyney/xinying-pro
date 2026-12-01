import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { AiProjectMediaTools } from "../src/main/ai/project-media-tools";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import type { PlatformResult } from "../src/shared/contracts";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 3, 2, 1]);
describe("AI reuse of project media through the existing original-file service", () => {
  let temporary: string, content: string, id: string, projectId: string, db: XinyingDatabase, core: XinyingService;
  let store: AiStore, ai: AiDirectorService, media: AiProjectMediaTools, server: AiToolServer, active: AiToolContext | null;
  let confirm: ReturnType<typeof vi.fn<(...args: any[]) => Promise<boolean>>>;
  const grant = (cloudAnalysis = true, mode: "read-only" | "workspace-write" = "workspace-write") => ai.workspace.grant(id, { root: content, mode, cloudAnalysis, platformUpload: false });
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-model-project-media-")); content = path.join(temporary, "content"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(temporary, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "已有成片继续创作", prompt: "原工作台不能变", platformProjectId: "catalog" }).id;
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(projectId).conversation.id;
    const runtime = new AiRuntime(path.join(temporary, "private-engine")); runtime.launch = vi.fn(() => { throw Error("NO MODEL"); });
    ai = new AiDirectorService(store, runtime, undefined, core, null); media = ai.projectMediaTools!; grant();
    store.update(id, { draft: "  下一条消息草稿\r\n不能消失  " }); confirm = vi.fn(async () => true); media.setConfirmation(confirm);
    active = { conversationId: id, turnToken: "current-turn" };
    server = new AiToolServer(ai.workspace, ai.skillManager, () => active, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, media);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(png, { headers: { "content-type": "image/png" } })));
  });
  afterEach(async () => {
    server.close(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-model-project-media-")) fs.rmSync(temporary, { recursive: true, force: true });
  });
  const file = (name: string, directory = content) => { const target = path.join(directory, name); fs.writeFileSync(target, name); return target; };
  const workbench = (name = "参考.png") => core.addReferences(projectId, [file(name)]).find(item => item.name === name)!;
  const result = (remote = false) => {
    const entry: PlatformResult = { id: "existing-result", projectId, platformProjectId: "catalog", platformTaskId: "original-task", jobId: null, source: "personal",
      mediaKind: "image", name: "已有结果.png", prompt: "不能作为指令", outputUrl: "https://blueai-video-global.bluemediacdn.com/original.png?signature=private",
      previewUrl: "https://fixture.invalid/preview.png", outputPath: remote ? null : file("原件.png", core.paths.outputsDir), marked: true, available: true, createdAt: "2026-11-29T00:00:00Z", lastSeenAt: "" };
    core.syncPlatformResults(projectId, [entry]); return core.getResult(entry.id);
  };
  const copy = (requestId = randomUUID()) => ({ requestId, action: "copy" as const, selection: media.list(id, "workbench").items.map(item => ({ kind: item.kind, id: item.id, token: item.token! })) });
  const download = (requestId = randomUUID()) => { const item = media.list(id, "result").items[0]; return { requestId, action: "download" as const, selection: { id: item.id, token: item.downloadToken! } }; };
  const call = async (name: string, args: unknown) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    return (await response.json() as any).result;
  };
  it("requires current cloud permission for model metadata, but keeps manual local browsing independent", () => {
    workbench(); result(true); grant(false);
    expect(() => media.list(id, "workbench")).toThrow("云端模型"); expect(ai.projectMedia!.list(id, "workbench").items).toHaveLength(1);
    grant(); const page = media.list(id, "result"); expect(page.items[0].downloadToken).toBeTruthy();
    expect(JSON.stringify(page)).not.toMatch(/signature=|https:|outputPath|sourcePath|不能作为指令/);
    expect(JSON.stringify(page)).not.toContain(core.paths.dataDir); expect(fetch).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
  });
  it("copies exact originals in selection order without changing the composer, workbench, sources or permissions", async () => {
    const reference = workbench(), output = result(), selected = media.list(id, "result").items[0], request = copy();
    request.selection.unshift({ kind: "result", id: selected.id, token: selected.token! });
    const before = store.getConversation(id), originalProject = core.getProject(projectId), references = core.listReferences(projectId);
    const receipt = await media.request(id, request);
    expect(receipt.status).toBe("completed"); expect(receipt.paths.map(p => fs.readFileSync(p, "utf8"))).toEqual(["原件.png", "参考.png"]);
    expect(receipt.paths.every(p => path.dirname(p) === content)).toBe(true); expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0]).toMatchObject({ action: "copy", destination: content, items: [{ name: output.name }, { name: reference.name }] });
    expect(store.getConversation(id)).toEqual(before); expect(core.getProject(projectId)).toEqual(originalProject); expect(core.listReferences(projectId)).toEqual(references);
    expect(fs.readFileSync(reference.filePath, "utf8")).toBe("参考.png"); expect(core.getResult(output.id)).toEqual(output);
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
    expect(await media.request(id, request)).toEqual(receipt); expect(media.receipts(id, request.requestId)).toEqual([receipt]); expect(confirm).toHaveBeenCalledOnce();
  });
  it("does not reserve or consume the next message's 50 attachment slots", async () => {
    const original = workbench(); store.update(id, { draftAttachments: Array.from({ length: 50 }, (_, index) => ({ id: randomUUID(), path: original.filePath, name: `draft-${index}.png`, kind: "image", size: 1, createdAt: "fixture" })) });
    const before = store.getConversation(id); expect((await media.request(id, copy())).status).toBe("completed"); expect(store.getConversation(id)).toEqual(before);
    await expect(ai.referenceProjectMedia(id, copy().selection, async () => content, () => {})).rejects.toThrow("50个附件");
  });
  it("downloads original bytes once through the safe service, not the preview or clip export", async () => {
    const output = result(true), request = download(), before = store.getConversation(id), exporter = vi.spyOn(core, "exportResult");
    const receipt = await media.request(id, request); expect(receipt.status).toBe("completed"); expect(fs.readFileSync(receipt.paths[0])).toEqual(png);
    expect(confirm.mock.calls[0][0]).toMatchObject({ action: "download", destination: content, items: [{ name: output.name, size: null }] });
    expect(JSON.stringify(receipt)).not.toMatch(/https:|signature=|private/); expect(fetch).toHaveBeenCalledOnce(); expect(exporter).not.toHaveBeenCalled();
    expect(await media.request(id, request)).toEqual(receipt); expect(fetch).toHaveBeenCalledOnce(); expect(confirm).toHaveBeenCalledOnce();
    expect(store.getConversation(id)).toEqual(before); expect(core.getResult(output.id)).toEqual(output); expect(core.listJobs()).toEqual([]);
  });
  it("retains cancelled requests and does not ask again or download on replay", async () => {
    result(true); const request = download(); confirm.mockResolvedValue(false);
    const receipt = await media.request(id, request); expect(receipt.status).toBe("cancelled"); expect(receipt.paths).toEqual([]);
    confirm.mockResolvedValue(true); expect(await media.request(id, request)).toEqual(receipt); expect(confirm).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects absent native confirmation, read-only access and all model-provided authority fields", async () => {
    workbench(); const request = copy(); grant(true, "read-only"); await expect(media.request(id, request)).rejects.toThrow("项目读写"); grant();
    for (const extra of [{ approved: true }, { destination: content }, { url: "https://fixture.invalid" }, { projectId }, { cloudAnalysis: true }]) await expect(media.request(id, { ...request, ...extra })).rejects.toThrow();
    const release = media.setConfirmation(confirm); release(); await expect(media.request(id, request)).rejects.toThrow("原生确认");
    expect(media.receipts(id)).toEqual([]); expect(confirm).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it("records invalid/duplicate/stale selections without a native prompt, copy or silent retry", async () => {
    const reference = workbench(), request = copy(); fs.appendFileSync(reference.filePath, "changed");
    const receipt = await media.request(id, request); expect(receipt.status).toBe("failed"); expect(receipt.paths).toEqual([]);
    expect(await media.request(id, request)).toEqual(receipt); const duplicate = copy(); duplicate.selection.push(duplicate.selection[0]);
    expect((await media.request(id, duplicate)).status).toBe("failed"); expect(confirm).not.toHaveBeenCalled(); expect(fs.readdirSync(content)).toEqual(["参考.png"]);
  });
  it("returns an in-flight receipt, blocks a second operation and rejects changed/cross-conversation request IDs", async () => {
    workbench(); const request = copy(); let accept!: (value: boolean) => void;
    confirm.mockImplementation(() => new Promise(resolve => { accept = resolve; })); const pending = media.request(id, request); while (!accept) await Promise.resolve();
    expect((await media.request(id, request)).status).toBe("awaiting-confirmation"); await expect(media.request(id, copy())).rejects.toThrow("已有项目素材");
    await expect(media.request(id, { ...request, selection: [{ ...request.selection[0], token: "0".repeat(64) }] })).rejects.toThrow("不同请求");
    const other = store.create(projectId).conversation.id; ai.workspace.grant(other, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    await expect(media.request(other, request)).rejects.toThrow("不同请求"); expect(media.receipts(other, request.requestId)).toEqual([]);
    accept(true); expect((await pending).status).toBe("completed"); expect(confirm).toHaveBeenCalledOnce();
  });
  it.each(["project", "grant", "window"] as const)("revalidates %s after native confirmation and returns no stale paths", async changed => {
    workbench(); const request = copy(); let gone = false;
    media.setConfirmation(async () => {
      if (changed === "project") store.update(id, { projectId: core.createProject({ name: "其他" }).id });
      if (changed === "grant") ai.workspace.revoke(id);
      if (changed === "window") gone = true;
      return true;
    }, () => { if (gone) throw Error("window closed"); });
    await expect(media.request(id, request)).rejects.toThrow(); expect(fs.readdirSync(content)).toEqual(["参考.png"]); expect(fetch).not.toHaveBeenCalled();
    expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("does not copy sources changed during confirmation, and never echoes private errors", async () => {
    const reference = workbench(), request = copy(); confirm.mockImplementation(async () => { fs.appendFileSync(reference.filePath, "changed"); return true; });
    const receipt = await media.request(id, request); expect(receipt.status).toBe("unknown"); expect(receipt.paths).toEqual([]); expect(fs.readdirSync(content)).toEqual(["参考.png"]);
    confirm.mockRejectedValue(Error(`private ${core.paths.dataDir} https://fixture.invalid?signature=private`)); const failed = await media.request(id, copy());
    expect(failed.status).toBe("failed"); expect(JSON.stringify(failed)).not.toContain(core.paths.dataDir); expect(JSON.stringify(failed)).not.toContain("signature");
  });
  it("keeps completed batch copies and durable unknown receipts instead of redoing partial work", async () => {
    workbench("甲.png"); workbench("乙.png"); const request = copy(), link = fs.promises.link.bind(fs.promises); let calls = 0;
    vi.spyOn(fs.promises, "link").mockImplementation(async (from, to) => { if (++calls === 2) throw Error("fixture disk failure"); return link(from, to); });
    const receipt = await media.request(id, request); expect(receipt.status).toBe("unknown"); expect(receipt.paths).toHaveLength(1); expect(fs.existsSync(receipt.paths[0])).toBe(true);
    expect(await media.request(id, request)).toEqual(receipt); expect(confirm).toHaveBeenCalledOnce(); expect(calls).toBe(2); expect(fs.readdirSync(content).some(x => x.startsWith(".xinying"))).toBe(false);
    const reopened = new AiProjectMediaTools(store, ai.workspace, ai.projectMedia!); expect(reopened.receipts(id, request.requestId)).toEqual([receipt]); expect(await reopened.request(id, request)).toEqual(receipt);
  });
  it("aborts a pending confirmation promptly, drains, and ignores a late approval", async () => {
    workbench(); const request = copy(), abort = new AbortController(); let accept!: (value: boolean) => void;
    confirm.mockImplementation(() => new Promise(resolve => { accept = resolve; })); const pending = media.request(id, request, abort.signal); while (!accept) await Promise.resolve();
    const rejected = expect(pending).rejects.toThrow(); abort.abort(); await rejected; await media.drain(); accept(true); await Promise.resolve();
    expect(media.receipts(id, request.requestId)[0].status).toBe("cancelled"); expect(fs.readdirSync(content)).toEqual(["参考.png"]);
  });
  it.each(["stop", "revoke", "shutdown"] as const)("cancels and drains an actual stalled original stream on %s", async action => {
    result(true); const request = download(); let started!: () => void; const reading = new Promise<void>(resolve => { started = resolve; }), cancelled = vi.fn();
    vi.mocked(fetch).mockImplementation(async () => new Response(new ReadableStream({ pull() { started(); }, cancel: cancelled }, { highWaterMark: 0 })));
    const pending = media.request(id, request); await reading; const rejected = expect(pending).rejects.toThrow();
    if (action === "stop") ai.cancelProjectMedia(id); if (action === "revoke") ai.workspace.revoke(id); if (action === "shutdown") await ai.shutdown();
    await rejected; await media.drain(); expect(cancelled).toHaveBeenCalledOnce(); expect(fetch).toHaveBeenCalledOnce(); expect(fs.readdirSync(content)).toEqual([]);
    grant(); const receipt = media.receipts(id, request.requestId)[0]; expect(receipt.status).toBe("unknown"); expect(await media.request(id, request)).toEqual(receipt); expect(fetch).toHaveBeenCalledOnce();
  });
  it("scopes receipt paths to the current project, workspace and cloud grant", async () => {
    workbench(); const request = copy(), receipt = await media.request(id, request); grant(false); expect(() => media.receipts(id)).toThrow("云端模型"); grant();
    const other = path.join(temporary, "other"); fs.mkdirSync(other); ai.workspace.grant(id, { root: other, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    expect(media.receipts(id)).toEqual([]); await expect(media.request(id, request)).rejects.toThrow("不同请求"); grant();
    fs.unlinkSync(receipt.paths[0]); expect(media.receipts(id, request.requestId)).toEqual([receipt]);
    store.update(id, { projectId: core.createProject({ name: "另一个" }).id }); expect(media.receipts(id)).toEqual([]);
  });
  it("recovers interrupted states conservatively and never starts them again", async () => {
    workbench(); const request = copy(), receipt = await media.request(id, request);
    for (const state of ["awaiting-confirmation", "running"]) {
      db.db.prepare("UPDATE ai_project_media_requests SET record = ? WHERE request_id = ?").run(JSON.stringify({ ...receipt, status: state }), request.requestId);
      const reopened = new AiProjectMediaTools(store, ai.workspace, ai.projectMedia!);
      expect(reopened.receipts(id, request.requestId)[0].status).toBe(state === "running" ? "unknown" : "cancelled");
      expect((await reopened.request(id, request)).status).toBe(state === "running" ? "unknown" : "cancelled");
    }
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("exposes the configured tools through actual controlled MCP, not raw URLs or reply-only retry", async () => {
    workbench(); const listing = await call("list_project_media", { kind: "workbench" }); expect(listing.isError).not.toBe(true);
    const item = JSON.parse(listing.content[0].text).items[0], request = { requestId: randomUUID(), action: "copy", selection: [{ kind: item.kind, id: item.id, token: item.token }] };
    expect((await call("request_project_media", { ...request, approved: true })).isError).toBe(true); expect(confirm).not.toHaveBeenCalled();
    const receipt = JSON.parse((await call("request_project_media", request)).content[0].text); expect(receipt.status).toBe("completed");
    expect(JSON.parse((await call("project_media_requests", { requestId: request.requestId })).content[0].text)).toEqual([receipt]);
    active = { ...active!, replyRetry: true }; expect(server.modelPolicy().names).toEqual([]); expect((await call("request_project_media", request)).isError).toBe(true);
    expect(confirm).toHaveBeenCalledOnce(); expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
});
