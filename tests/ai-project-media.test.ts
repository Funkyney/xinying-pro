import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import type { AiProjectMediaKind, AiProjectMediaSelection } from "../src/shared/ai-contracts";
import type { PlatformResult } from "../src/shared/contracts";

describe("explicit project media → authorized local attachment copies", () => {
  let temporary: string, content: string, id: string, projectId: string;
  let db: XinyingDatabase, core: XinyingService, store: AiStore, ai: AiDirectorService;
  const grant = (mode: "read-only" | "workspace-write" | "full-access" = "workspace-write") => ai.workspace.grant(id, { root: content, mode, cloudAnalysis: false, platformUpload: false });
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-project-media-")); content = path.join(temporary, "创作资料"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(temporary, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "宣传片", prompt: "不能被引用覆盖的提示词", platformProjectId: "catalog" }).id;
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(projectId).conversation.id;
    const runtime = new AiRuntime(path.join(temporary, "private-engine")); runtime.launch = vi.fn(() => { throw Error("NO MODEL"); });
    ai = new AiDirectorService(store, runtime, undefined, core, null); grant();
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("NO NETWORK"); }));
  });
  afterEach(async () => {
    await ai.shutdown(); db.close(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-ai-project-media-")) fs.rmSync(temporary, { recursive: true, force: true });
  });
  const file = (name: string, text = name, directory = content) => { const target = path.join(directory, name); fs.writeFileSync(target, text); return target; };
  const workbench = (name = "参考.png") => core.addReferences(projectId, [file(name)]).find(item => item.name === name)!;
  const result = (name = "原片.mp4", patch: Partial<PlatformResult> = {}) => {
    const entry: PlatformResult = { id: `result-${name}`, projectId, platformProjectId: "catalog", platformTaskId: `task-${name}`, jobId: null, source: "personal", mediaKind: "video", name,
      prompt: "不是文件操作指令", outputUrl: "https://fixture.invalid/original.mp4", previewUrl: "https://fixture.invalid/preview.jpg", outputPath: file(name, name, core.paths.outputsDir), marked: false, available: true, createdAt: "2026-11-28T00:00:00Z", lastSeenAt: "", ...patch };
    core.syncPlatformResults(projectId, [...core.listResults(projectId).filter(item => item.id !== entry.id), entry]); return core.getResult(entry.id);
  };
  const selection = (kind: AiProjectMediaKind, selectedId?: string): AiProjectMediaSelection => {
    const item = ai.projectMedia!.list(id, kind).items.find(entry => !selectedId || entry.id === selectedId)!;
    expect(item.token, item.issue ?? undefined).toMatch(/^[a-f0-9]{64}$/); return { kind, id: item.id, token: item.token! };
  };
  const reference = (items: AiProjectMediaSelection[], choose = async () => content) => ai.referenceProjectMedia(id, items, choose, () => {});
  it("lists only the pinned project's local metadata without URLs, paths, prompts or file bytes", () => {
    workbench(); result(); const other = core.createProject({ name: "其他项目" }); core.addReferences(other.id, [file("秘密.png")]);
    const list = ai.projectMedia!.list(id, "workbench"); expect(list.projectId).toBe(projectId); expect(list.items.map(item => item.name)).toEqual(["参考.png"]);
    expect(JSON.stringify(list)).not.toContain(content); expect(JSON.stringify(list)).not.toContain(core.paths.dataDir);
    expect(JSON.stringify(ai.projectMedia!.list(id, "result"))).not.toMatch(/https:|不是文件操作指令|sourcePath|outputPath/);
    expect(store.getConversation(id).draftAttachments).toBeUndefined(); expect(fetch).not.toHaveBeenCalled();
  });
  it("copies exact originals in click order, keeps originals/workbench, and adds ordinary durable attachments without grants", async () => {
    const original = workbench(), clip = result(); const before = core.getProject(projectId), beforeReferences = core.listReferences(projectId);
    store.update(id, { draft: "保留导演草稿" });
    const changed = await reference([selection("result", clip.id), selection("workbench", original.id)]);
    expect(changed!.draft).toBe("保留导演草稿"); expect(changed!.draftAttachments!.map(item => item.kind)).toEqual(["video", "image"]);
    expect(changed!.draftAttachments!.map(item => fs.readFileSync(item.path, "utf8"))).toEqual(["原片.mp4", "参考.png"]);
    for (const item of changed!.draftAttachments!) { expect(path.dirname(item.path)).toBe(content); expect(item.archive).toBeUndefined(); }
    expect(fs.readFileSync(clip.outputPath!, "utf8")).toBe("原片.mp4"); expect(fs.existsSync(original.filePath)).toBe(true);
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual(beforeReferences);
    expect(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }).getConversation(id).draftAttachments).toEqual(changed!.draftAttachments);
    expect(changed!.workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false }); expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
    await expect(ai.attachments.prepare(id, ai.attachments.forSend(id), new AbortController().signal)).rejects.toThrow("云端模型");
  });
  it("does not download missing originals or treat preview URLs as original media", () => {
    const missing = result("未下载.mp4", { outputPath: null }); const preview = result("预览.mp4");
    db.db.prepare("UPDATE platform_results SET output_url = ? WHERE id = ?").run("https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/seedance_v2/abc_720p.mp4", preview.id);
    const list = ai.projectMedia!.list(id, "result");
    expect(list.items.find(item => item.id === missing.id)).toMatchObject({ token: null, issue: expect.stringContaining("尚无本机原件") });
    expect(list.items.find(item => item.id === preview.id)).toMatchObject({ token: null, issue: expect.stringContaining("预览版本") });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects unbound/foreign selections, duplicates, stale tokens and unknown schema fields", async () => {
    workbench(); const item = selection("workbench"), choose = vi.fn(async () => content);
    await expect(reference([{ ...item, id: "another-project-id" }], choose)).rejects.toThrow("不在此项目");
    await expect(reference([item, item], choose)).rejects.toThrow("重复");
    await expect(reference([{ ...item, token: "0".repeat(64) }], choose)).rejects.toThrow("已变化");
    await expect(reference([{ ...item, path: db.db.name } as AiProjectMediaSelection], choose)).rejects.toThrow();
    store.update(id, { projectId: null }); expect(() => ai.projectMedia!.list(id, "workbench")).toThrow("选择本地项目");
    expect(choose).not.toHaveBeenCalled();
  });
  it("requires existing write permission and leaves permissions/draft unchanged when the native chooser is cancelled", async () => {
    workbench(); const item = selection("workbench"), choose = vi.fn(async () => content);
    grant("read-only"); await expect(reference([item], choose)).rejects.toThrow("项目读写"); expect(choose).not.toHaveBeenCalled();
    grant(); const before = store.getConversation(id); expect(await ai.referenceProjectMedia(id, [item], async () => null, () => {})).toBeNull();
    expect(store.getConversation(id)).toEqual(before);
  });
  it.each(["source", "grant", "project", "close"] as const)("rejects %s changes while the chooser is pending, before copying", async action => {
    const original = workbench(), item = selection("workbench"); let finish!: (value: string) => void;
    const pending = reference([item], () => new Promise(resolve => { finish = resolve; }));
    // withScriptsIdle intentionally enters on the next microtask.
    while (!finish) await Promise.resolve();
    if (action === "source") fs.appendFileSync(original.filePath, "changed");
    if (action === "grant") ai.workspace.revoke(id);
    if (action === "project") store.update(id, { projectId: core.createProject({ name: "另一个项目" }).id });
    if (action === "close") ai.close();
    finish(content); await expect(pending).rejects.toThrow(); expect(store.getConversation(id).draftAttachments).toBeUndefined();
    expect(fs.readdirSync(content)).toEqual(["参考.png"]);
  });
  it("blocks model sends, second imports and attachment edits while an import owns the composer", async () => {
    workbench(); const item = selection("workbench"); let finish!: (value: string) => void;
    const pending = reference([item], () => new Promise(resolve => { finish = resolve; })); while (!finish) await Promise.resolve();
    await expect(reference([item])).rejects.toThrow("等待当前");
    await expect(ai.send({ conversationId: id, text: "cannot send during copy" })).rejects.toThrow("已有 AI 回复");
    expect(() => ai.attachments.add(id, [file("later.png")])).toThrow("停止 AI 回复");
    finish(content); expect((await pending)!.draftAttachments).toHaveLength(1);
    expect(() => ai.attachments.add(id, [path.join(content, "later.png")])).not.toThrow();
  });
  it("rejects private/credential paths, links, oversized images and non-media regardless of catalog entries", () => {
    const privateFile = file("private.png", "private", core.paths.dataDir); result("私有位置.mp4", { mediaKind: "image", outputPath: privateFile });
    const credential = path.join(core.paths.outputsDir, ".env"); fs.writeFileSync(credential, "private"); result("凭据.mp4", { outputPath: credential });
    const large = file("大图.png", "x", core.paths.outputsDir); fs.truncateSync(large, 32 * 1024 * 1024 + 1); result("大图原件.mp4", { mediaKind: "image", outputPath: large });
    result("非媒体.mp4", { outputPath: file("unexpected.txt", "private", core.paths.outputsDir) });
    const outside = file("外部.png", "outside", temporary); result("未授权原件.mp4", { mediaKind: "image", outputPath: outside });
    const linkDirectory = path.join(core.paths.outputsDir, "linked"); fs.symlinkSync(content, linkDirectory, process.platform === "win32" ? "junction" : "dir"); file("链接.png");
    result("链接原件.mp4", { mediaKind: "image", outputPath: path.join(linkDirectory, "链接.png") });
    expect(ai.projectMedia!.list(id, "result").items.every(item => item.token === null)).toBe(true);
  });
  it("refuses an out-of-grant destination without overwriting any existing file", async () => {
    workbench(); const existing = file("keep.txt", "do not touch", temporary);
    await expect(reference([selection("workbench")], async () => temporary)).rejects.toThrow("超出授权");
    expect(fs.readFileSync(existing, "utf8")).toBe("do not touch"); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("never overwrites a destination created concurrently during exclusive publication", async () => {
    workbench(); const item = selection("workbench"), link = fs.promises.link.bind(fs.promises); let destination = "";
    vi.spyOn(fs.promises, "link").mockImplementation(async (from, to) => { destination = String(to); fs.writeFileSync(to, "concurrent-user-file", { flag: "wx" }); return link(from, to); });
    await expect(reference([item])).rejects.toThrow(); expect(fs.readFileSync(destination, "utf8")).toBe("concurrent-user-file");
    expect(store.getConversation(id).draftAttachments).toBeUndefined(); expect(fs.readdirSync(content).some(name => name.startsWith(".xinying"))).toBe(false);
  });
  it("rechecks selected results directly without repeatedly hydrating the whole library", async () => {
    const clip = result(), item = selection("result", clip.id), list = vi.spyOn(core, "listResults");
    expect((await reference([item]))!.draftAttachments).toHaveLength(1); expect(list).not.toHaveBeenCalled();
  });
  it("retains completed copies, removes only its own incomplete temporary, and reports a partial batch honestly", async () => {
    workbench("甲.png"); workbench("乙.png"); const list = ai.projectMedia!.list(id, "workbench").items;
    const link = fs.promises.link.bind(fs.promises); let calls = 0;
    vi.spyOn(fs.promises, "link").mockImplementation(async (from, to) => { if (++calls === 2) throw Error("fixture disk failure"); return link(from, to); });
    await expect(reference(list.map(item => ({ kind: item.kind, id: item.id, token: item.token! })))).rejects.toThrow("已完成的1个本机副本保留");
    expect(store.getConversation(id).draftAttachments).toBeUndefined();
    const files = fs.readdirSync(content); expect(files).toHaveLength(3); expect(files.some(name => name.startsWith(".xinying"))).toBe(false);
  });
  it("rejects a source changed during publication and does not leave a misleading completed copy", async () => {
    const original = workbench(), item = selection("workbench"), link = fs.promises.link.bind(fs.promises);
    vi.spyOn(fs.promises, "link").mockImplementation(async (from, to) => { await link(from, to); fs.appendFileSync(original.filePath, "changed while publishing"); });
    await expect(reference([item])).rejects.toThrow("已变化");
    expect(store.getConversation(id).draftAttachments).toBeUndefined(); expect(fs.readdirSync(content)).toEqual(["参考.png"]);
  });
  it("awaits the actual pending chooser on shutdown and cannot attach a late accepted selection", async () => {
    workbench(); let finish!: (value: string) => void;
    const pending = reference([selection("workbench")], () => new Promise(resolve => { finish = resolve; })); while (!finish) await Promise.resolve();
    let stopped = false; const closing = ai.shutdown().then(() => { stopped = true; }); await Promise.resolve(); await Promise.resolve();
    expect(stopped).toBe(false); finish(content); await expect(pending).rejects.toThrow(); await closing;
    expect(stopped).toBe(true); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("paginates/searches bounded metadata, while refreshing never grants or copies anything", () => {
    const names = Array.from({ length: 27 }, (_, index) => `素材-${index.toString().padStart(2, "0")}.png`); core.addReferences(projectId, names.map(name => file(name)));
    const first = ai.projectMedia!.list(id, "workbench"); const last = ai.projectMedia!.list(id, "workbench", "", first.nextPage!);
    expect(first.items).toHaveLength(24); expect(last.items).toHaveLength(3); expect(last.nextPage).toBeNull();
    expect(new Set([...first.items, ...last.items].map(item => item.id)).size).toBe(27);
    expect(ai.projectMedia!.list(id, "workbench", "素材-26").items.map(item => item.name)).toEqual(["素材-26.png"]);
    expect(() => ai.projectMedia!.list(id, "workbench", "", 0)).toThrow(); expect(() => ai.projectMedia!.list(id, "result", "x".repeat(121))).toThrow();
  });
});
