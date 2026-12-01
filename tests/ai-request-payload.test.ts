import { describe, expect, it } from "vitest";
import { AI_REQUEST_PAYLOAD_FIELDS, numericAiRequestPayload, summarizeAiRequestPayload } from "../src/main/ai/request-payload";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");
const summarize = (body: Record<string, any>) => summarizeAiRequestPayload(body, JSON.stringify(body));

describe("content-free outgoing request shape", () => {
  it("counts actual UTF-8 JSON bytes without mutating or retaining private content", () => {
    const body = { model: "gpt-6.1-sol", instructions: "仅中文🙂", tools: [], input: [
      { type: "message", role: "developer", content: [{ type: "input_text", text: "private-system" }] },
      { role: "user", content: [{ type: "input_text", text: "C:/private/brief.txt" }, { type: "input_image", image_url: "data:image/png;base64,private-image" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "private-answer" }] },
      { type: "function_call", arguments: '{"secret":"private-args"}' },
      { type: "function_call_output", output: "private-tool-result" },
      { type: "reasoning", encrypted_content: "private-encrypted" },
    ] };
    const before = structuredClone(body), shape = summarize(body);
    expect(body).toEqual(before);
    expect(shape).toEqual({ bytes: bytes(body), instructionBytes: bytes(body.instructions) + bytes(body.input[0]), messageBytes: bytes(body.input[1]) + bytes(body.input[2]),
      toolSchemaBytes: 2, toolResultBytes: bytes(body.input[4]), otherInputBytes: bytes(body.input[3]) + bytes(body.input[5]), inputItems: 6, imageParts: 1, toolDefinitions: 0, repeatedExactToolDefinitions: 0 });
    expect(Object.keys(shape).sort()).toEqual([...AI_REQUEST_PAYLOAD_FIELDS].sort());
    expect(Object.values(shape).every(value => typeof value === "number")).toBe(true);
    expect(JSON.stringify(shape)).not.toMatch(/private|secret|data:|brief|image_url/);
    expect(shape.bytes).toBeGreaterThan(JSON.stringify(body).length);
    expect(numericAiRequestPayload(shape)).toEqual(shape);
  });

  it("measures current and historical schemas without removing/reordering them or declaring different schemas duplicates", () => {
    const read = { type: "function", name: "read_file", parameters: { type: "object" } };
    const tools = [{ type: "namespace", name: "mcp__xinying_pro", tools: [read] }];
    const body = { tools, input: [
      { type: "additional_tools", tools },
      { type: "additional_tools", tools: [{ type: "namespace", name: "mcp__xinying_pro", tools: [{ ...read, description: "a different version" }] }] },
      { type: "additional_tools", tools: [{ type: "namespace", name: "different", tools: [read] }] },
    ] };
    const before = JSON.stringify(body), shape = summarize(body);
    expect(shape.toolSchemaBytes).toBe(bytes(tools) + body.input.reduce((sum, item) => sum + bytes(item), 0));
    expect(shape).toMatchObject({ toolDefinitions: 4, repeatedExactToolDefinitions: 1, inputItems: 3, imageParts: 0 });
    expect(JSON.stringify(body)).toBe(before);
  });

  it("distinguishes system messages, tool image blocks, ordinary text and non-message input", () => {
    const body = { input: [{ type: "message", role: "system", content: "do not expose" },
      { type: "function_call_output", output: [{ type: "image", data: "in-memory-only" }, { type: "text", text: '{"type":"input_image"}' }] },
      { type: "message", role: "user", content: [{ type: "output_image", data: "in-memory-only" }] }, null] };
    expect(summarize(body)).toMatchObject({ instructionBytes: bytes(body.input[0]), toolResultBytes: bytes(body.input[1]), messageBytes: bytes(body.input[2]), otherInputBytes: 4, imageParts: 2 });
    expect(summarize({ input: "中文" })).toMatchObject({ messageBytes: bytes("中文"), inputItems: 1, imageParts: 0 });
    expect(summarize({})).toMatchObject({ instructionBytes: 0, messageBytes: 0, inputItems: 0, imageParts: 0 });
  });

  it("projects only numeric whitelist fields and rejects invalid, inconsistent or overflowing observations", () => {
    const shape = summarize({ input: "hello" });
    const extended = { ...shape, prompt: "private", path: "private", Authorization: "private", args: { key: "private" } };
    expect(numericAiRequestPayload(extended)).toEqual(shape);
    for (const value of [-1, NaN, Infinity, 0.1, Number.MAX_SAFE_INTEGER + 1, "secret", null, undefined]) expect(numericAiRequestPayload({ ...shape, bytes: value } as any)).toBeNull();
    expect(numericAiRequestPayload({ ...shape, toolDefinitions: 0, repeatedExactToolDefinitions: 1 })).toBeNull();
    expect(numericAiRequestPayload({ ...shape, bytes: 1 })).toBeNull();
  });

  it("bounds image traversal rather than changing or truncating a large request", () => {
    const body = { input: [{ type: "message", role: "user", content: Array.from({ length: 100_001 }, () => null) }] };
    const before = JSON.stringify(body);
    expect(() => summarizeAiRequestPayload(body, before)).toThrow("结构统计超出上限");
    expect(JSON.stringify(body)).toBe(before);
  });
});
