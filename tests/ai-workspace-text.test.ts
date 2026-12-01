import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";

describe("versioned local text editing and content search", () => {
  let root: string; let project: string; let db: XinyingDatabase; let store: AiStore;
  let workspace: AiWorkspaceService; let id: string; let file: string;
  let confirm: ReturnType<typeof vi.fn>; let releaseConfirmation: () => void;
  const grant = (mode: "read-only" | "workspace-write" | "full-access" = "workspace-write", cloudAnalysis = true) => workspace.grant(id, { root: project, mode, cloudAnalysis, platformUpload: false });
  const read = () => workspace.read(id, file);
  const edit = (text = "修改后的镜头", expectedVersion = read().version!) => workspace.editText(id, { path: file, text, expectedVersion }, true);
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-text-test-")); project = path.join(root, "素材"); fs.mkdirSync(project);
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, db); grant(); file = path.join(project, "导演脚本.md"); fs.writeFileSync(file, "原始镜头\r\n第二行");
    confirm = vi.fn(async () => true); releaseConfirmation = workspace.setTextConfirmation(confirm);
  });
  afterEach(async () => {
    releaseConfirmation(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-text-test-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it("returns a path/stat/content-bound version without altering BOM or line endings", () => {
    fs.writeFileSync(file, "\uFEFF原文\r\n末行\r\n");
    const snapshot = read(); expect(snapshot.text).toBe("\uFEFF原文\r\n末行\r\n"); expect(snapshot.version).toMatch(/^[a-f0-9]{64}$/);
    expect(read().version).toBe(snapshot.version);
    const other = path.join(project, "同样内容.md"); fs.copyFileSync(file, other);
    expect(workspace.read(id, other).version).not.toBe(snapshot.version);
    fs.writeFileSync(file, "不同内容"); expect(read().version).not.toBe(snapshot.version);
  });
  it("requires writable and independently cloud-authorized access before asking for approval", async () => {
    const version = read().version!; grant("read-only"); await expect(edit("不应写入", version)).rejects.toThrow("只读");
    grant("workspace-write", false); await expect(edit("不应写入", version)).rejects.toThrow("云端");
    expect(confirm).not.toHaveBeenCalled(); expect(fs.readFileSync(file, "utf8")).toBe("原始镜头\r\n第二行");
    await workspace.editText(id, { path: file, text: "允许的本地修改", expectedVersion: version });
    expect(read().text).toBe("允许的本地修改");
  });
  it("fails closed without the app-owned native confirmation handler", async () => {
    releaseConfirmation(); await expect(edit()).rejects.toThrow("原生确认");
    expect(workspace.textBackups(id, file)).toEqual([]);
  });
  it("cancels without creating a backup or modifying the original", async () => {
    confirm.mockResolvedValue(false); await expect(edit()).rejects.toThrow("已取消");
    expect(read().text).toBe("原始镜头\r\n第二行"); expect(workspace.textBackups(id, file)).toEqual([]);
    expect(fs.existsSync(path.join(root, "ai-file-history"))).toBe(false);
    expect(workspace.audit(id).some(item => item.operation === "text-edit" && !item.allowed)).toBe(true);
  });
  it("saves an exact pre-edit backup and supports undoing a restore", async () => {
    const initial = read(); const next = "\uFEFF新提示词\r\n@图1；按原文保存。\r\n";
    const result = await edit(next); expect(result.changed).toBe(true); expect(read().text).toBe(next); expect(result.version).toBe(read().version);
    const backups = workspace.textBackups(id, file); expect(backups).toHaveLength(1);
    expect(backups[0]).toMatchObject({ id: result.backupId, path: file, size: Buffer.byteLength(initial.text) });
    expect(fs.readFileSync(path.join(root, "ai-file-history", `${result.backupId}.txt`), "utf8")).toBe(initial.text);
    const restored = await workspace.restoreTextBackup(id, result.backupId!, read().version!, true);
    expect(read().text).toBe(initial.text); expect(workspace.textBackups(id, file)).toHaveLength(2);
    await workspace.restoreTextBackup(id, restored.backupId!, read().version!, true); expect(read().text).toBe(next);
    expect(confirm.mock.calls[0][0]).toMatchObject({ path: file, kind: "edit", beforePreview: initial.text, afterPreview: next });
    expect(confirm.mock.calls[1][0].kind).toBe("restore");
    expect(workspace.audit(id).some(item => item.operation === "text-restore" && item.allowed)).toBe(true);
  });
  it("does not prompt or create a backup for unchanged content", async () => {
    const snapshot = read(); await expect(edit(snapshot.text, snapshot.version!)).resolves.toMatchObject({ changed: false, backupId: null, version: snapshot.version });
    expect(confirm).not.toHaveBeenCalled(); expect(workspace.textBackups(id, file)).toEqual([]);
  });
  it("does not replace the original if its pre-edit backup cannot be safely written", async () => {
    const open = fs.openSync.bind(fs);
    vi.spyOn(fs, "openSync").mockImplementation((candidate, flags, mode) => {
      if (String(candidate).startsWith(path.join(root, "ai-file-history") + path.sep)) throw new Error("fixture: 磁盘空间不足");
      return open(candidate, flags, mode);
    });
    await expect(edit()).rejects.toThrow("磁盘空间不足");
    expect(read().text).toBe("原始镜头\r\n第二行"); expect(workspace.textBackups(id, file)).toEqual([]);
    expect(fs.readdirSync(project).some(name => name.startsWith(".xinying-edit-"))).toBe(false);
  });
  it("does not accept a missing, guessed, stale or another file's version", async () => {
    const before = read().version!; fs.writeFileSync(file, "别的程序刚保存的内容");
    await expect(edit("不应覆盖", before)).rejects.toThrow("文件已变化");
    await expect(edit("不应覆盖", "missing")).rejects.toThrow("先重新读取");
    await expect(edit("不应覆盖", "0".repeat(64))).rejects.toThrow("文件已变化");
    expect(read().text).toBe("别的程序刚保存的内容"); expect(confirm).not.toHaveBeenCalled();
  });
  it("rechecks the file after the human dialog, preserving intervening external edits", async () => {
    confirm.mockImplementation(async () => { fs.writeFileSync(file, "确认框打开时的新内容"); return true; });
    await expect(edit()).rejects.toThrow("确认期间文件已变化");
    expect(read().text).toBe("确认框打开时的新内容"); expect(workspace.textBackups(id, file)).toEqual([]);
  });
  it.each(["revoke", "downgrade", "turn"] as const)("does not write if %s changes while the dialog is open", async kind => {
    const version = read().version!; let current = true;
    confirm.mockImplementation(async () => {
      if (kind === "revoke") workspace.revoke(id);
      else if (kind === "downgrade") grant("read-only");
      else current = false;
      return true;
    });
    await expect(workspace.editText(id, { path: file, text: "不能写入", expectedVersion: version }, true, undefined, () => {
      if (!current) throw new Error("原 AI 对话已结束");
    })).rejects.toThrow(/停止|变更|已结束/);
    expect(fs.readFileSync(file, "utf8")).toBe("原始镜头\r\n第二行");
  });
  it("stop/drain completes without waiting indefinitely for an ignored confirmation, and late approval cannot write", async () => {
    let approve!: (value: boolean) => void;
    confirm.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    const pending = edit(); const rejected = expect(pending).rejects.toThrow(/停止|变更/);
    await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    await workspace.drainPending(); await rejected;
    expect(confirm.mock.calls[0][1].aborted).toBe(true); approve(true); await Promise.resolve();
    expect(read().text).toBe("原始镜头\r\n第二行"); expect(workspace.textBackups(id, file)).toEqual([]);
  });
  it("serializes a conversation's approval requests and rejects a double submission", async () => {
    let approve!: (value: boolean) => void;
    confirm.mockImplementationOnce(() => new Promise(resolve => { approve = resolve; }));
    const pending = edit(); await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
    await expect(edit()).rejects.toThrow("已有文件修改"); expect(confirm).toHaveBeenCalledOnce();
    approve(true); await pending; expect(workspace.textBackups(id, file)).toHaveLength(1);
  });
  it("keeps an outside hardlink unchanged by atomically replacing only the approved path", async () => {
    const other = path.join(root, "outside.md"); fs.linkSync(file, other);
    await edit(); expect(read().text).toBe("修改后的镜头"); expect(fs.readFileSync(other, "utf8")).toBe("原始镜头\r\n第二行");
    expect(fs.readdirSync(project).some(name => name.startsWith(".xinying-edit-"))).toBe(false);
  });
  it("rejects a symlink retargeted to a different file during approval", async () => {
    const left = path.join(project, "left"); const right = path.join(project, "right"); fs.mkdirSync(left); fs.mkdirSync(right);
    fs.writeFileSync(path.join(left, "note.md"), "左侧内容"); fs.writeFileSync(path.join(right, "note.md"), "右侧内容");
    const link = path.join(project, "link"); fs.symlinkSync(left, link, "junction"); const candidate = path.join(link, "note.md");
    const version = workspace.read(id, candidate).version!;
    confirm.mockImplementation(async () => { fs.unlinkSync(link); fs.symlinkSync(right, link, "junction"); return true; });
    await expect(workspace.editText(id, { path: candidate, text: "不能写入", expectedVersion: version }, true)).rejects.toThrow("路径已变化");
    expect(fs.readFileSync(path.join(left, "note.md"), "utf8")).toBe("左侧内容"); expect(fs.readFileSync(path.join(right, "note.md"), "utf8")).toBe("右侧内容");
  });
  it("does not expose private backup bytes through full access, and verifies backup integrity", async () => {
    const changed = await edit(); const privateFile = path.join(root, "ai-file-history", `${changed.backupId}.txt`);
    grant("full-access"); expect(() => workspace.read(id, privateFile, true)).toThrow("凭据");
    fs.writeFileSync(privateFile, "被修改的副本");
    await expect(workspace.restoreTextBackup(id, changed.backupId!, read().version!, true)).rejects.toThrow("副本内容已变化");
    expect(read().text).toBe("修改后的镜头");
  });
  it("isolates backups by conversation and rejects traversal as a backup id", async () => {
    const changed = await edit(); const another = store.create().conversation.id;
    workspace.grant(another, { root: project, mode: "full-access", cloudAnalysis: true, platformUpload: false });
    await expect(workspace.restoreTextBackup(another, changed.backupId!, read().version!, true)).rejects.toThrow("此对话");
    await expect(workspace.restoreTextBackup(id, "../../somewhere", read().version!, true)).rejects.toThrow("编号无效");
  });
  it("can restore a removed text file but never replaces an unexpectedly recreated file", async () => {
    const changed = await edit(); fs.unlinkSync(file);
    expect(workspace.textBackups(id, file)).toHaveLength(1);
    await workspace.restoreTextBackup(id, changed.backupId!, "missing", true); expect(read().text).toBe("原始镜头\r\n第二行");
    fs.unlinkSync(file); confirm.mockImplementation(async () => { fs.writeFileSync(file, "其他程序新建"); return true; });
    await expect(workspace.restoreTextBackup(id, changed.backupId!, "missing", true)).rejects.toThrow("确认期间文件已变化");
    expect(read().text).toBe("其他程序新建");
  });
  it("refuses unsafe text and non-UTF-8 files rather than replacing them with corrupt characters", async () => {
    await expect(edit("\0非法内容")).rejects.toThrow("有效 UTF-8");
    await expect(edit("太大".repeat(200_000))).rejects.toThrow("1 MB");
    fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0x80])); expect(read).toThrow("不是 UTF-8");
    expect(confirm).not.toHaveBeenCalled();
  });
  it("searches literal text with line numbers and snippets, never executing command-like input", async () => {
    fs.writeFileSync(file, "第一行\r\n$(whoami) 目标镜头\r\n第三行");
    fs.writeFileSync(path.join(project, "subtitles.srt"), "1\n00:00:00,000 --> 00:00:01,000\n目标字幕");
    fs.writeFileSync(path.join(project, ".env"), "目标密钥");
    fs.writeFileSync(path.join(project, "binary.txt"), Buffer.from([0, 2, 3]));
    fs.writeFileSync(path.join(project, "brief.pdf"), "目标文档，不当纯文本搜索");
    const result = await workspace.searchContent(id, "目标", true);
    expect(result.matches).toEqual(expect.arrayContaining([
      { path: file, line: 2, preview: "$(whoami) 目标镜头" },
      { path: path.join(project, "subtitles.srt"), line: 3, preview: "目标字幕" },
    ]));
    expect(result.matches).toHaveLength(2); expect(result.skippedFiles).toBe(2); expect(result.truncated).toBe(false);
    expect((await workspace.searchContent(id, "$(whoami)", true)).matches).toHaveLength(1);
    expect((await workspace.searchContent(id, ".*", true)).matches).toEqual([]);
  });
  it("limits output and marks incomplete searches instead of claiming the full workspace was searched", async () => {
    fs.writeFileSync(file, Array.from({ length: 110 }, (_, i) => `目标 ${i}`).join("\n"));
    fs.writeFileSync(path.join(project, "oversize.txt"), "x".repeat(2 * 1024 * 1024));
    const result = await workspace.searchContent(id, "目标"); expect(result.matches).toHaveLength(100); expect(result.truncated).toBe(true);
  });
  it("requires cloud permission for model searches, while local searches remain local", async () => {
    grant("read-only", false); await expect(workspace.searchContent(id, "原始", true)).rejects.toThrow("云端");
    expect((await workspace.searchContent(id, "原始")).matches).toHaveLength(1);
  });
  it("yields during large scans so permission revocation cancels before results are returned", async () => {
    for (let index = 0; index < 45; index++) fs.writeFileSync(path.join(project, `file-${index}.txt`), "原始镜头");
    const pending = workspace.searchContent(id, "原始", true); const rejected = expect(pending).rejects.toThrow(/停止|变更|先选择/);
    workspace.revoke(id); await rejected;
    expect(workspace.audit(id).some(item => item.operation === "content-search" && item.allowed)).toBe(false);
  });
});
