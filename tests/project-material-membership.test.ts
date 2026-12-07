import { describe, expect, it, vi } from "vitest";
import { findOfficialProjectMaterial } from "../src/main/official-mcp/project-material-membership";
import { libraryDocument, libraryItem, libraryPage } from "./official-library-fixture";

function harness() {
  const document: any = libraryDocument();
  Object.assign(document.request_schema.properties, { material_id: { type: "integer" }, around_material_id: { type: "integer" } });
  const query = vi.fn(async (_body: Record<string, unknown>): Promise<any> => libraryPage([
    libraryItem(45), libraryItem(44), libraryItem(43), libraryItem(42), libraryItem(41),
    libraryItem(40), libraryItem(39), libraryItem(38), libraryItem(37), libraryItem(36),
  ], 200, true, 10));
  const assertCurrent = vi.fn();
  const read = () => findOfficialProjectMaterial({ document, projectId: "project", materialId: 42, mediaKind: "video", query, assertCurrent });
  return { document, query, assertCurrent, read };
}

describe("exact membership inside a project material window", () => {
  it("accepts the exact target among ten rows, not only a one-item response", async () => {
    const h = harness();
    expect(await h.read()).toMatchObject({ material_id: 42, material_type: "ai_video" });
    expect(h.query).toHaveBeenCalledExactlyOnceWith({ project_id: "project", material_type: "video", page_index: 1,
      page_size: 10, sortBy: "material_id", sortOrder: "desc", around_material_id: 42 });
  });
  it("also accepts the target when the deployed exact-ID filter returns a whole page", async () => {
    const h = harness(); delete h.document.request_schema.properties.around_material_id;
    expect((await h.read()).material_id).toBe(42);
    expect(h.query.mock.calls[0][0]).toMatchObject({ material_id: 42 });
  });
  it.each([undefined, 0, "0"])("accepts a successful response code %s", async code => {
    const h = harness(), response = await h.query({}); h.query.mockClear();
    response.code = code; h.query.mockResolvedValue(response);
    expect((await h.read()).material_id).toBe(42);
  });
  it("works without echoed project fields but rejects an explicit conflicting project", async () => {
    const h = harness(), response = await h.query({}); h.query.mockClear();
    response.data.items[3].project_id = "elsewhere"; h.query.mockResolvedValue(response);
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE" });
  });
  it("finds an older target through a documented descending cursor without switching context", async () => {
    const h = harness(); delete h.document.request_schema.properties.around_material_id;
    h.query.mockResolvedValueOnce(libraryPage(Array.from({ length: 10 }, (_, n) => libraryItem(100 - n)), 21, true, 10))
      .mockResolvedValueOnce(libraryPage([libraryItem(51), libraryItem(50), libraryItem(42)], 21, true, 10));
    expect((await h.read()).material_id).toBe(42);
    expect(h.query.mock.calls[1][0]).toEqual({ project_id: "project", material_type: "video", page_index: 1,
      page_size: 10, sortBy: "material_id", sortOrder: "desc", after_material_id: 91 });
    expect(h.assertCurrent).toHaveBeenCalledTimes(4);
  });
  it.each(["wrong-project", "wrong-item-project", "wrong-kind", "duplicate-target", "duplicate-other", "string-id", "missing-id",
    "null-item", "not-array", "too-many", "failure-code", "failure-status", "failure-success", "nested-failure"])("rejects %s even when a target row exists", async scenario => {
    const h = harness(), response = await h.query({}); h.query.mockClear();
    const rows = response.data.items;
    if (scenario === "wrong-project") response.data.project_id = "other";
    if (scenario === "wrong-item-project") rows[0].project_id = "other";
    if (scenario === "wrong-kind") rows[3].material_type = "image";
    if (scenario === "duplicate-target") rows[4].material_id = 42;
    if (scenario === "duplicate-other") rows[4].material_id = 45;
    if (scenario === "string-id") rows[3].material_id = "42";
    if (scenario === "missing-id") delete rows[3].material_id;
    if (scenario === "null-item") rows[4] = null;
    if (scenario === "not-array") response.data.items = {};
    if (scenario === "too-many") rows.push(libraryItem(35));
    if (scenario === "failure-code") response.code = 10004;
    if (scenario === "failure-status") response.status = "error";
    if (scenario === "failure-success") response.success = false;
    if (scenario === "nested-failure") response.data.code = 10004;
    h.query.mockResolvedValue(response);
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE" });
    expect(h.query).toHaveBeenCalledTimes(1);
  });
  it.each(["missing", "empty", "passed-id", "unsorted", "no-cursor", "missing-more"])("stops without guessing or reading a detail when %s", async scenario => {
    const h = harness();
    const rows = scenario === "empty" ? [] : scenario === "passed-id" ? [libraryItem(41)]
      : scenario === "unsorted" ? [libraryItem(90), libraryItem(100)] : [libraryItem(100), libraryItem(90)];
    const response: any = libraryPage(rows, 20, scenario !== "missing", 10);
    if (scenario === "no-cursor") delete h.document.request_schema.properties.after_material_id;
    if (scenario === "missing-more") delete response.data.has_more_after;
    h.query.mockResolvedValue(response);
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE" });
    expect(h.query).toHaveBeenCalledTimes(1);
  });
  it("rejects a cursor ignored by the server rather than looping over the same page", async () => {
    const h = harness(); h.query.mockResolvedValue(libraryPage([libraryItem(100), libraryItem(90)], 20, true, 10));
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_SCOPE" });
    expect(h.query).toHaveBeenCalledTimes(2);
  });
  it("bounds an otherwise valid but endless lookup", async () => {
    const h = harness(); let id = 2000;
    h.query.mockImplementation(async () => libraryPage([libraryItem(id--)], 2000, true, 10));
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_LOOKUP_LIMIT" });
    expect(h.query).toHaveBeenCalledTimes(100);
  });
  it("discards a response after the project or account changes during the read", async () => {
    const h = harness(); h.assertCurrent.mockImplementationOnce(() => {}).mockImplementation(() => { throw Error("changed"); });
    await expect(h.read()).rejects.toThrow("changed"); expect(h.query).toHaveBeenCalledTimes(1);
  });
  it("requires an actual documented targeting parameter", async () => {
    const h = harness(); delete h.document.request_schema.properties.around_material_id; delete h.document.request_schema.properties.material_id;
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_CONTRACT" }); expect(h.query).not.toHaveBeenCalled();
  });
  it("does not remove request constraints to make a lookup pass", async () => {
    const h = harness(); h.document.request_schema.properties.project_id = { const: "different-project" };
    await expect(h.read()).rejects.toMatchObject({ code: "RESULT_HISTORY_CONTRACT" }); expect(h.query).not.toHaveBeenCalled();
  });
});
