import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(),
  open: vi.fn(async () => ({ canceled: false, filePaths: [path.resolve("test-results")] })),
  save: vi.fn(async () => ({ canceled: false, filePath: path.resolve("test-results", "download-test.mp4") })) }));
vi.mock("electron", () => ({ app: { getPath: () => path.resolve("test-results") }, BrowserWindow: class {},
  dialog: { showSaveDialog: state.save, showOpenDialog: state.open }, shell: {}, ipcMain: {
    removeHandler: (channel: string) => state.handlers.delete(channel),
    handle: (channel: string, handler: any) => state.handlers.set(channel, handler),
  } }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("official original download IPC has no browser fallback", () => {
  let job: any, result: any, service: any, adapter: any, platform: any;
  const invoke = (channel: string) => state.handlers.get(channel)!({}, "id");
  beforeEach(() => {
    state.handlers.clear(); state.save.mockReset(); state.save.mockResolvedValue({ canceled: false, filePath: path.resolve("test-results", "download-test.mp4") }); state.open.mockReset(); state.open.mockResolvedValue({ canceled: false, filePaths: [path.resolve("test-results")] });
    job = { id: "job", projectId: "local", platformTaskId: "official:1001", parameters: { executionEngine: "official-mcp" },
      outputPath: null, outputUrl: "https://media.example/original.mp4", createdAt: "2026-12-02T02:00:00Z" };
    result = { id: "id", jobId: "job", projectId: "local", name: "original.mp4", mediaKind: "video",
      outputPath: null, outputUrl: job.outputUrl, createdAt: job.createdAt };
    service = { getJob: vi.fn(() => job), getResult: vi.fn(() => result), getProject: vi.fn(() => ({ name: "测试项目" })),
      downloadJob: vi.fn(async () => job), exportResult: vi.fn(async () => result), updateJob: vi.fn(),
      batchDownloadDirectory: vi.fn(() => null), rememberBatchDownloadDirectory: vi.fn() };
    adapter = { downloadVisibleResult: vi.fn() }; platform = { withAutomationViewport: vi.fn() };
    registerIpcHandlers({ webContents: { on: vi.fn() } } as any, service, platform, {} as any, {} as any, {} as any);
  });
  it("exports the official task original URL directly without inspecting website controls", async () => {
    expect(await invoke(IPC.jobsDownload)).toBe(job);
    expect(service.downloadJob).toHaveBeenCalledOnce();
    expect(adapter.downloadVisibleResult).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it("exports retained legacy originals directly without opening a website download menu", async () => {
    job.parameters = {}; job.platformTaskId = "chat:project:session:1";
    expect(await invoke(IPC.jobsDownload)).toBe(job);
    expect(service.downloadJob).toHaveBeenCalledOnce(); expect(adapter.downloadVisibleResult).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it("preserves a legacy record with no original and requests official library sync, never browser recovery", async () => {
    job.parameters = {}; job.platformTaskId = "chat:project:session:1"; job.outputUrl = null; result.outputUrl = null;
    await expect(invoke(IPC.jobsDownload)).rejects.toMatchObject({ code: "OFFICIAL_LEGACY_OUTPUT_UNVERIFIED" });
    await expect(invoke(IPC.resultsDownload)).rejects.toMatchObject({ code: "OFFICIAL_LEGACY_OUTPUT_UNVERIFIED" });
    expect(state.save).not.toHaveBeenCalled(); expect(adapter.downloadVisibleResult).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it("exports the result-library original URL directly", async () => {
    expect(await invoke(IPC.resultsDownload)).toBe(result);
    expect(service.exportResult).toHaveBeenCalledOnce();
    expect(adapter.downloadVisibleResult).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it.each([IPC.jobsDownload, IPC.resultsDownload, IPC.resultsBatchDownload])("returns an explicit canceled outcome for %s without exporting", async channel => {
    state.save.mockResolvedValue({ canceled: true, filePath: "" }); state.open.mockResolvedValue({ canceled: true, filePaths: [] });
    const result = await state.handlers.get(channel)!({}, channel === IPC.resultsBatchDownload ? ["id"] : "id");
    expect(result).toEqual({ downloadStatus: "canceled" }); expect(service.exportResult).not.toHaveBeenCalled(); expect(service.downloadJob).not.toHaveBeenCalled();
  });
  it("reuses the last batch folder and remembers the folder chosen for the next export", async () => {
    const previous = path.resolve("test-results"), chosen = path.resolve("test-results", "batch");
    service.batchDownloadDirectory.mockReturnValue(previous);
    state.open.mockResolvedValue({ canceled: false, filePaths: [chosen] });
    expect(await state.handlers.get(IPC.resultsBatchDownload)!({}, ["id"])).toHaveLength(1);
    expect(state.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: previous }));
    expect(service.rememberBatchDownloadDirectory).toHaveBeenCalledWith(chosen);
  });
  it("starts from Downloads when the remembered batch folder is gone", async () => {
    service.batchDownloadDirectory.mockReturnValue(path.resolve("test-results", "folder-that-does-not-exist"));
    expect(await state.handlers.get(IPC.resultsBatchDownload)!({}, ["id"])).toHaveLength(1);
    expect(state.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: path.resolve("test-results") }));
  });
  it("does not remember a batch folder when the chooser is canceled", async () => {
    state.open.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await state.handlers.get(IPC.resultsBatchDownload)!({}, ["id"])).toEqual({ downloadStatus: "canceled" });
    expect(service.rememberBatchDownloadDirectory).not.toHaveBeenCalled();
  });
  it("reports the exact partial batch count instead of a full-success receipt", async () => {
    service.exportResult.mockResolvedValueOnce(result).mockRejectedValueOnce(Error("fixture interrupted"));
    expect(await state.handlers.get(IPC.resultsBatchDownload)!({}, ["id", "second"])).toEqual({ downloadStatus: "partial", savedCount: 1, totalCount: 2 });
    expect(service.exportResult).toHaveBeenCalledTimes(2);
  });
  it("leaves primary-artifact recovery to the core when the result row lacks a URL but its official job has one", async () => {
    result.id = "job:job"; result.outputUrl = null;
    expect(await invoke(IPC.resultsDownload)).toBe(result);
    expect(service.exportResult).toHaveBeenCalledOnce();
    expect(adapter.downloadVisibleResult).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it.each(["engine", "receipt", "attempt", "task-id", "pending-id"])("never uses preview or browser when original is missing, identity=%s", async identity => {
    job.parameters = identity === "engine" ? { executionEngine: "official-mcp" } : identity === "receipt" ? { officialReceipt: { taskId: 1001 } }
      : identity === "attempt" ? { officialAttempt: { state: "sending" } } : {};
    job.platformTaskId = identity === "task-id" ? "official:1001" : identity === "pending-id" ? "official-pending:job" : null;
    job.outputUrl = null; result.outputUrl = null; result.previewUrl = "https://media.example/preview.mp4";
    await expect(invoke(IPC.jobsDownload)).rejects.toMatchObject({ code: "OFFICIAL_OUTPUT_UNAVAILABLE" });
    await expect(invoke(IPC.resultsDownload)).rejects.toMatchObject({ code: "OFFICIAL_OUTPUT_UNAVAILABLE" });
    expect(state.save).not.toHaveBeenCalled(); expect(service.downloadJob).not.toHaveBeenCalled(); expect(service.exportResult).not.toHaveBeenCalled();
    expect(adapter.downloadVisibleResult).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
});

describe("result sync IPC requires the official service", () => {
  function harness(official?: any) {
    const adapter = { syncPlatformResults: vi.fn() }, platform = { withAutomationViewport: vi.fn() };
    registerIpcHandlers({ webContents: { on: vi.fn() } } as any, {} as any, platform as any,
      {} as any, {} as any, {} as any, official);
    return { adapter, platform, invoke: (source?: string) => state.handlers.get(IPC.resultsSync)!({}, "local-project", source) };
  }
  it("passes project and source to official sync without a browser operation", async () => {
    const official = { syncResults: vi.fn(async () => ["official-result"]) }, h = harness(official);
    expect(await h.invoke("project")).toEqual(["official-result"]);
    expect(official.syncResults).toHaveBeenCalledWith("local-project", "project");
    expect(h.adapter.syncPlatformResults).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it.each(["missing", "rejected"])("never falls back when official sync is %s", async mode => {
    const h = harness(mode === "missing" ? undefined : { syncResults: vi.fn(async () => { throw Error("official rejected"); }) });
    await expect(h.invoke()).rejects.toThrow(mode === "missing" ? "官方 MCP" : "official rejected");
    expect(h.adapter.syncPlatformResults).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled();
  });
});

describe("history IPC never inspects the webpage", () => {
  it.each(["connected", "missing", "rejected"])("handles %s official history without fallback", async mode => {
    const adapter = { conversationHistory: vi.fn() }, platform = { withAutomationViewport: vi.fn() };
    const official = mode === "missing" ? undefined : { conversationHistory: vi.fn(async () => { if (mode === "rejected") throw Error("official history failure"); return { entries: [] }; }) };
    registerIpcHandlers({ webContents: { on: vi.fn() } } as any, {} as any, platform as any, {} as any, {} as any, {} as any, official as any);
    const invoke = () => state.handlers.get(IPC.platformProjectsHistory)!({}, "local", "session", "100");
    if (mode === "connected") { expect(await invoke()).toEqual({ entries: [] }); expect(official!.conversationHistory).toHaveBeenCalledWith("local", "session", "100"); }
    else await expect(invoke()).rejects.toThrow(mode === "missing" ? "官方 MCP" : "official history failure");
    expect(adapter.conversationHistory).not.toHaveBeenCalled(); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
  });
});

describe("project directory and conversation IPC never falls through to web automation", () => {
  const operations = [
    { channel: IPC.platformProjectsSync, method: "syncProjectCatalog", args: [] },
    { channel: IPC.platformProjectsConversations, method: "knownConversations", args: ["catalog"] },
    { channel: IPC.platformProjectsSelect, method: "selectPlatformProject", args: ["catalog", "local"] },
    { channel: IPC.platformProjectsOpen, method: "openPlatformConversation", args: ["catalog", "session", "local"] },
    { channel: IPC.platformProjectsCreate, method: "createPlatformProject", args: [{ workspaceId: "team", name: "new", customer: "", creationType: "" }] },
  ];
  it.each(operations)("routes $method exclusively to the official service", async ({ channel, method, args }) => {
    const official = { [method]: vi.fn(async () => "official-result") };
    const adapter = { syncPlatformCatalog: vi.fn(), listPlatformConversations: vi.fn(), openPlatformProject: vi.fn(), createPlatformProject: vi.fn() };
    const platform = { withAutomationViewport: vi.fn() };
    registerIpcHandlers({ webContents: { on: vi.fn() } } as any, { selectGenerationProject: () => "official-result" } as any, platform as any, {} as any, {} as any, {} as any, official as any);
    expect(await state.handlers.get(channel)!({}, ...args)).toBe("official-result");
    expect(official[method]).toHaveBeenCalledWith(...args); expect(platform.withAutomationViewport).not.toHaveBeenCalled();
    for (const operation of Object.values(adapter)) expect(operation).not.toHaveBeenCalled();
  });
  it.each(operations.flatMap(operation => ["missing", "rejected"].map(mode => ({ ...operation, mode }))))("does not use the webpage when $method is $mode", async ({ channel, method, args, mode }) => {
    const official = mode === "missing" ? undefined : { [method]: vi.fn(async () => { throw Error("official-operation-refused"); }) };
    const adapter = { syncPlatformCatalog: vi.fn(), listPlatformConversations: vi.fn(), openPlatformProject: vi.fn(), createPlatformProject: vi.fn() };
    const platform = { withAutomationViewport: vi.fn() };
    registerIpcHandlers({ webContents: { on: vi.fn() } } as any, {} as any, platform as any, {} as any, {} as any, {} as any, official as any);
    await expect(state.handlers.get(channel)!({}, ...args)).rejects.toThrow(mode === "missing" ? "官方 MCP" : "official-operation-refused");
    expect(platform.withAutomationViewport).not.toHaveBeenCalled(); for (const operation of Object.values(adapter)) expect(operation).not.toHaveBeenCalled();
  });
});

describe("client status and model capability IPC do not inspect the webpage", () => {
  function harness(official?: any) {
    const adapter = { sessionState: vi.fn(), generationCapabilities: vi.fn() }, platform = { withAutomationViewport: vi.fn() };
    registerIpcHandlers({ webContents: { on: vi.fn() } } as any, {} as any, platform as any, {} as any, {} as any, {} as any, official);
    return { adapter, platform, invoke: (channel: string, ...args: any[]) => state.handlers.get(channel)!({}, ...args) };
  }
  it("projects local official authorization without a Runtime status probe", async () => {
    const official = { clientSessionState: vi.fn(() => ({ source: "official-mcp", status: "logged-in" })), status: vi.fn() }, h = harness(official);
    expect(await h.invoke(IPC.sessionStatus)).toEqual({ source: "official-mcp", status: "logged-in" });
    expect(official.status).not.toHaveBeenCalled(); expect(h.adapter.sessionState).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it("reports missing official service locally, never interprets website login as MCP authorization", async () => {
    const h = harness(); expect(await h.invoke(IPC.sessionStatus)).toMatchObject({ source: "official-mcp", status: "unknown" });
    expect(h.adapter.sessionState).not.toHaveBeenCalled();
  });
  it.each(["accepted", "missing", "rejected"])("uses only the official model service: %s", async scenario => {
    const official = scenario === "missing" ? undefined : { generationCapabilities: vi.fn(async () => { if (scenario === "rejected") throw Error("official-model-refused"); return { models: [], inspirations: {} }; }) };
    const h = harness(official), invoke = () => h.invoke(IPC.generationCapabilities, "image-generation");
    if (scenario === "accepted") { expect(await invoke()).toEqual({ models: [], inspirations: {} }); expect(official!.generationCapabilities).toHaveBeenCalledWith("image-generation"); }
    else await expect(invoke()).rejects.toThrow(scenario === "missing" ? "官方 MCP" : "official-model-refused");
    expect(h.adapter.generationCapabilities).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled();
  });
});

describe("portrait library IPC has no web fallback", () => {
  function harness(official?: any) {
    const service = { getProject: vi.fn(() => ({ id: "local", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=s", platformWorkspaceId: "team" })),
      validatePlatformPortraitDeletion: vi.fn(() => [{ id: "portrait-local", displayName: "角色" }]), markPlatformPortraitsDeleted: vi.fn() };
    const adapter = { syncPlatformPortraits: vi.fn(), deletePlatformPortraits: vi.fn() }, platform = { withAutomationViewport: vi.fn(), reportAutomationProgress: vi.fn() };
    registerIpcHandlers({ isDestroyed: () => false, webContents: { on: vi.fn(), send: vi.fn() } } as any, service as any, platform as any, {} as any, {} as any, {} as any, official);
    return { service, adapter, platform, invoke: (channel: string, ...args: any[]) => state.handlers.get(channel)!({}, ...args) };
  }
  it.each(["accepted", "missing", "rejected"])("syncs only with official MCP: %s", async scenario => {
    const official = scenario === "missing" ? undefined : { syncPortraits: vi.fn(async () => { if (scenario === "rejected") throw Error("portrait-list-refused"); return []; }) }, h = harness(official);
    const action = () => h.invoke(IPC.portraitsSync, "local");
    if (scenario === "accepted") { expect(await action()).toEqual([]); expect(official!.syncPortraits).toHaveBeenCalledWith("local"); }
    else await expect(action()).rejects.toThrow(scenario === "missing" ? "官方 MCP" : "portrait-list-refused");
    expect(h.adapter.syncPlatformPortraits).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it.each(["accepted", "missing", "rejected"])("loads public windows only via official MCP: %s", async scenario => {
    const result = { portraits: [], total: 12084, hasMore: true, nextCursor: "portrait-cursor" };
    const official = scenario === "missing" ? undefined : { publicPortraitPage: vi.fn(async () => { if (scenario === "rejected") throw Error("public-list-refused"); return result; }) }, h = harness(official);
    const input = { keyword: "adult", afterPortraitId: "portrait-before" }, action = () => h.invoke(IPC.portraitsPublicPage, "local", input);
    if (scenario === "accepted") { expect(await action()).toBe(result); expect(official!.publicPortraitPage).toHaveBeenCalledWith("local", input); }
    else await expect(action()).rejects.toThrow(scenario === "missing" ? "官方 MCP" : "public-list-refused");
    expect(h.adapter.syncPlatformPortraits).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled();
  });
  it.each(["accepted", "missing", "rejected"])("delegates deletion and cache mutation exclusively to official verified service: %s", async scenario => {
    const official = scenario === "missing" ? undefined : { deletePortraits: vi.fn(async () => { if (scenario === "rejected") throw Error("portrait-delete-refused"); return { requestedIds: ["portrait-local"], deletedIds: ["portrait-local"], alreadyAbsentIds: [] }; }) }, h = harness(official);
    const action = () => h.invoke(IPC.portraitsPlatformDelete, "local", ["portrait-local"]);
    if (scenario === "accepted") { expect(await action()).toHaveProperty("deletedIds", ["portrait-local"]); expect(official!.deletePortraits).toHaveBeenCalledWith("local", ["portrait-local"], expect.any(Function)); }
    else await expect(action()).rejects.toThrow(scenario === "missing" ? "官方 MCP" : "portrait-delete-refused");
    expect(h.adapter.deletePlatformPortraits).not.toHaveBeenCalled(); expect(h.platform.withAutomationViewport).not.toHaveBeenCalled(); expect(h.service.markPlatformPortraitsDeleted).not.toHaveBeenCalled();
  });
});
