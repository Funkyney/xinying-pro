import { AppError } from "../../core/errors";
import { validDraftResolution, validDraftTaskId, type DraftUpgradeInput } from "../../shared/draft-upgrade";
import type { OfficialContext } from "./plan";
import { officialRequestProperties, validateOfficialRequest } from "./request-contract";
import type { JsonObject } from "./transport";

export function validateDraftUpgradeInput(input: DraftUpgradeInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).sort().join() !== "projectId,resolution,taskId"
    || typeof input.projectId !== "string" || !input.projectId || input.projectId.length > 256
    || !validDraftTaskId(input.taskId) || !validDraftResolution(input.resolution)) {
    throw new AppError("DRAFT_UPGRADE_INPUT", "样片升级参数无效，请选择原样片及 1080P／4K");
  }
}

/** Current model declaration + original complete request schema remain binding.
 * Stale prose saying '1080p only' is not a schema constraint: official public
 * client and the 2026-12-04 real MCP receipt establish the draft/4k path. */
export function planDraftUpgrade(input: DraftUpgradeInput, context: OfficialContext, detail: JsonObject, models: JsonObject[], document: JsonObject) {
  validateDraftUpgradeInput(input);
  const fail = (message: string): never => { throw new AppError("DRAFT_UPGRADE_UNAVAILABLE", `${message}；未上传、重新生成或改走网页`); };
  if (detail.code !== undefined && detail.code !== 0 && detail.code !== "0" || detail.status === "fail"
    || detail.success === false || !Array.isArray(detail.data) || detail.data.length !== 1
    || detail.data[0]?.task_id !== input.taskId) fail("未查到唯一的原样片任务");
  const row = detail.data[0], original = row.input_params;
  if (!original || typeof original !== "object" || Array.isArray(original)
    || [detail, row, original].some(value => value.project_id != null && value.project_id !== context.project_id)) fail("原样片的项目或参数无法核实");
  if (row.is_draft !== true || original.is_draft !== true) fail("该任务不是官方样片");
  if (row.status !== "SUCCESS" || row.current_draft_valid !== true) fail(row.current_draft_valid === false ? "样片已超过有效期，不能升级" : "样片尚未成功或有效期尚未确认");
  const engineId = row.result?.id, code = row.result?.model, mode = original.inner_task_type;
  if (typeof engineId !== "string" || !engineId || engineId.length > 256 || typeof code !== "string" || typeof mode !== "string") fail("原样片的模型或底层任务编号缺失");
  const variants = models.filter(model => model.code === code && model.model_variant === `${code}:${mode}`);
  if (variants.length !== 1) fail("模型目录未唯一确认原样片模型，不能更换模型升级");
  const model = variants[0], params = model.agent_schema?.params;
  if (params?.is_draft?.supported !== true || !Array.isArray(params.resolution?.options)
    || !params.resolution.options.some((value: unknown) => typeof value === "string" && value.toLowerCase() === input.resolution)) fail("原模型当前未声明所选升级分辨率");
  const body = { model_variant: model.model_variant, project_id: context.project_id, avp_session_id: context.avp_session_id,
    is_final_from_draft: true, original_task_id: input.taskId, resolution: input.resolution };
  const properties = officialRequestProperties(document.request_schema);
  if (document.operation !== "create" || !properties || !Object.keys(body).every(key => Object.hasOwn(properties, key))
    || validateOfficialRequest(document.request_schema, body)) fail("官方样片升级请求契约不支持当前参数");
  return { body, engineId, modelName: model.model_name as string,
    aspectRatio: typeof original.aspect === "string" ? original.aspect : "",
    duration: typeof row.result.duration === "number" ? row.result.duration : undefined,
    requiredReadback: { draft_upgrade: { engineId, resolution: input.resolution } } };
}
