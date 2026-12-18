import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiFullAccessController } from "../src/main/ai/full-access";
import { aiWorkspacePrompt, hasAiFullAccess } from "../src/shared/ai-access";

describe("composer full-access consent", () => {
  let root: string, base: string, external: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, id: string;
  let controller: AiFullAccessController, confirm: ReturnType<typeof vi.fn>, busy: boolean, owner: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-full-access-"));
    base = path.join(root, "default"); external = path.join(root, "外部磁盘物料", "JIN歌曲演唱");
    fs.mkdirSync(base); fs.mkdirSync(external, { recursive: true }); fs.writeFileSync(path.join(external, "歌词.txt"), "synthetic song words");
    db = new XinyingDatabase(":memory:"); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db);
    confirm = vi.fn(async () => true); owner = vi.fn(); busy = false;
    controller = new AiFullAccessController(store, workspace, () => busy, owner, confirm, base);
  });
  afterEach(async () => { controller.cancelPending(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    expect(path.basename(root)).toMatch(/^xinying-full-access-/); await fs.promises.rm(root, { recursive: true, force: true }); });
  it("starts off; one consent permits direct absolute paths outside the default root without scanning", async () => {
    expect(hasAiFullAccess(store.getConversation(id).workspace)).toBe(false);
    const page = vi.spyOn(workspace, "page"), read = vi.spyOn(workspace, "readContent");
    const grant = await controller.set(id, true);
    expect(grant).toEqual({ root: fs.realpathSync(base), mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: true });
    expect(page).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled(); expect(confirm).toHaveBeenCalledOnce();
    expect(workspace.read(id, path.join(external, "歌词.txt"), true).text).toBe("synthetic song words");
    expect(workspace.page(id, external, true).entries[0].name).toBe("歌词.txt");
    expect(await controller.set(id, true)).toEqual(grant); expect(confirm).toHaveBeenCalledOnce();
  });
  it("persists per conversation only; a new chat never inherits permission", async () => {
    await controller.set(id, true); const other = store.create().conversation.id;
    expect(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }).getConversation(id).workspace).toMatchObject({ automaticAnalysis: true });
    expect(hasAiFullAccess(store.getConversation(other).workspace)).toBe(false);
    expect(() => workspace.read(other, path.join(external, "歌词.txt"), true)).toThrow("先选择");
  });
  it("retains an existing relative-path base and explicit platform-upload consent", async () => {
    workspace.grant(id, { root: external, mode: "read-only", cloudAnalysis: false, platformUpload: true });
    expect(await controller.set(id, true)).toMatchObject({ root: fs.realpathSync(external), platformUpload: true });
    expect(workspace.read(id, "歌词.txt", true).text).toBe("synthetic song words");
  });
  it("cancellation leaves the previous grant intact and never creates a directory", async () => {
    confirm.mockResolvedValue(false); expect(await controller.set(id, true)).toBeNull();
    expect(store.getConversation(id).workspace).toBeNull(); expect(workspace.audit(id)).toEqual([]);
  });
  it("requires separate explicit reference-upload consent for an existing analysis-only full-access grant", async () => {
    const previous = workspace.grant(id, { root: base, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false });
    expect(hasAiFullAccess(previous)).toBe(true);
    confirm.mockResolvedValue(false);
    expect(await controller.set(id, true)).toEqual(previous);
    expect(confirm.mock.calls[0][1]).toBe("reference-upload");
    expect(store.getConversation(id).workspace?.platformUpload).toBe(false);
    confirm.mockResolvedValue(true);
    const next = await controller.set(id, true);
    expect(next).toMatchObject({ root: fs.realpathSync(base), mode: "full-access", automaticAnalysis: true, platformUpload: true });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await controller.set(id, true)).toEqual(next); expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("distinguishes a new full-access confirmation from the one-time reference-upload upgrade", async () => {
    await controller.set(id, true);
    expect(confirm.mock.calls[0][1]).toBe("full-access");
  });
  it("does not upgrade legacy full-access grants to audio consent automatically", async () => {
    const legacy = workspace.grant(id, { root: base, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    expect(hasAiFullAccess(legacy)).toBe(false); await controller.set(id, true); expect(confirm).toHaveBeenCalledOnce();
    expect(hasAiFullAccess({ ...legacy, automaticAnalysis: true, cloudAnalysis: false })).toBe(false);
    expect(hasAiFullAccess({ ...legacy, automaticAnalysis: true, mode: "read-only" })).toBe(false);
  });
  it("does not bypass credentials, symlink targets, private databases or OS failures", async () => {
    const secret = path.join(external, ".ssh"); fs.mkdirSync(secret); fs.writeFileSync(path.join(secret, "secret.txt"), "synthetic secret");
    fs.symlinkSync(secret, path.join(base, "ordinary"), "junction"); await controller.set(id, true);
    expect(() => workspace.read(id, path.join(base, "ordinary", "secret.txt"), true)).toThrow("敏感");
    expect(() => workspace.read(id, path.join(external, ".env"), true)).toThrow("凭据");
    expect(() => workspace.read(id, path.join(external, "missing.txt"), true)).toThrow();
  });
  it("revokes immediately during active work and cancels pending file operations", async () => {
    await controller.set(id, true); busy = true; const cancel = vi.spyOn(workspace, "cancelPending");
    expect(await controller.set(id, false)).toBeNull(); expect(cancel).toHaveBeenCalledWith(id);
    expect(() => workspace.read(id, path.join(external, "歌词.txt"), true)).toThrow("先选择");
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("rejects enabling while busy and late confirmations after permissions change", async () => {
    busy = true; await expect(controller.set(id, true)).rejects.toThrow("停止"); expect(confirm).not.toHaveBeenCalled(); busy = false;
    let resolve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; }));
    const pending = controller.set(id, true);
    await expect(controller.set(id, true)).rejects.toThrow("正在处理");
    workspace.grant(id, { root: base, mode: "read-only", cloudAnalysis: false, platformUpload: false }); resolve(true);
    await expect(pending).rejects.toThrow("权限已变化"); expect(hasAiFullAccess(store.getConversation(id).workspace)).toBe(false);
  });
  it.each(["revoke", "navigation", "busy", "owner"])("ignores a late native approval after %s", async action => {
    let resolve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; }));
    const pending = controller.set(id, true);
    if (action === "revoke") await controller.set(id, false);
    if (action === "navigation") controller.cancelPending();
    if (action === "busy") busy = true;
    if (action === "owner") owner.mockImplementation(() => { throw Error("window gone"); });
    resolve(true); await expect(pending).rejects.toThrow(); expect(store.getConversation(id).workspace).toBeNull();
  });
  it("does not accept a late reference-upload upgrade after a concurrent permission change", async () => {
    workspace.grant(id, { root: base, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false });
    let resolve!: (value: boolean) => void; confirm.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; }));
    const pending = controller.set(id, true);
    workspace.grant(id, { root: base, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    resolve(true); await expect(pending).rejects.toThrow("权限已变化");
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
  });
  it("revokes an analysis-only legacy grant immediately without opening the upgrade dialog", async () => {
    workspace.grant(id, { root: base, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false });
    busy = true;
    expect(await controller.set(id, false)).toBeNull(); expect(confirm).not.toHaveBeenCalled();
  });
  it("sends current permission instructions without asking for another folder grant", async () => {
    expect(aiWorkspacePrompt(null)).toContain("不要尝试读取");
    const prompt = aiWorkspacePrompt(await controller.set(id, true));
    expect(prompt).toContain("其他磁盘"); expect(prompt).toContain("无需再让用户选择目录"); expect(prompt).toContain("不需重复申请");
    expect(prompt).toContain("不能把转写冒充音乐旋律"); expect(prompt).toContain("付费生成不由此自动批准");
    await controller.set(id, false); expect(aiWorkspacePrompt(store.getConversation(id).workspace)).toContain("不要尝试读取");
  });
});
