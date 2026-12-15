import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { findOfficialProjectMaterial } from "../src/main/official-mcp/project-material-membership";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/official-material-list-20261216.json", import.meta.url), "utf8"));
const item = (material_id: number, material_type = "video") => ({ material_id, material_type, project_id: "synthetic-project",
  material_name: "Synthetic material", cdn_url: `https://example.invalid/synthetic-${material_id}.mp4`, is_ai_generated: true });
const page = (items: unknown[], total = items.length, number = 1, size = 25) => ({ total, page: number, page_size: size,
  has_more: number * size < total, items });
function harness(mediaKind: "image" | "video" = "video", envelope: "root" | "data" = "root") {
  const document = structuredClone(fixture);
  if (envelope === "data") document.response_schema = { type: "object", properties: { code: { type: "integer" }, data: document.response_schema }, required: ["data"] };
  const wrap = (value: unknown) => envelope === "data" ? { code: 0, data: value } : value;
  const query = vi.fn(async (_body: Record<string, unknown>): Promise<any> => wrap(page([item(42, mediaKind)])));
  const assertCurrent = vi.fn();
  const read = (materialId = 42) => findOfficialProjectMaterial({ document, projectId: "synthetic-project", materialId, mediaKind, query, assertCurrent });
  return { document, query, assertCurrent, read, wrap };
}

describe("current official paged project material membership", () => {
  it.each(["root", "data"] as const)("finds an exact synthetic ID in %s response without undeclared legacy fields", async envelope => {
    const h = harness("video", envelope), before = structuredClone(h.document);
    expect(await h.read()).toMatchObject({ material_id: 42, material_type: "video" });
    expect(h.query).toHaveBeenCalledExactlyOnceWith({ project_id: "synthetic-project", material_type: "video", page: 1, page_size: 25 });
    expect(validateOfficialRequest(h.document.request_schema, h.query.mock.calls[0][0])).toBeNull();
    expect(h.assertCurrent).toHaveBeenCalledTimes(2); expect(h.document).toEqual(before);
  });

  it.each(["image", "video"] as const)("looks up %s and permits documented AI-kind aliases without an AI-only or session filter", async kind => {
    const h = harness(kind); h.query.mockResolvedValue(page([item(42, `ai_${kind}`)]));
    expect((await h.read()).material_type).toBe(`ai_${kind}`);
    expect(h.query.mock.calls[0][0]).toEqual({ project_id: "synthetic-project", material_type: kind, page: 1, page_size: 25 });
  });

  it("walks non-descending IDs to a later page rather than assuming an undeclared ID sort", async () => {
    const h = harness();
    h.query.mockResolvedValueOnce(page(Array.from({ length: 25 }, (_, index) => item(index + 1)), 27))
      .mockResolvedValueOnce(page([item(99), item(42)], 27, 2));
    expect((await h.read()).material_id).toBe(42);
    expect(h.query.mock.calls.map(([body]) => body)).toEqual([
      { project_id: "synthetic-project", material_type: "video", page: 1, page_size: 25 },
      { project_id: "synthetic-project", material_type: "video", page: 2, page_size: 25 },
    ]);
    expect(h.assertCurrent).toHaveBeenCalledTimes(4);
  });

  it("does not infer target membership from matching names, signed URLs, or source parameters", async () => {
    const h = harness(); h.query.mockResolvedValue(page([{ ...item(7), material_name: "42", cdn_url: "https://example.invalid/42.mp4",
      task_create_parmas: { material_id: 42 }, source_info: { material_id: 42 } }]));
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE", message: expect.stringContaining("未找到") });
    expect(h.query).toHaveBeenCalledTimes(1);
  });

  it.each(["wrong-project", "wrong-kind", "duplicate-target", "duplicate-other", "string-id", "missing-id", "zero-id", "negative-id", "fractional-id", "null-row"])("rejects %s anywhere on a page even after an exact target", async scenario => {
    const h = harness(), rows: any[] = [item(42), item(43), item(44)];
    if (scenario === "wrong-project") rows[2].project_id = "other-project";
    if (scenario === "wrong-kind") rows[2].material_type = "image";
    if (scenario === "duplicate-target") rows[2].material_id = 42;
    if (scenario === "duplicate-other") rows[2].material_id = 43;
    if (scenario === "string-id") rows[2].material_id = "44";
    if (scenario === "missing-id") delete rows[2].material_id;
    if (scenario === "zero-id") rows[2].material_id = 0;
    if (scenario === "negative-id") rows[2].material_id = -1;
    if (scenario === "fractional-id") rows[2].material_id = 0.5;
    if (scenario === "null-row") rows[2] = null;
    h.query.mockResolvedValue(page(rows));
    await expect(h.read()).rejects.toThrow(); expect(h.query).toHaveBeenCalledTimes(1);
  });

  it("requires exact project identity when the response explicitly echoes a project", async () => {
    const h = harness(); h.query.mockResolvedValue({ ...page([item(42)]), project_id: "other-project" });
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE" });
  });

  it("allows omitted row project only inside the exact project-scoped query", async () => {
    const h = harness(), row = item(42) as Record<string, unknown>; delete row.project_id; h.query.mockResolvedValue(page([row]));
    expect((await h.read()).material_id).toBe(42);
    expect(h.query.mock.calls[0][0].project_id).toBe("synthetic-project");
  });

  it("rejects an ignored page or overlapping IDs rather than reading the same material repeatedly", async () => {
    const h = harness();
    const rows = Array.from({ length: 25 }, (_, index) => item(1000 + index));
    h.query.mockResolvedValueOnce(page(rows, 50)).mockResolvedValueOnce(page(rows, 50, 2));
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE" }); expect(h.query).toHaveBeenCalledTimes(2);
  });

  it("ends at a complete tail with a clear missing-member reason", async () => {
    const h = harness(); h.query.mockResolvedValue(page([]));
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE", message: expect.stringContaining("未找到") });
    expect(h.query).toHaveBeenCalledTimes(1);
  });

  it("bounds a valid but large unknown-order library to 100 pages without guessing the missing ID", async () => {
    const h = harness();
    h.query.mockImplementation(async body => page(Array.from({ length: 25 }, (_, index) => item(Number(body.page) * 1000 + index)), 2525, Number(body.page)));
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_LOOKUP_LIMIT", message: expect.stringContaining("100页") });
    expect(h.query).toHaveBeenCalledTimes(100);
  });

  it.each(["before-read", "during-read", "between-pages"])("discards data after a project/account selection changes %s", async scenario => {
    const h = harness();
    if (scenario === "before-read") h.assertCurrent.mockImplementation(() => { throw Error("scope changed"); });
    if (scenario === "during-read") h.assertCurrent.mockImplementationOnce(() => {}).mockImplementation(() => { throw Error("scope changed"); });
    if (scenario === "between-pages") {
      h.query.mockResolvedValue(page(Array.from({ length: 25 }, (_, index) => item(1000 + index)), 26));
      h.assertCurrent.mockImplementationOnce(() => {}).mockImplementationOnce(() => {}).mockImplementation(() => { throw Error("scope changed"); });
    }
    await expect(h.read()).rejects.toThrow("scope changed");
    expect(h.query).toHaveBeenCalledTimes(scenario === "before-read" ? 0 : 1);
  });

  it.each(["wrong-project-constraint", "new-required-filter", "nonquery", "unknown-page-shape"])("does not remove the official request/response constraint for %s", async scenario => {
    const h = harness();
    if (scenario === "wrong-project-constraint") h.document.request_schema.properties.project_id = { const: "different" };
    if (scenario === "new-required-filter") {
      h.document.request_schema.properties.custom_required = { type: "string" }; h.document.request_schema.required.push("custom_required");
    }
    if (scenario === "nonquery") h.document.operation = "create";
    if (scenario === "unknown-page-shape") delete h.document.response_schema.properties.total;
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_CONTRACT" }); expect(h.query).not.toHaveBeenCalled();
  });

  it.each(["wrong-echo-page", "wrong-echo-size", "more-with-empty", "conflicting-total", "failure", "not-array"])("rejects invalid page data for %s before accepting its target", async scenario => {
    const h = harness(), value: any = page([item(42)]);
    if (scenario === "wrong-echo-page") value.page = 2;
    if (scenario === "wrong-echo-size") value.page_size = 50;
    if (scenario === "more-with-empty") { value.items = []; value.total = 26; value.has_more = true; }
    if (scenario === "conflicting-total") value.total = 0;
    if (scenario === "failure") value.code = 400;
    if (scenario === "not-array") value.items = {};
    h.query.mockResolvedValue(value);
    await expect(h.read()).rejects.toThrow(); expect(h.query).toHaveBeenCalledTimes(1);
  });
});
