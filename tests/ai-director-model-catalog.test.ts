import { describe, expect, it, vi } from "vitest";
import { pullDirectorModels } from "../src/main/ai/model-catalog";

const url = "https://example.test/v1";
describe("Director model catalog", () => {
  it("only reads the configured endpoint and returns distinct valid IDs", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [
      { id: "router/sol:high" }, { id: "model-b" }, { id: "model-b" }, { id: "invalid model" }, { object: "model" },
    ] }));
    await expect(pullDirectorModels(url, "test-key", request)).resolves.toEqual(["model-b", "router/sol:high"]);
    expect(request).toHaveBeenCalledWith(url + "/models", expect.objectContaining({ method: "GET", redirect: "error", headers: expect.objectContaining({ Authorization: "Bearer test-key" }) }));
  });
  it("does not reflect provider errors or accept an oversized catalog", async () => {
    const large = new Response("x".repeat(1024 * 1024 + 1));
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("echoed test-key", { status: 401 })).mockResolvedValueOnce(large);
    for (let i = 0; i < 2; i++) await expect(pullDirectorModels(url, "test-key", request)).rejects.toThrow("无法读取 AI 服务模型目录");
  });
});

