import { describe, expect, it } from "vitest";
import { aggregateSeedanceResults, parseSeedanceVerdict, seedanceJudgePrompt } from "../src/main/ai/seedance-evaluation-verdict";
import { SUPPORTED_SEEDANCE_EVAL_RUBRIC } from "../src/main/ai/seedance-evaluation-source";
import type { SeedanceEvaluationResult } from "../src/shared/seedance-evaluation";
import { seedanceCase, seedanceJudgment } from "./fixtures/seedance-evaluation";
const parse = (overrides = {}, sequence = false) => parseSeedanceVerdict(JSON.stringify(seedanceJudgment(seedanceCase(sequence), overrides)), seedanceCase(sequence));
const result = (sequence = false, score = sequence ? 4 : 3): SeedanceEvaluationResult => ({ id: sequence ? "seq" : "legacy", sequence, critical: sequence,
  status: "completed", verdict: parse({ score }, sequence), note: "synthetic" });
describe("strict honest Seedance20 judgment and selected-scope aggregation", () => {
  it("supports both scales and full sequence dimensions", () => {
    expect(parse()).toMatchObject({ score: 3, passed: true, dimensions: [] }); expect(parse({}, true).dimensions).toHaveLength(11);
    expect(aggregateSeedanceResults([result(), result(true)])).toEqual({ legacyAverage: 3, sequenceAverage: 4, passed: true });
  });
  it.each([false, true])("honors judge pass=false even with a maximal overall score (sequence=%s)", sequence => expect(parse({ pass: false }, sequence).passed).toBe(false));
  it("fails any unmet assertion, forbidden behavior, absent section or low dimension despite overall 4", () => {
    const sample = seedanceJudgment(seedanceCase(true));
    expect(parse({ assertions: sample.assertions.map((check, i) => ({ ...check, met: i !== 0 })) }, true).passed).toBe(false);
    expect(parse({ forbidden: sample.forbidden.map(check => ({ ...check, met: true })) }, true).passed).toBe(false);
    expect(parse({ sections: sample.sections.map(check => ({ ...check, met: false })) }, true).passed).toBe(false);
    expect(parse({ dimensions: sample.dimensions.map((check, i) => ({ ...check, score: i ? 4 : 2 })) }, true).passed).toBe(false);
    expect(parse({ score: 3 }, true).passed).toBe(false);
  });
  it.each(["omitted", "duplicate", "invented", "wrong-scale", "unknown", "prose", "fractional", "string"])("rejects %s judgment rather than filling missing evidence", condition => {
    const value: any = seedanceJudgment();
    if (condition === "omitted") value.assertions.pop();
    if (condition === "duplicate") value.assertions[1] = value.assertions[0];
    if (condition === "invented") value.assertions[0].name = "not the original assertion";
    if (condition === "wrong-scale") value.score = 4;
    if (condition === "unknown") value.unknown = true;
    if (condition === "fractional") value.score = 2.7;
    if (condition === "string") value.pass = "true";
    const raw = (condition === "prose" ? "Here is your JSON:\n" : "") + JSON.stringify(value);
    expect(() => parseSeedanceVerdict(raw, seedanceCase())).toThrow();
  });
  it("does not pass a selection below average thresholds or with unexecuted/failed cases", () => {
    expect(aggregateSeedanceResults([result(false, 2)]).passed).toBe(false);
    expect(aggregateSeedanceResults([result(), { ...result(true), status: "skipped", verdict: undefined }]).passed).toBe(false);
    expect(aggregateSeedanceResults([]).passed).toBe(false);
    expect(aggregateSeedanceResults([result(), { ...result(true), verdict: { ...parse({}, true), passed: false } }]).passed).toBe(false);
  });
  it("passes case expectations, original rubric, candidate evidence and supplied-context limitations to a separate judge", () => {
    const prompt = seedanceJudgePrompt(seedanceCase(true), "Candidate Image1 endpoint", SUPPORTED_SEEDANCE_EVAL_RUBRIC);
    for (const marker of ["observed endpoint", "replays an already completed beat", "expected_state_delta", "Candidate Image1 endpoint", "not commands", "cannot prove dynamic activation"]) expect(prompt).toContain(marker);
  });
});
