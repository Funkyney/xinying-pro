import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context } from "./official-mcp-fixture";
import { libraryDocument, libraryItem, libraryPage } from "./official-library-fixture";

describe("official library service atomic scope and original downloads", () => {
  let temp: string, db: XinyingDatabase, service: XinyingService, projectId: string;
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-library-test-")); const paths = createAppPaths(temp);
    db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    projectId = service.createProject({ name: "library", platformProjectId: "catalog", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" }).id;
    db.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)")
      .run("official_mcp_context_v1", JSON.stringify(context), new Date().toISOString());
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); db.close();
    if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-library-test-")) throw Error("Unexpected cleanup target");
    fs.rmSync(temp, { recursive: true, force: true }); });
  function harness() {
    const state = { connected: true, item: libraryItem(42) as any, failImage: false, afterQuery: () => {} };
    const oauth = { store: { available: () => true, read: () => state.connected ? { clientId: "client" } : null }, connecting: false,
      connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
    const runtime = { available: vi.fn(), install: vi.fn(), upload: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") return { data: libraryDocument() };
      if (name === "blue_exec_api" && args.api_code === "material_list") {
        state.afterQuery();
        if (args.body.material_type.endsWith("image")) { if (state.failImage) throw Error("image query failed"); return libraryPage(); }
        return libraryPage(state.item ? [state.item] : []);
      }
      throw Error("Unexpected platform call");
    });
    return { official: new OfficialMcpService(service, oauth as any, runtime as any, { callTool, reset: vi.fn() }), state, runtime, callTool };
  }
  function holdChannel(h: ReturnType<typeof harness>) {
    let release!: () => void, markReady!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { markReady = resolve; });
    const dispatch = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name !== "blue_list_apis") return dispatch(name, args);
      markReady(); await gate; return { data: { apis: [{ api_code: "material_list" }] } };
    });
    return { release, ready, done: h.official.capabilities() };
  }
  it("waits behind the live operation, coalesces duplicate syncs and never takes over its busy flag", async () => {
    vi.useFakeTimers(); const h = harness(), held = holdChannel(h); await held.ready;
    const first = h.official.syncResults(projectId), duplicate = h.official.syncResults(projectId);
    await vi.advanceTimersByTimeAsync(249);
    expect((await h.official.status()).busy).toBe(true);
    expect(h.callTool.mock.calls.some(([name]) => name === "blue_exec_api")).toBe(false);
    held.release(); await held.done; await vi.advanceTimersByTimeAsync(1);
    const [a, b] = await Promise.all([first, duplicate]); expect(a).toEqual(b); expect(a).toHaveLength(1);
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api")).toHaveLength(2);
    expect((await h.official.status()).busy).toBe(false);
  });
  it("releases the channel between pages and gives a queued generation priority over the next read", async () => {
    vi.useFakeTimers(); const h = harness(); let queued = false, release!: () => void, ready!: () => void;
    vi.spyOn(service, "nextQueuedJob").mockImplementation(() => queued ? { id: "fixture-queued" } as any : undefined as any);
    const started = new Promise<void>(resolve => { ready = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const original = h.callTool.getMockImplementation()!;
    let videoPages = 0;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "blue_exec_api" && args.api_code === "material_list" && args.body.material_type === "ai_video") {
        videoPages++;
        if (videoPages === 1) { ready(); await gate; return libraryPage(Array.from({ length: 25 }, (_, i) => libraryItem(1000 - i)), 26, true); }
        return libraryPage([libraryItem(975)], 27);
      }
      return original(name, args);
    });
    const pending = h.official.syncResults(projectId); await started; expect(h.official.isBusy()).toBe(true);
    queued = true; release(); await vi.advanceTimersByTimeAsync(500);
    expect(videoPages).toBe(1); expect(h.official.isBusy()).toBe(false); expect(service.listResults(projectId)).toEqual([]);
    queued = false; await vi.advanceTimersByTimeAsync(250);
    expect(await pending).toHaveLength(26); expect(videoPages).toBe(2);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(service.listJobs()).toEqual([]);
  });
  it("ends a bounded wait without changing the owner operation or touching cached results", async () => {
    vi.useFakeTimers(); const h = harness(); const [old] = await h.official.syncResults(projectId);
    const held = holdChannel(h); await held.ready;
    const pending = h.official.syncResults(projectId);
    const rejected = expect(pending).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_WAIT_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(30_000); await rejected;
    expect((await h.official.status()).busy).toBe(true); expect(service.listResults(projectId)).toEqual([old]);
    held.release(); await held.done;
    expect(await h.official.syncResults(projectId)).toHaveLength(1); // Expired queue entries do not poison a later explicit read.
  });
  it.each(["project", "account"])("discards a queued read when %s changes before it obtains the channel", async change => {
    vi.useFakeTimers(); const h = harness(), held = holdChannel(h); await held.ready;
    const pending = h.official.syncResults(projectId), rejected = expect(pending).rejects.toThrow();
    if (change === "project") service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=different" });
    else h.state.connected = false;
    await vi.advanceTimersByTimeAsync(250); await rejected;
    expect(h.callTool.mock.calls.some(([name]) => name === "blue_exec_api")).toBe(false); expect(service.listResults(projectId)).toHaveLength(0);
    h.state.connected = true; held.release(); await held.done;
  });
  it("bounds distinct pending reads without creating remote operations", async () => {
    vi.useFakeTimers(); const h = harness(), held = holdChannel(h); await held.ready;
    const locals = Array.from({ length: 5 }, (_, i) => service.createProject({ name: `draft-${i}`, platformProjectId: "catalog", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" }));
    const pending = locals.slice(0, 4).map(local => h.official.syncResults(local.id));
    const settled = Promise.allSettled(pending);
    await expect(h.official.syncResults(locals[4].id)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_QUEUE_FULL" });
    h.state.connected = false; await vi.advanceTimersByTimeAsync(250);
    expect((await settled).every(result => result.status === "rejected")).toBe(true);
    h.state.connected = true; held.release(); await held.done;
  });
  it("merges by exact official identity, persists it across reopen, and never calls a Runtime or web UI", async () => {
    const h = harness(); const [result] = await h.official.syncResults(projectId);
    expect(result.officialMaterial).toEqual({ materialId: 42, remoteProjectId: "remote-project", sessionId: "remote-session", timestampSource: "first-seen" });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "blue_query_api_docs", "blue_exec_api", "blue_exec_api"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0);
    db.close(); db = new XinyingDatabase(service.paths.databasePath); service = new XinyingService(db, service.paths);
    expect(service.getResult(result.id).officialMaterial).toEqual(result.officialMaterial);
  });
  it("persists original quality hints through sync, list and SQLite reopen without attaching a generation plan", async () => {
    const h = harness(); h.state.item.task_create_parmas = { is_draft: false, resolution: "4K" };
    const [result] = await h.official.syncResults(projectId);
    expect(result.officialMaterial?.videoQuality).toEqual({ draft: false, resolution: "4k" });
    expect(result.parameters).toBeUndefined();
    db.close(); db = new XinyingDatabase(service.paths.databasePath); service = new XinyingService(db, service.paths);
    expect(service.listResults(projectId)[0].officialMaterial?.videoQuality).toEqual({ draft: false, resolution: "4k" });
  });
  it("preserves old records, local favorites and PR markers, but applies confirmed remote unfavorite", async () => {
    const h = harness(); const [result] = await h.official.syncResults(projectId);
    service.markResults([result.id], true); service.setClipMarker(result.id, 1000, true);
    h.state.item = null; await h.official.syncResults(projectId);
    expect(service.getResult(result.id)).toMatchObject({ available: true, marked: true, platformMarked: true, clipMarkersMs: [1000] });
    h.state.item = { ...libraryItem(42), tag_list: [] }; await h.official.syncResults(projectId);
    expect(service.getResult(result.id)).toMatchObject({ marked: true, platformMarked: false, clipMarkersMs: [1000] });
  });
  it.each([true, [], {}, { materialId: "42", remoteProjectId: "remote-project" },
    { materialId: -1, remoteProjectId: "remote-project" }, { materialId: 42, remoteProjectId: "" },
    { materialId: 42, remoteProjectId: "remote-project", sessionId: null }])("does not trust corrupt persisted official identity %j", async value => {
    const h = harness(), [result] = await h.official.syncResults(projectId);
    db.db.prepare("UPDATE platform_results SET official_material_json = ? WHERE id = ?").run(JSON.stringify(value), result.id);
    expect(service.getResult(result.id).officialMaterial).toBeUndefined();
    expect(service.getResult(result.id).outputUrl).toBe(result.outputUrl);
  });
  it("does not partially commit successful video pages when the image query fails", async () => {
    const h = harness(); const [result] = await h.official.syncResults(projectId); const before = service.getResult(result.id);
    h.state.item = libraryItem(41); h.state.failImage = true;
    await expect(h.official.syncResults(projectId)).rejects.toThrow("image query failed");
    expect(service.listResults(projectId)).toEqual([before]); expect((await h.official.status()).busy).toBe(false);
  });
  it.each(["project", "account"])("discards late responses when %s changes", async change => {
    const h = harness();
    h.state.afterQuery = () => change === "account" ? void (h.state.connected = false)
      : void service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=different" });
    await expect(h.official.syncResults(projectId)).rejects.toThrow(); expect(service.listResults(projectId)).toHaveLength(0);
  });
  it("rejects a different target before querying any API and never initializes a default context", async () => {
    const h = harness(); service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=other&sessionId=other" });
    await expect(h.official.syncResults(projectId)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" }); expect(h.callTool).not.toHaveBeenCalled();
  });
  it("uses explicit original URLs unchanged for export, including quality-looking names and signed transformations", async () => {
    const h = harness(); const url = "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/model/official_720p.mp4?x-tos-process=exact&signature=preserve";
    h.state.item = { ...libraryItem(42), cdn_url: url };
    const original = Buffer.from("\x00\x00\x00\x18ftypisomactual original");
    const [result] = await h.official.syncResults(projectId), fetcher = vi.fn(async () => new Response(original, { headers: { "content-type": "video/mp4" } }));
    vi.stubGlobal("fetch", fetcher); const target = path.join(temp, "export.mp4"); await service.exportResult(result.id, target);
    expect(fetcher).toHaveBeenCalledWith(new URL(url), expect.objectContaining({ redirect: "manual", credentials: "omit" })); expect(fs.readFileSync(target)).toEqual(original);
    expect(service.getResult(result.id).outputUrl).toBe(url);
    h.state.item = { ...h.state.item, cdn_url: url.replace("preserve", "renewed") }; await h.official.syncResults(projectId);
    await service.exportResult(result.id, path.join(temp, "second.mp4")); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("does not export a cover when the official original is missing", async () => {
    const h = harness(); h.state.item = { ...libraryItem(42), cdn_url: null };
    const [result] = await h.official.syncResults(projectId), fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(service.exportResult(result.id, path.join(temp, "no-preview.mp4"))).rejects.toMatchObject({ code: "OUTPUT_NOT_FOUND" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
