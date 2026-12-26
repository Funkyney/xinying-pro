import { describe, expect, it } from "vitest";
import { officialCreateIds, officialInputMismatches, verifyOfficialCreateReceipt, verifyOfficialTaskDetailReceipt } from "../src/main/official-mcp/create-receipt";
import { officialOrderedMaterialReadbackFailure } from "../src/main/official-mcp/portrait-generation";
import { verifiedOptionReadbackFailure } from "../src/main/official-mcp/verified-generation-options";
import { context } from "./official-mcp-fixture";

type Data = Record<string, any>;
const result = (input: unknown, source: "create" | "task-detail"): Data => source === "create"
  ? { code: 0, data: { data: { base_task_id: 81, project_id: context.project_id, task_data: { input_params: input } } } }
  : { code: 0, data: [{ task_id: 81, status: "PROCESSING", input_params: input }] };
const ordered = (body: Data) => Object.fromEntries(["image", "video"].filter(slot => Array.isArray(body[slot]))
  .map(slot => [`${slot}_items_ordered`, body[slot].map((item: Data) => ({ type: item.source_asset_id ? "asset" : "normal", ...item }))]));

describe.each(["create", "task-detail"] as const)("resolution unit case in %s", source => {
  const check = (body: Data, input: Data, edit: (response: Data) => void = () => undefined) => {
    const response = result(input, source); edit(response);
    return source === "create"
      ? verifyOfficialCreateReceipt(response, context, officialCreateIds(response), () => undefined, body)
      : verifyOfficialTaskDetailReceipt(response, context, { taskId: 81 }, body, () => undefined);
  };
  it.each([["4K", "4k"], ["1080p", "1080P"]])("accepts %s / %s without rewriting the frozen request", (expected, returned) => {
    const body = { model_variant: "synthetic:reference2video", resolution: expected }, original = structuredClone(body);
    expect(check(body, { ...body, resolution: returned })).toMatchObject({ taskId: 81 });
    expect(officialInputMismatches({ resolution: returned }, body)).toEqual([]);
    expect(body).toEqual(original);
  });
  it.each(["2160p", "1080p", "4.0k", " 4k", "4k\n", "AUTO", null, 4])("keeps a non-case resolution change %s rejected", returned => {
    expect(() => check({ resolution: "4K" }, { resolution: returned })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it("does not conceal another input, project, session or event conflict behind matching resolution case", () => {
    const body = { model_variant: "synthetic:reference2video", resolution: "4K", image: [{ material_id: 1 }, { material_id: 2 }] };
    for (const input of [{ model_variant: "other:model" }, { project_id: "another-project" }, { image: [...body.image].reverse() }]) {
      expect(() => check(body, { resolution: "4k", ...input })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
    }
    expect(() => check(body, { resolution: "4k" }, response => {
      response.project_id = "another-project";
    })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
    expect(() => check(body, { resolution: "4k", avp_session_id: "one-session" }, response => {
      response.avp_session_id = "another-session";
    })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
    if (source === "task-detail") expect(() => check(body, { resolution: "4k" }, response => {
      response.data[0].task_id = 82;
    })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
});

describe("explicit official generation readback is not allowed to contradict the immutable request", () => {
  const body = { prompt: "  原文\n@图片1 @图片2  ", model_variant: "synthetic:reference2video", aspect: "16:9", duration: 5,
    resolution: "720p", generateAudio: false, image: [{ material_id: 9 }, { material_id: 2 }], audio: [{ material_id: 8 }] };
  const verify = (input: unknown) => {
    const response = result(input, "create");
    return verifyOfficialCreateReceipt(response, context, officialCreateIds(response), () => undefined, body);
  };
  it("accepts missing normalized fields without inventing an echo, and ignores added presentation metadata", () => {
    expect(verify({ aspect: "16:9", image: [{ material_id: 9, display_name: "first" }, { material_id: 2 }] })).toMatchObject({ taskId: 81 });
    expect(verify({ unknown: "not a known request echo" })).toMatchObject({ taskId: 81 });
    expect(verify(null)).toMatchObject({ taskId: 81 });
  });
  it.each([
    ["prompt", "trimmed or replaced"], ["model_variant", "another:model"], ["aspect", "9:16"], ["duration", 8],
    ["resolution", "1080p"], ["generateAudio", true], ["image", [{ material_id: 2 }, { material_id: 9 }]],
    ["image", [{ material_id: "9" }, { material_id: 2 }]], ["audio", []],
  ])("rejects an explicit changed %s in the CREATE input", (field, value) => {
    expect(() => verify({ [field as string]: value })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it("checks an explicit project inside the normalized CREATE input as well as the outer task", () => {
    expect(() => verify({ project_id: "another-project" })).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it.each(["unexpected", [], 42, false].map(input => ({ input })))("does not accept malformed non-null input_params $input", ({ input }) => {
    expect(() => verify(input)).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
    expect(() => verifyOfficialTaskDetailReceipt(result(input, "task-detail"), context, { taskId: 81 }, body, () => undefined))
      .toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it("never searches arbitrary nested objects for a matching or conflicting echo", () => {
    expect(verify({ metadata: { prompt: "not the canonical input prompt", image: [] } })).toMatchObject({ taskId: 81 });
  });
  it("reports the exact conflicting field without persisting raw upstream text or mistaking null for a confirmed match", () => {
    const input = { prompt: "sk-fixture_secret_never_store_this", resolution: null, aspect: "21:9" };
    const comparison = officialInputMismatches(input, body);
    expect(comparison.map(item => item.field)).toEqual(["prompt", "aspect", "resolution"]);
    expect(comparison.find(item => item.field === "resolution")).toMatchObject({ label: "分辨率", returned: "null（未提供值）" });
    expect(JSON.stringify(comparison)).not.toContain(input.prompt);
    expect(() => verify(input)).toThrow("提示词（prompt）");
    expect(() => verify(input)).toThrow("分辨率（resolution）");
    expect(officialInputMismatches({ resolution: "2048x1024" }, { resolution: "2K" })).toEqual([
      { field: "resolution", label: "分辨率", expected: "2K", returned: "2048x1024" },
    ]);
  });
});

describe.each(["create", "task-detail"] as const)("ordinary ordered media echo in %s", source => {
  const body = { image: [{ material_id: 9 }, { material_id: 2 }], video: [{ material_id: 7 }, { material_id: 4 }] };
  it("accepts exact order, repeated IDs, and server presentation metadata without changing the request", () => {
    const input = ordered(body), before = structuredClone(body);
    input.image_items_ordered[0].thumbnail_url = "https://media.example/display-only.png";
    expect(officialOrderedMaterialReadbackFailure(body, result(input, source), source)).toBeNull();
    const repeated = { image: [{ material_id: 9 }, { material_id: 9 }] };
    expect(officialOrderedMaterialReadbackFailure(repeated, result(ordered(repeated), source), source)).toBeNull();
    expect(body).toEqual(before);
  });
  it("does not invent a missing ordinary echo or interpret a different mode's first-frame list", () => {
    expect(officialOrderedMaterialReadbackFailure(body, result({}, source), source)).toBeNull();
    expect(officialOrderedMaterialReadbackFailure({ firstFrame: { material_id: 9 } }, result({ image_items_ordered: [{ type: "normal", material_id: 9 }] }, source), source)).toBeNull();
  });
  for (const slot of ["image", "video"]) it.each([
    ["reordered", (items: Data[]) => items.reverse()], ["missing", (items: Data[]) => items.pop()],
    ["extra", (items: Data[]) => items.push({ type: "normal", material_id: 99 })],
    ["coerced", (items: Data[]) => { items[0].material_id = String(items[0].material_id); }],
    ["asset substitution", (items: Data[]) => { items[0].type = "asset"; items[0].source_asset_id = "another-asset"; }],
    ["conflicting secondary identity", (items: Data[]) => { items[0].source_asset_id = "another-asset"; }],
  ])(`rejects ${slot} %s instead of declaring success`, (_name, mutate) => {
    const input = ordered(body); (mutate as (items: Data[]) => void)(input[`${slot}_items_ordered`]);
    expect(officialOrderedMaterialReadbackFailure(body, result(input, source), source)).toBe("contradictory");
  });
  it("does not hide a later ordinary-video contradiction behind a missing image-asset echo", () => {
    const mixed = { image: [{ source_asset_id: "approved-image", thumbnail_url: "https://media.example/a.png" }], video: body.video };
    expect(officialOrderedMaterialReadbackFailure(mixed, result({ video_items_ordered: ordered(body).video_items_ordered.reverse() }, source), source))
      .toBe("contradictory");
  });
  it("does not hide a later explicit format contradiction behind a missing audit echo", () => {
    expect(verifiedOptionReadbackFailure({ auto_portrait_audit: true, output_format: "mov" }, result({ output_format: "mp4" }, source), source))
      .toBe("contradictory");
  });
});
