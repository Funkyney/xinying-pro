import type { AiRequestPayloadShape } from "../../shared/ai-contracts";

export const AI_REQUEST_PAYLOAD_FIELDS = ["bytes", "instructionBytes", "messageBytes", "toolSchemaBytes", "toolResultBytes", "otherInputBytes", "inputItems", "imageParts", "toolDefinitions", "repeatedExactToolDefinitions"] as const satisfies readonly (keyof AiRequestPayloadShape)[];
const byteLength = (value: unknown): number => value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value), "utf8");
const object = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

/** Pure numerical projection of the already-filtered outgoing JSON. No logging,
 * hashing of private text, file/network access, mutation or token estimation. */
export function summarizeAiRequestPayload(body: Record<string, any>, serialized: string): AiRequestPayloadShape {
  const shape: AiRequestPayloadShape = { bytes: Buffer.byteLength(serialized, "utf8"), instructionBytes: byteLength(body.instructions), messageBytes: 0,
    toolSchemaBytes: byteLength(body.tools), toolResultBytes: 0, otherInputBytes: 0, inputItems: 0, imageParts: 0, toolDefinitions: 0, repeatedExactToolDefinitions: 0 };
  const definitions = new Set<string>();
  const tools = (items: unknown, namespace?: string): void => {
    if (!Array.isArray(items)) return;
    for (const tool of items) {
      if (!object(tool)) continue;
      if (tool.type === "namespace") { tools(tool.tools, tool.name); continue; }
      shape.toolDefinitions++;
      // Compare only in transient memory, including namespace and the entire
      // definition. No names/schema strings or fingerprints leave this function.
      const identity = JSON.stringify([namespace ?? null, tool]);
      if (definitions.has(identity)) shape.repeatedExactToolDefinitions++; else definitions.add(identity);
    }
  };
  tools(body.tools);
  const imageRoots: unknown[] = [];
  if (Array.isArray(body.input)) {
    if (body.input.length > 100_000) throw new Error("AI 请求结构统计超出上限");
    shape.inputItems = body.input.length;
    for (const item of body.input) {
      if (object(item) && item.type === "additional_tools") { shape.toolSchemaBytes += byteLength(item); tools(item.tools); continue; }
      const size = byteLength(item);
      if (object(item) && (item.type === "message" || (!item.type && typeof item.role === "string"))) {
        if (["developer", "system"].includes(item.role)) shape.instructionBytes += size; else shape.messageBytes += size;
      } else if (object(item) && ["function_call_output", "custom_tool_call_output"].includes(item.type)) shape.toolResultBytes += size;
      else shape.otherInputBytes += size;
      imageRoots.push(item);
    }
  } else if (body.input !== undefined) { shape.messageBytes = byteLength(body.input); shape.inputItems = 1; }
  // Iterative and bounded: diagnostic work cannot recurse through deeply nested
  // user content. Failure is caught by the bridge and never changes inference.
  let visited = 0;
  while (imageRoots.length) {
    if (++visited > 100_000) throw new Error("AI 请求结构统计超出上限");
    const value = imageRoots.pop();
    if (Array.isArray(value)) { for (const child of value) { if (imageRoots.length >= 100_000) throw new Error("AI 请求结构统计超出上限"); imageRoots.push(child); } }
    else if (object(value)) {
      if (["input_image", "output_image", "image"].includes(value.type)) shape.imageParts++;
      for (const child of Object.values(value)) if (child !== null && typeof child === "object") imageRoots.push(child);
    }
  }
  return shape;
}

/** Fixed-field validation/projection before local persistence. Optional observers
 * cannot smuggle strings or arbitrary keys into durable execution records. */
export function numericAiRequestPayload(value: AiRequestPayloadShape): AiRequestPayloadShape | null {
  const result = {} as AiRequestPayloadShape;
  for (const key of AI_REQUEST_PAYLOAD_FIELDS) {
    const number = value?.[key];
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 0) return null;
    result[key] = number;
  }
  if (result.repeatedExactToolDefinitions > result.toolDefinitions || result.instructionBytes + result.messageBytes + result.toolSchemaBytes + result.toolResultBytes + result.otherInputBytes > result.bytes) return null;
  return result;
}
