import { describe, expect, it } from "vitest";
import { parseSkillPythonImports } from "../src/main/ai/skill-python-imports";

const report = () => ({ status: "parsed", moduleCount: 1, relativeImportCount: 0, dynamicImportCount: 0, truncated: false,
  modules: [{ name: "fixture", lines: [1, 3], context: "mixed", state: "located", location: "adjacent" }] });
describe("bounded Python import inspection receipts", () => {
  it("accepts only candidate evidence, never paths or execution claims", () => {
    expect(parseSkillPythonImports(report())).toEqual(report());
    expect(() => parseSkillPythonImports({ ...report(), source: "SECRET" })).toThrow();
    expect(() => parseSkillPythonImports({ ...report(), modules: [{ ...report().modules[0], path: "PRIVATE" }] })).toThrow();
  });
  it.each([
    { moduleCount: 0 }, { moduleCount: 2 }, { status: "syntax-error" }, { dynamicImportCount: -1 },
    { modules: [{ ...report().modules[0], state: "missing" }] },
    { modules: [{ ...report().modules[0], location: "none" }] },
    { modules: [{ ...report().modules[0], name: "parent.child" }] },
    { modules: [{ ...report().modules[0], lines: [3, 1] }] },
    { modules: [{ ...report().modules[0], lines: [1, 1] }] },
    { moduleCount: 2, modules: [report().modules[0], report().modules[0]] },
  ])("rejects malformed or inconsistent evidence: %j", change => {
    expect(() => parseSkillPythonImports({ ...report(), ...change })).toThrow();
  });
  it("requires explicit truncation when more module names were discovered than returned", () => {
    expect(parseSkillPythonImports({ ...report(), moduleCount: 101, truncated: true }).moduleCount).toBe(101);
  });
});
