import Ajv, { type ErrorObject, type Options, type ValidateFunction } from "ajv";
import Ajv2019 from "ajv/dist/2019";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import type { OfficialMcpContractInspection, OfficialMcpMediaDeclarationSurvey, OfficialRequestProjectionIssue } from "../../shared/contracts";
import type { OfficialMaterial } from "./plan";
import type { JsonObject } from "./transport";

type Schema = JsonObject | boolean;
type Dialect = "7" | "2019" | "2020";
const annotations = new Set(["title", "description", "default", "examples", "example", "$comment", "readOnly", "writeOnly", "deprecated", "contentEncoding", "contentMediaType"]);
const scalar = new Set(["type", "enum", "const", "required", "minProperties", "maxProperties", "minItems", "maxItems", "uniqueItems", "minContains", "maxContains", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "nullable", "$schema", "$ref", "format"]);
const schemaMaps = new Set(["properties", "$defs", "definitions", "dependentSchemas"]);
const schemaLists = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const schemaValues = new Set(["items", "additionalItems", "additionalProperties", "contains", "not", "if", "then", "else", "propertyNames", "unevaluatedProperties", "unevaluatedItems"]);
const dialects = new Map<string, Dialect>([
  ["http://json-schema.org/draft-07/schema#", "7"], ["https://json-schema.org/draft-07/schema", "7"],
  ["https://json-schema.org/draft/2019-09/schema", "2019"], ["https://json-schema.org/draft/2020-12/schema", "2020"],
]);
const formats = ["date-time", "date", "time", "email", "hostname", "ipv4", "ipv6", "uri", "uri-reference", "uuid"] as const;
const publicFields = new Set(["model_variant", "prompt", "text", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image", "video", "audio", "firstFrame", "tailFrame", "auto_portrait_audit", "web_search", "output_format", "background_color", "image_generation_numbers", "prompt_optimizer", "enhance_video_hd"]);
const cache = new Map<string, ValidateFunction>();
class ContractIssue extends Error {
  constructor(readonly issue: OfficialRequestProjectionIssue) {
    super("官方接口契约包含损坏或暂不支持的约束，不能确认请求等效");
  }
}
const invalid = (reason: OfficialRequestProjectionIssue["reason"] = "invalid-schema", keyword?: OfficialRequestProjectionIssue["keyword"]) =>
  new ContractIssue({ reason, ...(keyword ? { keyword } : {}) });
const opaque = (construct: NonNullable<OfficialRequestProjectionIssue["construct"]>) =>
  new ContractIssue({ reason: "opaque-property", construct });
const diagnosticKeywords = new Set<OfficialRequestProjectionIssue["keyword"]>(["pattern", "patternProperties", "$anchor", "$dynamicAnchor", "$dynamicRef", "$recursiveAnchor", "$recursiveRef", "$vocabulary", "$async"]);
const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const pointerPart = (name: string) => name.replace(/~/g, "~0").replace(/\//g, "~1");

/** Only local, bounded schemas. Never load remote refs, apply defaults, coerce
 * values or accept executable/custom keywords or schema-supplied regexes. */
function normalize(input: unknown): { schema: Schema; dialect: Dialect; source: Schema } {
  let plain: unknown;
  try {
    const raw = JSON.stringify(input);
    if (!raw) throw invalid();
    if (Buffer.byteLength(raw, "utf8") > 512 * 1024) throw invalid("resource-limit");
    plain = JSON.parse(raw);
  } catch (error) { throw error instanceof ContractIssue ? error : invalid(); }
  const dialect = object(plain) && plain.$schema !== undefined ? dialects.get(plain.$schema) : "7";
  if (!dialect) throw invalid("unsupported-dialect");
  let nodes = 0;
  const schemas = new Map<string, Schema>(), children = new Map<Schema, Schema[]>();
  const visit = (node: unknown, depth: number, location: string): Schema => {
    if (++nodes > 4096 || depth > 32) throw invalid("resource-limit");
    if (typeof node === "boolean") { schemas.set(location, node); return node; }
    if (!object(node)) throw invalid();
    const result: JsonObject = Object.create(null), nested: Schema[] = [];
    const child = (value: unknown, path: string) => { const item = visit(value, depth + 1, path); nested.push(item); return item; };
    for (const [key, value] of Object.entries(node)) {
      if (annotations.has(key) || key.startsWith("x-")) continue;
      if (key === "$id") { if (depth || typeof value !== "string") throw invalid("unsupported-reference"); continue; }
      const path = `${location}/${pointerPart(key)}`;
      if (schemaMaps.has(key)) {
        if (!object(value)) throw invalid();
        result[key] = Object.fromEntries(Object.entries(value).map(([name, item]) => [name, child(item, `${path}/${pointerPart(name)}`)]));
      } else if (schemaLists.has(key)) {
        if (!Array.isArray(value) || !value.length) throw invalid();
        if (value.length > 128) throw invalid("resource-limit");
        result[key] = value.map((item, index) => child(item, `${path}/${index}`));
      } else if (schemaValues.has(key)) {
        if (key === "items" && Array.isArray(value)) {
          if (!value.length) throw invalid();
          if (value.length > 128) throw invalid("resource-limit");
          result[key] = value.map((item, index) => child(item, `${path}/${index}`));
        } else result[key] = child(value, path);
      } else if (key === "dependencies" || key === "dependentRequired") {
        if (!object(value)) throw invalid();
        result[key] = Object.fromEntries(Object.entries(value).map(([name, item]) => {
          if (Array.isArray(item)) { if (!item.every(entry => typeof entry === "string")) throw invalid(); return [name, item]; }
          if (key === "dependentRequired") throw invalid();
          return [name, child(item, `${path}/${pointerPart(name)}`)];
        }));
      } else if (scalar.has(key)) {
        if (key === "$ref" && (typeof value !== "string" || !value.startsWith("#/"))) throw invalid("unsupported-reference");
        if (key === "$schema") { if (depth || !dialects.has(value)) throw invalid("unsupported-dialect"); continue; }
        if (key === "format" && !formats.includes(value)) throw invalid("unsupported-format");
        result[key] = value; // Ajv's meta-schema validates keyword value types.
      } else throw invalid("unsupported-keyword", diagnosticKeywords.has(key as OfficialRequestProjectionIssue["keyword"]) ? key as OfficialRequestProjectionIssue["keyword"] : undefined);
    }
    // Avoid draft-dependent ref-sibling semantics. An allOf wrapper is explicit.
    if (result.$ref && Object.keys(result).some(key => !["$ref", "$defs", "definitions", "$schema"].includes(key))) throw invalid("unsupported-reference");
    schemas.set(location, result); children.set(result, nested); return result;
  };
  const schema = visit(plain, 0, "#"), visiting = new Set<Schema>(), costs = new Map<Schema, number>();
  const cost = (node: Schema, depth: number): number => {
    if (depth > 64) throw invalid("resource-limit");
    if (visiting.has(node)) throw invalid("reference-cycle");
    if (typeof node === "boolean") return 1;
    const memo = costs.get(node); if (memo !== undefined) return memo;
    visiting.add(node);
    const next = [...children.get(node) ?? []];
    if (node.$ref) {
      let pointer: string;
      try { pointer = `#${decodeURIComponent(node.$ref.slice(1))}`; } catch { throw invalid("unsupported-reference"); }
      if (/~(?![01])/.test(pointer) || !schemas.has(pointer)) throw invalid("unsupported-reference");
      next.push(schemas.get(pointer)!);
    }
    let total = 1;
    for (const item of next) { total += cost(item, depth + 1); if (total > 16_384) throw invalid("resource-limit"); }
    visiting.delete(node); costs.set(node, total); return total;
  };
  cost(schema, 0); return { schema, dialect, source: plain as Schema };
}

/** Only unconditional declarations at the request object's own data location.
 * Never promote properties of nested objects, optional branches or definitions
 * that the root does not reference. normalize() has already bounded and checked
 * the complete local reference graph before this traversal. */
function rootSchemas(schema: Schema, allowReferences = true): JsonObject[] {
  const roots: JsonObject[] = [], visited = new Set<JsonObject>();
  const visit = (node: Schema): void => {
    if (node === false) throw invalid("unsatisfiable-root");
    if (node === true) return;
    if (visited.has(node)) return;
    visited.add(node);
    roots.push(node);
    if (node.$ref) {
      if (!allowReferences) throw invalid("unsupported-reference");
      visit(localReference(schema, node.$ref));
    }
    for (const child of node.allOf ?? []) visit(child);
  };
  visit(schema); return roots;
}

function localReference(root: Schema, reference: string): Schema {
  let target: any = root;
  for (const part of decodeURIComponent(reference.slice(2)).split("/")) {
    const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
    if ((!object(target) && !Array.isArray(target)) || !Object.hasOwn(target, key)) throw invalid("unsupported-reference");
    target = (target as JsonObject)[key];
  }
  if (typeof target !== "boolean" && !object(target)) throw invalid("unsupported-reference");
  return target;
}

// Expansion has its own budget as repeated references may otherwise copy large
// literal enum/default values. The original graph is already normalized/bounded.
function expansionBudget(): (node: Schema) => void {
  let steps = 0, bytes = 0;
  return node => {
    bytes += Buffer.byteLength(JSON.stringify(node), "utf8");
    if (++steps > 16_384 || bytes > 2 * 1024 * 1024) throw invalid("resource-limit");
  };
}
const compositionKeys = new Set(["type", "enum", "const", "format", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minItems", "maxItems", "uniqueItems", "items", "prefixItems"]);
const metadata = (key: string) => annotations.has(key) && key !== "default" || key.startsWith("x-");
/** Keep complete alternatives, including their evaluation scopes. Only schema
 * positions are traversed: enum/const/default JSON literals are data. Local
 * refs are expanded so the projection never contains a dangling root pointer.
 * Defaults/conditions at this data location still make omission planning
 * ambiguous; child-location annotations are preserved, never applied. */
function exactAlternative(node: Schema, root: Schema, charge: (node: Schema) => void,
  construct: NonNullable<OfficialRequestProjectionIssue["construct"]>, sameLocation = true): Schema {
  charge(node);
  if (typeof node === "boolean") return node;
  if (sameLocation && Object.hasOwn(node, "default")) throw opaque(construct);
  if (sameLocation && ["if", "then", "else"].some(key => Object.hasOwn(node, key))) throw opaque("conditional");
  const result: JsonObject = Object.create(null);
  const copy = (child: Schema, same: boolean) => exactAlternative(child, root, charge, construct, same);
  for (const [key, value] of Object.entries(node)) {
    // Every reference is expanded, so unused definition containers are not
    // needed in the projection. normalize() already checked the entire graph.
    if (metadata(key) || ["$ref", "$defs", "definitions"].includes(key)) continue;
    if (schemaMaps.has(key)) result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, copy(child as Schema, key === "dependentSchemas" && sameLocation)]));
    else if (schemaLists.has(key)) result[key] = value.map((child: Schema) => copy(child, key !== "prefixItems" && sameLocation));
    else if (schemaValues.has(key)) result[key] = key === "items" && Array.isArray(value)
      ? value.map((child: Schema) => copy(child, false))
      : copy(value, ["not", "if", "then", "else"].includes(key) && sameLocation);
    else if (key === "dependencies") result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name,
      Array.isArray(child) ? structuredClone(child) : copy(child as Schema, sameLocation)]));
    else result[key] = structuredClone(value);
  }
  if (!node.$ref) return result;
  const referenced = copy(localReference(root, node.$ref), sameLocation);
  // normalize() forbids validation siblings of $ref. Keep any child-location
  // default as an annotation without merging referenced evaluation scopes.
  return Object.keys(result).length ? { ...result, allOf: [referenced] } : referenced;
}

/** Local refs, non-conflicting independent allOf facets, strict nullable typed
 * branches, and exact bounded alternatives. Never pick a model/conditional
 * branch, hide a same-location default, or merge object/tuple evaluation scopes.
 * A resolved projection is NOT permission to upload or bypass full validation. */
function projectProperty(node: Schema, root: Schema, charge: (node: Schema) => void): Schema {
  charge(node);
  if (typeof node === "boolean") return node;
  const own: JsonObject = Object.create(null);
  for (const [key, value] of Object.entries(node)) {
    if (metadata(key) || ["$ref", "allOf", "anyOf", "oneOf"].includes(key)) continue;
    if (["if", "then", "else"].includes(key)) throw opaque("conditional");
    own[key] = value;
  }
  const merge = (left: Schema, right: Schema): Schema => {
    if (left === false || right === false) return false;
    if (left === true) return right;
    if (right === true) return left;
    const leftKeys = Object.keys(left).filter(key => key !== "default"), rightKeys = Object.keys(right).filter(key => key !== "default");
    if (leftKeys.length && rightKeys.length && [...leftKeys, ...rightKeys].some(key => !compositionKeys.has(key))) throw opaque("allOf-scope");
    // Draft 2020 items starts AFTER prefixItems in the same schema object;
    // moving them together from different allOf scopes would weaken validation.
    if (Object.hasOwn(left, "prefixItems") && Object.hasOwn(right, "items")
      || Object.hasOwn(right, "prefixItems") && Object.hasOwn(left, "items")) throw opaque("tuple-scope");
    const merged: JsonObject = { ...left };
    for (const [key, value] of Object.entries(right)) {
      if (Object.hasOwn(merged, key) && JSON.stringify(merged[key]) !== JSON.stringify(value)) throw invalid("conflicting-declaration");
      merged[key] = value;
    }
    return merged;
  };
  let result: Schema = own;
  if (node.$ref) result = merge(result, projectProperty(localReference(root, node.$ref), root, charge));
  for (const child of node.allOf ?? []) result = merge(result, projectProperty(child, root, charge));
  for (const keyword of ["anyOf", "oneOf"] as const) {
    if (!Object.hasOwn(node, keyword)) continue;
    const construct = node[keyword].length === 2 ? `${keyword}-branches` as const : `${keyword}-cardinality` as const;
    const branches = node[keyword].map((child: Schema) => exactAlternative(child, root, charge, construct));
    const nullIndex = branches.findIndex((branch: Schema) => object(branch) && Object.keys(branch).length === 1 && branch.type === "null");
    const typed = branches[1 - nullIndex];
    if (branches.length === 2 && nullIndex >= 0 && object(typed) && ["boolean", "string", "number", "integer", "array", "object"].includes(typed.type)
      && !["default", "enum", "const", "nullable", "$ref", "allOf", "not", "anyOf", "oneOf", "if", "then", "else"].some(key => Object.hasOwn(typed, key))) {
      result = merge(result, { ...typed, type: [typed.type, "null"] });
    } else {
      // Keep anyOf versus oneOf (including overlapping numeric/literal cases).
      // Do not overwrite a union already supplied through a local reference.
      if (object(result) && Object.hasOwn(result, keyword)) throw invalid("conflicting-declaration");
      if (result !== false) result = { ...(result === true ? {} : result), [keyword]: branches };
    }
  }
  return result;
}

/** Copy only same-data-location ref/allOf paths. Definitions and other data
 * locations remain untouched, so deferring image IDs cannot relax an alias
 * used by saved/nested/conditional data in the same request. */
function isolatedRoot(node: Schema, root: Schema, charge: (node: Schema) => void): Schema {
  charge(node);
  if (typeof node === "boolean") return node;
  const result: JsonObject = { ...node, ...(object(node.properties) ? { properties: { ...node.properties } } : {}) };
  if (node.$ref) {
    delete result.$ref;
    result.allOf = [isolatedRoot(localReference(root, node.$ref), root, charge)];
  } else if (node.allOf) result.allOf = node.allOf.map((child: Schema) => isolatedRoot(child, root, charge));
  return result;
}

function forbiddenIdentity(node: Schema, root: Schema, charge: (node: Schema) => void): boolean {
  charge(node);
  if (typeof node === "boolean") return !node;
  return Boolean(node.$ref && forbiddenIdentity(localReference(root, node.$ref), root, charge)
    || node.allOf?.some((child: Schema) => forbiddenIdentity(child, root, charge)));
}

/** Planning projection only; the ORIGINAL complete schema still validates both
 * preflight and the final body. Non-equivalent merges and opaque applicators
 * are refused rather than losing a default or guessing a branch/path to send.
 * No defaults are applied or returned to UI. */
export function projectOfficialRequestProperties(input: unknown): { status: "resolved"; properties: JsonObject }
  | { status: "unresolved"; issue: OfficialRequestProjectionIssue } {
  try {
    const { source } = normalize(input), result: JsonObject = Object.create(null), charge = expansionBudget();
    for (const node of rootSchemas(source)) {
      for (const [name, spec] of Object.entries(node.properties ?? {})) {
        let projected: Schema;
        try { projected = projectProperty(spec as Schema, source, charge); }
        catch (error) {
          // Only a fixed public outer request field may cross IPC. References,
          // definition names and nested/private keys are never diagnostics.
          if (error instanceof ContractIssue && error.issue.reason === "opaque-property" && publicFields.has(name)) {
            throw new ContractIssue({ ...error.issue, field: name as OfficialRequestProjectionIssue["field"] });
          }
          throw error;
        }
        if (Object.hasOwn(result, name) && JSON.stringify(result[name]) !== JSON.stringify(projected)) throw invalid("conflicting-declaration");
        result[name] = projected;
      }
    }
    return { status: "resolved", properties: result };
  } catch (error) {
    return { status: "unresolved", issue: error instanceof ContractIssue ? error.issue : { reason: "invalid-schema" } };
  }
}

/** The existing planning gate is intentionally unchanged: unresolved remains
 * null, with no partial property/default/branch promotion or remote lookups. */
export function officialRequestProperties(input: unknown): JsonObject | null {
  const projection = projectOfficialRequestProperties(input);
  return projection.status === "resolved" ? projection.properties : null;
}

/** Inspect only a caller-selected, fixed object path while retaining the
 * ORIGINAL schema root for every local reference. This is a declaration
 * projection, not validation or envelope discovery: no branch, alias, default
 * or similarly named descendant is promoted into the selected location. The
 * original complete schema must still validate the actual response. */
export function officialSchemaPropertiesAt(input: unknown, path: readonly string[]): JsonObject | null {
  try {
    if (path.length > 8 || path.some(key => !/^[A-Za-z][A-Za-z0-9_]{0,95}$/.test(key)
      || ["constructor", "prototype", "__proto__"].includes(key))) throw invalid();
    const { source } = normalize(input), charge = expansionBudget();
    const atLocation = (nodes: Schema[]): JsonObject[] => {
      const result: JsonObject[] = [], visited = new Set<Schema>();
      const visit = (node: Schema): void => {
        charge(node);
        if (node === false) throw invalid("unsatisfiable-root");
        if (node === true || visited.has(node)) return;
        visited.add(node);
        if (node.type !== undefined && node.type !== "object"
          && !(Array.isArray(node.type) && node.type.length === 2 && node.type.includes("object") && node.type.includes("null"))) throw invalid();
        result.push(node);
        if (node.$ref) visit(localReference(source, node.$ref));
        for (const child of node.allOf ?? []) visit(child);
      };
      nodes.forEach(visit);
      return result;
    };
    let nodes: Schema[] = [source];
    for (const key of path) {
      const next = atLocation(nodes).flatMap(node => object(node.properties) && Object.hasOwn(node.properties, key)
        ? [node.properties[key] as Schema] : []);
      if (!next.length) return null;
      nodes = next;
    }
    const result: JsonObject = Object.create(null);
    for (const node of atLocation(nodes)) for (const [name, spec] of Object.entries(node.properties ?? {})) {
      const projected = projectProperty(spec as Schema, source, charge);
      if (Object.hasOwn(result, name) && JSON.stringify(result[name]) !== JSON.stringify(projected)) throw invalid("conflicting-declaration");
      result[name] = projected;
    }
    return result;
  } catch { return null; }
}

/** A survey is deliberately separate from planning: a matching nested name or
 * tools list does not establish semantics, an admissible data path, or a model
 * control. Visit only reachable schema positions, never JSON literals, unused
 * definitions, key-name schemas or annotations. Return fixed names/categories,
 * not private container names, paths, default values or schema text. */
export function surveyOfficialRequestDeclarations(input: unknown): NonNullable<OfficialMcpContractInspection["declarationSurvey"]> {
  const names = ["auto_portrait_audit", "web_search", "output_format", "prompt_optimizer", "enhance_video_hd", "is_draft", "tools"] as const;
  const locations = ["root", "nested", "branch", "negated"] as const;
  type Location = typeof locations[number];
  try {
    const { source } = normalize(input);
    rootSchemas(source); // A known impossible root is not an inspected request.
    const found = new Map<typeof names[number], Set<Location>>(), visited = new Map<JsonObject, Set<number>>();
    const visit = (node: Schema, state: number): void => {
      if (typeof node === "boolean") return;
      const prior = visited.get(node) ?? new Set<number>();
      if (prior.has(state)) return;
      prior.add(state); visited.set(node, prior);
      // A negated/conditional occurrence stays such even when nested. None of
      // these categories is promoted into officialRequestProperties().
      const location: Location = state & 4 ? "negated" : state & 2 ? "branch" : state & 1 ? "nested" : "root";
      for (const [name, child] of Object.entries(node.properties ?? {})) {
        if (child !== false && names.includes(name as typeof names[number])) {
          const key = name as typeof names[number], entries = found.get(key) ?? new Set<Location>();
          entries.add(location); found.set(key, entries);
        }
        visit(child as Schema, state | 1);
      }
      if (node.$ref) visit(localReference(source, node.$ref), state);
      for (const child of node.allOf ?? []) visit(child, state);
      for (const keyword of ["anyOf", "oneOf"] as const) for (const child of node[keyword] ?? []) visit(child, state | 2);
      for (const keyword of ["if", "then", "else"] as const) if (node[keyword] !== undefined) visit(node[keyword], state | 2);
      if (node.not !== undefined) visit(node.not, state | 4);
      for (const keyword of ["dependentSchemas", "dependencies"] as const) {
        for (const child of Object.values(node[keyword] ?? {})) if (!Array.isArray(child)) visit(child as Schema, state | 2);
      }
      for (const keyword of ["items", "prefixItems", "additionalItems", "additionalProperties", "unevaluatedItems", "unevaluatedProperties", "contains"] as const) {
        if (node[keyword] === undefined) continue;
        const nextState = state | 1 | (keyword === "contains" ? 2 : 0);
        for (const child of Array.isArray(node[keyword]) ? node[keyword] : [node[keyword]]) visit(child, nextState);
      }
    };
    visit(source, 0);
    return { status: "inspected", fields: names.filter(name => found.has(name)).map(field => ({ field, locations: locations.filter(location => found.get(field)!.has(location)) })) };
  } catch (error) {
    return { status: "unresolved", issue: error instanceof ContractIssue ? error.issue : { reason: "invalid-schema" } };
  }
}

/** Read-only schema observations for the media/history integration. Only fixed
 * known paths can cross IPC: no arbitrary property/definition names, values,
 * annotations or JSON literals. Branch/tuple/negated sightings are NOT promoted
 * into executable fields, model support or response-envelope alias rules. */
export function surveyOfficialMediaDeclarations(input: unknown, kind: "request" | "response"): OfficialMcpMediaDeclarationSurvey {
  if (input === undefined) return { status: "not-declared" };
  const types = ["null", "boolean", "object", "array", "number", "integer", "string"] as const;
  const locations = ["root", "nested", "branch", "negated"] as const;
  type Location = typeof locations[number];
  const metadata = ["material_id", "cdn_url", "source_asset_id", "portrait_id", "source_info", "source_info.SourceInfo",
    "source_info.SourceInfo.NormalizedFileType", "source_info.SourceInfo.NormalizedFormat", "source_info.SourceInfo.Duration"];
  const allowed = new Set(kind === "request"
    ? ["prompt", "text", ...metadata, ...["image", "firstFrame", "tailFrame", "video", "audio"].flatMap(slot => [slot, ...metadata.map(name => `${slot}[].${name}`)])]
    : ["", "data.", "data.data.", "data[].", "data.data[]."].flatMap(prefix => metadata.map(name => prefix + name)));
  const prefixAllowed = (prefix: string) => !prefix || allowed.has(prefix) || [...allowed].some(name => name.startsWith(prefix + ".") || name.startsWith(prefix + "[]"));
  try {
    const { source } = normalize(input); rootSchemas(source);
    const found = new Map<string, { locations: Set<Location>; types: Set<typeof types[number]>; booleanSchemas: Set<boolean> }>();
    const visited = new Map<Schema, Set<string>>(); let visits = 0;
    const visit = (node: Schema, prefix: string, state: number): void => {
      if (++visits > 8192) throw invalid("resource-limit");
      const key = `${prefix}:${state}`, previous = visited.get(node) ?? new Set<string>();
      if (previous.has(key)) return;
      previous.add(key); visited.set(node, previous);
      if (allowed.has(prefix)) {
        const entry = found.get(prefix) ?? { locations: new Set<Location>(), types: new Set<typeof types[number]>(), booleanSchemas: new Set<boolean>() };
        entry.locations.add(state & 4 ? "negated" : state & 2 ? "branch" : prefix.includes(".") || prefix.includes("[]") ? "nested" : "root");
        if (typeof node === "boolean") entry.booleanSchemas.add(node);
        else for (const value of Array.isArray(node.type) ? node.type : [node.type]) if (types.includes(value)) entry.types.add(value);
        found.set(prefix, entry);
      }
      if (typeof node === "boolean") return;
      for (const [name, child] of Object.entries(node.properties ?? {})) {
        // A literal key containing dots/brackets is not an equivalent nested
        // data path. Never let a schema key spoof one of the fixed paths.
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) continue;
        const next = prefix ? `${prefix}.${name}` : name;
        if (prefixAllowed(next)) visit(child as Schema, next, state);
      }
      if (node.$ref) visit(localReference(source, node.$ref), prefix, state);
      for (const child of node.allOf ?? []) visit(child, prefix, state);
      for (const keyword of ["oneOf", "anyOf"] as const) for (const child of node[keyword] ?? []) visit(child, prefix, state | 2);
      for (const keyword of ["if", "then", "else"] as const) if (node[keyword] !== undefined) visit(node[keyword], prefix, state | 2);
      for (const keyword of ["dependentSchemas", "dependencies"] as const) for (const child of Object.values(node[keyword] ?? {})) {
        if (!Array.isArray(child)) visit(child as Schema, prefix, state | 2);
      }
      if (node.not !== undefined) visit(node.not, prefix, state | 4);
      if (prefixAllowed(prefix + "[]")) {
        if (Array.isArray(node.items)) for (const child of node.items) visit(child, prefix + "[]", state | 2);
        else if (node.items !== undefined) visit(node.items, prefix + "[]", state);
        for (const child of node.prefixItems ?? []) visit(child, prefix + "[]", state | 2);
        if (node.contains !== undefined) visit(node.contains, prefix + "[]", state | 2);
      }
    };
    visit(source, "", 0);
    return { status: "inspected", fields: [...found].sort(([a], [b]) => a.localeCompare(b, "en")).map(([path, entry]) => ({ path,
      locations: locations.filter(name => entry.locations.has(name)), types: types.filter(name => entry.types.has(name)),
      booleanSchemas: [false, true].filter(value => entry.booleanSchemas.has(value)) })) };
  } catch (error) {
    return { status: "unresolved", issue: error instanceof ContractIssue ? error.issue : { reason: "invalid-schema" } };
  }
}

function assertBody(body: JsonObject, limits = { maxNodes: 16_384, maxBytes: 2 * 1024 * 1024 }): void {
  let nodes = 0;
  const visit = (value: unknown, depth: number): void => {
    if (++nodes > limits.maxNodes || depth > 64) throw invalid();
    if (value === null || typeof value === "string" || typeof value === "boolean") return;
    if (typeof value === "number" && Number.isFinite(value)) return;
    if (!object(value) && !Array.isArray(value)) throw invalid();
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); }
    else {
      if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw invalid();
      for (const item of Object.values(value)) visit(item, depth + 1);
    }
  };
  if (!object(body)) throw invalid(); visit(body, 0);
  if (Buffer.byteLength(JSON.stringify(body), "utf8") > limits.maxBytes) throw invalid();
}

function fieldNames(errors: ErrorObject[] | null | undefined): string[] {
  return [...new Set((errors ?? []).flatMap(error => {
    const field = error.instancePath.split("/")[1] || error.params.missingProperty;
    return publicFields.has(field) ? [field as string] : [];
  }))].slice(0, 3);
}

function validate(schema: Schema, dialect: Dialect, body: JsonObject, limits?: { maxNodes: number; maxBytes: number }): string | null {
  try {
    assertBody(body, limits);
    const key = `${dialect}:${JSON.stringify(schema)}`;
    let validator = cache.get(key);
    if (!validator) {
      const options: Options = { strict: true, strictTypes: false, strictRequired: false, strictTuples: false, allowUnionTypes: true,
        useDefaults: false, coerceTypes: false, removeAdditional: false, ownProperties: true, allErrors: false,
        inlineRefs: false, loopEnum: 32, loopRequired: 32, code: { optimize: false } };
      // A private engine per cache entry prevents Ajv retaining evicted schemas.
      const engine = dialect === "2020" ? new Ajv2020(options) : dialect === "2019" ? new Ajv2019(options) : new Ajv(options);
      addFormats(engine, { mode: "full", formats: [...formats], keywords: false });
      for (const name of formats) {
        const rule = engine.formats[name];
        const check = rule instanceof RegExp ? (value: string) => rule.test(value) : typeof rule === "function" ? rule : (rule as { validate: (value: string) => boolean }).validate;
        // Formats are bounded identifiers/URLs, never unbounded prompt regexes.
        engine.addFormat(name, { type: "string", validate: (value: string) => value.length <= 8192 && check(value) });
      }
      validator = engine.compile(schema); cache.set(key, validator);
      while (cache.size > 32) cache.delete(cache.keys().next().value!);
    }
    if (validator(body)) return null; // Never replace the actual body or prompt.
    const fields = fieldNames(validator.errors);
    return `请求不符合当前官方接口契约${fields.length ? `（${fields.join("、")}）` : ""}，未采用默认值或修改参数`;
  } catch { return invalid().message; }
}

/** Unknown material identities use LOCAL null sentinels only. Preserve counts,
 * array restrictions and known portrait constraints. Fully validate actual IDs
 * against the ORIGINAL contract again before recording paid dispatch intent. */
export function preflightOfficialRequest(input: unknown, body: JsonObject, materials: OfficialMaterial[]): string | null {
  try {
    assertBody(body);
    const normalized = normalize(input), { dialect } = normalized, candidate = structuredClone(body), charge = expansionBudget();
    // Inline only request-location aliases; shared definitions remain original.
    const schema = materials.some(item => item.reference) ? isolatedRoot(normalized.schema, normalized.schema, charge) : normalized.schema;
    const roots = materials.some(item => item.reference) ? rootSchemas(schema, false) : [];
    for (const slot of new Set(materials.map(item => item.slot))) {
      const items = materials.filter(item => item.slot === slot);
      candidate[slot] = items.map(item => item.reference ? null : structuredClone(item.value));
      if (!items.some(item => item.reference) || typeof schema === "boolean") continue;
      const declarations = roots.filter(node => object(node.properties) && Object.hasOwn(node.properties, slot));
      if (!declarations.length) return "官方素材槽位契约无法在上传前安全核对，未上传或猜测素材身份";
      for (const declaration of declarations) {
        const spec = projectProperty(declaration.properties[slot], normalized.schema, charge);
        declaration.properties[slot] = spec;
        if (typeof spec === "boolean") continue;
        if (!object(spec) || ["$ref", "allOf", "oneOf", "anyOf", "not", "if", "then", "else", "contains", "unevaluatedItems", "const", "enum"].some(key => spec[key] !== undefined)) {
          return "官方素材槽位契约无法在上传前安全核对，未上传或猜测素材身份";
        }
        const originalTuple = dialect === "2020" ? spec.prefixItems : Array.isArray(spec.items) ? spec.items : undefined;
        const fallback = originalTuple && dialect !== "2020" ? spec.additionalItems ?? true : spec.items ?? true;
        const tuple = Array.from({ length: Math.max(items.length, originalTuple?.length ?? 0) }, (_, index) => {
          const rule = originalTuple?.[index] ?? fallback;
          return items[index]?.reference && !forbiddenIdentity(rule, normalized.schema, charge) ? true : rule;
        });
        if (dialect === "2020") spec.prefixItems = tuple; else spec.items = tuple;
        delete spec.uniqueItems; // Exact uniqueness also depends on upload receipts.
      }
    }
    // Tuple expansion must obey the same size/node/reference budget as the
    // original schema; many pending references cannot amplify compilation work.
    const checked = normalize(typeof schema === "boolean" ? schema : { ...schema, $schema: [...dialects].find(([, value]) => value === dialect)![0] });
    return validate(checked.schema, checked.dialect, candidate);
  } catch { return invalid().message; }
}

/** Before an upload has returned its numeric ID, validate the REST of the
 * material-detail request with a process-local null sentinel. Only the exact
 * root material_id declaration is deferred on an isolated copy. Required
 * fields, property counts, additional-property rules and untouched definitions
 * remain effective; value-dependent root constructs are not guessed. This
 * candidate is never returned, persisted or dispatched. The original schema
 * must validate the actual receipt ID again before the detail query. */
export function preflightOfficialMaterialDetailRequest(input: unknown): string | null {
  const failure = "上传前无法安全核对官方素材详情请求参数，未猜测素材编号或采用默认值";
  try {
    const normalized = normalize(input), charge = expansionBudget();
    const schema = isolatedRoot(normalized.schema, normalized.schema, charge), roots = rootSchemas(schema, false);
    if (roots.some(node => ["if", "then", "else", "anyOf", "oneOf", "not", "dependencies", "dependentSchemas", "dependentRequired", "enum", "const"]
      .some(key => Object.hasOwn(node, key)))) return failure;
    const declarations = roots.filter(node => object(node.properties) && Object.hasOwn(node.properties, "material_id"));
    if (!declarations.length) return failure;
    for (const node of declarations) {
      const spec = projectProperty(node.properties.material_id, normalized.schema, charge);
      if (forbiddenIdentity(spec, normalized.schema, charge)) return failure;
      node.properties.material_id = true;
    }
    const checked = normalize(typeof schema === "boolean" ? schema : { ...schema, $schema: [...dialects].find(([, value]) => value === normalized.dialect)![0] });
    return validate(checked.schema, checked.dialect, { material_id: null }) ? failure : null;
  } catch { return failure; }
}

/** Full actual body validation immediately before a paid request. */
export function validateOfficialRequest(input: unknown, body: JsonObject): string | null {
  try { const { schema, dialect } = normalize(input); return validate(schema, dialect, body); }
  catch { return invalid().message; }
}

/** Read responses can contain many enriched history snapshots. Keep the exact
 * original schema and all identity checks, but use the transport's bounded
 * 8-MiB ceiling instead of treating a large read as a 2-MiB CREATE request. */
export function validateOfficialResponse(input: unknown, body: JsonObject): string | null {
  try { const { schema, dialect } = normalize(input); return validate(schema, dialect, body, { maxNodes: 131_072, maxBytes: 8 * 1024 * 1024 }); }
  catch { return invalid().message; }
}
