import type { GenerationCapabilities, ProjectMode } from "../../shared/contracts";
import type { JsonObject } from "./transport";
import { officialToolOption, setOfficialBooleanOption } from "./boolean-options";
import { officialCreatePlanningContract } from "./documented-history";
import { officialModelCandidates } from "./model-selection";
import { validateOfficialRequest } from "./request-contract";
import { setOfficialNetworkOption } from "./network-option";
import { setOfficialSmartBalanceOption } from "./smart-balance-option";

type Transmission = NonNullable<GenerationCapabilities["models"][number]["optionTransmission"]>;
type Method = Transmission["networkEnabled"]["on"];
const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Inspect two settings using the same projection/default rules as the planner.
 * The tools[] mapping is limited to a live-verified exact model; catalog support
 * alone never establishes a CREATE path or enables an unverified alias.
 * This read-only UI observation is not a full request or submission gate. */
export function inspectOfficialOptionTransmission(name: string, mode: ProjectMode, models: JsonObject[], document: JsonObject | null): Transmission {
  const unknown = (): Transmission => ({ networkEnabled: { on: "unconfirmed", off: "unconfirmed" }, smartBalance: { on: "unconfirmed", off: "unconfirmed" } });
  const contract = document && officialCreatePlanningContract(document);
  const matches = officialModelCandidates(models, name, mode);
  if (!contract || matches.length !== 1) return unknown();
  const model = matches[0];
  if (!Array.isArray(model.function_list)) return unknown();
  const functions = model.function_list.filter((item: unknown) => record(item) && typeof item.inner_task_type === "string"
    && model.model_variant.endsWith(`:${item.inner_task_type}`));
  if (functions.length !== 1 || !record(functions[0].outputConfig)) return unknown();
  const output = functions[0].outputConfig;
  const network = officialToolOption(output.toolList, "web_search");
  function inspect(field: string, spec: unknown, requested: boolean): Method {
    const body: JsonObject = {};
    const property = contract!.properties[field];
    if (!setOfficialBooleanOption(body, field, requested, spec, property)) return "unconfirmed";
    if (Object.hasOwn(body, field)) {
      // The projected field may explicitly forbid one boolean (const, enum,
      // type, etc.). It must not be advertised as a two-way request switch.
      return validateOfficialRequest({ type: "object", properties: { [field]: property }, additionalProperties: false }, body)
        ? "unconfirmed" : "request-field";
    }
    return record(spec) && typeof spec.default === "boolean" ? "declared-default" : "fixed-off";
  }
  function inspectNetwork(requested: boolean): Method {
    if (!network.valid) return "unconfirmed";
    const body: JsonObject = {};
    if (!setOfficialNetworkOption(body, requested, model, contract!.properties, network.spec)) return "unconfirmed";
    if (Object.hasOwn(body, "tools")) return "verified-field";
    return inspect("web_search", network.spec, requested);
  }
  function inspectBalance(requested: boolean): Method {
    const body: JsonObject = {};
    if (!setOfficialSmartBalanceOption(body, requested, model, contract!.properties, output.enhance_video_hd)) return "unconfirmed";
    if (Object.hasOwn(body, "enhance_video_hd")) return Object.hasOwn(contract!.properties, "enhance_video_hd") ? "request-field" : "verified-field";
    return inspect("enhance_video_hd", output.enhance_video_hd, requested);
  }
  return {
    networkEnabled: { on: inspectNetwork(true), off: inspectNetwork(false) },
    smartBalance: mode === "image-generation" ? { on: "unconfirmed", off: "fixed-off" }
      : { on: inspectBalance(true), off: inspectBalance(false) },
  };
}
