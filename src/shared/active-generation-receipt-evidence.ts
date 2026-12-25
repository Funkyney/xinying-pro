/** Diagnostics for generation_submit only. These summaries are never receipts
 * and cannot approve acceptance, recovery, a replay or another paid request. */
const valueKinds = ["missing", "null", "object", "array", "string", "number", "boolean", "other"] as const;
const envelopeStates = ["clear", "rejected", "malformed"] as const;
const identifierStates = ["missing", "invalid", "positive"] as const;
const targetStates = ["missing", "invalid", "unverified", "match", "mismatch"] as const;
const categories = ["business-failure", "unexpected-response-shape", "task-number", "invalid-task-number", "missing-task-number"] as const;
type IdentifierEvidence = { state: typeof identifierStates[number]; value?: number };
export interface ActiveGenerationReceiptEvidence {
  schemaVersion: 1;
  apiCode: "generation_submit";
  confirmed: false;
  category: typeof categories[number];
  shapes: { root: typeof valueKinds[number]; data: typeof valueKinds[number] };
  envelopes: { root: typeof envelopeStates[number]; data: typeof envelopeStates[number] };
  taskId: IdentifierEvidence;
  eventId: IdentifierEvidence;
  target: { project: typeof targetStates[number]; model: typeof targetStates[number] };
}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const own = (value: unknown, key: string): [unknown, boolean] => object(value) && Object.hasOwn(value, key) ? [value[key], true] : [undefined, false];
const kind = (value: unknown, present = true): typeof valueKinds[number] => !present ? "missing" : value === null ? "null"
  : Array.isArray(value) ? "array" : ["object", "string", "number", "boolean"].includes(typeof value) ? typeof value as typeof valueKinds[number] : "other";
const identifier = (value: unknown, present: boolean): IdentifierEvidence => !present ? { state: "missing" }
  : positive(value) ? { state: "positive", value } : { state: "invalid" };
function envelope(value: unknown): typeof envelopeStates[number] {
  if (!object(value)) return "malformed";
  if (Object.hasOwn(value, "code") && (typeof value.code !== "number" || !Number.isSafeInteger(value.code))) return "malformed";
  if (Object.hasOwn(value, "success") && typeof value.success !== "boolean"
    || Object.hasOwn(value, "status") && typeof value.status !== "string") return "malformed";
  return value.code !== undefined && value.code !== 0 || value.success === false
    || typeof value.status === "string" && ["error", "fail", "failed", "failure"].includes(value.status.toLowerCase()) ? "rejected" : "clear";
}
const target = (value: unknown, present: boolean, expected?: string): typeof targetStates[number] => !present ? "missing"
  : typeof value !== "string" || !value.length || value.length > 512 || /[\u0000-\u001f\u007f]/.test(value) ? "invalid"
    : expected === undefined ? "unverified" : value === expected ? "match" : "mismatch";
function category(value: Pick<ActiveGenerationReceiptEvidence, "shapes" | "envelopes" | "taskId">): ActiveGenerationReceiptEvidence["category"] {
  if (value.envelopes.root === "rejected" || value.envelopes.data === "rejected") return "business-failure";
  if (value.shapes.root !== "object" || value.shapes.data !== "object"
    || value.envelopes.root === "malformed" || value.envelopes.data === "malformed") return "unexpected-response-shape";
  return value.taskId.state === "positive" ? "task-number" : value.taskId.state === "invalid" ? "invalid-task-number" : "missing-task-number";
}
export function inspectActiveGenerationReceiptEvidence(value: unknown, expected?: { projectId: string; modelVariant: string }): ActiveGenerationReceiptEvidence {
  const [data, hasData] = own(value, "data"), [task, hasTask] = own(data, "task_id"), [event, hasEvent] = own(data, "event_id");
  const [project, hasProject] = own(data, "project_id"), [model, hasModel] = own(data, "model");
  const evidence = { shapes: { root: kind(value), data: kind(data, hasData) }, envelopes: { root: envelope(value), data: envelope(data) },
    taskId: identifier(task, hasTask), eventId: identifier(event, hasEvent),
    target: { project: target(project, hasProject, expected?.projectId), model: target(model, hasModel, expected?.modelVariant) } };
  return { schemaVersion: 1, apiCode: "generation_submit", confirmed: false, category: category(evidence), ...evidence };
}
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => object(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const member = (values: readonly string[], value: unknown): value is string => typeof value === "string" && values.includes(value);
function safeIdentifier(value: unknown): IdentifierEvidence | null {
  if (!object(value) || !member(identifierStates, value.state)) return null;
  if (value.state === "positive") return exact(value, ["state", "value"]) && positive(value.value) ? { state: "positive", value: value.value } : null;
  return exact(value, ["state"]) ? { state: value.state as "missing" | "invalid" } : null;
}
/** A persisted summary must have exactly the whitelisted keys and enums.
 * Arbitrary raw fields are rejected, never serialized and then redacted. */
export function safeActiveGenerationReceiptEvidence(value: unknown): ActiveGenerationReceiptEvidence | null {
  if (!exact(value, ["schemaVersion", "apiCode", "confirmed", "category", "shapes", "envelopes", "taskId", "eventId", "target"])
    || value.schemaVersion !== 1 || value.apiCode !== "generation_submit" || value.confirmed !== false || !member(categories, value.category)
    || !exact(value.shapes, ["root", "data"]) || !member(valueKinds, value.shapes.root) || !member(valueKinds, value.shapes.data)
    || !exact(value.envelopes, ["root", "data"]) || !member(envelopeStates, value.envelopes.root) || !member(envelopeStates, value.envelopes.data)
    || !exact(value.target, ["project", "model"]) || !member(targetStates, value.target.project) || !member(targetStates, value.target.model)) return null;
  const taskId = safeIdentifier(value.taskId), eventId = safeIdentifier(value.eventId);
  if (!taskId || !eventId) return null;
  const result: ActiveGenerationReceiptEvidence = { schemaVersion: 1, apiCode: "generation_submit", confirmed: false,
    category: value.category as ActiveGenerationReceiptEvidence["category"],
    shapes: { root: value.shapes.root as ActiveGenerationReceiptEvidence["shapes"]["root"], data: value.shapes.data as ActiveGenerationReceiptEvidence["shapes"]["data"] },
    envelopes: { root: value.envelopes.root as ActiveGenerationReceiptEvidence["envelopes"]["root"], data: value.envelopes.data as ActiveGenerationReceiptEvidence["envelopes"]["data"] },
    taskId, eventId, target: { project: value.target.project as ActiveGenerationReceiptEvidence["target"]["project"], model: value.target.model as ActiveGenerationReceiptEvidence["target"]["model"] } };
  return result.category === category(result) ? result : null;
}
