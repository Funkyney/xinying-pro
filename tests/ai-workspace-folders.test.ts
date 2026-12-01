import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import type { AiFileOperationInput, AiWorkspaceGrant } from "../src/shared/ai-contracts";

describe("complete permissioned folder organization", () => {
  let root: string, project: string, folder: string, file: string, recycle: string, id: string;
  let db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService;
  let confirm: ReturnType<typeof vi.fn>, trash: ReturnType<typeof vi.fn>;
  const grant = (mode: AiWorkspaceGrant["mode"] = "workspace-write", cloudAnalysis = true) => workspace.grant(id, { root: project, mode, cloudAnalysis, platformUpload: false });
  const request = async (action: "copy" | "move" | "rename" | "trash" = "copy", extra: Record<string, unknown> = {}): Promise<AiFileOperationInput> => ({
    requestId: randomUUID(), action, path: folder, ...(action === "trash" ? {} : { destination: path.join(project, "整理后的素材") }),
    expectedVersion: (await workspace.folderInfo(id, folder)).version, directory: true, ...extra,
  } as AiFileOperationInput);
  const organize = (input: AiFileOperationInput, signal?: AbortSignal, current?: () => void) => workspace.organizeFile(id, input, false, signal, current);
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-folder-organize-")); project = path.join(root, "project"); fs.mkdirSync(project);
    folder = path.join(project, "镜头素材"); fs.mkdirSync(folder); fs.mkdirSync(path.join(folder, "空文件夹")); fs.mkdirSync(path.join(folder, "片段"));
    file = path.join(folder, "片段", "参考图.bin"); fs.writeFileSync(file, Buffer.from([0, 255, 12, 4])); fs.writeFileSync(path.join(folder, "脚本.txt"), "\ufeff导演稿\r\n参考图1");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db); grant();
    confirm = vi.fn(async () => true); recycle = path.join(root, "fixture-recycle"); fs.mkdirSync(recycle);
    // Isolated fixture only. Production has exclusively shell.trashItem.
    trash = vi.fn(async (candidate: string) => { fs.renameSync(candidate, path.join(recycle, path.basename(candidate))); });
    workspace.setFileOperations({ confirm, trash });
  });
  afterEach(async () => {
    await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-folder-organize-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  it("returns a full content-bound version with empty directories, not just the root stat", async () => {
    const before = await workspace.folderInfo(id, folder), metadata = workspace.fileInfo(id, folder);
    expect(before).toMatchObject({ directory: true, versionScope: "tree", fileCount: 2, directoryCount: 2, size: fs.statSync(file).size + fs.statSync(path.join(folder, "脚本.txt")).size });
    fs.writeFileSync(file, Buffer.from([0, 255, 12, 7]));
    expect(workspace.fileInfo(id, folder).version).toBe(metadata.version);
    expect((await workspace.folderInfo(id, folder)).version).not.toBe(before.version);
  });
  it("streams a 54MB folder without cloud/upload permission and preserves exact bytes and empty folders", async () => {
    fs.writeFileSync(file, Buffer.alloc(54 * 1024 * 1024, 71)); grant("workspace-write", false);
    const input = await request(), target = (input as { destination: string }).destination;
    const before = fs.readFileSync(path.join(folder, "脚本.txt")); const result = await organize(input);
    expect(result.status).toBe("completed"); expect(result.directory).toBe(true);
    expect(fs.readFileSync(path.join(target, "片段", "参考图.bin")).equals(fs.readFileSync(file))).toBe(true);
    expect(fs.readFileSync(path.join(target, "脚本.txt"))).toEqual(before); expect(fs.readdirSync(path.join(target, "空文件夹"))).toEqual([]);
    expect(trash).not.toHaveBeenCalled(); expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0]).toMatchObject({ directory: true, fileCount: 2, directoryCount: 2 });
    expect(JSON.stringify(workspace.fileOperations(id)).length).toBeLessThan(3000);
  });
  it.each(["move", "rename"] as const)("%s copies and verifies the whole folder, then recycles its source with a durable no-replay receipt", async action => {
    const input = await request(action), target = (input as { destination: string }).destination;
    const result = await organize(input); expect(result.status).toBe("completed"); expect(trash).toHaveBeenCalledExactlyOnceWith(folder);
    expect(fs.existsSync(folder)).toBe(false); expect(fs.readFileSync(path.join(target, "片段", "参考图.bin"))).toEqual(Buffer.from([0, 255, 12, 4]));
    expect(fs.readFileSync(path.join(recycle, "镜头素材", "片段", "参考图.bin"))).toEqual(Buffer.from([0, 255, 12, 4]));
    expect(await organize(input)).toEqual(result); expect(confirm).toHaveBeenCalledOnce(); expect(trash).toHaveBeenCalledOnce();
    await expect(organize({ ...input, action: action === "move" ? "rename" : "move" })).rejects.toThrow("不同请求");
  });
  it("cancels a whole folder operation before writing any destination", async () => {
    confirm.mockResolvedValue(false); const input = await request("move");
    expect((await organize(input)).status).toBe("cancelled"); expect(fs.existsSync((input as { destination: string }).destination)).toBe(false);
    expect(fs.existsSync(file)).toBe(true); expect(trash).not.toHaveBeenCalled();
  });
  it("refuses insufficient destination disk space before creating a partial target or recycling", async () => {
    const input = await request("move");
    vi.spyOn(fs.promises, "statfs").mockResolvedValue({ bavail: 0n, bsize: 4096n } as any);
    const result = await organize(input); expect(result.status).toBe("failed"); expect(result.message).toContain("空间不足");
    expect(fs.existsSync((input as { destination: string }).destination)).toBe(false); expect(fs.existsSync(file)).toBe(true); expect(trash).not.toHaveBeenCalled();
  });
  it("supports an entirely empty folder, including a zero-byte file", async () => {
    const empty = path.join(project, "empty-only"); fs.mkdirSync(empty); fs.writeFileSync(path.join(empty, "zero.bin"), Buffer.alloc(0));
    const input = await request("copy", { path: empty, expectedVersion: (await workspace.folderInfo(id, empty)).version });
    expect((await organize(input)).status).toBe("completed"); expect(fs.statSync(path.join((input as { destination: string }).destination, "zero.bin")).size).toBe(0);
  });
  it("requires explicit directory mode and a folder_info version, not ordinary directory metadata", async () => {
    const input = await request();
    await expect(organize({ ...input, expectedVersion: workspace.fileInfo(id, folder).version })).rejects.toThrow("整树版本");
    const without = { ...input }; delete (without as { directory?: true }).directory;
    await expect(organize(without)).rejects.toThrow("普通文件"); expect(confirm).not.toHaveBeenCalled();
  });
  it.each([".env", ".git", "ai-chat-attachments"])("fails the whole scan rather than skipping sensitive child %s", async name => {
    if (name === ".env") fs.writeFileSync(path.join(folder, name), "fixture-private"); else fs.mkdirSync(path.join(folder, name));
    await expect(workspace.folderInfo(id, folder)).rejects.toThrow("凭据"); expect(confirm).not.toHaveBeenCalled();
  });
  it("refuses a directory junction, including an alias root even with full access", async () => {
    grant("full-access"); const alias = path.join(folder, "alias"); fs.symlinkSync(recycle, alias, "junction");
    await expect(workspace.folderInfo(id, folder)).rejects.toThrow("链接");
    await expect(workspace.folderInfo(id, alias)).rejects.toThrow("链接"); expect(confirm).not.toHaveBeenCalled();
  });
  it.each(["workspace", "parent", "user", "disk", "database"] as const)("rejects broad or private %s roots before scanning children", async kind => {
    grant("full-access");
    const candidate = kind === "workspace" ? project : kind === "parent" || kind === "database" ? root : kind === "user" ? os.homedir() : path.parse(root).root;
    const read = vi.spyOn(fs.promises, "opendir"); await expect(workspace.folderInfo(id, candidate)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
  });
  it.each(["cloud", "write", "outside"] as const)("enforces %s authorization without partial scanning or a dialog", async kind => {
    const input = await request();
    if (kind === "cloud") { grant("workspace-write", false); await expect(workspace.folderInfo(id, folder, true)).rejects.toThrow("云端"); }
    else if (kind === "write") { grant("read-only"); await expect(organize(input)).rejects.toThrow("只读"); }
    else { (input as { destination: string }).destination = path.join(root, "outside"); await expect(organize(input)).rejects.toThrow("超出授权"); }
    expect(confirm).not.toHaveBeenCalled(); expect(trash).not.toHaveBeenCalled();
  });
  it("refuses an unreadable child instead of copying a silently incomplete folder", async () => {
    const stat = fs.lstatSync.bind(fs);
    vi.spyOn(fs, "lstatSync").mockImplementation(((candidate: fs.PathLike, options?: any) => { if (String(candidate) === file) throw Object.assign(new Error("fixture-unreadable"), { code: "EACCES" }); return stat(candidate, options); }) as typeof fs.lstatSync);
    await expect(workspace.folderInfo(id, folder)).rejects.toThrow("fixture-unreadable"); expect(confirm).not.toHaveBeenCalled();
  });
  it("refuses excessive depth and oversized trees without truncating the manifest", async () => {
    let nested = path.join(folder, "深目录"); fs.mkdirSync(nested);
    for (let index = 0; index < 65; index++) { nested = path.join(nested, "d"); fs.mkdirSync(nested); }
    await expect(workspace.folderInfo(id, folder)).rejects.toThrow("64层");
    const small = path.join(project, "large-fixture"); fs.mkdirSync(small); const big = path.join(small, "large.bin"); fs.writeFileSync(big, "fixture");
    const stat = fs.lstatSync.bind(fs);
    vi.spyOn(fs, "lstatSync").mockImplementation(((candidate: fs.PathLike, options?: any) => { const value = stat(candidate, options); if (String(candidate) === big) value.size = 65 * 1024 ** 3; return value; }) as typeof fs.lstatSync);
    await expect(workspace.folderInfo(id, small)).rejects.toThrow("64GB"); expect(confirm).not.toHaveBeenCalled();
  });
  it("rejects a destination inside the source, an existing empty target, and cross-parent rename", async () => {
    const input = await request();
    await expect(organize({ ...input, destination: path.join(folder, "child") } as AiFileOperationInput)).rejects.toThrow("自身");
    const target = (input as { destination: string }).destination; fs.mkdirSync(target);
    await expect(organize(input)).rejects.toThrow("目标已存在");
    await expect(organize(await request("rename", { destination: path.join(target, "renamed") }))).rejects.toThrow("跨目录");
    expect(confirm).not.toHaveBeenCalled(); expect(trash).not.toHaveBeenCalled();
  });
  it.each(["changed-file", "new-child", "revoke", "turn", "handler"] as const)("revalidates the entire plan after native confirmation: %s", async kind => {
    const input = await request("move"); let current = true;
    confirm.mockImplementation(async () => {
      if (kind === "changed-file") fs.writeFileSync(file, "changed");
      if (kind === "new-child") fs.writeFileSync(path.join(folder, "new.txt"), "added");
      if (kind === "revoke") workspace.revoke(id);
      if (kind === "turn") current = false;
      if (kind === "handler") workspace.setFileOperations({ confirm: async () => true, trash });
      return true;
    });
    const result = await organize(input, undefined, () => { if (!current) throw new Error("turn ended"); });
    expect(["failed", "cancelled"]).toContain(result.status); expect(fs.existsSync((input as { destination: string }).destination)).toBe(false);
    expect(fs.existsSync(folder)).toBe(true); expect(trash).not.toHaveBeenCalled();
  });
  it("never overwrites a target created at the exclusive mkdir step", async () => {
    const input = await request("move"), target = (input as { destination: string }).destination;
    const mkdir = fs.mkdirSync.bind(fs);
    vi.spyOn(fs, "mkdirSync").mockImplementation(((candidate: fs.PathLike, options?: any) => {
      if (String(candidate) === target) { mkdir(target); fs.writeFileSync(path.join(target, "other.txt"), "concurrent"); }
      return mkdir(candidate, options);
    }) as typeof fs.mkdirSync);
    expect((await organize(input)).status).toBe("failed"); expect(fs.readFileSync(path.join(target, "other.txt"), "utf8")).toBe("concurrent"); expect(trash).not.toHaveBeenCalled();
  });
  it.each(["stop", "revoke", "change"] as const)("preserves the whole source and partial destination after mid-stream %s", async kind => {
    fs.writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 71)); const input = await request("move"); const controller = new AbortController();
    const open = fs.promises.open.bind(fs.promises);
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === file) {
        const read = handle.createReadStream.bind(handle);
        vi.spyOn(handle, "createReadStream").mockImplementation(options => { const stream = read(options); stream.once("data", () => {
          if (kind === "stop") controller.abort(); else if (kind === "revoke") workspace.revoke(id); else fs.appendFileSync(file, "changed");
        }); return stream; });
      }
      return handle;
    });
    const result = await organize(input, controller.signal);
    expect(result.status).toBe("partial"); expect(fs.existsSync(file)).toBe(true); expect(fs.existsSync((input as { destination: string }).destination)).toBe(true);
    expect(trash).not.toHaveBeenCalled();
  });
  it("does not recycle the source if the verified target changes during the final source scan", async () => {
    const input = await request("move"), target = (input as { destination: string }).destination;
    const targetFile = path.join(target, "片段", "参考图.bin"), open = fs.promises.open.bind(fs.promises); let targetRead = false;
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      if (String(candidate) === targetFile && flags !== "wx") targetRead = true;
      if (String(candidate) === file && targetRead) fs.appendFileSync(targetFile, "target changed");
      return open(candidate, flags, mode);
    });
    expect((await organize(input)).status).toBe("partial"); expect(fs.existsSync(file)).toBe(true); expect(trash).not.toHaveBeenCalled();
  });
  it("does not stream content or recycle after a destination root is replaced by a junction during open", async () => {
    const input = await request("move"), target = (input as { destination: string }).destination;
    const saved = path.join(project, "app-created-partial"), external = path.join(project, "external"); fs.mkdirSync(external);
    const open = fs.promises.open.bind(fs.promises); let replaced = false;
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      if (String(candidate).startsWith(`${target}${path.sep}`) && flags === "wx" && !replaced) {
        replaced = true; fs.renameSync(target, saved); fs.symlinkSync(external, target, "junction");
      }
      return open(candidate, flags, mode);
    });
    const result = await organize(input); expect(result.status).toBe("partial");
    // Portable path APIs are not an OS sandbox: wx may create an empty entry
    // across a deliberately concurrent OS rename. Never stream bytes, recycle
    // the source or clean any user-populated path after detecting it.
    expect(fs.existsSync(file)).toBe(true); expect(trash).not.toHaveBeenCalled(); expect(fs.existsSync(saved)).toBe(true);
    for (const name of fs.readdirSync(external)) expect(fs.statSync(path.join(external, name)).size).toBe(0);
  });
  it("returns an in-flight receipt without a second dialog and ignores late approval after stop/drain", async () => {
    let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const input = await request("trash"), pending = organize(input); await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    expect((await organize(input)).status).toBe("awaiting-confirmation");
    await workspace.drainPending(); expect((await pending).status).toBe("cancelled"); approve(true); await Promise.resolve();
    expect(trash).not.toHaveBeenCalled(); expect(confirm).toHaveBeenCalledOnce();
  });
  it("limits concurrent complete scans and excludes a second organizer while the first is still validating", async () => {
    const input = await request(), open = fs.promises.open.bind(fs.promises); const releases: Array<() => void> = []; let hold = true;
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === file && hold) await new Promise<void>(resolve => { releases.push(resolve); });
      return handle;
    });
    const operation = organize(input); await vi.waitFor(() => expect(releases).toHaveLength(1));
    await expect(organize({ ...input, requestId: randomUUID() })).rejects.toThrow("已有文件整理");
    await expect(organize(input)).rejects.toThrow("编号正在验证");
    const other = store.create().conversation.id; workspace.grant(other, { root: project, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.organizeFile(other, input)).rejects.toThrow("不同请求");
    const second = workspace.folderInfo(id, folder); await vi.waitFor(() => expect(releases).toHaveLength(2));
    await expect(workspace.folderInfo(id, folder)).rejects.toThrow("已有两项");
    hold = false; releases.forEach(resolve => resolve()); await expect(second).resolves.toMatchObject({ versionScope: "tree" });
    expect((await operation).status).toBe("completed"); expect(confirm).toHaveBeenCalledOnce();
    await expect(workspace.folderInfo(id, folder)).resolves.toMatchObject({ fileCount: 2 });
  });
  it("locks overlapping file/folder paths across conversations until the original native operation really settles", async () => {
    const input = await request("move"); let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const pending = organize(input); await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    const other = store.create().conversation.id; workspace.grant(other, { root: project, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const fileInput: AiFileOperationInput = { requestId: randomUUID(), action: "rename", path: file, destination: path.join(folder, "片段", "other.bin"), expectedVersion: workspace.fileInfo(other, file).version };
    await expect(workspace.organizeFile(other, fileInput)).rejects.toThrow("此路径");
    await expect(workspace.organizeFile(other, { ...input, requestId: randomUUID() })).rejects.toThrow("此路径");
    await expect(workspace.organizeFile(other, { requestId: randomUUID(), action: "mkdir", path: path.join(folder, "new-child") })).rejects.toThrow("此路径");
    expect(confirm).toHaveBeenCalledOnce(); approve(false); expect((await pending).status).toBe("cancelled");
    confirm.mockResolvedValue(true); expect((await workspace.organizeFile(other, fileInput)).status).toBe("completed");
  });
  it("does not start a parent-folder operation while a child file is awaiting native approval", async () => {
    const info = await request(); let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const pending = organize({ requestId: randomUUID(), action: "trash", path: file, expectedVersion: workspace.fileInfo(id, file).version });
    await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    const other = store.create().conversation.id; workspace.grant(other, { root: project, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.organizeFile(other, info)).rejects.toThrow("此路径");
    approve(false); expect((await pending).status).toBe("cancelled"); expect(confirm).toHaveBeenCalledOnce();
    await expect(workspace.folderInfo(other, folder)).resolves.toMatchObject({ fileCount: 2 });
  });
  it("drains an actual pending folder read instead of treating cancellation as closed file handles", async () => {
    const open = fs.promises.open.bind(fs.promises); let release!: () => void;
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === file) await new Promise<void>(resolve => { release = resolve; });
      return handle;
    });
    const pending = workspace.folderInfo(id, folder).then(() => "unexpected success", () => "cancelled");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    let drained = false; const drain = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(); await drain; expect(await pending).toBe("cancelled"); expect(confirm).not.toHaveBeenCalled();
  });
  it("waits for dispatched folder recycle during stop/drain and records its actual completion", async () => {
    let release!: () => void;
    trash.mockImplementation(() => new Promise<void>(resolve => { release = () => { fs.renameSync(folder, path.join(recycle, "镜头素材")); resolve(); }; }));
    const input = await request("move"), pending = organize(input); await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    let drained = false; const drain = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(); await drain; expect((await pending).status).toBe("completed"); expect(workspace.fileOperations(id, input.requestId)[0].status).toBe("completed");
  });
  it("keeps a completed copy and an unknown durable receipt if native recycling fails; never falls back to permanent deletion", async () => {
    trash.mockRejectedValue(new Error("fixture-native-unavailable")); const input = await request("move");
    const result = await organize(input); expect(result.status).toBe("unknown"); expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(path.join((input as { destination: string }).destination, "脚本.txt"))).toBe(true);
    expect(await organize(input)).toEqual(result); expect(trash).toHaveBeenCalledOnce();
  });
  it("recycles a complete folder only through the native provider, keeping recoverable originals", async () => {
    const input = await request("trash"); expect((await organize(input)).status).toBe("completed");
    expect(fs.existsSync(folder)).toBe(false); expect(fs.existsSync(path.join(recycle, "镜头素材", "空文件夹"))).toBe(true); expect(trash).toHaveBeenCalledExactlyOnceWith(folder);
  });
});
