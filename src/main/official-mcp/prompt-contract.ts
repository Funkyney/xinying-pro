import type { JsonObject } from "./transport";

/** The live create API normalizes prompt for both generation and history.
 * Optional frontend aliases must not become mandatory agent fields. */
export function officialPromptHistoryContractFailure(properties: JsonObject): string | null {
  const declared = (name: string) => Object.hasOwn(properties, name) && (properties[name] === true
    || properties[name] && typeof properties[name] === "object" && !Array.isArray(properties[name]));
  return declared("prompt") ? null
    : "官方生成接口未明确声明 prompt 提示词入口；保留原文，未猜测字段或发送生成请求";
}

/** Model input limits supplement, never replace, the complete request-schema
 * validation. Check them before acquiring a lease or uploading references.
 * JSON Schema string lengths count Unicode code points, not UTF-16 units.
 * Neither whitespace nor the approved prompt is rewritten here. */
export function officialPromptContractFailure(prompt: string, property: unknown, slots: unknown, modelVariant?: unknown): string | null {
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
  if (bounds.every(([minimum, maximum]) => minimum === undefined && maximum === undefined)) return officialVideoPromptFailure(prompt, modelVariant);
  let length = 0;
  for (const _character of prompt) length++;
  for (const [minimum, maximum] of bounds) {
    if (minimum !== undefined && length < minimum || maximum !== undefined && length > maximum) {
      return "提示词长度不符合当前官方模型或接口限制，未裁剪或改写原文";
    }
  }
  return officialVideoPromptFailure(prompt, modelVariant);
}

/** Exact-model, non-mutating budget check from the official Kling 4.5 slot
 * declaration: English 52,000; non-English 22,000; mixed text consumes both
 * proportional budgets. ASCII is the conservative English budget; every
 * other Unicode code point (including an emoji) uses the non-English budget.
 * Integer arithmetic keeps the mixed boundary exact, without trimming text. */
export function officialVideoPromptFailure(prompt: string, modelVariant: unknown): string | null {
  if (modelVariant !== "kling-v4-5-preview:img2video") return null;
  let english = 0, nonEnglish = 0;
  for (const character of prompt) {
    if (character.codePointAt(0)! <= 0x7f) english++; else nonEnglish++;
    if (english * 22_000 + nonEnglish * 52_000 > 52_000 * 22_000) {
      return "可灵 4.5 提示词超过英文 52000／非英文 22000 字符的混合额度；按 ASCII／非 ASCII 字符保守校验，未裁剪或改写原文";
    }
  }
  return null;
}
