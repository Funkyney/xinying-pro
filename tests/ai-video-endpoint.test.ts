import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiMediaProcessor, type AiMediaReader } from "../src/main/ai/media";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiStore } from "../src/main/ai/store";
import { XinyingDatabase } from "../src/core/database";

const image = { data: "/9j/2Q==", mimeType: "image/jpeg" as const, width: 180, height: 320, originalWidth: 180, originalHeight: 320, warnings: [] };
const info = { kind: "video" as const, format: "mp4", durationSeconds: 4, width: 180, height: 320, warnings: [] };
let root: string | undefined, workspace: AiWorkspaceService | undefined, database: XinyingDatabase | undefined;
afterEach(async () => {
  await workspace?.drainPending(); database?.close(); workspace = undefined; database = undefined; vi.restoreAllMocks();
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-endpoint-test-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  root = undefined;
});
const mockProcessor = (behavior: "ok" | "missing" | "failure" = "ok") => {
  const processor = new AiMediaProcessor(), paths: string[] = [];
  const probe = vi.spyOn(processor, "probe").mockResolvedValue(info);
  const decode = vi.spyOn(processor, "image").mockResolvedValue(image);
  const execute = vi.spyOn(processor as any, "execute").mockImplementation(async (_name: unknown, value: unknown) => {
    const output = (value as string[]).at(-1)!; paths.push(output);
    if (behavior !== "missing") fs.writeFileSync(output, "synthetic-image", { flag: "wx" });
    if (behavior === "failure") throw new Error("fixture decoder failed at EOF");
    return Buffer.alloc(0);
  });
  return { processor, paths, probe, decode, execute };
};

describe("bounded true video endpoint extraction", () => {
  it.each(["first", "last"] as const)("uses EOF only for last and cleans its private %s image", async endpoint => {
    const { processor, execute, paths } = mockProcessor();
    const result = await processor.endpoint("snapshot.mp4", endpoint);
    expect(result).toMatchObject({ endpoint, extraction: endpoint === "last" ? "decode-to-eof" : "first-decoded-frame" });
    const args = execute.mock.calls[0][1] as string[];
    expect(args).not.toContain("-ss"); expect(args).not.toContain("-sseof");
    expect(args).toContain("-xerror"); expect(args).toContain("-nostdin"); expect(args).toContain("-n");
    expect(args.includes("-frames:v")).toBe(endpoint === "first");
    expect(args.slice(args.indexOf("-fps_mode"), args.indexOf("-fps_mode") + 2)).toEqual(["-fps_mode", "passthrough"]);
    expect(paths).toHaveLength(1); expect(fs.existsSync(path.dirname(paths[0]))).toBe(false);
    expect(result.warnings.join()).toContain("不代表人物审核");
  });
  it.each(["missing", "failure"] as const)("never returns an earlier image after %s, even when one exists", async behavior => {
    const { processor, decode, paths } = mockProcessor(behavior);
    await expect(processor.endpoint("snapshot.mp4", "last")).rejects.toThrow(behavior === "missing" ? "输出缺失" : "failed at EOF");
    expect(decode).not.toHaveBeenCalled(); expect(fs.existsSync(path.dirname(paths[0]))).toBe(false);
  });
  it("rejects invalid endpoints, audio, oversized dimensions and prior cancellation", async () => {
    const { processor, probe, execute } = mockProcessor();
    await expect(processor.endpoint("snapshot.mp4", "near-tail" as any)).rejects.toThrow("端点"); expect(probe).not.toHaveBeenCalled();
    probe.mockResolvedValueOnce({ kind: "audio", format: "wav", warnings: [] } as any);
    await expect(processor.endpoint("snapshot.mp4", "last")).rejects.toThrow("视频轨道");
    probe.mockResolvedValueOnce({ ...info, width: 40000, height: 40000 });
    await expect(processor.endpoint("snapshot.mp4", "last")).rejects.toThrow("4000万");
    const abort = new AbortController(); abort.abort();
    await expect(processor.endpoint("snapshot.mp4", "last", abort.signal)).rejects.toThrow("已停止"); expect(execute).not.toHaveBeenCalled();
  });
});

const setup = (endpoint?: AiMediaReader["endpoint"]) => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-endpoint-test-"));
  const content = path.join(root, "content"); fs.mkdirSync(content); const file = path.join(content, "clip.mp4"); fs.writeFileSync(file, "fixture-video");
  database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); const id = store.create().conversation.id;
  workspace = new AiWorkspaceService(store, database, undefined, { probe: vi.fn(), image: vi.fn(), frame: vi.fn(), endpoint });
  const grant = { root: content, mode: "read-only" as const, cloudAnalysis: false, platformUpload: false };
  workspace.grant(id, grant); return { id, file, content, grant, workspace };
};

describe("endpoint source snapshots and permission lifecycle", () => {
  it("requires cloud permission before copying and never needs upload/write permission", async () => {
    let snapshot = ""; const endpoint = vi.fn(async (file: string) => { snapshot = file; return { ...image, endpoint: "last" as const, extraction: "decode-to-eof" as const }; });
    const { workspace, id, file } = setup(endpoint);
    await expect(workspace.videoEndpoint(id, file, "last", true)).rejects.toThrow("云端"); expect(endpoint).not.toHaveBeenCalled();
    expect(await workspace.videoEndpoint(id, file, "last")).toMatchObject({ path: file, endpoint: "last" });
    expect(snapshot).not.toBe(file); expect(fs.existsSync(snapshot)).toBe(false); expect(fs.readFileSync(file, "utf8")).toBe("fixture-video");
  });
  it("does not fall back to a timestamp when endpoint support is absent", async () => {
    const { workspace, id, file } = setup();
    await expect(workspace.videoEndpoint(id, file, "last")).rejects.toThrow("未用附近抽样替代");
  });
  it.each(["change", "revoke", "stop"])("rejects late EOF pixels after %s and holds the snapshot until actual completion", async action => {
    let release!: () => void, snapshot = ""; let activeSignal!: AbortSignal;
    const { workspace, id, file } = setup(async (source, _endpoint, signal) => {
      snapshot = source; activeSignal = signal!; await new Promise<void>(resolve => { release = resolve; });
      return { ...image, endpoint: "last", extraction: "decode-to-eof" };
    });
    const pending = workspace.videoEndpoint(id, file, "last"), rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    if (action === "change") fs.writeFileSync(file, "different-video-source");
    if (action === "revoke") workspace.revoke(id);
    if (action === "stop") workspace.cancelPending(id);
    if (action !== "change") expect(activeSignal.aborted).toBe(true);
    let drained = false; const draining = workspace.drainPending().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); expect(fs.existsSync(snapshot)).toBe(true);
    release(); await rejected; await draining; expect(fs.existsSync(snapshot)).toBe(false);
  });
});
