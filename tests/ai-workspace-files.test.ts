import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { unavailableAiHardLink } from "../src/main/ai/file-snapshot-publish";
import type { AiFileOperationInput, AiWorkspaceGrant } from "../src/shared/ai-contracts";

describe("permissioned local file organization", () => {
  let root: string, project: string, file: string, id: string;
  let db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService;
  let confirm: ReturnType<typeof vi.fn>, trash: ReturnType<typeof vi.fn>;
  const grant = (mode: AiWorkspaceGrant["mode"] = "workspace-write", cloudAnalysis = true) => workspace.grant(id, { root: project, mode, cloudAnalysis, platformUpload: false });
  const input = (action: "copy" | "move" | "rename" | "trash" = "copy", extra: Record<string, unknown> = {}): AiFileOperationInput => ({ requestId: randomUUID(), action, path: file,
    ...(action === "trash" ? {} : { destination: path.join(project, "整理后的素材.bin") }), expectedVersion: workspace.fileInfo(id, file).version, ...extra } as AiFileOperationInput);
  const organize = (value = input(), cloud = true, signal?: AbortSignal, current?: () => void) => workspace.organizeFile(id, value, cloud, signal, current);
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-file-organize-")); project = path.join(root, "project"); fs.mkdirSync(project);
    file = path.join(project, "参考素材.bin"); fs.writeFileSync(file, Buffer.from([0, 255, 12, 4]));
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db); grant();
    confirm = vi.fn(async () => true);
    const recycle = path.join(root, "fixture-recycle"); fs.mkdirSync(recycle);
    // Fixture only. Production injects shell.trashItem; no user files or real recycle bin are touched.
    trash = vi.fn(async (candidate: string) => { fs.renameSync(candidate, path.join(recycle, path.basename(candidate))); });
    workspace.setFileOperations({ confirm, trash });
  });
  afterEach(async () => {
    await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-file-organize-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it("copies binary bytes without cloud/upload permission and keeps its own source unchanged", async () => {
    grant("workspace-write", false); const request = input();
    await expect(organize(request, false)).resolves.toMatchObject({ requestId: request.requestId, status: "completed" });
    expect(fs.readFileSync((request as { destination: string }).destination)).toEqual(fs.readFileSync(file));
    expect(confirm).toHaveBeenCalledOnce(); expect(confirm.mock.calls[0][0]).toMatchObject({ path: file, action: "copy", size: 4 });
    expect(workspace.fileOperations(id)).toHaveLength(1);
  });
  it.each(["move", "rename"] as const)("%s uses a no-overwrite same-volume link without copying file bytes", async action => {
    const request = input(action); const open = vi.spyOn(fs, "openSync");
    expect((await organize(request)).status).toBe("completed");
    expect(fs.existsSync(file)).toBe(false); expect(fs.readFileSync((request as { destination: string }).destination)).toEqual(Buffer.from([0, 255, 12, 4]));
    expect(open.mock.calls.some(call => String(call[0]).includes(".xinying-file-"))).toBe(false);
  });
  it("replays the same request id without another prompt/move and rejects reusing it for a different request or conversation", async () => {
    const request = input("move"); const result = await organize(request);
    expect(await organize(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
    await expect(organize({ ...request, action: "rename" })).rejects.toThrow("不同请求");
    const other = store.create().conversation.id; workspace.grant(other, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    await expect(workspace.organizeFile(other, request)).rejects.toThrow("不同请求"); expect(workspace.fileOperations(other)).toEqual([]);
  });
  it.each(["copy", "move", "rename"] as const)("%s refuses an existing destination and concurrent destination creation", async action => {
    const request = input(action); const target = (request as { destination: string }).destination;
    fs.writeFileSync(target, "existing"); await expect(organize(request)).rejects.toThrow("目标已存在"); expect(confirm).not.toHaveBeenCalled();
    fs.unlinkSync(target); confirm.mockImplementation(async () => { fs.writeFileSync(target, "created during confirmation"); return true; });
    expect((await organize(input(action))).status).toBe("failed"); expect(fs.readFileSync(target, "utf8")).toBe("created during confirmation"); expect(fs.existsSync(file)).toBe(true);
  });
  it("does not overwrite a destination appearing at the final publish step", async () => {
    const request = input(); const target = (request as { destination: string }).destination; const link = fs.linkSync.bind(fs);
    vi.spyOn(fs, "linkSync").mockImplementation((from, to) => { if (String(to) === target) fs.writeFileSync(target, "concurrent"); return link(from, to); });
    const result = await organize(request); expect(result.status).toBe("failed"); expect(fs.readFileSync(target, "utf8")).toBe("concurrent");
    expect(fs.existsSync(file)).toBe(true); expect(fs.readdirSync(project).some(name => name.startsWith(".xinying-file-"))).toBe(false);
  });
  it("retains both files and a partial receipt if a move cannot remove its source", async () => {
    const unlink = fs.unlinkSync.bind(fs); vi.spyOn(fs, "unlinkSync").mockImplementation(candidate => {
      if (String(candidate) === file) throw new Error("fixture source locked"); return unlink(candidate);
    });
    const request = input("move"); const result = await organize(request);
    expect(result.status).toBe("partial"); expect(fs.existsSync(file)).toBe(true); expect(fs.existsSync((request as { destination: string }).destination)).toBe(true);
    expect(await organize(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
  });
  it("streams a cross-volume move, verifies source identity and preserves bytes", async () => {
    const link = fs.linkSync.bind(fs); const large = Buffer.alloc(55 * 1024 * 1024, 93); fs.writeFileSync(file, large);
    vi.spyOn(fs, "linkSync").mockImplementation((from, to) => { if (String(from) === file) throw Object.assign(new Error("cross-volume"), { code: "EXDEV" }); return link(from, to); });
    const request = input("move"); expect((await organize(request)).status).toBe("completed"); expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync((request as { destination: string }).destination).equals(large)).toBe(true);
  });
  it.each(["copy", "move", "rename"] as const)("%s works on a filesystem with no hard-link support", async action => {
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("fixture volume has no hard links"), { code: "ENOTSUP" }); });
    const request = input(action), target = (request as { destination: string }).destination;
    const result = await organize(request, false);
    expect(result.status).toBe("completed"); expect(fs.readFileSync(target)).toEqual(Buffer.from([0, 255, 12, 4]));
    expect(fs.existsSync(file)).toBe(action === "copy"); expect(await organize(request, false)).toEqual(result);
    expect(confirm).toHaveBeenCalledOnce(); expect(trash).not.toHaveBeenCalled();
  });
  it("recognizes Windows exFAT EISDIR without treating ordinary filesystem failures as a fallback", () => {
    expect(unavailableAiHardLink(Object.assign(new Error("exFAT link"), { code: "EISDIR" }))).toBe(process.platform === "win32");
    for (const code of ["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM"]) expect(unavailableAiHardLink({ code })).toBe(true);
    for (const code of ["EACCES", "EIO", "EINVAL", "EEXIST", "ENOENT"]) expect(unavailableAiHardLink({ code })).toBe(false);
  });
  it("does not start fallback publication after a hard link already exists and readback throws an unsupported code", async () => {
    const request = input(), target = (request as { destination: string }).destination;
    const link = fs.linkSync.bind(fs), lstat = fs.lstatSync.bind(fs); let linked = false, failedReadback = false;
    vi.spyOn(fs, "linkSync").mockImplementation((from, to) => { link(from, to); if (String(to) === target) linked = true; });
    vi.spyOn(fs, "lstatSync").mockImplementation(((candidate: fs.PathLike, options: any) => {
      if (linked && String(candidate) === target && !failedReadback) { failedReadback = true; throw Object.assign(new Error("post-link failure"), { code: "ENOTSUP" }); }
      return lstat(candidate, options);
    }) as typeof fs.lstatSync);
    const open = vi.spyOn(fs.promises, "open");
    const result = await organize(request, false);
    expect(result.status).toBe("partial"); expect(failedReadback).toBe(true);
    expect(open.mock.calls.some(call => String(call[0]) === target)).toBe(false);
    expect(fs.readFileSync(target)).toEqual(fs.readFileSync(file)); expect(await organize(request, false)).toEqual(result);
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("copies an empty file on a no-hardlink volume", async () => {
    fs.writeFileSync(file, Buffer.alloc(0));
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOSYS" }); });
    const request = input(); expect((await organize(request)).status).toBe("completed");
    expect(fs.statSync((request as { destination: string }).destination).size).toBe(0); expect(fs.statSync(file).size).toBe(0);
  });
  it("does not overwrite a competing file at the no-hardlink exclusive open", async () => {
    const request = input("move"), target = (request as { destination: string }).destination;
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); });
    const open = fs.promises.open.bind(fs.promises);
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      if (String(candidate) === target) fs.writeFileSync(target, "concurrent");
      return open(candidate, flags, mode);
    });
    const result = await organize(request); expect(result.status).toBe("failed");
    expect(fs.readFileSync(target, "utf8")).toBe("concurrent"); expect(fs.existsSync(file)).toBe(true);
    expect(await organize(request)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
  });
  it.each(["EACCES", "EIO", "EINVAL"])("does not reinterpret %s as missing hard-link support", async code => {
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("fixture link failure"), { code }); });
    const open = vi.spyOn(fs.promises, "open"), request = input("move");
    expect((await organize(request)).status).toBe("failed"); expect(fs.existsSync(file)).toBe(true);
    expect(open.mock.calls.some(call => String(call[0]) === (request as { destination: string }).destination)).toBe(false);
  });
  it("preserves the source when no-hardlink publication has insufficient space", async () => {
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); });
    vi.spyOn(fs.promises, "statfs").mockResolvedValue({ bavail: 0n, bsize: 4096n } as any);
    const request = input("move"), result = await organize(request);
    expect(result.status).toBe("failed"); expect(result.message).toContain("空间不足"); expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync((request as { destination: string }).destination)).toBe(false);
  });
  it.each(["stop", "revoke", "replace"] as const)("keeps source and a non-replayable partial receipt after target creation and %s", async kind => {
    fs.writeFileSync(file, Buffer.alloc(600_001, 71));
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); });
    const request = input("move"), target = (request as { destination: string }).destination, abort = new AbortController();
    const open = fs.promises.open.bind(fs.promises); let touched = false;
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === target && flags === "wx+") {
        const write = handle.write.bind(handle);
        vi.spyOn(handle, "write").mockImplementation((async (...args: any[]) => {
          const result = await (write as any)(...args);
          if (!touched) {
            touched = true;
            if (kind === "stop") abort.abort();
            else if (kind === "revoke") workspace.revoke(id);
            else { fs.renameSync(target, path.join(project, "retained-partial.bin")); fs.writeFileSync(target, "replacement"); }
          }
          return result;
        }) as typeof handle.write);
      }
      return handle;
    });
    const result = await organize(request, false, abort.signal); expect(result.status).toBe("partial");
    expect(touched).toBe(true); expect(fs.existsSync(file)).toBe(true); expect(fs.existsSync(target)).toBe(true);
    if (kind === "replace") expect(fs.readFileSync(target, "utf8")).toBe("replacement");
    if (kind === "revoke") grant("workspace-write", false);
    expect(await organize(request, false)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
  });
  it("detects bytes changed after the writer closes rather than trusting its own write buffer", async () => {
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); });
    const request = input("move"), target = (request as { destination: string }).destination, open = fs.promises.open.bind(fs.promises);
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === target && flags === "wx+") {
        const close = handle.close.bind(handle);
        vi.spyOn(handle, "close").mockImplementation(async () => { await close(); fs.writeFileSync(target, Buffer.from([1, 2, 3, 4])); });
      }
      return handle;
    });
    const result = await organize(request); expect(result.status).toBe("partial"); expect(result.message).toContain("回读校验失败");
    expect(fs.readFileSync(target)).toEqual(Buffer.from([1, 2, 3, 4])); expect(fs.readFileSync(file)).toEqual(Buffer.from([0, 255, 12, 4]));
  });
  it("reopens and hashes after close-time metadata rounding on a no-hardlink volume", async () => {
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); });
    const request = input(), target = (request as { destination: string }).destination, open = fs.promises.open.bind(fs.promises); let rounded = false;
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === target && flags === "wx+") {
        const close = handle.close.bind(handle);
        vi.spyOn(handle, "close").mockImplementation(async () => { await close(); const stat = fs.statSync(target); fs.utimesSync(target, stat.atime, new Date(Math.floor(stat.mtimeMs / 2000) * 2000)); rounded = true; });
      }
      return handle;
    });
    expect((await organize(request)).status).toBe("completed"); expect(rounded).toBe(true); expect(fs.readFileSync(target)).toEqual(fs.readFileSync(file));
  });
  it("checks the turn again before removing the source after an asynchronous publication", async () => {
    vi.spyOn(fs, "linkSync").mockImplementation(() => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); });
    const request = input("move"), unlink = fs.unlinkSync.bind(fs); let active = true;
    vi.spyOn(fs, "unlinkSync").mockImplementation(candidate => { const result = unlink(candidate); if (path.basename(String(candidate)).startsWith(".xinying-file-")) active = false; return result; });
    const result = await organize(request, false, undefined, () => { if (!active) throw Error("turn ended"); });
    expect(result.status).toBe("partial"); expect(fs.existsSync(file)).toBe(true);
  });
  it.each(["replace", "corrupt"] as const)("does not move the source after another writer can %s the completed private snapshot", async kind => {
    const request = input("move"), open = fs.promises.open.bind(fs.promises), link = fs.linkSync.bind(fs);
    let snapshot: string | undefined, changed = false;
    vi.spyOn(fs, "linkSync").mockImplementation((from, to) => {
      if (String(from) === file) throw Object.assign(new Error("cross-volume fixture"), { code: "EXDEV" });
      return link(from, to);
    });
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (path.basename(String(candidate)).startsWith(".xinying-file-") && flags === "wx") {
        snapshot = String(candidate); const close = handle.close.bind(handle);
        vi.spyOn(handle, "close").mockImplementation(async () => {
          await close();
          if (!changed) {
            changed = true;
            if (kind === "replace") fs.renameSync(snapshot!, path.join(project, "retained-original-snapshot.bin"));
            fs.writeFileSync(snapshot!, Buffer.from([1, 2, 3, 4]));
          }
        });
      }
      return handle;
    });
    const result = await organize(request, false);
    expect(changed).toBe(true); expect(result.status).not.toBe("completed");
    expect(fs.existsSync(file)).toBe(true); expect(fs.readFileSync(file)).toEqual(Buffer.from([0, 255, 12, 4]));
    if (kind === "replace") expect(fs.readFileSync(snapshot!)).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(await organize(request, false)).toEqual(result); expect(confirm).toHaveBeenCalledOnce();
  });
  it("does not remove a replaced source after cross-volume copying", async () => {
    const link = fs.linkSync.bind(fs); const request = input("move");
    vi.spyOn(fs, "linkSync").mockImplementation((from, to) => {
      if (String(from) === file) throw Object.assign(new Error("cross-volume"), { code: "EXDEV" });
      link(from, to); fs.unlinkSync(file); fs.writeFileSync(file, Buffer.from([1, 2, 3, 4]));
    });
    expect((await organize(request)).status).toBe("partial"); expect(fs.readFileSync(file)).toEqual(Buffer.from([1, 2, 3, 4]));
  });
  it.each(["stop", "change", "revoke"] as const)("does not publish a partially copied file after mid-stream %s", async kind => {
    fs.writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 71)); const request = input(); const controller = new AbortController();
    const open = fs.promises.open.bind(fs.promises);
    vi.spyOn(fs.promises, "open").mockImplementation(async (candidate, flags, mode) => {
      const handle = await open(candidate, flags, mode);
      if (String(candidate) === file) {
        const createReadStream = handle.createReadStream.bind(handle);
        vi.spyOn(handle, "createReadStream").mockImplementation(options => {
          const stream = createReadStream(options);
          stream.once("data", () => {
            if (kind === "stop") controller.abort();
            else if (kind === "change") fs.appendFileSync(file, "changed");
            else workspace.revoke(id);
          });
          return stream;
        });
      }
      return handle;
    });
    const result = await organize(request, true, controller.signal);
    expect(result.status).toBe(kind === "change" ? "failed" : "cancelled"); expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync((request as { destination: string }).destination)).toBe(false); expect(fs.readdirSync(project).some(name => name.startsWith(".xinying-file-"))).toBe(false);
  });
  it("returns the current receipt for an in-flight duplicate without opening another confirmation", async () => {
    let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const request = input("move"); const pending = organize(request); await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    expect((await organize(request)).status).toBe("awaiting-confirmation"); expect(confirm).toHaveBeenCalledOnce();
    approve(true); expect((await pending).status).toBe("completed");
  });
  it("hides old-scope receipts and refuses to copy the live private database even with full access", async () => {
    const request = input(); await organize(request); const other = path.join(root, "other"); fs.mkdirSync(other);
    workspace.grant(id, { root: other, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    expect(workspace.fileOperations(id)).toEqual([]); await expect(organize(request)).rejects.toThrow("超出授权");
    workspace.grant(id, { root, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    expect(() => workspace.fileInfo(id, db.db.name)).toThrow("私有数据库");
  });
  it.each(["copy", "move", "trash"] as const)("rechecks %s source version after the native confirmation", async action => {
    const request = input(action); confirm.mockImplementation(async () => { fs.writeFileSync(file, "new bytes"); return true; });
    expect((await organize(request)).status).toBe("failed"); expect(fs.readFileSync(file, "utf8")).toBe("new bytes"); expect(trash).not.toHaveBeenCalled();
  });
  it.each(["read-only", "local-only", "outside", "sensitive", "directory"] as const)("rejects %s access before any dialog", async kind => {
    const request = input();
    if (kind === "read-only") grant("read-only");
    if (kind === "local-only") grant("workspace-write", false);
    if (kind === "outside") (request as { destination: string }).destination = path.join(root, "outside.bin");
    if (kind === "sensitive") (request as { destination: string }).destination = path.join(project, ".env");
    if (kind === "directory") { request.path = project; (request as { expectedVersion: string }).expectedVersion = workspace.fileInfo(id, project).version; }
    await expect(organize(request)).rejects.toThrow(); expect(confirm).not.toHaveBeenCalled(); expect(fs.existsSync(file)).toBe(true);
  });
  it.each(["revoke", "downgrade", "turn", "handler"] as const)("does not mutate after %s changes while awaiting confirmation", async kind => {
    let valid = true; confirm.mockImplementation(async () => {
      if (kind === "revoke") workspace.revoke(id); if (kind === "downgrade") grant("read-only"); if (kind === "turn") valid = false;
      if (kind === "handler") workspace.setFileOperations({ confirm: async () => true, trash }); return true;
    });
    const result = await organize(input("trash"), true, undefined, () => { if (!valid) throw new Error("turn ended"); });
    expect(["cancelled", "failed"]).toContain(result.status); expect(trash).not.toHaveBeenCalled(); expect(fs.existsSync(file)).toBe(true);
  });
  it("stop/drain cancels a waiting native dialog and ignores a late approval", async () => {
    let approve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const pending = organize(input("trash")); await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    await workspace.drainPending(); expect((await pending).status).toBe("cancelled"); approve(true); await Promise.resolve();
    expect(trash).not.toHaveBeenCalled(); expect(fs.existsSync(file)).toBe(true);
  });
  it("uses only the injected native recycle implementation and does not retry its unknown outcome", async () => {
    trash.mockRejectedValue(new Error("native recycle unavailable")); const request = input("trash");
    const result = await organize(request); expect(result.status).toBe("unknown"); expect(fs.existsSync(file)).toBe(true);
    expect(await organize(request)).toEqual(result); expect(trash).toHaveBeenCalledOnce();
  });
  it("waits for a dispatched recycle operation during stop/drain, and records its actual completion", async () => {
    let release!: () => void; trash.mockImplementation(() => new Promise<void>(resolve => { release = () => { fs.unlinkSync(file); resolve(); }; }));
    const request = input("trash"); const pending = organize(request); await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    let drained = false; const drain = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    release(); await drain; expect((await pending).status).toBe("completed"); expect(workspace.fileOperations(id, request.requestId)[0].status).toBe("completed");
  });
  it("creates a single folder, rejects recursive creation and never renames across parents", async () => {
    const folder = path.join(project, "已选素材"); expect((await organize({ requestId: randomUUID(), action: "mkdir", path: folder })).status).toBe("completed");
    expect(fs.statSync(folder).isDirectory()).toBe(true);
    await expect(organize({ requestId: randomUUID(), action: "mkdir", path: path.join(project, "missing", "child") })).rejects.toThrow();
    await expect(organize(input("rename", { destination: path.join(folder, "new.bin") }))).rejects.toThrow("跨目录");
  });
  it("marks in-progress records unknown after a real service restart, without replaying", async () => {
    const request = input("move"); const result = await organize(request);
    db.db.prepare("UPDATE ai_file_operations SET record = ? WHERE request_id = ?").run(JSON.stringify({ ...result, status: "running" }), request.requestId);
    workspace = new AiWorkspaceService(store, db); workspace.setFileOperations({ confirm, trash });
    expect(workspace.fileOperations(id)[0].status).toBe("unknown"); expect((await organize(request)).status).toBe("unknown"); expect(confirm).toHaveBeenCalledOnce();
  });
  it("never follows a final file symlink, even in full-access mode", async () => {
    grant("full-access"); const alias = path.join(project, "alias.bin");
    try { fs.symlinkSync(file, alias, "file"); } catch { return; }
    expect(() => workspace.fileInfo(id, alias)).toThrow("符号链接");
  });
});
