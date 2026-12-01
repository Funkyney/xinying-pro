import type { AiSkillDependencyInspection } from "../../shared/ai-contracts";

type Ecosystem = AiSkillDependencyInspection["packages"][number]["ecosystem"];
type VersionState = "compatible" | "incompatible" | "unknown";
interface Clause { operator: string; release: bigint[]; text: string; wildcard: boolean }
const releasePattern = /^\d+(?:\.\d+){0,7}$/;

/** Only numeric final releases and a bounded PEP 440 subset. No tags, URLs,
 * markers, arbitrary equality, epochs, local versions or prerelease inference. */
function pythonClauses(raw: string): Clause[] | null {
  if (raw.length > 160 || /[\r\n\u0000]/.test(raw)) return null;
  const clauses: Clause[] = [];
  for (const part of raw.split(",")) {
    const match = /^\s*(~=|==|!=|<=|>=|<|>)\s*(\d+(?:\.\d+){0,7})(\.\*)?\s*$/.exec(part);
    if (!match) return null;
    const [, operator, text, wildcard] = match;
    if (wildcard && !["==", "!="].includes(operator) || operator === "~=" && !text.includes(".")) return null;
    clauses.push({ operator, release: text.split(".").map(value => BigInt(value)), text, wildcard: Boolean(wildcard) });
  }
  return clauses;
}

export function pythonFinalVersionSatisfies(version: string, requirement: string): boolean | null {
  if (version.length > 128 || !releasePattern.test(version)) return null;
  const actual = version.split(".").map(value => BigInt(value));
  if (requirement === "*") return true;
  const clauses = pythonClauses(requirement);
  if (!clauses) return null;
  const compare = (expected: bigint[]) => {
    for (let index = 0; index < Math.max(actual.length, expected.length); index++) {
      const left = actual[index] ?? 0n, right = expected[index] ?? 0n;
      if (left !== right) return left < right ? -1 : 1;
    }
    return 0;
  };
  return clauses.every(({ operator, release, wildcard }) => {
    if (wildcard) {
      const equal = release.every((part, index) => part === (actual[index] ?? 0n));
      return operator === "==" ? equal : !equal;
    }
    const comparison = compare(release);
    if (operator === "~=") {
      const upper = release.slice(0, -1); upper[upper.length - 1]++;
      return comparison >= 0 && compare(upper) < 0;
    }
    return operator === "==" ? comparison === 0 : operator === "!=" ? comparison !== 0 : operator === ">=" ? comparison >= 0
      : operator === "<=" ? comparison <= 0 : operator === ">" ? comparison > 0 : comparison < 0;
  });
}

/** Never echo installation locations, credentials or unsupported declarations. */
export function safeSkillPackageRequirement(ecosystem: Ecosystem, raw: string): string | null {
  if (raw.length > 160 || /[\r\n\u0000]/.test(raw)) return null;
  const text = raw.trim();
  if (ecosystem === "npm") {
    if (!/^[0-9A-Za-zxXvV.*<>=~^| +,\-]*$/.test(text)) return null;
    const semver = require("semver") as { validRange(value: string): string | null };
    return semver.validRange(text) === null ? null : text || "*";
  }
  if (!text || text === "*") return "*";
  const unwrapped = text.startsWith("(") && text.endsWith(")") ? text.slice(1, -1) : text;
  const clauses = pythonClauses(unwrapped);
  return clauses ? clauses.map(clause => clause.operator + clause.text + (clause.wildcard ? ".*" : "")).join(",") : null;
}

/** A version match is not import/ABI/tool/business readiness. Conditions are
 * deliberately NOT evaluated against this host or guessed for another host. */
export function compareSkillPackageVersion(ecosystem: Ecosystem, version: string | null, requirement: string | null | undefined, conditional = false): VersionState {
  if (!version || version.length > 128 || requirement == null || conditional) return "unknown";
  const safe = safeSkillPackageRequirement(ecosystem, requirement);
  if (safe === null) return "unknown";
  let compatible: boolean | null;
  if (ecosystem === "npm") {
    const semver = require("semver") as { valid(value: string): string | null; satisfies(version: string, range: string): boolean };
    if (!semver.valid(version)) return "unknown";
    compatible = semver.satisfies(version, safe);
  } else compatible = pythonFinalVersionSatisfies(version, safe);
  return compatible === null ? "unknown" : compatible ? "compatible" : "incompatible";
}
