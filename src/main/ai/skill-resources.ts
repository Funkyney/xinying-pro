import path from "node:path";
import type { AiSkillResourceInspection } from "../../shared/ai-contracts";

interface Inventory { files: Array<{ relative: string; size: number }>; directories: string[] }
const DOCUMENT_LIMIT = 1024 * 1024, DECLARATION_LIMIT = 256 * 1024, DETAIL_LIMIT = 100;
const portable = (value: string) => value.replace(/\\/g, "/");
const identifier = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value);
const mapping = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const escaped = (text: string, index: number) => { let slashes = 0; while (index > 0 && text[--index] === "\\") slashes++; return slashes % 2 === 1; };
const unescape = (value: string) => value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, "$1");
const label = (value: string) => unescape(value).trim().replace(/\s+/g, " ").toLowerCase();

/** Remove examples, not instructions. This is a bounded static link check, not a Markdown renderer. */
function prose(text: string): string {
  const withoutComments = text.replace(/<!--(?:[\s\S]*?-->|[\s\S]*$)/g, "");
  let fence: { character: string; length: number } | undefined;
  let frontMatter = withoutComments.startsWith("---\n") || withoutComments.startsWith("---\r\n");
  const lines = withoutComments.split(/\r?\n/).map((line, index) => {
    if (frontMatter) { if (index > 0 && /^---\s*$/.test(line)) frontMatter = false; return ""; }
    if (fence) {
      if (new RegExp(`^ {0,3}${fence.character}{${fence.length},}[ \\t]*$`).test(line)) fence = undefined;
      return "";
    }
    const start = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (start) { fence = { character: start[1][0], length: start[1].length }; return ""; }
    return /^(?: {4}|\t)/.test(line) ? "" : line;
  }).join("\n");
  // Match equal-length backtick runs in linear time, including multi-line code spans.
  const runs: Array<{ start: number; end: number; next?: number }> = [], next = new Map<number, number>();
  for (const match of lines.matchAll(/`+/g)) runs.push({ start: match.index, end: match.index + match[0].length });
  for (let index = runs.length - 1; index >= 0; index--) {
    const run = runs[index], length = run.end - run.start;
    run.next = next.get(length); next.set(length, index);
  }
  const chunks: string[] = []; let end = 0;
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index]; if (run.next === undefined) continue;
    const closing = runs[run.next]; chunks.push(lines.slice(end, run.start), lines.slice(run.start, closing.end).replace(/[^\n]/g, " "));
    end = closing.end; index = run.next;
  }
  return chunks.join("") + lines.slice(end);
}

function whitespace(text: string, index: number): number { while (index < text.length && /[ \t\r\n]/.test(text[index])) index++; return index; }
function destination(text: string, start: number): { value: string; end: number } | null {
  let index = whitespace(text, start);
  if (text[index] === "<") {
    const begin = ++index;
    for (; index < text.length; index++) {
      if (text[index] === "\n" || text[index] === "<") return null;
      if (text[index] === ">" && !escaped(text, index)) return { value: text.slice(begin, index), end: index + 1 };
    }
    return null;
  }
  const begin = index; let depth = 0;
  for (; index < text.length; index++) {
    const character = text[index];
    if (character === "\\" && index + 1 < text.length) { index++; continue; }
    if (/[ \t\r\n]/.test(character)) break;
    if (character === "(") { if (++depth > 32) return null; }
    if (character === ")") { if (!depth) break; depth--; }
  }
  return depth ? null : { value: text.slice(begin, index), end: index };
}
function inlineTarget(text: string, start: number): { value: string; end: number } | null {
  const found = destination(text, start); if (!found) return null;
  let index = whitespace(text, found.end);
  if (text[index] === '"' || text[index] === "'" || text[index] === "(") {
    const close = text[index] === "(" ? ")" : text[index]; index++;
    while (index < text.length && (text[index] !== close || escaped(text, index))) index++;
    if (index === text.length) return null;
    index = whitespace(text, index + 1);
  }
  return text[index] === ")" ? { value: found.value, end: index + 1 } : null;
}
function markdownTargets(text: string): string[] {
  const definitions = new Map<string, string>();
  const body = prose(text).split("\n").map(line => {
    const definition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(.*)$/.exec(line);
    if (!definition) return line;
    const found = destination(definition[2], 0), key = label(definition[1]);
    if (found && !definitions.has(key)) definitions.set(key, found.value);
    return "";
  }).join("\n");
  const targets: string[] = [];
  for (let index = 0; index < body.length; index++) {
    if (body[index] !== "[" || escaped(body, index)) continue;
    const begin = index + 1; let close = begin, depth = 1;
    for (; close < body.length; close++) {
      if (body[close] === "\\") { close++; continue; }
      if (body[close] === "[" && ++depth > 32) break;
      if (body[close] === "]" && --depth === 0) break;
    }
    if (depth) continue;
    const name = body.slice(begin, close);
    if (body[close + 1] === "(") {
      const found = inlineTarget(body, close + 2);
      if (found) { targets.push(found.value); index = found.end - 1; continue; }
    } else if (body[close + 1] === "[") {
      const end = body.indexOf("]", close + 2);
      if (end >= 0) {
        const target = definitions.get(label(body.slice(close + 2, end) || name));
        if (target !== undefined) targets.push(target);
        index = end; continue;
      }
    } else {
      const target = definitions.get(label(name)); if (target !== undefined) targets.push(target);
    }
    index = close;
  }
  return targets;
}
function entitiesDecoded(value: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return unescape(value).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_match, entity: string) => {
    if (entity[0] !== "#") return entities[entity.toLowerCase()];
    return String.fromCodePoint(parseInt(entity.slice(entity[1].toLowerCase() === "x" ? 2 : 1), entity[1].toLowerCase() === "x" ? 16 : 10));
  });
}

/** Only readText calls on listed package documents. No filesystem probing, network or code execution. */
export function inspectSkillResources(tree: Inventory, skillNames: ReadonlySet<string>, readText: (relative: string) => string): { resources: AiSkillResourceInspection; missingReferences: string[] } {
  const resources: AiSkillResourceInspection = { checkedDocuments: 0, skippedDocuments: 0, checkedLinks: 0, issueCount: 0, issues: [], toolCount: 0, tools: [], warnings: [], truncated: false };
  const files = new Map(tree.files.map(file => [portable(file.relative), file])), inventory = new Set([...files.keys(), ...tree.directories.map(portable), "."]), missing = new Set<string>();
  const warn = (message: string) => { if (resources.warnings.length < DETAIL_LIMIT) resources.warnings.push(message); else resources.truncated = true; };
  for (const [document, file] of files) {
    if (!/\.md$/i.test(document)) continue;
    if (file.size > DOCUMENT_LIMIT) { resources.skippedDocuments++; continue; }
    const text = readText(file.relative); resources.checkedDocuments++;
    // Keep existing explicit dependency gates. Resolve against inventory only,
    // never existsSync on a ref that could escape references/ or the package.
    for (const match of text.matchAll(/\[(skill|ref):([a-zA-Z0-9_./-]+)\]/g)) {
      if (match[1] === "skill" && !skillNames.has(match[2])) missing.add(match[0]);
      if (match[1] === "ref") {
        const base = path.posix.normalize("references/" + match[2]);
        if (!base.startsWith("references/") || ![".md", ".json", ".txt", ""].some(extension => inventory.has(base + extension))) missing.add(match[0]);
      }
    }
    const seen = new Set<string>();
    for (const raw of markdownTargets(text)) {
      let target = raw, kind: "missing" | "outside" | "invalid" | undefined, key: string;
      try {
        if (target.length > 4096) throw Error("Bounded destination");
        // Decode Markdown entities before URL suffixes, but percent-encoded
        // literal #/? remain filename characters rather than becoming suffixes.
        target = entitiesDecoded(target).split(/[?#]/, 1)[0]; if (!target) continue;
        target = decodeURIComponent(target);
        if (/[\u0000-\u001f\u007f]/.test(target)) throw Error("Invalid path characters");
        if (/^file:/i.test(target) || /^[a-z]:/i.test(target) || target.startsWith("\\") || /^~[\\/]/.test(target)) kind = "outside";
        else if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) continue;
        const normalized = path.posix.normalize(path.posix.join(path.posix.dirname(document), portable(target)));
        if (target.startsWith("/") || normalized === ".." || normalized.startsWith("../")) kind = "outside";
        key = kind ? target : normalized;
        if (!kind && !inventory.has(normalized)) kind = "missing";
      } catch { kind = "invalid"; key = target; }
      if (seen.has(key!)) continue; seen.add(key!); resources.checkedLinks++;
      if (kind) {
        resources.issueCount++;
        if (resources.issues.length < DETAIL_LIMIT) resources.issues.push({ document, target: target.slice(0, 400), kind }); else resources.truncated = true;
      }
    }
  }
  for (const document of [...files.keys()].filter(file => path.posix.basename(file) === "SKILL.md")) {
    // Report each source independently; inspection does not decide which
    // declaration takes precedence in a particular engine version.
    for (const name of ["SKILL.json", "agents/openai.yaml"]) {
      const declaration = path.posix.join(path.posix.dirname(document), name), file = files.get(declaration);
      if (!file) continue;
      if (file.size > DECLARATION_LIMIT) { warn(`${declaration}：声明超过256 KB，未解析或核验。`); continue; }
      try {
        let value: unknown;
        if (name === "SKILL.json") value = JSON.parse(readText(file.relative));
        else {
          const yaml = require("js-yaml") as { load(text: string, options: unknown): unknown; JSON_SCHEMA: unknown };
          value = yaml.load(readText(file.relative), { schema: yaml.JSON_SCHEMA });
          if (value === undefined || value === null) continue; // An empty legacy YAML file is optional metadata.
        }
        if (!mapping(value)) { warn(`${declaration}：元信息不是映射，未核验工具声明。`); continue; }
        const dependencies = value.dependencies;
        if (dependencies === undefined) continue;
        if (!mapping(dependencies)) { warn(`${declaration}：dependencies 不是映射，未核验工具声明。`); continue; }
        const tools = dependencies.tools;
        if (tools === undefined) continue;
        if (!Array.isArray(tools)) { warn(`${declaration}：dependencies.tools 不是列表，未采纳。`); continue; }
        const seen = new Set<string>();
        for (const tool of tools) {
          if (!mapping(tool) || !identifier(tool.type) || !identifier(tool.value) || tool.transport !== undefined && !identifier(tool.transport)) { warn(`${declaration}：工具声明格式不支持，未采纳。`); continue; }
          const key = tool.type + "/" + tool.value; if (seen.has(key)) continue; seen.add(key); resources.toolCount++;
          if (resources.tools.length < DETAIL_LIMIT) resources.tools.push({ document: declaration, type: tool.type, name: tool.value, transport: tool.transport ?? null }); else resources.truncated = true;
        }
      } catch { warn(`${declaration}：无法解析工具声明，未采纳；未执行、连接或安装。`); }
    }
  }
  return { resources, missingReferences: [...missing] };
}
