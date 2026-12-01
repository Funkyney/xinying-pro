import { describe, expect, it } from "vitest";
import { parseSkillNodeImports } from "../src/main/ai/skill-node-imports";

const report = () => ({ status: "parsed", moduleCount: 1, relativeImportCount: 0, dynamicImportCount: 0, unsupportedImportCount: 0, truncated: false,
  modules: [{ name: "@fixture/package/sub.js", lines: [1, 3], context: "mixed", commonjs: "missing", esm: "located" }] });
describe("bounded Node static-reference receipts", () => {
  it("accepts exact safe subpaths and distinct resolution modes, never source or module paths", () => {
    expect(parseSkillNodeImports(report())).toEqual(report());
    expect(() => parseSkillNodeImports({ ...report(), source: "SECRET" })).toThrow();
    expect(() => parseSkillNodeImports({ ...report(), modules: [{ ...report().modules[0], path: "PRIVATE" }] })).toThrow();
    expect(parseSkillNodeImports({ ...report(), modules: [{ ...report().modules[0], name: "node:fs/promises", commonjs: null }] }).modules[0].esm).toBe("located");
  });
  it.each([
    { moduleCount: 0 }, { moduleCount: 2 }, { status: "syntax-error" }, { dynamicImportCount: -1 }, { unsupportedImportCount: 50_001 },
    { modules: [{ ...report().modules[0], commonjs: null, esm: null }] },
    { modules: [{ ...report().modules[0], commonjs: "executed" }] },
    { modules: [{ ...report().modules[0], name: "node:fs", commonjs: "missing" }] },
    { modules: [{ ...report().modules[0], lines: [3, 1] }] },
    { modules: [{ ...report().modules[0], lines: [1, 1] }] },
    { moduleCount: 2, modules: [report().modules[0], report().modules[0]] },
  ])("rejects inconsistent or overly broad evidence: %j", change => {
    expect(() => parseSkillNodeImports({ ...report(), ...change })).toThrow();
  });
  it.each(["../private", "/private", "C:/private", "https://SECRET@example.invalid/x", "file:///private", "#private", "pkg/../private", "pkg/./private", "node:not-a-builtin", "pkg?secret", "pkg/" ])("does not echo unsupported literal %s", name => {
    expect(() => parseSkillNodeImports({ ...report(), modules: [{ ...report().modules[0], name }] })).toThrow();
  });
  it("requires explicit truncation when more names were discovered than returned", () => {
    expect(parseSkillNodeImports({ ...report(), moduleCount: 101, truncated: true }).moduleCount).toBe(101);
  });
});
