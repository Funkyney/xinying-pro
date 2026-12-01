import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AiSkillManager } from "../src/main/ai/skills";
import { prepareSeedanceEvaluation, SUPPORTED_SEEDANCE_EVAL_RUBRIC } from "../src/main/ai/seedance-evaluation-source";
import { seedanceCase, writeSeedanceFixture } from "./fixtures/seedance-evaluation";

function setup(edit?: (write: ReturnType<typeof writeSeedanceFixture>["write"]) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-seedance-eval-source-")), source = path.join(root, "source");
  const { write } = writeSeedanceFixture(source); edit?.(write);
  const manager = new AiSkillManager(path.join(root, "private")); manager.importDirectory(source);
  return { root, manager, source, write };
}
describe("bounded complete-tree-bound Seedance20 evaluation input, no script execution", () => {
  it("prepares all cases, exact expected subskills and fixture as text with source hashes and no external path traversal", () => {
    const { manager, source } = setup(), before = fs.readFileSync(path.join(source, "scripts/eval_run.py"));
    const prepared = prepareSeedanceEvaluation(manager, 12345);
    expect(prepared.preview.cases).toHaveLength(2); expect(prepared.preview).toMatchObject({ version: "6.6.0", preparedAt: new Date(12345).toISOString(), expiresAt: new Date(612345).toISOString() });
    expect(prepared.preview.token).toMatch(/^[a-f0-9]{64}$/); expect(prepared.cases[1].context).toContain("ignored_path");
    expect(prepared.preview.cases[1].files.map(item => item.path)).toEqual(["evals/evals.json", "references/eval-rubric.md", "SKILL.md", "skills/seedance-continuation/SKILL.md", "examples/state.json"]);
    expect(prepared.preview.cases[1]).toMatchObject({ sequence: true, critical: true }); expect(prepared.preview.cases[0].sequence).toBe(false);
    expect(fs.readFileSync(path.join(source, "scripts/eval_run.py"))).toEqual(before); expect(fs.existsSync(path.join(source, "executed"))).toBe(false);
    expect(JSON.stringify(prepared.preview)).not.toContain(manager.skillRoot);
  });
  it("preserves the original 12000/8000/6000 codepoint limits and explicitly reports each truncation", () => {
    const { manager } = setup(write => {
      write("SKILL.md", "---\nname: seedance-20\ndescription: test\nlicense: MIT\nmetadata:\n  version: '6.6.0'\n---\n" + "🎥".repeat(13_000));
      write("skills/seedance-continuation/SKILL.md", "---\nname: seedance-continuation\ndescription: test\n---\n" + "x".repeat(8500));
      write("examples/state.json", "x".repeat(6500));
    });
    const prepared = prepareSeedanceEvaluation(manager); const files = prepared.preview.cases[1].files.filter(item => item.truncated);
    expect(files.map(item => item.includedCharacters)).toEqual([12000, 8000, 6000]);
    expect(prepared.cases[1].context).toContain("...[truncated]"); expect(prepared.cases[1].context).not.toContain("\ufffd");
  });
  it.each(["../outside.txt", "examples/../../outside.txt", "C:/outside.txt", "examples\\state.json", "/outside", "https://example.com/data", "examples//state.json"])("rejects unsafe state fixture %s", fixture => {
    const { manager } = setup(write => write("evals/evals.json", JSON.stringify({ version: "6.6.0", cases: [{ ...seedanceCase(true), state_fixture: fixture }] })));
    expect(() => prepareSeedanceEvaluation(manager)).toThrow(/路径|不安全/);
  });
  it.each(["rubric", "version", "duplicate-id", "duplicate-assertion", "unknown-field", "empty", "too-many", "missing-subskill"])("refuses %s instead of silently grading a different suite", condition => {
    const { manager } = setup(write => {
      let cases: any[] = [seedanceCase()];
      if (condition === "rubric") write("references/eval-rubric.md", SUPPORTED_SEEDANCE_EVAL_RUBRIC.replace("at least 2.6", "at least 1.0"));
      if (condition === "duplicate-id") cases.push(seedanceCase());
      if (condition === "duplicate-assertion") cases[0].assertions.push(cases[0].assertions[0]);
      if (condition === "unknown-field") cases[0].new_external_action = "not supported";
      if (condition === "empty") cases = [];
      if (condition === "too-many") cases = Array.from({ length: 201 }, (_, i) => seedanceCase(false, `case_${i}`));
      if (condition === "missing-subskill") cases[0].skills_expected_to_activate = ["seedance-not-present"];
      write("evals/evals.json", JSON.stringify({ version: condition === "version" ? "different" : "6.6.0", cases }));
    });
    expect(() => prepareSeedanceEvaluation(manager)).toThrow();
  });
  it("invalidates a snapshot after an unrelated package script changes, not merely after selected text changes", () => {
    const { manager } = setup(), prepared = prepareSeedanceEvaluation(manager);
    fs.appendFileSync(path.join(prepared.target.root, "scripts/eval_run.py"), "# changed\n");
    expect(() => manager.assertEvaluationTarget(prepared.target)).toThrow("完整技能版本已变化");
  });
  it("accepts upstream's explicit null state_fixture as no state sample, without treating null as a path", () => {
    const { manager } = setup(write => write("evals/evals.json", JSON.stringify({ version: "6.6.0", cases: [{ ...seedanceCase(true), state_fixture: null }] })));
    const prepared = prepareSeedanceEvaluation(manager); expect(prepared.cases[0].source.state_fixture).toBeNull();
    expect(prepared.preview.cases[0].files.some(item => item.path === "examples/state.json")).toBe(false);
  });
  it("does not prepare a disabled Skill or malformed Unicode source", () => {
    const { manager } = setup(); manager.setEnabled("seedance-20", false);
    expect(() => prepareSeedanceEvaluation(manager)).toThrow("启用");
    manager.setEnabled("seedance-20", true); fs.writeFileSync(path.join(manager.skillRoot, "seedance-20/evals/evals.json"), Buffer.from([0xff, 0xfe]));
    expect(() => prepareSeedanceEvaluation(manager)).toThrow("UTF-8");
  });
});
