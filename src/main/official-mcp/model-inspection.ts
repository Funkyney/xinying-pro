import type { OfficialMcpContractInspection, Project } from "../../shared/contracts";
import type { JsonObject } from "./transport";
import { officialToolOption } from "./boolean-options";
import { officialModelCandidates } from "./model-selection";

type ModelObservation = NonNullable<OfficialMcpContractInspection["model"]>;
const fields: OfficialMcpContractInspection["declaredFields"] = ["auto_portrait_audit", "web_search", "output_format", "prompt_optimizer", "enhance_video_hd", "is_draft"];
const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Whitelist declarations from the SAME model catalog used by submission.
 * Never serialize its raw schema/metadata, infer support from a name, approve
 * a request, or change a selected toggle to match the model's default. */
export function inspectOfficialModelContract(project: Pick<Project, "id" | "modelName" | "mode">, models: JsonObject[]): ModelObservation {
  const base: ModelObservation = { localProjectId: project.id, modelName: project.modelName, mode: project.mode, modelVariant: null, features: [] };
  const unavailable = (unavailableReason: string): ModelObservation => ({ ...base, unavailableReason });
  const matches = officialModelCandidates(models, project.modelName, project.mode);
  if (matches.length !== 1) return unavailable("官方目录未唯一匹配当前模型与模式，未推断模型能力");
  const model = matches[0];
  if (model.model_variant.length > 192 || !record(model.agent_schema?.params) || !Array.isArray(model.function_list)) return unavailable("官方模型未返回可核对的参数和功能声明");
  const functions = model.function_list.filter((item: unknown) => record(item) && typeof item.inner_task_type === "string"
    && model.model_variant.endsWith(`:${item.inner_task_type}`));
  if (functions.length !== 1 || !record(functions[0].outputConfig)) return unavailable("官方模型未唯一声明当前模式的输出设置");
  const params = model.agent_schema.params, output = functions[0].outputConfig;
  const network = officialToolOption(output.toolList, "web_search");
  const specs: JsonObject = { ...output, is_draft: params.is_draft, output_format: params.output_format,
    web_search: network.valid ? network.spec : undefined };
  return { ...base, modelVariant: model.model_variant, features: fields.map(field => {
    const spec = specs[field];
    return { field, supported: record(spec) && typeof spec.supported === "boolean" ? spec.supported : null,
      ...(record(spec) && (typeof spec.default === "boolean" || field === "output_format" && typeof spec.default === "string" && spec.default.length <= 32)
        ? { defaultValue: spec.default as boolean | string } : {}),
      ...(field === "output_format" && record(spec) && Array.isArray(spec.options) && spec.options.length <= 16
        && spec.options.every((item: unknown) => typeof item === "string" && item.length <= 32) ? { options: [...spec.options] as string[] } : {}),
    };
  }) };
}

export function officialModelCategory(mode: Project["mode"] | unknown): string {
  return mode === "image-generation" ? "图像生成" : mode === "text-to-video" ? "文生视频"
    : mode === "image-to-video" || mode === "first-last-frame" ? "首/尾帧生视频" : "参考生视频";
}
