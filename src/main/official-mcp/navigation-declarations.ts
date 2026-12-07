import type { OfficialMcpNavigationDeclarationSurvey } from "../../shared/contracts";

type Report = Extract<OfficialMcpNavigationDeclarationSurvey, { status: "inspected" }>;
type Field = Report["fields"][number];
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// This is a diagnostic vocabulary, NOT an API allowlist, response-envelope
// parser or parameter alias table. Unknown names stay unknown and are counted.
const names = new Set([
  "data", "result", "results", "list", "items", "records", "children", "projects", "sessions", "conversations", "artworks", "materials", "favorites",
  "id", "name", "title", "type", "status", "source", "action", "operation", "parent_id", "created_at", "updated_at", "create_time", "update_time",
  "project_id", "project_name", "agent_project_id", "team_id", "group_id", "mix_project_id", "dir_id", "dir_name",
  "avp_session_id", "session_id", "session_name", "conversation_id", "conversation_name", "filter_avp_session_id",
  "material_id", "material_ids", "artwork_id", "artwork_ids", "candidate_id", "candidate_ids", "task_id", "base_task_id",
  "favorite", "is_favorite", "favorite_status", "collect", "collected", "is_collect", "is_collected", "collect_status", "is_collection",
  "starred", "is_starred", "is_saved", "total", "count", "page", "page_index", "page_size", "has_more", "next_cursor", "cursor",
]);
const types: Field["types"] = ["null", "boolean", "object", "array", "number", "integer", "string"];
const locations: Field["locations"] = ["root", "nested", "branch", "negated"];

/** Unlike executable request projection this observer NEVER compiles schemas,
 * regexes or formats. An unrelated unsupported assertion must not hide literal
 * declarations. It follows only bounded local refs at actual data locations;
 * arbitrary annotations, dynamic keys and unreferenced definitions stay private.
 * Even an empty result is not evidence that an official capability is absent. */
export function surveyOfficialNavigationDeclarations(input: unknown): OfficialMcpNavigationDeclarationSurvey {
  if (input === undefined) return { status: "not-declared" };
  try {
    const serialized = JSON.stringify(input);
    if (!serialized || Buffer.byteLength(serialized, "utf8") > 512 * 1024) return { status: "unresolved" };
    const root: unknown = JSON.parse(serialized);
    if (!record(root) && typeof root !== "boolean") return { status: "unresolved" };
    const found = new Map<string, { locations: Set<Field["locations"][number]>; types: Set<Field["types"][number]>; booleans: Set<boolean> }>();
    const incomplete = new Set<Report["incompleteReasons"][number]>(), active = new Set<object>();
    let visits = 0, omittedFieldCount = 0;
    const malformed = () => { incomplete.add("invalid-schema-shape"); };
    const resolve = (reference: unknown): unknown => {
      if (typeof reference !== "string" || !reference.startsWith("#/")) return undefined;
      let pointer: string;
      try { pointer = decodeURIComponent(reference.slice(2)); } catch { return undefined; }
      if (/~(?![01])/.test(pointer)) return undefined;
      const parts = pointer.split("/").map(part => part.replace(/~1/g, "/").replace(/~0/g, "~"));
      let target: unknown = root;
      for (let index = 0; index < parts.length; index++) {
        // A pointer into examples/defaults is data, not a declared schema.
        // Accept only structural schema locations, never arbitrary JSON paths.
        if (!record(target)) return undefined;
        const owner = target;
        if (["$id", "$anchor", "$dynamicAnchor", "$recursiveAnchor"].some(key => Object.hasOwn(owner, key))) return undefined;
        const key = parts[index];
        if (!Object.hasOwn(target, key)) return undefined;
        const child: unknown = target[key];
        if (["properties", "$defs", "definitions", "dependentSchemas", "dependencies"].includes(key)) {
          const name = parts[++index];
          if (name === undefined || !record(child) || !Object.hasOwn(child, name)) return undefined;
          target = child[name];
        } else if (["allOf", "anyOf", "oneOf", "prefixItems"].includes(key) || key === "items" && Array.isArray(child)) {
          const entry = parts[++index];
          if (entry === undefined || !/^(?:0|[1-9][0-9]*)$/.test(entry) || !Array.isArray(child) || !Object.hasOwn(child, entry)) return undefined;
          target = child[Number(entry)];
        } else if (["items", "contains", "not", "if", "then", "else", "additionalItems", "additionalProperties", "unevaluatedItems", "unevaluatedProperties"].includes(key)) target = child;
        else return undefined;
      }
      return record(target) || typeof target === "boolean" ? target : undefined;
    };
    const visit = (node: unknown, prefix: string, state: number, depth: number, rootReferenceScope: boolean): void => {
      if (++visits > 4096 || depth > 32 || prefix.length > 1024 || found.size > 512) throw Error("Bounded observation");
      if (!record(node) && typeof node !== "boolean") { malformed(); return; }
      if (prefix) {
        const entry = found.get(prefix) ?? { locations: new Set<Field["locations"][number]>(), types: new Set<Field["types"][number]>(), booleans: new Set<boolean>() };
        entry.locations.add(state & 2 ? "negated" : state & 1 ? "branch" : /[.\[]/.test(prefix) ? "nested" : "root");
        if (typeof node === "boolean") entry.booleans.add(node);
        else if (node.type !== undefined) {
          for (const value of Array.isArray(node.type) ? node.type : [node.type]) {
            if (types.includes(value as any)) entry.types.add(value as Field["types"][number]); else malformed();
          }
        }
        found.set(prefix, entry);
        if (found.size > 512) throw Error("Bounded fields");
      }
      if (typeof node === "boolean") return;
      if (active.has(node)) { incomplete.add("reference-cycle"); return; }
      active.add(node);
      try {
        if (["$id", "$anchor", "$dynamicAnchor", "$recursiveAnchor"].some(key => Object.hasOwn(node, key))) {
          incomplete.add("reference-scope-not-interpreted"); rootReferenceScope = false;
        }
        if (node.properties !== undefined) {
          if (!record(node.properties)) malformed();
          else for (const [name, child] of Object.entries(node.properties)) {
            if (!names.has(name)) { omittedFieldCount++; continue; }
            visit(child, prefix ? `${prefix}.${name}` : name, state, depth + 1, rootReferenceScope);
          }
        }
        if (Object.hasOwn(node, "$ref")) {
          const target = rootReferenceScope ? resolve(node.$ref) : undefined;
          if (target === undefined) incomplete.add("unresolved-reference");
          else visit(target, prefix, state, depth + 1, rootReferenceScope);
        }
        if (["$dynamicRef", "$recursiveRef"].some(key => Object.hasOwn(node, key))) incomplete.add("unresolved-reference");
        for (const key of ["allOf", "anyOf", "oneOf"] as const) {
          if (node[key] === undefined) continue;
          if (!Array.isArray(node[key]) || !node[key].length) { malformed(); continue; }
          if (node[key].length > 128) throw Error("Bounded schema list");
          for (const child of node[key]) visit(child, prefix, state | (key === "allOf" ? 0 : 1), depth + 1, rootReferenceScope);
        }
        for (const key of ["if", "then", "else", "not"] as const) {
          if (node[key] !== undefined) visit(node[key], prefix, state | (key === "not" ? 2 : 1), depth + 1, rootReferenceScope);
        }
        for (const key of ["items", "prefixItems", "contains"] as const) {
          if (node[key] === undefined) continue;
          const tuple = Array.isArray(node[key]);
          if (key === "prefixItems" && !tuple) { malformed(); continue; }
          const children = tuple ? node[key] as unknown[] : [node[key]];
          if (children.length > 128) throw Error("Bounded tuple");
          for (const child of children) visit(child, prefix + "[]", state | (tuple || key === "contains" ? 1 : 0), depth + 1, rootReferenceScope);
        }
        for (const key of ["dependentSchemas", "dependencies"] as const) {
          if (node[key] === undefined) continue;
          if (!record(node[key])) { malformed(); continue; }
          for (const child of Object.values(node[key])) if (!Array.isArray(child)) visit(child, prefix, state | 1, depth + 1, rootReferenceScope);
        }
        if (Object.hasOwn(node, "patternProperties") || record(node.additionalProperties) || record(node.unevaluatedProperties)) incomplete.add("dynamic-properties-not-inspected");
      } finally { active.delete(node); }
    };
    visit(root, "", 0, 0, true);
    return { status: "inspected", fields: [...found].sort(([a], [b]) => a.localeCompare(b, "en")).map(([path, entry]) => ({ path,
      locations: locations.filter(value => entry.locations.has(value)), types: types.filter(value => entry.types.has(value)),
      booleanSchemas: [false, true].filter(value => entry.booleans.has(value)) })), omittedFieldCount, incompleteReasons: [...incomplete].sort() };
  } catch { return { status: "unresolved" }; }
}
