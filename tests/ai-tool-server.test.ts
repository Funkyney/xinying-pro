import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiToolServer, AI_FILE_TOOLS, type AiToolContext } from "../src/main/ai/tool-server";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiStore } from "../src/main/ai/store";
import { XinyingDatabase } from "../src/core/database";
import type { AiMediaReader } from "../src/main/ai/media";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { AiDocumentParser } from "../src/main/ai/documents";
import { wordFixture } from "./fixtures/ai-documents";

describe("actual controlled MCP file and media tools", () => {
  let root: string; let project: string; let database: XinyingDatabase; let workspace: AiWorkspaceService; let server: AiToolServer;
  let active: AiToolContext | null; let id: string; let sequence: number;
  const fakeImage = { data: "/9j/2Q==", mimeType: "image/jpeg" as const, width: 2, height: 3, originalWidth: 2, originalHeight: 3, warnings: [] };
  let media: AiMediaReader;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-tool-test-")); project = path.join(root, "project"); fs.mkdirSync(project);
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => false, encrypt: text => text, decrypt: text => text }); id = store.create().conversation.id;
    active = { conversationId: id, turnToken: "turn-fixture" }; sequence = 0;
    media = { image: vi.fn().mockResolvedValue(fakeImage), probe: vi.fn(), frame: vi.fn().mockResolvedValue(fakeImage) };
    workspace = new AiWorkspaceService(store, database, undefined, media);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active);
  });
  afterEach(async () => {
    server.close(); await workspace.drainPending(); database.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-tool-test-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const request = (method: string, params: unknown, rpcId: number | null = ++sequence, signal?: AbortSignal) => server.handle(new Request("http://127.0.0.1/mcp", {
    method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", ...(rpcId === null ? {} : { id: rpcId }), method, params }),
  }));
  const call = async (name: string, args: unknown) => {
    const response = await request("tools/call", { name, arguments: args });
    expect(response.status).toBe(200); return (await response.json() as any).result;
  };
  it("serves native initialization, notifications and repeated requests with fresh stateless transports", async () => {
    const initialized = await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } }, 1);
    expect(initialized.status).toBe(200); expect((await initialized.json() as any).result.serverInfo.name).toBe("xinying-pro-files");
    expect((await request("notifications/initialized", {}, null)).status).toBe(202);
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await request("tools/list", {}, 2);
      expect(response.status).toBe(200);
      const body = await response.json() as any;
      expect(body.id).toBe(2); expect(body.result.tools.map((tool: any) => tool.name).sort()).toEqual([...AI_FILE_TOOLS].sort());
    }
  });
  it("captures the actual configured model tools but never treats a retry/catalog as operation authority", async () => {
    const policy = server.modelPolicy();
    const definitions = (await (await request("tools/list", {})).json() as any).result.tools;
    expect([...policy.names].sort()).toEqual(definitions.map((tool: any) => tool.name).sort());
    expect(policy.names).not.toContain("request_generation"); expect(policy.names).not.toContain("transcribe_audio");
    expect(() => policy.assertCurrent()).not.toThrow();
    active = { ...active!, replyRetry: true }; expect(server.modelPolicy().names).toEqual([]); expect(() => policy.assertCurrent()).toThrow();
    const retry = server.modelPolicy(); expect(() => retry.assertCurrent()).not.toThrow();
    active = { ...active!, turnToken: "next-turn", replyRetry: false }; expect(() => retry.assertCurrent()).toThrow();
    expect(server.modelPolicy().names).toContain("read_file");
    active = null; const idle = server.modelPolicy(); expect(idle.names).toEqual([]); expect(() => idle.assertCurrent()).not.toThrow();
    active = { conversationId: id, turnToken: "new-active-turn" }; expect(() => idle.assertCurrent()).toThrow();
  });
  it("matches discovery for every optional service combination without making discovery turn-dependent", async () => {
    type Args = ConstructorParameters<typeof AiToolServer>;
    for (let mask = 0; mask < 128; mask++) {
      const candidate = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active,
        mask & 1 ? {} as Args[3] : undefined, undefined, mask & 2 ? {} as Args[5] : undefined, undefined,
        mask & 4 ? {} as Args[7] : undefined, mask & 8 ? {} as Args[8] : undefined, mask & 16 ? {} as Args[9] : undefined,
        mask & 32 ? {} as Args[10] : undefined, mask & 64 ? {} as Args[11] : undefined);
      try {
        active = { conversationId: id, turnToken: `combo-${mask}` };
        const normal = candidate.modelPolicy(); expect(Object.isFrozen(normal.names)).toBe(true);
        active = null;
        const response = await candidate.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }));
        const names = (await response.json() as any).result.tools.map((tool: any) => tool.name).sort();
        expect([...normal.names].sort()).toEqual(names);
        expect(candidate.modelPolicy().names).toEqual([]);
        expect(names.includes("request_generation")).toBe(!!(mask & 1) && !!(mask & 4));
        expect(names.includes("request_project_media")).toBe(!!(mask & 64));
        active = { conversationId: id, turnToken: `combo-${mask}`, replyRetry: true };
        expect(candidate.modelPolicy().names).toEqual([]); expect(() => normal.assertCurrent()).toThrow();
      } finally { candidate.close(); }
    }
  });
  it("invalidates model snapshots on in-place retry changes, other owners, stop and close", () => {
    const original = server.modelPolicy(); active!.replyRetry = true;
    expect(() => original.assertCurrent()).toThrow();
    active = { conversationId: id, turnToken: "turn-fixture" };
    const otherOwner = server.modelPolicy(); active.conversationId = randomUUID();
    expect(() => otherOwner.assertCurrent()).toThrow();
    const abort = new AbortController(); active = { conversationId: id, turnToken: "turn-fixture", signal: abort.signal };
    const stopped = server.modelPolicy(); abort.abort();
    expect(stopped.signal!.aborted).toBe(true); expect(() => stopped.assertCurrent()).toThrow(); expect(server.modelPolicy().names).toEqual([]);
    active = { conversationId: id, turnToken: "fresh" }; const closed = server.modelPolicy(); server.close();
    expect(closed.signal!.aborted).toBe(true); expect(() => closed.assertCurrent()).toThrow(); expect(server.modelPolicy().names).toEqual([]);
  });
  it("uses exact file-info versions, native confirmation and persistent receipts for real file organization", async () => {
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const file = path.join(project, "source.bin"); const target = path.join(project, "renamed.bin"); fs.writeFileSync(file, Buffer.from([0, 255, 12]));
    const confirm = vi.fn(async () => true); const trash = vi.fn(async () => undefined); workspace.setFileOperations({ confirm, trash });
    const info = JSON.parse((await call("file_info", { path: file })).content[0].text);
    const input = { requestId: randomUUID(), action: "rename", path: file, destination: target, expectedVersion: info.version };
    expect((await call("organize_file", { ...input, approved: true })).isError).toBe(true); expect(confirm).not.toHaveBeenCalled();
    const result = JSON.parse((await call("organize_file", input)).content[0].text);
    expect(result.status).toBe("completed"); expect(fs.existsSync(file)).toBe(false); expect(fs.readFileSync(target)).toEqual(Buffer.from([0, 255, 12]));
    expect(JSON.parse((await call("organize_file", input)).content[0].text)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
    expect(JSON.parse((await call("file_operations", { requestId: input.requestId })).content[0].text)).toEqual([result]);
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    expect((await call("file_operations", {})).isError).toBe(true);
  });
  it("organizes a whole folder through actual MCP with a tree version, no contents in metadata and native confirmation", async () => {
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const folder = path.join(project, "素材"), target = path.join(project, "副本"); fs.mkdirSync(folder); fs.mkdirSync(path.join(folder, "空目录"));
    fs.writeFileSync(path.join(folder, "script.txt"), "private fixture content, not a metadata response");
    const confirm = vi.fn(async () => true); workspace.setFileOperations({ confirm, trash: async () => { throw new Error("copy must not recycle"); } });
    const metadata = await call("folder_info", { path: folder }); expect(JSON.stringify(metadata)).not.toContain("private fixture content");
    const info = JSON.parse(metadata.content[0].text); expect(info).toMatchObject({ directory: true, versionScope: "tree", fileCount: 1, directoryCount: 1 });
    const input = { requestId: randomUUID(), action: "copy", path: folder, destination: target, expectedVersion: info.version, directory: true };
    expect((await call("organize_file", { ...input, approved: true })).isError).toBe(true); expect(confirm).not.toHaveBeenCalled();
    const result = JSON.parse((await call("organize_file", input)).content[0].text); expect(result).toMatchObject({ status: "completed", directory: true });
    expect(fs.readFileSync(path.join(target, "script.txt"), "utf8")).toContain("private fixture"); expect(fs.readdirSync(path.join(target, "空目录"))).toEqual([]);
    expect(JSON.parse((await call("organize_file", input)).content[0].text)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
    expect((await call("folder_info", { path: project })).isError).toBe(true);
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    expect((await call("folder_info", { path: folder })).isError).toBe(true);
  });
  it("requires full script read in the same turn, then native approval; exposes truthful annotations and no rerun", async () => {
    workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    const file = path.join(project, "fixture.cjs"); fs.writeFileSync(file, 'console.log("MCP fixture执行完成");');
    const confirm = vi.fn(async () => true); workspace.setScriptConfirmation(confirm);
    const input = { requestId: randomUUID(), path: file, expectedVersion: workspace.read(id, file).version!, args: [], timeoutMs: 5000 };
    expect((await call("run_script", input)).isError).toBe(true); expect(confirm).not.toHaveBeenCalled();
    const first = JSON.parse((await call("read_file", { path: file, maxCharacters: 2 })).content[0].text);
    expect(first.readyForEdit).toBe(false); expect(first.scriptRuntime).toBeUndefined(); expect((await call("run_script", input)).isError).toBe(true);
    const read = JSON.parse((await call("read_file", { path: file })).content[0].text);
    expect(read.scriptRuntime).toMatchObject({ pathLookup: "disabled", executionAuthorized: false, sandboxed: false });
    expect(confirm).not.toHaveBeenCalled();
    active = { ...active!, turnToken: "new-script-turn" };
    expect((await call("run_script", input)).isError).toBe(true);
    await call("read_file", { path: file });
    const result = JSON.parse((await call("run_script", input)).content[0].text);
    expect(result.status).toBe("completed"); expect(result.stdout).toContain("MCP fixture"); expect(confirm).toHaveBeenCalledOnce();
    expect(JSON.parse((await call("script_runs", { requestId: input.requestId })).content[0].text)).toEqual([result]);
    expect(JSON.parse((await call("run_script", input)).content[0].text)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
    const definitions = (await (await request("tools/list", {})).json() as any).result.tools;
    expect(definitions.find((tool: any) => tool.name === "run_script").annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
    workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    expect((await call("script_runs", {})).isError).toBe(true);
  });
  it("reads an explicitly selected managed Skill script without widening file grants, but execution still needs full access", async () => {
    const source = path.join(root, "source-skill"); fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: fixture-skill\ndescription: fixture only\n---\nRun the local helper only after permission.\n");
    fs.writeFileSync(path.join(source, "helper.cjs"), 'console.log("selected-skill-fixture");');
    const manager = new AiSkillManager(path.join(root, "private-ai")); manager.importDirectory(source);
    active = { ...active!, skillName: "fixture-skill" };
    workspace.revoke(id);
    const snapshot = JSON.parse((await call("read_file", { path: "helper.cjs" })).content[0].text);
    expect(snapshot.readyForEdit).toBe(true); expect(snapshot.version).toMatch(/^[a-f0-9]{64}$/);
    const input = { requestId: randomUUID(), path: snapshot.path, expectedVersion: snapshot.version, args: [], timeoutMs: 5000 };
    expect((await call("run_script", input)).isError).toBe(true);
    workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    const confirm = vi.fn(async () => true); workspace.setScriptConfirmation(confirm);
    const result = JSON.parse((await call("run_script", input)).content[0].text);
    expect(result.status).toBe("completed"); expect(result.stdout).toContain("selected-skill-fixture"); expect(confirm).toHaveBeenCalledOnce();
  });
  it("keeps concurrent requests with the same RPC ID independent and leaves completed bodies readable", async () => {
    fs.writeFileSync(path.join(project, "reference.png"), "fixture"); fs.writeFileSync(path.join(project, "script.txt"), "本轮脚本");
    let release!: (value: typeof fakeImage) => void;
    vi.mocked(media.image).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const image = request("tools/call", { name: "view_image", arguments: { path: "reference.png" } }, 7);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const text = await request("tools/call", { name: "read_file", arguments: { path: "script.txt" } }, 7);
    release(fakeImage); const pixels = await image;
    const textBody = await text.json() as any; const imageBody = await pixels.json() as any;
    expect(textBody.id).toBe(7); expect(imageBody.id).toBe(7);
    expect(JSON.parse(textBody.result.content[0].text).text).toBe("本轮脚本");
    expect(imageBody.result.content[1]).toMatchObject({ type: "image", data: fakeImage.data });
  });
  it("captures turn ownership before a delayed request body is parsed", async () => {
    fs.writeFileSync(path.join(project, "script.txt"), "不能交给旧轮的内容");
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const pending = server.handle(new Request("http://127.0.0.1/mcp", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: new ReadableStream({ start(controller) { body = controller; } }), duplex: "half",
    } as RequestInit & { duplex: "half" }));
    active = { conversationId: id, turnToken: "later-turn" };
    body.enqueue(new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_file", arguments: { path: "script.txt" } } }))); body.close();
    const result = (await (await pending).json() as any).result;
    expect(result.isError).toBe(true); expect(result.content[0].text).toContain("未执行文件操作");
    expect(workspace.audit(id)).toHaveLength(0);
  });
  it("cancels a disconnected request's decoder without closing unrelated or future requests", async () => {
    fs.writeFileSync(path.join(project, "reference.png"), "fixture");
    let signal: AbortSignal | undefined;
    vi.mocked(media.image).mockImplementationOnce((_bytes, activeSignal) => new Promise((_resolve, reject) => {
      signal = activeSignal; activeSignal!.addEventListener("abort", () => reject(new Error("解码已取消")), { once: true });
    }));
    const connection = new AbortController();
    const pending = request("tools/call", { name: "view_image", arguments: { path: "reference.png" } }, 1, connection.signal);
    await vi.waitFor(() => expect(signal).toBeDefined()); connection.abort();
    expect((await pending).status).toBe(499); expect(signal!.aborted).toBe(true);
    expect((await call("view_image", { path: "reference.png" })).isError).not.toBe(true);
  });
  it("closes all in-flight work, rejects later calls and does not expose standalone SSE sessions", async () => {
    for (const method of ["GET", "DELETE"]) {
      const response = await server.handle(new Request("http://127.0.0.1/mcp", { method, headers: { accept: "text/event-stream" } }));
      expect(response.status).toBe(405); expect(response.headers.get("allow")).toBe("POST");
    }
    fs.writeFileSync(path.join(project, "reference.png"), "fixture");
    let signal: AbortSignal | undefined;
    vi.mocked(media.image).mockImplementationOnce((_bytes, activeSignal) => new Promise((_resolve, reject) => {
      signal = activeSignal; activeSignal!.addEventListener("abort", () => reject(new Error("解码已取消")), { once: true });
    }));
    const pending = request("tools/call", { name: "view_image", arguments: { path: "reference.png" } });
    await vi.waitFor(() => expect(signal).toBeDefined()); server.close(); server.close();
    expect((await pending).status).toBe(503); expect(signal!.aborted).toBe(true);
    expect((await request("tools/list", {})).status).toBe(503);
  });
  it("pages real text without silently dropping the tail or changing extracted-document truncation semantics", async () => {
    const file = path.join(project, "script.txt"); fs.writeFileSync(file, "镜头".repeat(15_010));
    const first = JSON.parse((await call("read_file", { path: file })).content[0].text);
    expect(first.text.length).toBe(20_000); expect(first.nextOffset).toBe(20_000); expect(first.totalCharacters).toBe(30_020);
    const second = JSON.parse((await call("read_file", { path: file, offset: first.nextOffset })).content[0].text);
    expect(second.text.length).toBe(10_020); expect(second.nextOffset).toBeNull();
    expect((await call("read_file", { path: file, offset: 40_000 })).isError).toBe(true);
    expect((await call("read_file", { path: file, offset: -1 })).isError).toBe(true);
    expect((await call("read_file", { path: file, maxCharacters: 30_001 })).isError).toBe(true);
  });
  it("serves real document windows over MCP without creating edit or script-read authority", async () => {
    const code = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const store = new AiStore(database, { available: () => false, encrypt: text => text, decrypt: text => text });
    server.close(); workspace = new AiWorkspaceService(store, database, new AiDocumentParser({ createWorker: options => new Worker(code, { ...options, eval: true }) }));
    server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active);
    const file = path.join(project, "brief.docx"), bytes = wordFixture("镜头脚本".repeat(40_000) + "结尾独有标记"); fs.writeFileSync(file, bytes);
    const first = JSON.parse((await call("read_document", { path: file, maxCharacters: 10 })).content[0].text);
    expect(first).toMatchObject({ selection: { kind: "docx" }, offset: 0, nextOffset: 10, truncated: true });
    expect(first).not.toHaveProperty("version"); expect(first).not.toHaveProperty("readyForEdit");
    expect((await call("read_document", { path: file, offset: 160_000 })).isError).toBe(true);
    const tail = JSON.parse((await call("read_document", { path: file, offset: 160_000, sourceVersion: first.sourceVersion, selection: first.selection })).content[0].text);
    expect(tail.text).toContain("结尾独有标记"); expect(tail.nextOffset).toBeNull();
    workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    const confirm = vi.fn(async () => true); workspace.setTextConfirmation(confirm);
    const edit = await call("edit_text", { path: file, text: "不能把Office改成纯文本", expectedVersion: first.sourceVersion });
    expect(edit.isError).toBe(true); expect(edit.content[0].text).toContain("完整分段读取"); expect(confirm).not.toHaveBeenCalled();
    expect((await call("read_document", { path: file, confirm: true })).isError).toBe(true);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect((await call("read_document", { path: file })).isError).toBe(true); expect(fs.readFileSync(file)).toEqual(bytes);
  });
  it("supports actual literal content search without granting write or platform-upload permission", async () => {
    fs.writeFileSync(path.join(project, "script.txt"), "开场\n镜头二：产品特写");
    const result = JSON.parse((await call("search_content", { query: "产品" })).content[0].text);
    expect(result.matches).toEqual([{ path: path.join(project, "script.txt"), line: 2, preview: "镜头二：产品特写" }]);
    expect(result.truncated).toBe(false);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect((await call("search_content", { query: "产品" })).isError).toBe(true);
  });
  it("uses actual bounded filename continuation and rejects spoofed scopes or widened input", async () => {
    const folder = path.join(project, "参考"); fs.mkdirSync(folder);
    for (let index = 0; index < 121; index++) fs.writeFileSync(path.join(folder, `asset-${index}.png`), "unchanged");
    const initial = await call("search_files", { query: "asset", path: folder }); expect(initial.isError).not.toBe(true);
    const first = JSON.parse(initial.content[0].text); expect(first.files).toHaveLength(100); expect(first.nextCursor).toBeTruthy();
    expect((await call("search_files", { query: "other", cursor: first.nextCursor })).isError).toBe(true);
    expect((await call("search_files", { query: "asset", cursor: first.nextCursor, limit: 9999 })).isError).toBe(true);
    const second = JSON.parse((await call("search_files", { query: "asset", cursor: first.nextCursor })).content[0].text);
    expect(second).toMatchObject({ path: folder, totalScannedEntries: 121, nextCursor: null, truncated: false });
    expect(new Set([...first.files, ...second.files].map(file => file.path)).size).toBe(121);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect((await call("search_files", { query: "asset", path: folder })).isError).toBe(true);
  });
  it("continues actual MCP content search within one script and binds scope, query and cloud permission", async () => {
    const folder = path.join(project, "参考"); fs.mkdirSync(folder);
    const file = path.join(folder, "script.txt"); fs.writeFileSync(file, Array.from({ length: 230 }, (_, index) => `目标镜头 ${index + 1}`).join("\r\n"));
    fs.writeFileSync(path.join(project, "excluded.txt"), "目标镜头");
    const initial = await call("search_content", { query: "目标", path: folder }); expect(initial.isError).not.toBe(true);
    const first = JSON.parse(initial.content[0].text); expect(first.matches).toHaveLength(100); expect(first.nextCursor).toBeTruthy();
    expect((await call("search_content", { query: "其他", cursor: first.nextCursor })).isError).toBe(true);
    expect((await call("search_content", { query: "目标", path: project, cursor: first.nextCursor })).isError).toBe(true);
    expect((await call("search_content", { query: "目标", cursor: first.nextCursor, limit: 9999 })).isError).toBe(true);
    const second = JSON.parse((await call("search_content", { query: "目标", cursor: first.nextCursor })).content[0].text);
    expect(JSON.parse((await call("search_content", { query: "目标", cursor: first.nextCursor })).content[0].text)).toEqual(second);
    const third = JSON.parse((await call("search_content", { query: "目标", cursor: second.nextCursor })).content[0].text);
    expect(third).toMatchObject({ path: folder, totalScannedEntries: 1, totalScannedFiles: 1, nextCursor: null, truncated: false });
    expect([first, second, third].flatMap(page => page.matches.map(match => [match.path, match.line]))).toEqual(Array.from({ length: 230 }, (_, index) => [file, index + 1]));
    const local = await workspace.searchContentPage(id, { query: "目标", path: folder });
    expect((await call("search_content", { query: "目标", cursor: local.nextCursor })).isError).toBe(true);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect((await call("search_content", { query: "目标", path: folder })).isError).toBe(true);
    expect((await workspace.searchContentPage(id, { query: "目标", path: folder })).matches).toHaveLength(100);
  });
  it("requires complete same-turn reads plus native approval, and supports backed-up edits and restores", async () => {
    const file = path.join(project, "script.txt"); fs.writeFileSync(file, "原镜头".repeat(10_001));
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const approve = vi.fn(async () => true); workspace.setTextConfirmation(approve);
    const first = JSON.parse((await call("read_file", { path: file })).content[0].text);
    expect(first.readyForEdit).toBe(false);
    expect((await call("edit_text", { path: file, text: "不能丢失后半段", expectedVersion: first.version })).isError).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    const tail = JSON.parse((await call("read_file", { path: file, offset: first.nextOffset })).content[0].text);
    expect(tail.readyForEdit).toBe(true);
    expect((await call("edit_text", { path: file, text: "拒绝伪造批准", expectedVersion: tail.version, confirm: true })).isError).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    const edited = JSON.parse((await call("edit_text", { path: file, text: "已修改的完整内容", expectedVersion: tail.version })).content[0].text);
    expect(edited.changed).toBe(true); expect(approve).toHaveBeenCalledOnce();
    expect(fs.readFileSync(file, "utf8")).toBe("已修改的完整内容");
    const backups = JSON.parse((await call("list_text_backups", { path: file })).content[0].text); expect(backups[0].id).toBe(edited.backupId);
    const latest = JSON.parse((await call("read_file", { path: file })).content[0].text);
    expect((await call("restore_text_backup", { backupId: edited.backupId, expectedVersion: latest.version })).isError).not.toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe("原镜头".repeat(10_001));
  });
  it("does not allow one turn's read coverage to authorize another turn's file replacement", async () => {
    const file = path.join(project, "script.txt"); fs.writeFileSync(file, "未变的原内容");
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const approve = vi.fn(async () => true); workspace.setTextConfirmation(approve);
    const initial = JSON.parse((await call("read_file", { path: file })).content[0].text); expect(initial.readyForEdit).toBe(true);
    active = { conversationId: id, turnToken: "next-turn" };
    const denied = await call("edit_text", { path: file, text: "不能写入", expectedVersion: initial.version });
    expect(denied.isError).toBe(true); expect(approve).not.toHaveBeenCalled();
  });
  it("rechecks tool ownership after a delayed approval, before mutating the actual file", async () => {
    const file = path.join(project, "script.txt"); fs.writeFileSync(file, "原内容");
    workspace.grant(id, { root: project, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const initial = JSON.parse((await call("read_file", { path: file })).content[0].text);
    let approve!: (value: boolean) => void;
    workspace.setTextConfirmation(() => new Promise(resolve => { approve = resolve; }));
    const pending = call("edit_text", { path: file, text: "不应写入", expectedVersion: initial.version });
    await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    active = { conversationId: id, turnToken: "replacement-turn" }; approve(true);
    const result = await pending; expect(result.isError).toBe(true); expect(result.content[0].text).toContain("原 AI 对话已结束");
    expect(fs.readFileSync(file, "utf8")).toBe("原内容"); expect(workspace.textBackups(id, file)).toEqual([]);
  });
  it("returns pixels as an MCP image block, not base64 hidden inside text", async () => {
    const file = path.join(project, "reference.png"); fs.writeFileSync(file, "fixture");
    const result = await call("view_image", { path: file });
    expect(result.content).toEqual([{ type: "text", text: JSON.stringify({ path: file, mimeType: "image/jpeg", width: 2, height: 3, originalWidth: 2, originalHeight: 3, warnings: [] }) }, { type: "image", data: fakeImage.data, mimeType: "image/jpeg" }]);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    const denied = await call("view_image", { path: file }); expect(denied.isError).toBe(true); expect(JSON.stringify(denied)).not.toContain(fakeImage.data);
    expect(media.image).toHaveBeenCalledTimes(1);
  });
  it("does not return an async image to a replaced or interrupted turn", async () => {
    const file = path.join(project, "reference.png"); fs.writeFileSync(file, "fixture");
    let release!: (value: typeof fakeImage) => void;
    vi.mocked(media.image).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const pending = call("view_image", { path: file });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    active = { conversationId: id, turnToken: "different-turn" }; release(fakeImage);
    const result = await pending; expect(result.isError).toBe(true); expect(JSON.stringify(result)).not.toContain(fakeImage.data);
    expect(result.content[0].text).toContain("原 AI 对话已结束");
  });
  it("returns ordered storyboard timestamps beside real image blocks, never base64 inside text", async () => {
    const file = path.join(project, "video.mp4"); fs.writeFileSync(file, "fixture");
    media.storyboard = vi.fn().mockResolvedValue({ durationSeconds: 8, startSeconds: 0, endSeconds: 8, sampling: "uniform-midpoints", frames: [{ ...fakeImage, seconds: 2 }, { ...fakeImage, seconds: 6 }], warnings: ["不是人物审核"] });
    const result = await call("view_video_storyboard", { path: file, count: 2 });
    expect(result.isError).not.toBe(true); expect(result.content.map((item: any) => item.type)).toEqual(["text", "text", "image", "text", "image"]);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ path: file, frameCount: 2, sampling: "uniform-midpoints" });
    expect(JSON.parse(result.content[1].text)).toMatchObject({ frame: 1, seconds: 2 }); expect(JSON.parse(result.content[3].text)).toMatchObject({ frame: 2, seconds: 6 });
    expect(result.content.filter((item: any) => item.type === "text").every((item: any) => !item.text.includes(fakeImage.data))).toBe(true);
    expect(media.storyboard).toHaveBeenCalledOnce();
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect((await call("view_video_storyboard", { path: file })).isError).toBe(true); expect(media.storyboard).toHaveBeenCalledOnce();
  });
  it("returns exact endpoint provenance and real image blocks only with cloud permission", async () => {
    const file = path.join(project, "video.mp4"); fs.writeFileSync(file, "fixture");
    media.endpoint = vi.fn().mockResolvedValue({ ...fakeImage, endpoint: "last", extraction: "decode-to-eof" });
    expect((await call("view_video_endpoint", { path: file, endpoint: "last", seconds: 3.5 })).isError).toBe(true);
    expect((await call("view_video_endpoint", { path: file, endpoint: "near-last" })).isError).toBe(true);
    expect(media.endpoint).not.toHaveBeenCalled();
    const result = await call("view_video_endpoint", { path: file, endpoint: "last" });
    expect(result.isError).not.toBe(true); expect(result.content.map((item: any) => item.type)).toEqual(["text", "image"]);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ path: file, endpoint: "last", extraction: "decode-to-eof" });
    expect(result.content[0].text).not.toContain(fakeImage.data); expect(result.content[1].data).toBe(fakeImage.data);
    workspace.grant(id, { root: project, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect((await call("view_video_endpoint", { path: file, endpoint: "last" })).isError).toBe(true);
    expect(media.endpoint).toHaveBeenCalledOnce();
  });
  it("does not send a late final frame to a replaced model turn", async () => {
    const file = path.join(project, "video.mp4"); fs.writeFileSync(file, "fixture"); let release!: (value: unknown) => void;
    media.endpoint = vi.fn(() => new Promise(resolve => { release = resolve; })) as any;
    const pending = call("view_video_endpoint", { path: file, endpoint: "last" });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    active = { conversationId: id, turnToken: "replacement-turn" };
    release({ ...fakeImage, endpoint: "last", extraction: "decode-to-eof" });
    const result = await pending; expect(result.isError).toBe(true); expect(JSON.stringify(result)).not.toContain(fakeImage.data);
  });
  it("rejects extra storyboard fields and suppresses late images from a replaced turn", async () => {
    const file = path.join(project, "video.mp4"); fs.writeFileSync(file, "fixture");
    let release!: (value: unknown) => void;
    media.storyboard = vi.fn(() => new Promise(resolve => { release = resolve; })) as any;
    expect((await call("view_video_storyboard", { path: file, cloudAnalysis: true })).isError).toBe(true); expect(media.storyboard).not.toHaveBeenCalled();
    const pending = call("view_video_storyboard", { path: file, count: 2 }); await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    active = { conversationId: id, turnToken: "new-turn" }; release({ durationSeconds: 1, startSeconds: 0, endSeconds: 1, sampling: "uniform-midpoints", frames: [{ ...fakeImage, seconds: 0.25 }, { ...fakeImage, seconds: 0.75 }], warnings: [] });
    const late = await pending; expect(late.isError).toBe(true); expect(JSON.stringify(late)).not.toContain(fakeImage.data);
  });
});
