import { AppError } from "../../core/errors";
import type { OfficialContext } from "./plan";

const required = ["context_ref", "project_id", "avp_session_id"] as const;
const optional = ["project_name", "mode"] as const;
const limits = { context_ref: 8192, project_id: 1024, avp_session_id: 1024, project_name: 512, mode: 64 };
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const validString = (value: unknown, limit: number): value is string => typeof value === "string" && value.length > 0
  && value.length <= limit && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);

/** Parse only the documented root envelope. Never search arbitrary nested
 * objects for a plausible context or retain upstream metadata/credentials. */
export function parseOfficialContextResponse(result: unknown): OfficialContext | null {
  const invalid = (reason: string, fields: readonly string[] = []): never => {
    // All reason/field values are local constants, never upstream text.
    const hint = reason === "missing-active-context" ? "缺少 active_context" : reason === "invalid-active-context" ? "active_context 类型不正确" : `会话字段不完整或格式不正确（${fields.join("、")}）`;
    throw new AppError("OFFICIAL_CONTEXT_INVALID_RESPONSE", `官方会话响应无法验证：${hint}；这不代表会话已过期，未新建或切换工作区`, { stage: "context", reason, fields: [...fields] });
  };
  if (!object(result) || !Object.hasOwn(result, "active_context")) return invalid("missing-active-context");
  const current = result.active_context;
  if (current === null) return null;
  if (!object(current)) return invalid("invalid-active-context");
  const invalidFields: string[] = required.filter(key => !Object.hasOwn(current, key) || !validString(current[key], limits[key]));
  for (const key of optional) if (Object.hasOwn(current, key) && !validString(current[key], limits[key])) invalidFields.push(key);
  if (invalidFields.length) return invalid("invalid-context-fields", invalidFields);
  const context: OfficialContext = { context_ref: current.context_ref as string, project_id: current.project_id as string, avp_session_id: current.avp_session_id as string };
  for (const key of optional) if (Object.hasOwn(current, key)) context[key] = current[key];
  return context;
}
