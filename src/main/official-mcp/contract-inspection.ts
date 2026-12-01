import { AppError } from "../../core/errors";
import type { OfficialMcpContractInspection } from "../../shared/contracts";
import type { JsonObject } from "./transport";
import type { OfficialContext } from "./plan";
import { projectOfficialRequestProperties, surveyOfficialRequestDeclarations } from "./request-contract";

const fields = ["auto_portrait_audit", "web_search", "output_format", "prompt_optimizer", "enhance_video_hd", "is_draft"] as const;
const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Keep literal top-level declarations separate from the same unconditional
 * projection used by planning. Neither is a preflight or a support verdict.
 * Never infer MOV, audit behavior, model options or defaults from a field name. */
export function inspectOfficialCreateContract(document: JsonObject, context: OfficialContext): OfficialMcpContractInspection {
  const schema = document.request_schema;
  if (document.api_code !== "t2v_session_task_create" || document.operation !== "create" || !record(schema)
    || Buffer.byteLength(JSON.stringify(schema), "utf8") > 512 * 1024 || schema.properties !== undefined && !record(schema.properties)) {
    throw new AppError("OFFICIAL_CONTRACT_INSPECTION_INVALID", "官方生成接口未返回可核对的字段结构，未判断功能已开放");
  }
  const has = (properties: JsonObject | null | undefined, name: string) => Boolean(properties && Object.hasOwn(properties, name)
    && (properties[name] === true || record(properties[name])));
  const declared = (name: string) => has(schema.properties, name);
  const projection = projectOfficialRequestProperties(schema);
  const projected = projection.status === "resolved" ? projection.properties : null;
  if (!["prompt", "model_variant"].every(name => declared(name) || has(projected, name))) throw new AppError("OFFICIAL_CONTRACT_INSPECTION_INVALID", "官方生成接口缺少基础字段声明，未判断功能已开放");
  return { checkedAt: new Date().toISOString(), projectId: context.project_id, sessionId: context.avp_session_id,
    declaredFields: fields.filter(declared), requestProjection: projection.status === "unresolved" ? projection
      : { status: "resolved", declaredFields: fields.filter(name => has(projected, name)) },
    declarationSurvey: surveyOfficialRequestDeclarations(schema) };
}
