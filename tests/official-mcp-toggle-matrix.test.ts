import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { requiredVerifiedOptionReadback, verifiedOfficialOptionProperty, verifiedOptionReadbackFailure } from "../src/main/official-mcp/verified-generation-options";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { context, job, model, properties, reference, normalizedOfficialGenerationInput } from "./official-mcp-fixture";

// Exhaustive LOCAL combination coverage, NOT 64 paid generations. Real paid
// cases and receipts are recorded in docs/PURE_MCP_TOGGLE_MATRIX_20261203.md.
const editions = [model.model_variant, "dreamina-seedance-2-5-260628:reference2video"];
const options = Array.from({ length: 32 }, (_, mask) => ({
  audio: !!(mask & 1), network: !!(mask & 2), audit: !!(mask & 4), draft: !!(mask & 8), balance: !!(mask & 16),
}));

describe.each(editions)("Seedance toggle matrix: %s", variant => {
  it.each(options)("preserves chosen settings %j and verifies their official normalization", selected => {
    const directory = structuredClone(model); directory.model_variant = variant;
    const task = job({ references: [reference("person-free")] });
    Object.assign(task.parameters, { audioEnabled: selected.audio, networkEnabled: selected.network, autoPortraitAudit: selected.audit,
      draftMode: selected.draft, smartBalance: selected.balance, promptOptimizer: false,
      resolution: selected.draft ? "480p" : "1080p", videoFormat: "mp4" });
    const before = structuredClone(task);
    const plan = planOfficialJob(task, context, [directory], properties, new Set(["person-free"]));
    expect(plan).toMatchObject({ supported: true, body: { generateAudio: selected.audio, is_draft: selected.draft,
      tools: selected.network ? [{ type: "web_search" }] : [], auto_portrait_audit: selected.audit } });
    expect(task).toEqual(before);
    if (!plan.supported) throw Error(plan.reason);
    expect(preflightOfficialRequest({ type: "object", properties }, plan.body, plan.materials)).toBeNull();
    // The real original schema remains authoritative, including closed roots.
    expect(preflightOfficialRequest({ type: "object", properties, additionalProperties: false }, plan.body, plan.materials)).not.toBeNull();
    if (selected.draft) expect(plan.body.enhance_video_hd).not.toBe(true);
    else expect(plan.body.enhance_video_hd).toBe(selected.balance);
    const normalized = normalizedOfficialGenerationInput(plan.body);
    const required = requiredVerifiedOptionReadback(plan.body, properties);
    const receipt = { data: { data: { auto_portrait_audit: selected.audit ? { enabled: true } : null,
      task_data: { input_params: normalized } } } };
    expect(verifiedOptionReadbackFailure(required, receipt, "create")).toBeNull();
    expect(verifiedOptionReadbackFailure(required, { data: [{ input_params: normalized }] }, "task-detail")).toBeNull();
    expect(plan.body).not.toHaveProperty("web_search");
    expect(plan.body).not.toHaveProperty("prompt_optimizer");
  });
  it.each([false, true])("rejects unsupported prompt optimization before upload, even with draft=%s", draft => {
    const directory = structuredClone(model); directory.model_variant = variant;
    const task = job(); Object.assign(task.parameters, { promptOptimizer: true, draftMode: draft, resolution: draft ? "480p" : "1080p" });
    expect(planOfficialJob(task, context, [directory], properties)).toMatchObject({ supported: false, reason: expect.stringContaining("提示词优化") });
  });
});

describe("exact negative option normalization, not absent means false", () => {
  const normalized = () => normalizedOfficialGenerationInput({ resolution: "1080p", generateAudio: false, tools: [] });
  const detail = (input: unknown) => ({ data: [{ input_params: input }] });
  it("accepts the paired-test native-HD-off normalization only with a complete witnessed input shape", () => {
    const required = { enhance_video_hd: { enabled: false, resolution: "1080p" }, auto_portrait_audit: false, tools: [] };
    expect(verifiedOptionReadbackFailure(required, detail(normalized()), "task-detail")).toBeNull();
    for (const input of [undefined, {}, { resolution: "1080p" }, { ...normalized(), inner_task_type: "different" }]) {
      expect(verifiedOptionReadbackFailure(required, detail(input), "task-detail")).toBe("missing");
    }
  });
  it.each([{ enhance_video_hd: true }, { hd_billing_mode: "real_task" }, { enhance_hd_task_id: 123 }, { resolution: "720p" }, { is_draft: true }])("rejects enhancement-off contradiction %j", changed => {
    expect(verifiedOptionReadbackFailure({ enhance_video_hd: { enabled: false, resolution: "1080p" } }, detail({ ...normalized(), ...changed }), "task-detail")).toBe("contradictory");
  });
  it("requires both enhancement-on echo and the witnessed real-HD billing marker", () => {
    const required = { enhance_video_hd: { enabled: true, resolution: "1080p" } };
    expect(verifiedOptionReadbackFailure(required, detail({ ...normalized(), enhance_video_hd: true }), "task-detail")).toBe("missing");
    expect(verifiedOptionReadbackFailure(required, detail({ ...normalized(), enhance_video_hd: true, hd_billing_mode: "real_task" }), "task-detail")).toBeNull();
  });
  it.each([null, [{ type: "web_search" }], [{ type: "other" }], [{ type: "web_search", enabled: false }]].map(tools => [tools]))("does not mistake wrong tools %j for explicit network-off", tools => {
    expect(verifiedOptionReadbackFailure({ tools: [] }, detail({ tools }), "task-detail")).toBe("contradictory");
  });
  it.each([false, null, { const: true }, { type: "string" }])("never overrides explicit HD restriction %j", enhance_video_hd => {
    expect(verifiedOfficialOptionProperty({ enhance_video_hd }, model, "enhance_video_hd", { supported: true })).toEqual(enhance_video_hd);
  });
});

describe.each(["create", "task-detail"] as const)("HD option resolution case in %s readback", source => {
  const wrap = (input: unknown) => source === "create" ? { data: { data: { task_data: { input_params: input } } } } : { data: [{ input_params: input }] };
  it.each([["4k", "4K"], ["1080p", "1080P"]] as const)("accepts only unit-case normalization %s / %s while retaining HD-on/off checks", (resolution, returned) => {
    for (const enabled of [false, true]) {
      const required = { enhance_video_hd: { enabled, resolution } }, before = structuredClone(required);
      const input = { ...normalizedOfficialGenerationInput({ resolution, generateAudio: false, tools: [], enhance_video_hd: enabled }), resolution: returned };
      expect(verifiedOptionReadbackFailure(required, wrap(input), source)).toBeNull();
      expect(required).toEqual(before);
      expect(verifiedOptionReadbackFailure(required, wrap({ ...input, is_draft: true }), source)).toBe("contradictory");
      expect(verifiedOptionReadbackFailure(required, wrap({ ...input, enhance_video_hd: !enabled }), source)).toBe("contradictory");
      if (enabled) {
        const missingBilling: Record<string, unknown> = { ...input }; delete missingBilling.hd_billing_mode;
        expect(verifiedOptionReadbackFailure(required, wrap(missingBilling), source)).toBe("missing");
      } else {
        expect(verifiedOptionReadbackFailure(required, wrap({ ...input, hd_billing_mode: "real_task" }), source)).toBe("contradictory");
      }
    }
  });
  it.each(["2160p", "1080p", "4.0K", " 4K", "4K\n", "AUTO", null, 4])("never treats non-case resolution %s as confirmed", returned => {
    const required = { enhance_video_hd: { enabled: false, resolution: "4k" } };
    const input = { ...normalizedOfficialGenerationInput({ resolution: "4k", generateAudio: false, tools: [] }), resolution: returned };
    expect(verifiedOptionReadbackFailure(required, wrap(input), source)).not.toBeNull();
  });
});
