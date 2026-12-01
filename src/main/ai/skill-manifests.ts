import path from "node:path";
import { parse as parseToml } from "smol-toml";
import type { AiSkillDependencyInspection, AiSkillRuntimeDependency } from "../../shared/ai-contracts";
import { safeSkillPackageRequirement } from "./skill-version-requirements";

type Runtime = "node" | "python";
type Runtimes = Partial<Record<Runtime, Pick<AiSkillRuntimeDependency, "version" | "state">>>;
interface Inventory { files: Array<{ relative: string; size: number }> }
const FILE_LIMIT = 256 * 1024, TOTAL_LIMIT = 2 * 1024 * 1024, DETAIL_LIMIT = 100;
const portable = (value: string) => value.replace(/\\/g, "/");
const record = (value: unknown): value is Record<string, any> => {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const groupName = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(value);

export function isSkillDependencyManifest(relative: string): boolean {
  return /^(?:requirements(?:[-_.][^/]*)?\.txt|pyproject\.toml|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock|package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|setup\.py|setup\.cfg)$/i.test(path.posix.basename(portable(relative)));
}

/** A conservative subset for final-version Python requires-python; unsupported PEP 440 stays unknown. */
function pythonSatisfies(version: string, requirement: string): boolean | null {
  if (!/^\d+(?:\.\d+){0,2}$/.test(version)) return null;
  const actual = version.split(".").map(Number), comparisons: boolean[] = [];
  for (const clause of requirement.split(",")) {
    const match = /^\s*(~=|==|!=|<=|>=|<|>)\s*(\d+(?:\.\d+){0,2})(\.\*)?\s*$/.exec(clause);
    if (!match) return null;
    const [, operator, text, wildcard] = match, expected = text.split(".").map(Number);
    if (wildcard && !["==", "!="].includes(operator)) return null;
    const compare = (right: number[]) => {
      for (let index = 0; index < 3; index++) { const difference = (actual[index] ?? 0) - (right[index] ?? 0); if (difference) return Math.sign(difference); }
      return 0;
    };
    const comparison = compare(expected);
    if (wildcard) { const equal = expected.every((part, index) => part === (actual[index] ?? 0)); comparisons.push(operator === "==" ? equal : !equal); }
    else if (operator === "~=") {
      if (expected.length < 2) return null;
      const upper = expected.slice(0, -1); upper[upper.length - 1]++;
      comparisons.push(comparison >= 0 && compare(upper) < 0);
    } else comparisons.push(operator === "==" ? comparison === 0 : operator === "!=" ? comparison !== 0 : operator === ">=" ? comparison >= 0 : operator === "<=" ? comparison <= 0 : operator === ">" ? comparison > 0 : comparison < 0);
  }
  return comparisons.every(Boolean);
}

/** Parse bounded, inventory-listed files only. Never resolve/import packages, invoke installers or execute code. */
export function inspectSkillManifests(tree: Inventory, runtimes: Runtimes, readText: (relative: string) => string): AiSkillDependencyInspection {
  const result: AiSkillDependencyInspection = { checkedManifests: 0, uncheckedManifests: 0, packageCount: 0, runtimeCount: 0, packages: [], runtimes: [], warnings: [], truncated: false };
  const files = new Map(tree.files.map(file => [portable(file.relative), file])), cache = new Map<string, string | null>(), packages = new Set<string>(), visited = new Set<string>(), parsed = new Set<string>(), warnings = new Set<string>();
  const queue = [...files.keys()].filter(isSkillDependencyManifest).map(document => ({ document, group: "requirements" }));
  let bytes = 0;
  const warn = (document: string, detail: string) => {
    const message = `${document}：${detail}`; if (warnings.has(message)) return; warnings.add(message);
    if (result.warnings.length < DETAIL_LIMIT) result.warnings.push(message); else result.truncated = true;
  };
  const add = (document: string, ecosystem: "npm" | "python", name: string, group: string, raw: string, conditional = false) => {
    const requirement = safeSkillPackageRequirement(ecosystem, raw);
    const key = [document, ecosystem, name, group, requirement, conditional].join("\n"); if (packages.has(key)) return; packages.add(key); result.packageCount++;
    if (result.packages.length < DETAIL_LIMIT) result.packages.push({ document, ecosystem, name, group, requirement, conditional }); else result.truncated = true;
    if (requirement === null) warn(document, "软件包版本声明未解析或为地址／标签依赖；未回传地址，不认定版本符合。");
  };
  const requirement = (document: string, runtime: Runtime, raw: unknown) => {
    const spec = typeof raw === "string" && raw.length <= 160 && /^[0-9xXvV.*<>=!~^| +,\-]+$/.test(raw) ? raw.trim() || null : null;
    const current = runtimes[runtime]; let state: AiSkillDependencyInspection["runtimes"][number]["state"] = "unknown";
    if (spec && current?.version && current.state !== "missing") {
      let compatible: boolean | null = null;
      if (runtime === "python") compatible = pythonSatisfies(current.version, spec);
      else {
        const semver = require("semver") as { validRange(value: string): string | null; valid(value: string): string | null; satisfies(version: string, range: string): boolean };
        if (semver.valid(current.version) && semver.validRange(spec)) compatible = semver.satisfies(current.version, spec);
      }
      if (compatible !== null) state = compatible ? "compatible" : "incompatible";
    } else if (current?.state === "missing") state = "missing";
    result.runtimeCount++;
    if (result.runtimes.length < DETAIL_LIMIT) result.runtimes.push({ document, runtime, requirement: spec, version: current?.version ?? null, state }); else result.truncated = true;
    if (state === "unknown") warn(document, "运行时约束或当前版本未完整核验；未改用其他解释器。");
  };
  const pythonPackage = (document: string, value: unknown, group: string) => {
    if (typeof value !== "string" || value.length > 4096) { warn(document, "依赖条目格式不支持，未采纳或执行。"); return; }
    const match = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)(\[[a-zA-Z0-9_,. -]+\])?\s*((?:(?:===|==|!=|~=|<=|>=|<|>|@|;|\().*)?)$/.exec(value.trim());
    if (!match || match[1].length > 214 || !/[a-zA-Z0-9]$/.test(match[1])) { warn(document, "依赖条目格式不支持，未采纳或执行。"); return; }
    const conditional = Boolean(match[2]) || match[3].includes(";");
    add(document, "python", match[1], group, match[3].split(";", 1)[0], conditional);
    if (conditional) warn(document, "环境标记和extra条件未求值；列表仅表示存在声明。");
  };
  const pythonList = (document: string, value: unknown, group: string) => {
    if (value === undefined) return;
    if (!Array.isArray(value)) { warn(document, "依赖列表格式不支持，未完整核验。"); return; }
    for (const entry of value) pythonPackage(document, entry, group);
  };
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const { document, group } = queue[cursor], key = document + "\n" + group;
    if (visited.has(key)) continue; visited.add(key);
    const file = files.get(document)!; let text = cache.get(document);
    if (text === undefined) {
      const base = path.posix.basename(document), supported = base === "package.json" || base === "pyproject.toml" || /^requirements(?:[-_.][^/]*)?\.txt$/.test(base) || !isSkillDependencyManifest(document);
      if (!supported || file.size > FILE_LIMIT || bytes + file.size > TOTAL_LIMIT) {
        cache.set(document, null); result.uncheckedManifests++;
        warn(document, !supported ? "此清单格式未解析；未执行安装或配置代码。" : "超过单份256KB或本次总计2MB的解析上限，未读取。"); continue;
      }
      try { text = readText(file.relative); bytes += Buffer.byteLength(text); if (Buffer.byteLength(text) > FILE_LIMIT || bytes > TOTAL_LIMIT) throw Error("Manifest changed or oversized"); cache.set(document, text); }
      catch { cache.set(document, null); result.uncheckedManifests++; warn(document, "清单无法安全读取，未解析或执行。"); continue; }
    }
    if (text === null) continue;
    try {
      const base = path.posix.basename(document);
      if (base === "package.json") {
        const value: unknown = JSON.parse(text); if (!record(value)) throw Error("Expected manifest mapping");
        for (const name of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const) {
          const entries = value[name]; if (entries === undefined) continue;
          if (!record(entries)) { warn(document, `${name}不是映射，未核验该分组。`); continue; }
          for (const [packageName, spec] of Object.entries(entries)) {
            if (/^(?:@[a-zA-Z0-9][a-zA-Z0-9._-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(packageName) && packageName.length <= 214 && typeof spec === "string") add(document, "npm", packageName, name, spec);
            else warn(document, "npm依赖标识或声明格式不支持，未采纳。");
          }
        }
        if (value.engines !== undefined) { if (!record(value.engines)) warn(document, "engines不是映射，未核验版本要求。"); else if (value.engines.node !== undefined) requirement(document, "node", value.engines.node); }
      } else if (base === "pyproject.toml") {
        const value: unknown = parseToml(text); if (!record(value)) throw Error("Expected manifest mapping");
        if (value.project !== undefined) {
          if (!record(value.project)) warn(document, "project不是映射，未完整核验。");
          else {
            if (value.project["requires-python"] !== undefined) requirement(document, "python", value.project["requires-python"]);
            pythonList(document, value.project.dependencies, "project");
            const optional = value.project["optional-dependencies"];
            if (optional !== undefined) {
              if (!record(optional)) warn(document, "optional-dependencies不是映射，未完整核验。");
              else for (const [name, entries] of Object.entries(optional)) { if (groupName(name)) pythonList(document, entries, "optional:" + name); else warn(document, "可选分组标识不支持，未采纳。"); }
            }
            if (value.project.dynamic !== undefined) warn(document, "存在动态元数据；未执行构建后端，动态依赖未核验。");
          }
        }
        const build = value["build-system"];
        if (build !== undefined) { if (record(build)) pythonList(document, build.requires, "build-system"); else warn(document, "build-system不是映射，未完整核验。"); }
        if (record(value.tool) && value.tool.poetry !== undefined) warn(document, "Poetry专有声明未解析；不能据此判断依赖完整或可运行。");
      } else {
        const lines = text.replace(/\\\r?\n/g, " ").split(/\r?\n/);
        for (const original of lines) {
          const line = original.replace(/\s+#.*$/, "").trim(); if (!line || line.startsWith("#")) continue;
          const include = /^(?:-r\s*|--requirement(?:=|\s+)|-c\s*|--constraint(?:=|\s+))(.+)$/.exec(line);
          if (include) {
            let target = include[1].trim(); if ((target.startsWith('"') && target.endsWith('"')) || (target.startsWith("'") && target.endsWith("'"))) target = target.slice(1, -1);
            const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(document), portable(target)));
            if (!target || target.length > 4096 || /[:?#\u0000-\u001f\u007f]/.test(target) || /^[\\/~]/.test(target) || resolved === ".." || resolved.startsWith("../") || !files.has(resolved)) warn(document, "被引用清单不在包内安全文件清单中，未访问；不跟随网络或包外路径。");
            else if (!/\.(?:txt|in)$/i.test(resolved)) warn(document, "被引用文件不是支持的txt／in清单，未读取；不读取凭据或执行脚本。");
            else queue.push({ document: resolved, group: /^-(?:c|-(?:constraint))/.test(line) ? "constraints" : group });
          } else if (line.startsWith("-")) warn(document, "包含安装选项、地址或可编辑路径，未解释或执行。");
          else pythonPackage(document, line.replace(/\s+--hash=.*$/, ""), group);
        }
      }
      if (!parsed.has(document)) { result.checkedManifests++; parsed.add(document); }
    } catch { if (!parsed.has(document)) result.uncheckedManifests++; cache.set(document, null); warn(document, "清单语法无法解析，未采纳；未执行代码或返回解析原文。"); }
  }
  return result;
}
