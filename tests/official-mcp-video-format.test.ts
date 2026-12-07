import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { requiredVerifiedOptionReadback, verifiedOptionReadbackFailure } from "../src/main/official-mcp/verified-generation-options";
import { context, job, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";

// Local regression, not paid generations. Domestic MOV/4K is independently
// witnessed in test-results/mcp-domestic-mov-20261203 (task 2274931).
describe.each([model.model_variant, "dreamina-seedance-2-5-260628:reference2video"])("video format preservation: %s", variant => {
  const cases = ["480p", "720p", "1080p", "4k"].flatMap(resolution => ["mp4", "mov"].map(videoFormat => ({ resolution, videoFormat })));
  it.each(cases)("preserves reused $resolution/$videoFormat with network, sound and balance-off", selected => {
    const directory = { ...model, model_variant: variant };
    const task = job();
    Object.assign(task.parameters, selected, { networkEnabled: true, audioEnabled: true, smartBalance: false });
    const before = structuredClone(task);
    const plan = planOfficialJob(task, context, [directory], properties);
    expect(plan).toMatchObject({ supported: true, body: { resolution: selected.resolution, tools: [{ type: "web_search" }], generateAudio: true, enhance_video_hd: false } });
    expect(task).toEqual(before);
    if (!plan.supported) throw Error(plan.reason);
    if (selected.videoFormat === "mov") expect(plan.body.output_format).toBe("mov");
    else expect(plan.body.output_format ?? "mp4").toBe("mp4");
    expect(preflightOfficialRequest({ type: "object", properties }, plan.body, plan.materials)).toBeNull();
    const required = requiredVerifiedOptionReadback(plan.body, properties);
    if (selected.videoFormat === "mov") expect(required.output_format).toBe("mov");
    const input_params = normalizedOfficialGenerationInput(plan.body);
    expect(verifiedOptionReadbackFailure(required, { data: [{ input_params }] }, "task-detail")).toBeNull();
    if (selected.videoFormat === "mov") {
      expect(verifiedOptionReadbackFailure(required, { data: [{ input_params: { ...input_params, output_format: "mp4" } }] }, "task-detail")).toBe("contradictory");
      delete input_params.output_format;
      expect(verifiedOptionReadbackFailure(required, { data: [{ input_params }] }, "task-detail")).toBe("missing");
    }
  });
  it("does not infer format support against a closed or explicitly restricted original request", () => {
    const task = job(); task.parameters.videoFormat = "mov";
    const directory = { ...model, model_variant: variant };
    expect(planOfficialJob(task, context, [directory], { ...properties, output_format: false })).toMatchObject({ supported: false });
    const plan = planOfficialJob(task, context, [directory], properties);
    if (!plan.supported) throw Error(plan.reason);
    expect(preflightOfficialRequest({ type: "object", properties, additionalProperties: false }, plan.body, plan.materials)).not.toBeNull();
    expect(preflightOfficialRequest({ type: "object", properties: { ...properties, output_format: { enum: ["mp4"] } } }, plan.body, plan.materials)).not.toBeNull();
  });
  it("still rejects a catalog that no longer supports the selected format without changing it", () => {
    const directory = structuredClone(model); directory.model_variant = variant;
    directory.agent_schema.params.output_format.options = ["mp4"];
    const task = job(); task.parameters.videoFormat = "mov";
    expect(planOfficialJob(task, context, [directory], properties)).toMatchObject({ supported: false });
    expect(task.parameters.videoFormat).toBe("mov");
  });
});
