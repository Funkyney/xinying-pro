import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties, reference } from "./official-mcp-fixture";
import { officialModelAdaptationFailure } from "../src/main/official-mcp/model-adaptation-contract";

// Synthetic contract variations, not claims about current server defaults.
// An unavailable control is not evidence that an explicitly-on model default
// is off. No value in these fixtures may replace a user's chosen setting.
function fixture(kind: "video" | "image" = "video") {
  const task = job(), directory: Record<string, any> = structuredClone(model), fields: Record<string, any> = structuredClone(properties);
  if (kind === "image") {
    task.parameters = { ...task.parameters, mode: "image-generation", modelName: "synthetic-image", resolution: "2K", smartBalance: false };
    directory.model_name = task.parameters.modelName;
    directory.model_variant = "synthetic-image:txt2img";
    directory.agent_schema = {
      input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 16 }],
      params: { aspect: { options: ["16:9"] }, resolution: { options: ["2K"] }, image_generation_numbers: { supported: true, options: [1] } },
    };
    directory.function_list[0].inner_task_type = "txt2img";
    delete directory.function_list[0].outputConfig.auto_portrait_audit;
    fields.image_generation_numbers = {};
  }
  const output = directory.function_list[0].outputConfig;
  return { task, directory, fields, output, plan: (checked = new Set<string>()) => planOfficialJob(task, context, [directory], fields, checked) };
}

describe("official boolean settings keep the selected intent", () => {
  it("explicitly sends full-quality mode even when a model or request declares draft as default", () => {
    const f = fixture();
    f.directory.agent_schema.params.is_draft = { supported: true, default: true };
    f.fields.is_draft = { type: "boolean", default: true };
    const before = structuredClone(f.task), result = f.plan();
    expect(result).toMatchObject({ supported: true, body: { is_draft: false } });
    expect(f.task).toEqual(before);
  });

  it.each([true, false])("never omits an expressible draft choice: %s", draft => {
    const f = fixture(); f.task.parameters.draftMode = draft;
    if (draft) f.task.parameters.resolution = "480p";
    expect(f.plan()).toMatchObject({ supported: true, body: { is_draft: draft } });
  });

  it("refuses full quality when draft defaults on and the create endpoint cannot turn it off", () => {
    const f = fixture(); f.directory.agent_schema.params.is_draft = { supported: true, default: true }; delete f.fields.is_draft;
    expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("样片") });
  });

  it("retains the documented draft-mode output restrictions", () => {
    const f = fixture(); f.task.parameters.draftMode = true;
    expect(f.plan().supported).toBe(false);
    f.task.parameters.resolution = "480p";
    expect(f.plan()).toMatchObject({ supported: true, body: { is_draft: true } });
    delete f.fields.is_draft;
    expect(f.plan().supported).toBe(false);
  });

  for (const kind of ["video", "image"] as const) {
    describe(kind, () => {
      it.each([false, true])("refuses conflicting duplicate network declarations without taking the first: %s", reverse => {
        const f = fixture(kind);
        const tools = [
          { type: "web_search", supported: false, default: false },
          { type: "web_search", supported: false, default: true },
        ];
        f.output.toolList = reverse ? tools.reverse() : tools;
        const before = structuredClone(f.task);
        expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("联网") });
        expect(f.task).toEqual(before);
      });
      it.each(["tools", {}, [null], [3], [{}], [{ type: false }]])("refuses malformed network tool declarations without throwing %#", tools => {
        const f = fixture(kind); f.output.toolList = tools;
        const before = structuredClone(f.task);
        expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("联网") });
        expect(f.task).toEqual(before);
      });
      it("preserves an explicit network choice with other well-formed tools present", () => {
        const f = fixture(kind); f.fields.web_search = { type: "boolean" };
        f.task.parameters.networkEnabled = true;
        f.output.toolList = [{ type: "other_tool", supported: true }, { type: "web_search", supported: true, default: false }];
        expect(f.plan()).toMatchObject({ supported: true, body: { web_search: true } });
      });
      it.each([undefined, null])("retains the absent network-control rule for %s", tools => {
        const f = fixture(kind); f.output.toolList = tools;
        const result = f.plan(); expect(result.supported).toBe(true);
        if (result.supported) expect(result.body).not.toHaveProperty("web_search");
        f.task.parameters.networkEnabled = true;
        expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("联网") });
      });
      it("does not accept duplicate declarations merely because both currently match", () => {
        const f = fixture(kind); f.fields.web_search = {};
        f.output.toolList = Array.from({ length: 2 }, () => ({ type: "web_search", supported: true, default: false }));
        expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("联网") });
      });
      for (const name of ["web_search", "prompt_optimizer"] as const) {
        function setting(f: ReturnType<typeof fixture>, value: Record<string, unknown>) {
          if (name === "web_search") f.output.toolList = [{ type: name, ...value }];
          else f.output[name] = value;
        }
        it(`${name}: rejects an on default hidden behind supported:false`, () => {
          const f = fixture(kind); setting(f, { supported: false, default: true });
          const before = structuredClone(f.task);
          expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining(name === "web_search" ? "联网" : "优化") });
          expect(f.task).toEqual(before);
        });
        it(`${name}: does not extend the fixed-sound exception to an unsupported enabled toggle`, () => {
          const f = fixture(kind); setting(f, { supported: false, default: true });
          f.task.parameters[name === "web_search" ? "networkEnabled" : "promptOptimizer"] = true;
          expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining(name === "web_search" ? "联网" : "优化") });
        });
        it(`${name}: transmits false instead of applying model/request defaults`, () => {
          const f = fixture(kind); setting(f, { supported: true, default: true }); f.fields[name] = { type: "boolean", default: true };
          expect(f.plan()).toMatchObject({ supported: true, body: { [name]: false } });
        });
        it(`${name}: permits an unexpressible setting only when its declared default agrees`, () => {
          const f = fixture(kind); setting(f, { supported: true, default: false });
          // Keep this test about unverified models. Exact Seedance 2.5 video
          // now has a separately live-proven explicit tools:[] mapping.
          if (kind === "video" && name === "web_search") f.directory.model_variant = "unverified:reference2video";
          const result = f.plan(); expect(result.supported).toBe(true);
          if (result.supported) expect(result.body).not.toHaveProperty(name);
          setting(f, { supported: true, default: true });
          expect(f.plan().supported).toBe(false);
        });
        it.each(["false", 0, [], {}])(`${name}: rejects a malformed model default %# without coercion`, value => {
          const f = fixture(kind); setting(f, { supported: false, default: value });
          expect(f.plan().supported).toBe(false);
        });
        it(`${name}: does not omit a conflicting request-side default for an unsupported toggle`, () => {
          const f = fixture(kind); setting(f, { supported: false, default: false }); f.fields[name] = { type: "boolean", default: true };
          expect(f.plan().supported).toBe(false);
        });
        it(`${name}: keeps a disabled feature with a null default disabled and absent`, () => {
          const f = fixture(kind); setting(f, { supported: false, default: null });
          const result = f.plan(); expect(result.supported).toBe(true);
          if (result.supported) expect(result.body).not.toHaveProperty(name);
          f.task.parameters[name === "web_search" ? "networkEnabled" : "promptOptimizer"] = true;
          expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining(name === "web_search" ? "联网" : "优化") });
        });
      }
      it("does not turn automatic portrait review back on when the user disabled it", () => {
        const f = fixture(kind); f.task.references = [reference("checked")]; f.task.parameters.autoPortraitAudit = false;
        f.output.auto_portrait_audit = { supported: true, default: true };
        const before = structuredClone(f.task);
        expect(f.plan(new Set(["checked"]))).toMatchObject(kind === "video"
          ? { supported: true, body: { auto_portrait_audit: false } }
          : { supported: false, reason: expect.stringContaining("审核") });
        expect(f.task).toEqual(before);
      });
      it("sends disabled portrait review explicitly when supported, preserving checked material order", () => {
        const f = fixture(kind); f.task.references = [reference("one"), reference("two")];
        f.task.parameters.materialOrder = ["reference:two", "reference:one"]; f.task.parameters.autoPortraitAudit = false;
        f.output.auto_portrait_audit = { supported: true, default: true }; f.fields.auto_portrait_audit = { default: true };
        const result = f.plan(new Set(["one", "two"]));
        expect(result).toMatchObject({ supported: true, body: { auto_portrait_audit: false } });
        if (result.supported) expect(result.materials.map(item => item.reference?.id)).toEqual(["two", "one"]);
      });
      it("sends the live-verified video audit field explicitly rather than relying on model defaults", () => {
        const f = fixture(kind); f.task.references = [reference("unknown")]; f.output.auto_portrait_audit = { supported: true, default: true };
        expect(f.plan()).toMatchObject(kind === "video"
          ? { supported: true, body: { auto_portrait_audit: true } }
          : { supported: true }); // Image-specific declared default is already true.
        if (kind === "image") { const plan = f.plan(); if (plan.supported) expect(plan.body).not.toHaveProperty("auto_portrait_audit"); }
      });
    });
  }

  it("does not silently discard a forced-on smart-balance default outside draft mode", () => {
    const f = fixture(); f.task.parameters.smartBalance = false; f.output.enhance_video_hd = { supported: false, default: true };
    expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("均衡") });
  });

  it("does not infer sound equivalence when the model has no sound contract", () => {
    const f = fixture(); f.task.parameters.audioEnabled = false; delete f.directory.agent_schema.params.generateAudio;
    expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("声音") });
  });
  it.each([true, false])("preserves the existing fixed-sound default when it exactly matches %s", audio => {
    const f = fixture(); f.task.parameters.audioEnabled = audio;
    f.directory.agent_schema.params.generateAudio = { supported: false, default: audio }; delete f.fields.generateAudio;
    const result = f.plan(); expect(result.supported).toBe(true);
    if (result.supported) expect(result.body).not.toHaveProperty("generateAudio");
  });
  it.each([true, false])("does not substitute a fixed sound default opposite to requested %s", audio => {
    const f = fixture(); f.task.parameters.audioEnabled = audio;
    f.directory.agent_schema.params.generateAudio = { supported: false, default: !audio }; delete f.fields.generateAudio;
    const before = structuredClone(f.task);
    expect(f.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("声音") });
    expect(f.task).toEqual(before);
  });
  it.each([false, true])("accepts a known disabled-null web setting without relaxing unknown audit mechanisms (strict=%s)", strict => {
    const f = fixture(); f.output.toolList = [{ type: "web_search", supported: false, default: null }];
    expect(officialModelAdaptationFailure(f.directory, strict)).toBeNull();
    f.output.fixture_consent_audit = { supported: false, default: null };
    expect(officialModelAdaptationFailure(f.directory, strict)).toContain("审核");
  });
});
