import { describe, expect, it, vi } from "vitest";
import { OfficialRuntime } from "../src/main/official-mcp/runtime";
import path from "node:path";

const lease = { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "fixture-lease" };
const file = path.resolve("素材", "图 1.png");
describe("official Runtime upload boundary", () => {
  function runtime(output: unknown) {
    const instance = new OfficialRuntime(path.resolve("fixture-profile"));
    vi.spyOn(instance, "available").mockResolvedValue(true);
    const run = vi.spyOn(instance as any, "run").mockResolvedValue(typeof output === "string" ? output : JSON.stringify(output));
    return { instance, run };
  }
  it("passes the lease through stdin and keeps file paths out of MCP JSON", async () => {
    const { instance, run } = runtime({ data: { material_id: 42 } });
    expect(await instance.upload(file, lease)).toBe(42);
    const [, args, stdin] = run.mock.calls[0];
    expect(args).not.toContain("--runtime-only"); expect(args).toContain("--runtime-lease-stdin");
    expect(args[0]).toContain("official-runtime");
    expect(args).toContain(file); expect(args).not.toContain(lease.runtime_lease);
    expect(stdin).toBe(`${lease.runtime_lease}\n`);
  });
  it.each([undefined, "https://attacker.invalid/runtime", "https://user:pass@www.blueaivideo.com/runtime", "https://www.blueaivideo.com/runtime#secret"])("rejects invalid or untrusted endpoints before spawning: %s", async endpoint => {
    const { instance, run } = runtime({ material_id: 42 });
    await expect(instance.upload(file, { ...lease, runtime_endpoint: endpoint })).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_LEASE_INVALID" });
    expect(run).not.toHaveBeenCalled();
  });
  it.each(["not-json", null, [], { code: 500, material_id: 42 }, { success: false, material_id: 42 }, { status: "failed", material_id: 42 }, { material_id: "42" }, { material_id: -1 }])("requires a confirmed successful material receipt: %j", async output => {
    const { instance, run } = runtime(output);
    await expect(instance.upload(file, lease)).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_UNKNOWN" });
    expect(run).toHaveBeenCalledOnce();
  });
  it("does not reinterpret an unapproved relative file against the runtime directory", async () => {
    const { instance, run } = runtime({ material_id: 42 });
    await expect(instance.upload("relative.png", lease)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_FILE_INVALID" });
    expect(run).not.toHaveBeenCalled();
  });
});
