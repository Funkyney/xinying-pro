/** A bounded, non-secret description of a CREATE response, never a receipt.
 * Alternate identifier locations are diagnostics only. They must not authorize
 * acceptance, recovery, a retry or a second paid request. */
const valueKinds = ["missing", "null", "object", "array", "string", "number", "boolean", "other"] as const;
type ValueKind = typeof valueKinds[number];
const identifierPaths = ["data.data.base_task_id", "data.task_id", "task_id", "data.base_task_id", "data.data.task_id"] as const;
type IdentifierPath = typeof identifierPaths[number];
const codeKinds = ["absent", "zero-number", "zero-string", "nonzero-number", "nonzero-string", "other"] as const;
const statusKinds = ["absent", "success", "error", "fail", "failed", "other"] as const;
const successKinds = ["absent", "true", "false", "other"] as const;
const envelopePaths = ["root", "data", "data.data"] as const;
type Markers = { code: typeof codeKinds[number]; status: typeof statusKinds[number]; success: typeof successKinds[number] };
type EnvelopeObservation = { path: typeof envelopePaths[number]; markers: Markers; numericCode?: number };
const categories = ["business-failure", "unexpected-response-shape", "legacy-task-number", "legacy-task-number-invalid", "alternate-task-number", "missing-task-number"] as const;
export interface OfficialCreateResponseInspection {
  schemaVersion: 1;
  source: "t2v_session_task_create";
  confirmed: false;
  category: typeof categories[number];
  shapes: { root: ValueKind; data: ValueKind; nestedData: ValueKind };
  markers: Markers;
  envelopeObservations: EnvelopeObservation[];
  identifierObservations: Array<{ path: IdentifierPath; valueType: ValueKind; positiveInteger?: number }>;
}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const kind = (value: unknown, present: boolean): ValueKind => !present ? "missing" : value === null ? "null"
  : Array.isArray(value) ? "array" : ["object", "string", "number", "boolean"].includes(typeof value) ? typeof value as ValueKind : "other";
const ownValue = (value: unknown, key: string): [unknown, boolean] => object(value) && Object.hasOwn(value, key) ? [value[key], true] : [undefined, false];
function category(shapes: OfficialCreateResponseInspection["shapes"], envelopes: EnvelopeObservation[],
  observations: OfficialCreateResponseInspection["identifierObservations"]): OfficialCreateResponseInspection["category"] {
  if (envelopes.some(({ markers }) => !["absent", "zero-number", "zero-string"].includes(markers.code) || markers.success === "false"
    || ["error", "fail", "failed"].includes(markers.status))) return "business-failure";
  if (shapes.root !== "object") return "unexpected-response-shape";
  if (observations[0].positiveInteger !== undefined) return "legacy-task-number";
  if (observations[0].valueType !== "missing") return "legacy-task-number-invalid";
  return observations.slice(1).some(item => item.positiveInteger !== undefined) ? "alternate-task-number" : "missing-task-number";
}
function inspectMarkers(value: unknown): Markers {
  const rawCode = ownValue(value, "code")[0], rawStatus = ownValue(value, "status")[0], rawSuccess = ownValue(value, "success")[0];
  const status = typeof rawStatus === "string" ? rawStatus.toLowerCase() : undefined;
  return {
    code: rawCode === undefined ? "absent" : rawCode === 0 ? "zero-number" : rawCode === "0" ? "zero-string"
      : typeof rawCode === "number" ? "nonzero-number" : typeof rawCode === "string" ? "nonzero-string" : "other",
    status: rawStatus === undefined ? "absent" : status === "success" || status === "error" || status === "fail" || status === "failed" ? status : "other",
    success: rawSuccess === undefined ? "absent" : rawSuccess === true ? "true" : rawSuccess === false ? "false" : "other",
  };
}
// Only bounded machine codes, never arbitrary string codes, message fragments,
// request IDs or large numeric account identifiers. These are diagnostics only.
const numericCode = (value: unknown): number | undefined => typeof value === "number" && Number.isInteger(value)
  && value >= -32768 && value <= 65535 ? value : undefined;
export function inspectOfficialCreateResponse(value: unknown): OfficialCreateResponseInspection {
  const [data, hasData] = ownValue(value, "data"), [nestedData, hasNestedData] = ownValue(data, "data");
  const shapes = { root: kind(value, true), data: kind(data, hasData), nestedData: kind(nestedData, hasNestedData) };
  const envelopeObservations = [value, data, nestedData].map((envelope, index) => {
    const code = numericCode(ownValue(envelope, "code")[0]);
    return { path: envelopePaths[index], markers: inspectMarkers(envelope), ...(code !== undefined ? { numericCode: code } : {}) };
  });
  const markers = envelopeObservations[0].markers;
  const values = [ownValue(nestedData, "base_task_id"), ownValue(data, "task_id"), ownValue(value, "task_id"),
    ownValue(data, "base_task_id"), ownValue(nestedData, "task_id")];
  const identifierObservations = values.map(([candidate, present], index) => ({ path: identifierPaths[index], valueType: kind(candidate, present),
    ...(positive(candidate) ? { positiveInteger: candidate } : {}) }));
  return { schemaVersion: 1, source: "t2v_session_task_create", confirmed: false, category: category(shapes, envelopeObservations, identifierObservations),
    shapes, markers, envelopeObservations, identifierObservations };
}
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => object(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const member = <T extends readonly string[]>(values: T, value: unknown): value is T[number] => typeof value === "string" && values.includes(value);
/** Validate persisted summaries again at the export boundary. Reject raw extra
 * fields rather than attempting to redact an arbitrary stored response. */
export function safeOfficialCreateResponseInspection(value: unknown): OfficialCreateResponseInspection | null {
  if (!exact(value, ["schemaVersion", "source", "confirmed", "category", "shapes", "markers", "envelopeObservations", "identifierObservations"])
    || value.schemaVersion !== 1 || value.source !== "t2v_session_task_create" || value.confirmed !== false || !member(categories, value.category)
    || !exact(value.shapes, ["root", "data", "nestedData"]) || !member(valueKinds, value.shapes.root)
    || !member(valueKinds, value.shapes.data) || !member(valueKinds, value.shapes.nestedData)
    || !exact(value.markers, ["code", "status", "success"]) || !member(codeKinds, value.markers.code)
    || !member(statusKinds, value.markers.status) || !member(successKinds, value.markers.success)
    || !Array.isArray(value.envelopeObservations) || value.envelopeObservations.length !== envelopePaths.length
    || !Array.isArray(value.identifierObservations) || value.identifierObservations.length !== identifierPaths.length) return null;
  const envelopes: EnvelopeObservation[] = [];
  for (const [index, item] of value.envelopeObservations.entries()) {
    if (!exact(item, Object.hasOwn(item ?? {}, "numericCode") ? ["path", "markers", "numericCode"] : ["path", "markers"])
      || item.path !== envelopePaths[index] || !exact(item.markers, ["code", "status", "success"])
      || !member(codeKinds, item.markers.code) || !member(statusKinds, item.markers.status) || !member(successKinds, item.markers.success)
      || Object.hasOwn(item, "numericCode") && (numericCode(item.numericCode) === undefined
        || item.markers.code !== (item.numericCode === 0 ? "zero-number" : "nonzero-number"))) return null;
    envelopes.push({ path: envelopePaths[index], markers: { code: item.markers.code, status: item.markers.status, success: item.markers.success },
      ...(typeof item.numericCode === "number" ? { numericCode: item.numericCode } : {}) });
  }
  if (JSON.stringify(envelopes[0].markers) !== JSON.stringify({ code: value.markers.code, status: value.markers.status, success: value.markers.success })) return null;
  const observations: OfficialCreateResponseInspection["identifierObservations"] = [];
  for (const [index, item] of value.identifierObservations.entries()) {
    if (!object(item) || !exact(item, Object.hasOwn(item, "positiveInteger") ? ["path", "valueType", "positiveInteger"] : ["path", "valueType"])
      || item.path !== identifierPaths[index] || !member(valueKinds, item.valueType)
      || Object.hasOwn(item, "positiveInteger") && (item.valueType !== "number" || !positive(item.positiveInteger))) return null;
    observations.push({ path: identifierPaths[index], valueType: item.valueType, ...(positive(item.positiveInteger) ? { positiveInteger: item.positiveInteger } : {}) });
  }
  const shapes = { root: value.shapes.root, data: value.shapes.data, nestedData: value.shapes.nestedData },
    markers = { code: value.markers.code, status: value.markers.status, success: value.markers.success };
  if (value.category !== category(shapes, envelopes, observations)) return null;
  return { schemaVersion: 1, source: "t2v_session_task_create", confirmed: false, category: value.category, shapes, markers,
    envelopeObservations: envelopes, identifierObservations: observations };
}
/** Fixed text only: no upstream message, URL, prompt or account identity. */
export function officialCreateResponseHint(inspection: OfficialCreateResponseInspection): string {
  if (inspection.category === "business-failure") return "返回含失败标记，正式受理结果仍待核对；未自动重提";
  if (inspection.category === "alternate-task-number") return inspection.identifierObservations[1].positiveInteger !== undefined
    ? "返回在 data.task_id 提供了待核实编号，但不符合当前正式回执格式；不能据此认定已受理或重新提交"
    : "返回在其他已知位置提供了待核实编号，但不符合当前正式回执格式；不能据此认定已受理或重新提交";
  if (inspection.category === "legacy-task-number") return "当前任务编号位置存在，仍需核对事件编号及原提交；未自动重提";
  if (inspection.category === "legacy-task-number-invalid") return "当前任务编号字段类型或数值无效；不能据此认定未发生生成，未自动重提";
  return "返回缺少当前协议要求的有效任务编号；不能据此认定未发生生成，未自动重提";
}
