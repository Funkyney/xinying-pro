import type { JsonObject } from "./transport";

/** Official TEXT2VIDEO supplemental contract: generation uses prompt, while
 * history displays text. Both must carry the identical approved string.
 * A permissive additionalProperties rule or a nested-only text property
 * is not a declaration of this root API field. Never invent an entrance. */
export function officialPromptHistoryContractFailure(properties: JsonObject): string | null {
  const declared = (name: string) => Object.hasOwn(properties, name) && (properties[name] === true
    || properties[name] && typeof properties[name] === "object" && !Array.isArray(properties[name]));
  return declared("prompt") && declared("text") ? null
    : "官方生成接口未同时明确声明 prompt/text 提示词入口；保留原文，未发送缺少历史回显的请求";
}

/** Model input limits supplement, never replace, the complete request-schema
 * validation. Check them before acquiring a lease or uploading references.
 * JSON Schema string lengths count Unicode code points, not UTF-16 units.
 * Neither whitespace nor the approved prompt is rewritten here. */
export function officialPromptContractFailure(prompt: string, property: unknown, slots: unknown): string | null {
  const invalid = "官方模型提示词契约不完整或有歧义，未猜测长度或采用默认值";
  if (!Array.isArray(slots) || slots.some(slot => !slot || typeof slot !== "object" || Array.isArray(slot)
    || typeof slot.slot !== "string" || !slot.slot.trim())) return invalid;
  const declarations = slots.filter(slot => slot.slot === "prompt");
  if (declarations.length !== 1) return invalid;
  const model = declarations[0] as JsonObject;
  const request = property && typeof property === "object" && !Array.isArray(property) ? property as JsonObject : {};
  const bounds = [[model.min_length, model.max_length], [request.minLength, request.maxLength]];
  for (const [minimum, maximum] of bounds) {
    if ([minimum, maximum].some(value => value !== undefined && (!Number.isSafeInteger(value) || value < 0))) return invalid;
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) return invalid;
  }
  if (bounds.every(([minimum, maximum]) => minimum === undefined && maximum === undefined)) return null;
  let length = 0;
  for (const _character of prompt) length++;
  for (const [minimum, maximum] of bounds) {
    if (minimum !== undefined && length < minimum || maximum !== undefined && length > maximum) {
      return "提示词长度不符合当前官方模型或接口限制，未裁剪或改写原文";
    }
  }
  return null;
}
