import { describe, expect, it, vi } from "vitest";
import { officialRejection } from "../src/main/official-mcp/rejection";
import { retryOfficialRead } from "../src/main/official-mcp/read-retry";
import { toolData } from "../src/main/official-mcp/transport";

const privateText = "secret-token private-project https://example.invalid/?token=do-not-echo";
describe("fixed API dependency rejection without executing its prerequisite", () => {
  it.each([
    { error_code: "api_dependency_unmet", message: privateText },
    { structuredContent: { error: { code: "API_DEPENDENCY_UNMET", message: privateText } } },
    { content: [{ type: "text", text: JSON.stringify({ error_code: "api_dependency_unmet", message: privateText }) }] },
  ])("projects only the recognized machine code and fixed explanation", value => {
    const error = officialRejection(value, "blue_exec_api", "t2v_session_task_query");
    expect(error.code).toBe("OFFICIAL_MCP_REJECTED");
    expect(error.details).toEqual({ officialFailure: { stage: "blue_exec_api", reason: "dependency", serverCode: "API_DEPENDENCY_UNMET" } });
    expect(error.message).toContain("前置条件尚未满足");
    expect(error.message).toContain("未自动执行前置操作或提交生成");
    expect(error.message).not.toContain(privateText); expect(JSON.stringify(error.details)).not.toContain(privateText);
  });
  it("does not classify lookalike codes or conflicting envelopes as permission to degrade", () => {
    for (const code of ["NOT_API_DEPENDENCY_UNMET", "API_DEPENDENCY_UNMET_EXTRA", "api_dependency_unmet private-id"]) {
      expect(officialRejection({ code, message: privateText }).details).toEqual({ officialFailure: { reason: "unknown" } });
    }
    expect(officialRejection({ code: "API_DEPENDENCY_UNMET", error: { code: "PERMISSION_DENIED" } }).details)
      .toEqual({ officialFailure: { reason: "unknown" } });
  });
  it("retains the exact rejected code and no-retry behavior at the real tool decoder", async () => {
    const read = vi.fn(async () => toolData({ isError: true, structuredContent: { error_code: "api_dependency_unmet", message: privateText } }, "blue_exec_api", "t2v_session_task_query"));
    const wait = vi.fn(async () => {});
    await expect(retryOfficialRead(read, () => {}, wait)).rejects.toMatchObject({ code: "OFFICIAL_MCP_REJECTED",
      details: { officialFailure: { reason: "dependency", serverCode: "API_DEPENDENCY_UNMET" } } });
    expect(read).toHaveBeenCalledTimes(1); expect(wait).not.toHaveBeenCalled();
  });
});
