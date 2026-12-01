import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { offlineArguments } = require("../scripts/python/seedance-probe.cjs");
const hashes = require("../scripts/python/seedance-script-hashes.json") as Record<string, string>;
const { syntheticTailFixture } = require("../scripts/media/endpoint-fixture.cjs");
const mediaFixtures = require("./fixtures/ai-media.json");

describe("inspected Seedance offline verifier boundaries (never executes Skill code)", () => {
  it("makes a changing-tail fixture by changing only the known synthetic video timelines", () => {
    const result = syntheticTailFixture(mediaFixtures);
    expect(result.scales).toHaveLength(2);
    expect(result.bytes.length).toBe(result.original.length);
    expect(result.original).toEqual(Buffer.from(mediaFixtures.landscape4, "base64"));
    for (const scale of result.scales) {
      expect(scale.after).toBe(scale.before * 4);
      result.bytes.writeUInt32BE(scale.before, scale.position);
    }
    expect(result.bytes).toEqual(result.original);
    expect(() => syntheticTailFixture({ landscape4: Buffer.from("not an MP4").toString("base64") })).toThrow();
  });
  it("pins each of the 14 approved script sources individually and excludes the installer", () => {
    expect(Object.keys(hashes)).toHaveLength(14);
    expect(hashes["install_codex_skill.py"]).toBeUndefined();
    for (const [name, hash] of Object.entries(hashes)) {
      expect(name).toMatch(/^[a-z_]+\.py$/); expect(hash).toMatch(/^[a-f0-9]{64}$/);
    }
  });
  it("forces offline self-test for live-eval and never forwards a model, ledger or credentials", () => {
    expect(offlineArguments("eval_run.py", "fixture-root")).toEqual(["fixture-root", "--strict", "--self-test"]);
    expect(offlineArguments("extract_last_frame.py", "fixture-root")).toEqual(["--self-test", "--strict"]);
    expect(offlineArguments("prompt_lint.py", "fixture-root")).toEqual(["fixture-root", "--strict", "--self-test"]);
    expect(offlineArguments("project_state_check.py", "fixture-root")).toEqual(["fixture-root", "--strict"]);
  });
  it("rejects unknown names, paths, installers and inherited object properties", () => {
    for (const name of ["install_codex_skill.py", "../eval_run.py", "unknown.py", "toString", "__proto__"]) {
      expect(() => offlineArguments(name, "fixture-root")).toThrow();
    }
  });
});
