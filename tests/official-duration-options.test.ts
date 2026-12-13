import { describe, expect, it } from "vitest";
import { mapOfficialDuration, parseOfficialDurationOptions } from "../src/main/official-mcp/duration-options";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties } from "./official-mcp-fixture";
import observed from "./fixtures/official-generation-models-20261214.json";

describe("shared official duration projection and exact wire mapping", () => {
  it("normalizes numeric strings but preserves their exact official wire type and sparse values", () => {
    const spec = { options: ["10", "4", "8"] };
    expect(parseOfficialDurationOptions(spec)).toEqual({ fixed: [
      { seconds: 4, canonical: "4" }, { seconds: 8, canonical: "8" }, { seconds: 10, canonical: "10" },
    ], special: [], unmapped: [] });
    expect(mapOfficialDuration(spec, 8)).toEqual({ supported: true, canonical: "8" });
    expect(mapOfficialDuration(spec, 6).supported).toBe(false);
  });

  it("retains opaque/unsupported tokens explicitly without inferring an adaptive meaning", () => {
    const spec = { options: [-1, 0, 5, 10, 99, "automatic", "05", "5.0", " 5 ", "5e0"] };
    expect(parseOfficialDurationOptions(spec)).toEqual({
      fixed: [{ seconds: 5, canonical: 5 }, { seconds: 10, canonical: 10 }],
      special: [{ value: -1, canonical: -1 }],
      unmapped: [0, 99, "automatic", "05", "5.0", " 5 ", "5e0"],
    });
    expect(mapOfficialDuration(spec, 5)).toEqual({ supported: true, canonical: 5 });
    expect(mapOfficialDuration(spec, 0).supported).toBe(false);
    expect(mapOfficialDuration(spec, -1)).toEqual({ supported: true, canonical: -1 });
    expect(mapOfficialDuration(spec, 3).supported).toBe(false);
  });

  it("uses only the existing explicit adaptive token for the local adaptive value", () => {
    expect(parseOfficialDurationOptions({ options: ["ADAPTIVE", "4", "10"] })).toMatchObject({ adaptive: "ADAPTIVE", unmapped: [] });
    expect(mapOfficialDuration({ options: ["ADAPTIVE", 4] }, 0)).toEqual({ supported: true, canonical: "ADAPTIVE" });
    expect(mapOfficialDuration({ options: [-1, 4] }, 0).supported).toBe(false);
    expect(mapOfficialDuration({ options: [0, 4] }, 0).supported).toBe(false);
  });

  it("supports explicitly declared one/two/three second values and the verbatim special token, without conflating them with adaptive", () => {
    const short = parseOfficialDurationOptions({ options: [1, "2", 3, "10"] });
    expect(short.fixed.map(option => option.seconds)).toEqual([1, 2, 3, 10]);
    expect(short.special).toEqual([]);
    expect(mapOfficialDuration({ options: [1, "2", 3] }, 2)).toEqual({ supported: true, canonical: "2" });
    expect(parseOfficialDurationOptions({ options: [-1] })).toEqual({ fixed: [], special: [{ value: -1, canonical: -1 }], unmapped: [] });
    expect(mapOfficialDuration({ options: [-1] }, -1)).toEqual({ supported: true, canonical: -1 });
    expect(mapOfficialDuration({ options: ["-1"] }, -1)).toEqual({ supported: true, canonical: "-1" });
    expect(mapOfficialDuration({ options: [-1] }, 0).supported).toBe(false);
    expect(mapOfficialDuration({ options: [1, 2, 3] }, -1).supported).toBe(false);
  });

  it.each([{}, { supported: false, options: [5] }, { options: [] }, { options: [true, 5] }, { options: [{ value: 5 }] },
    { options: [Infinity] }, { options: [-2, 5] }, { options: ["-2", 5] }, { options: [-1, "-1", 5] },
    { options: Array(129).fill(5) }, { options: [5, "5"] }, { options: ["adaptive", "ADAPTIVE"] }])("fails closed for malformed or ambiguous declarations: %s", spec => {
    expect(parseOfficialDurationOptions(spec).failure).toBeTruthy();
    expect(mapOfficialDuration(spec, 5).supported).toBe(false);
  });

  it("allows only the explicitly supplied local bounds, never derives a continuous interval", () => {
    expect(parseOfficialDurationOptions({ options: [1, 3, 9] }, { min: 1, max: 10 })).toEqual({
      fixed: [{ seconds: 1, canonical: 1 }, { seconds: 3, canonical: 3 }, { seconds: 9, canonical: 9 }], special: [], unmapped: [],
    });
    expect(mapOfficialDuration({ options: [1, 3, 9] }, 2, { min: 1, max: 10 }).supported).toBe(false);
  });

  it("uses the same parser in the real Seedance planner without treating an opaque extra token as failure of a selected fixed value", () => {
    const task = job(); task.parameters.smartBalance = false;
    const declared = structuredClone(model);
    declared.agent_schema.params.duration.options = [-1, 4, 5, 10];
    const fixed = planOfficialJob(task, context, [declared], properties);
    expect(fixed).toMatchObject({ supported: true, body: { duration: 5 } });
    task.parameters.duration = -1;
    expect(planOfficialJob(task, context, [declared], properties)).toMatchObject({ supported: true, body: { duration: -1 } });
    task.parameters.duration = 5;
    declared.agent_schema.params.duration.options = ["4", "5", "10"] as any;
    const strings = planOfficialJob(task, context, [declared], properties);
    expect(strings).toMatchObject({ supported: true, body: { duration: "5" } });
    task.parameters.duration = 6;
    expect(planOfficialJob(task, context, [declared], properties)).toMatchObject({ supported: false, reason: expect.stringContaining("duration") });
    task.parameters.duration = 0;
    expect(planOfficialJob(task, context, [declared], properties).supported).toBe(false);
    declared.agent_schema.params.duration.options = ["adaptive", "5"] as any;
    expect(planOfficialJob(task, context, [declared], properties)).toMatchObject({ supported: true, body: { duration: "adaptive" } });
    task.parameters.duration = 2;
    declared.agent_schema.params.duration.options = [1, 2, 3, 10];
    expect(planOfficialJob(task, context, [declared], properties)).toMatchObject({ supported: true, body: { duration: 2 } });
  });

  it.each(observed.model_config_list.img2video_config_list)("projects every observed official duration for $model_name without generating", declared => {
    const spec = declared.agent_schema.params.duration;
    const parsed = parseOfficialDurationOptions(spec);
    expect(parsed.failure).toBeUndefined(); expect(parsed.unmapped).toEqual([]);
    expect(parsed.fixed.map(option => option.seconds)).toEqual([...new Set(spec.options.filter(value => value > 0))].sort((a, b) => a - b));
    expect(parsed.special.map(option => option.value)).toEqual(spec.options.includes(-1) ? [-1] : []);
    for (const value of spec.options) expect(mapOfficialDuration(spec, value)).toEqual({ supported: true, canonical: value });
    expect(mapOfficialDuration(spec, 0).supported).toBe(false);
  });
});
