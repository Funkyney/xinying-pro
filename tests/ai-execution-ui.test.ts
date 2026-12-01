// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiExecutionDetails } from "../src/renderer/AiExecutionDetails";
import { AI_MODEL, type AiExecutionRecord } from "../src/shared/ai-contracts";

const record = (): AiExecutionRecord => ({ id: "execution", conversationId: "conversation", model: AI_MODEL, revision: 1, status: "completed", startedAt: "", updatedAt: "", elapsedMs: 1200,
  stages: [{ name: "agent", elapsedMs: 1200 }], tools: [], modelRequests: { attempted: 3, completed: 3, failed: 0, interrupted: 0, unknown: 0, pending: 0, elapsedMs: 1000,
    input: { tokens: 200, reportedRequests: 3 }, output: { tokens: 10, reportedRequests: 3 }, cached: { tokens: 100, reportedRequests: 3 } } });
const render = (value: AiExecutionRecord) => { const host = document.createElement("div"); host.innerHTML = renderToStaticMarkup(createElement(AiExecutionDetails, { record: value })); return host; };

describe("optional content-free execution payload display", () => {
  it("does not fabricate payload measurements on old records and keeps the existing details collapsed", () => {
    const host = render(record());
    expect(host.querySelector(".ai-execution-payload")).toBeNull(); expect(host.querySelector("details")!.open).toBe(false);
    expect(host.textContent).toContain("输入 Token"); expect(host.textContent).toContain("缓存属于输入的一部分");
  });
  it("shows byte units and partial coverage separately from actual token usage, collapsed within execution details", () => {
    const value = record(); value.modelRequests.payload = { reportedRequests: 2, bytes: 3 * 1024 * 1024, maxRequestBytes: 2 * 1024 * 1024,
      instructionBytes: 1024, messageBytes: 512, toolSchemaBytes: 2048, toolResultBytes: 120, otherInputBytes: 0, inputItems: 12, imageParts: 2, toolDefinitions: 28, repeatedExactToolDefinitions: 0 };
    const host = render(value), payload = host.querySelector<HTMLDetailsElement>(".ai-execution-payload")!;
    expect(host.querySelector("details")!.open).toBe(false); expect(payload.open).toBe(false);
    expect(payload.querySelector("summary")!.textContent).toBe("请求结构 · 累计 3.00 MiB · 观测 2/3 次");
    expect(payload.textContent).toContain("2.00 MiB"); expect(payload.textContent).toContain("1.0 KiB"); expect(payload.textContent).toContain("512 B");
    expect(payload.textContent).toContain("不是 Token"); expect(payload.textContent).toContain("只保存数字");
    expect(payload.textContent).toContain("图像字节也不等于图像 Token");
    expect(host.querySelector(".ai-execution-tokens")!.textContent).toContain("200");
    expect(payload.textContent).not.toMatch(/[A-Z]:\\|Bearer|data:image|sk-/);
  });
});
