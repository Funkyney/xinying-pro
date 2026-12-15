import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readOfficialSessionMaterialMembership } from "../src/main/official-mcp/session-material-membership";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { context } from "./official-mcp-fixture";

// Exact official QUERY declaration, captured read-only on 2026-12-16. Pages and
// identities below are synthetic; no installed profile or real service is used.
const document: JsonObject = JSON.parse(fs.readFileSync(new URL("./fixtures/official-session-material-membership-20261216.json", import.meta.url), "utf8"));
const record = (event: number, ids = [event + 1000], mediaKind: "image" | "video" = "image"): JsonObject => ({ event_id: event, task_status: "SUCCESS",
  badcase_feedback_status: { is_feedback: false }, task_create_parmas: { project_id: context.project_id, avp_session_id: context.avp_session_id },
  [mediaKind === "image" ? "txt2img_result" : "img2video_result"]: { base_task_id: event + 100, base_task_status: "SUCCESS", material_ids: ids,
    prompt: `Exact prompt ${event}`, create_time: "2026-12-16T00:30:00Z", result: { [mediaKind === "image" ? "images" : "videos"]: [],
      attachments: [{ material_id: 999999, material_type: "image" }] } } });
const page = (records: JsonObject[] = [], more = false): JsonObject => ({ code: 0, status: "success", data: { project_id: context.project_id,
  avp_session_id: context.avp_session_id, grouped_records: records, has_more_before: more, has_more: more } });
function harness(pages = [page([record(100)])]) {
  const query = vi.fn(async (_body: JsonObject): Promise<JsonObject> => { const value = pages.shift(); if (!value) throw Error("Unexpected extra query"); return value; });
  const assertCurrent = vi.fn(), doc = structuredClone(document);
  const read = () => readOfficialSessionMaterialMembership({ document: doc, context, query, assertCurrent });
  return { query, assertCurrent, doc, read };
}
const dataSchema = (doc: JsonObject) => doc.response_schema.properties.data.anyOf[0].properties;
const details = (row: JsonObject) => row.txt2img_result ?? row.img2video_result;

describe("official current-session material membership, not generated-plan reconstruction", () => {
  it("uses the exact current deprecated query declaration and all explicit image/video IDs, never attachments or image positions", async () => {
    const rows = [record(100, [500, 700]), record(101, [900], "video")];
    rows[0].txt2img_result.result.images = [{ material_id: 12345 }, { material_id: 54321 }];
    const before = structuredClone(rows), h = harness([page(rows)]);
    expect(h.doc.status).toBe("deprecated");
    const result = await h.read();
    expect([...result]).toEqual([
      [500, { mediaKind: "image", createdAt: "2026-12-16T00:30:00.000Z", prompt: "Exact prompt 100" }],
      [700, { mediaKind: "image", createdAt: "2026-12-16T00:30:00.000Z", prompt: "Exact prompt 100" }],
      [900, { mediaKind: "video", createdAt: "2026-12-16T00:30:00.000Z", prompt: "Exact prompt 101" }],
    ]);
    expect(h.query).toHaveBeenCalledExactlyOnceWith({ project_id: context.project_id, avp_session_id: context.avp_session_id, only_show_success: true });
    expect(rows).toEqual(before);
    expect(h.doc).toEqual(document);
  });
  it("walks ascending pages toward older events using the minimum event ID as a strictly descending cursor", async () => {
    const h = harness([page([record(100), record(102)], true), page([record(50)], true), page([record(1)], false)]);
    expect([...await h.read()].map(([id]) => id)).toEqual([1100, 1102, 1050, 1001]);
    expect(h.query.mock.calls.map(([body]) => body.event_id)).toEqual([undefined, 100, 50]);
    expect(h.query.mock.calls.every(([body]) => body.only_show_success === true && !Object.hasOwn(body, "after_event_id"))).toBe(true);
  });
  it("accepts only explicitly scoped empty history, including the declared legacy pagination flag", async () => {
    const empty = page(); delete empty.data.has_more_before;
    expect([...(await harness([empty]).read())]).toEqual([]);
    const modern = page(); modern.data.has_more = null;
    expect([...(await harness([modern]).read())]).toEqual([]);
  });
  it("omits optional unknown timestamps/prompts rather than inventing values from current settings", async () => {
    const row = record(1); details(row).prompt = null; details(row).create_time = 12345;
    expect([...await harness([page([row])]).read()]).toEqual([[1001, { mediaKind: "image" }]]);
  });
  it.each(["null-data", "missing-data", "wrong-project", "missing-project", "wrong-session", "missing-session", "error-code", "missing-code",
    "failure-status", "missing-status", "explicit-failure", "nested-failure", "missing-records", "missing-more", "conflicting-more"])("rejects %s without treating it as empty success", async scenario => {
    const value = page();
    if (scenario === "null-data") value.data = null;
    if (scenario === "missing-data") delete value.data;
    if (scenario === "wrong-project") value.data.project_id = "other";
    if (scenario === "missing-project") delete value.data.project_id;
    if (scenario === "wrong-session") value.data.avp_session_id = "other";
    if (scenario === "missing-session") delete value.data.avp_session_id;
    if (scenario === "error-code") value.code = 10004;
    if (scenario === "missing-code") delete value.code;
    if (scenario === "failure-status") value.status = "fail";
    if (scenario === "missing-status") delete value.status;
    if (scenario === "explicit-failure") value.success = false;
    if (scenario === "nested-failure") value.data.code = 10004;
    if (scenario === "missing-records") delete value.data.grouped_records;
    if (scenario === "missing-more") { delete value.data.has_more; delete value.data.has_more_before; }
    if (scenario === "conflicting-more") value.data.has_more = true;
    const h = harness([value]);
    await expect(h.read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_INVALID" });
    expect(h.query).toHaveBeenCalledTimes(1);
  });
  it.each(["missing-ids", "null-ids", "empty-ids", "string-id", "zero-id", "fractional-id", "duplicate-id", "missing-result", "two-results", "failed-result",
    "conflicting-status", "missing-task", "foreign-snapshot", "foreign-input", "missing-required-response-field"])("rejects incomplete successful result: %s", async scenario => {
    const row = record(1), result = details(row);
    if (scenario === "missing-ids") delete result.material_ids;
    if (scenario === "null-ids") result.material_ids = null;
    if (scenario === "empty-ids") result.material_ids = [];
    if (scenario === "string-id") result.material_ids = ["1001"];
    if (scenario === "zero-id") result.material_ids = [0];
    if (scenario === "fractional-id") result.material_ids = [1.5];
    if (scenario === "duplicate-id") result.material_ids = [1001, 1001];
    if (scenario === "missing-result") delete row.txt2img_result;
    if (scenario === "two-results") row.img2video_result = structuredClone(result);
    if (scenario === "failed-result") result.base_task_status = "FAIL";
    if (scenario === "conflicting-status") row.task_status = "PROCESSING";
    if (scenario === "missing-task") delete result.base_task_id;
    if (scenario === "foreign-snapshot") row.task_create_parmas.project_id = "other";
    if (scenario === "foreign-input") result.input_params = { avp_session_id: "other" };
    if (scenario === "missing-required-response-field") delete row.badcase_feedback_status;
    await expect(harness([page([row])]).read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_INVALID" });
  });
  it.each(["same-page-event", "later-page-event", "not-ascending", "not-older", "same-material", "empty-more"])("rejects broken pagination/identity: %s", async scenario => {
    const pages = scenario === "same-page-event" ? [page([record(10), record(10)])]
      : scenario === "later-page-event" ? [page([record(10), record(11)], true), page([record(10)])]
        : scenario === "not-ascending" ? [page([record(11), record(10)])]
          : scenario === "not-older" ? [page([record(10)], true), page([record(11)])]
            : scenario === "same-material" ? [page([record(10, [500])], true), page([record(9, [500])])]
              : [page([], true)];
    await expect(harness(pages).read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_INVALID" });
  });
  it.each(["non-query", "missing-request-field", "changed-request-constraint", "missing-data-declaration", "missing-record-declaration", "missing-id-declaration"])("fails closed against the unmodified complete declaration: %s", async scenario => {
    const h = harness();
    if (scenario === "non-query") h.doc.operation = "create";
    if (scenario === "missing-request-field") delete h.doc.request_schema.properties.only_show_success;
    if (scenario === "changed-request-constraint") h.doc.request_schema.allOf = [{ properties: { only_show_success: { const: false } } }];
    if (scenario === "missing-data-declaration") delete h.doc.response_schema.properties.data;
    if (scenario === "missing-record-declaration") delete dataSchema(h.doc).grouped_records;
    if (scenario === "missing-id-declaration") delete dataSchema(h.doc).grouped_records.items.properties.img2video_result.anyOf[0].properties.material_ids;
    await expect(h.read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_CONTRACT" });
    expect(h.query).not.toHaveBeenCalled();
  });
  it("does not remove an unrelated composed response restriction to make a page pass", async () => {
    const h = harness(); h.doc.response_schema.allOf = [{ properties: { code: { const: 99 } } }];
    await expect(h.read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_INVALID" });
  });
  it("checks scope before and after every awaited read and propagates transport failures without retry", async () => {
    const h = harness(); let changed = false;
    h.query.mockImplementation(async () => { changed = true; return page(); });
    h.assertCurrent.mockImplementation(() => { if (changed) throw Error("scope changed"); });
    await expect(h.read()).rejects.toThrow("scope changed"); expect(h.query).toHaveBeenCalledTimes(1);
    const failed = harness(); failed.query.mockRejectedValue(Error("transport failed"));
    await expect(failed.read()).rejects.toThrow("transport failed"); expect(failed.query).toHaveBeenCalledTimes(1);
  });
  it("bounds an otherwise valid endless history walk to 5000 pages", async () => {
    const h = harness(); let event = 10_000;
    h.query.mockImplementation(async () => page([record(event--)], true));
    await expect(h.read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_LIMIT" });
    expect(h.query).toHaveBeenCalledTimes(5_000);
  });
  it("bounds total records and total produced IDs independently", async () => {
    const h = harness(); let event = 200_000;
    h.query.mockImplementation(async () => page(Array.from({ length: 100 }, () => record(event--)).reverse(), true));
    await expect(h.read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_LIMIT" });
    expect(h.query).toHaveBeenCalledTimes(1_001);
    const ids = harness(); let index = 0;
    ids.query.mockImplementation(async () => {
      const current = index++;
      return page([record(2000 - current, Array.from({ length: 1000 }, (_, offset) => current * 1000 + offset + 1))], true);
    });
    await expect(ids.read()).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_LIMIT" });
    expect(ids.query).toHaveBeenCalledTimes(101);
  });
});
