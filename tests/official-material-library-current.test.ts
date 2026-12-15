import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readOfficialMaterialLibrary, type OfficialLibraryRead } from "../src/main/official-mcp/material-library";
import { AppError } from "../src/core/errors";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import type { PlatformResult, Project } from "../src/shared/contracts";
import { context } from "./official-mcp-fixture";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/official-material-list-20261216.json", import.meta.url), "utf8"));
const project = { id: "synthetic-local", platformProjectId: "synthetic-catalog" } as Project;
const item = (material_id: number, material_type = "video", extra = {}) => ({ material_id, material_type, project_id: context.project_id,
  material_name: `Synthetic ${material_id}`, cdn_url: `https://example.invalid/${material_id}.${material_type.endsWith("image") ? "png" : "mp4"}?signature=keep%2Fexact`, ...extra });
const page = (items: unknown[] = [], total = items.length, number = 1, size = 25) => ({ total, page: number, page_size: size, has_more: number * size < total, items });
function harness(videos: any[] = [item(42)], images: any[] = [], envelope = false) {
  const document: any = structuredClone(fixture), assertCurrent = vi.fn();
  const query = vi.fn(async (body: Record<string, any>): Promise<any> => {
    expect(validateOfficialRequest(document.request_schema, body)).toBeNull();
    const rows = body.material_type === "video" ? videos : images, offset = (body.page - 1) * body.page_size;
    const value = page(rows.slice(offset, offset + body.page_size), rows.length, body.page, body.page_size);
    return envelope ? { code: 0, data: value } : value;
  });
  const input: OfficialLibraryRead = { project, context, source: "project", document, previous: [], query, assertCurrent, syncedAt: "2026-12-16T00:00:00.000Z" };
  return { input, query, document, assertCurrent };
}

describe("20261216 numbered material library, exact project scope and conversation membership", () => {
  it.each([false, true])("reads project image/video originals from raw or MCP success envelope=%s without old aliases", async envelope => {
    const h = harness([item(2), item(1)], [item(3, "image")], envelope), rows = await readOfficialMaterialLibrary(h.input);
    expect(rows.map(row => row.officialMaterial?.materialId)).toEqual([2, 1, 3]);
    expect(rows[0].outputUrl).toBe(item(2).cdn_url); expect(rows[2].previewUrl).toBe(item(3, "image").cdn_url);
    expect(h.query.mock.calls.map(([body]) => body)).toEqual(["video", "image"].map(material_type => ({ project_id: context.project_id, material_type, page: 1, page_size: 25 })));
    for (const row of rows) { expect(row.jobId).toBeNull(); expect(row.parameters).toBeUndefined(); expect(row.references).toBeUndefined(); }
  });

  it("supports a complete stable non-descending page walk without assuming material-ID sort", async () => {
    const ids = [...Array.from({ length: 25 }, (_, index) => index + 1), 500, 42];
    const h = harness(ids.map(id => item(id))), rows = await readOfficialMaterialLibrary(h.input);
    expect(rows.map(row => row.officialMaterial?.materialId)).toEqual(ids);
    expect(h.query.mock.calls.map(([body]) => [body.material_type, body.page, body.page_size])).toEqual([["video", 1, 25], ["video", 2, 25], ["image", 1, 25]]);
  });

  it.each(["increased", "decreased", "duplicate-page"])("does not return a partial library after %s", async scenario => {
    const h = harness(), first = Array.from({ length: 25 }, (_, index) => item(1000 + index));
    h.query.mockResolvedValueOnce(page(first, 27)).mockResolvedValueOnce(scenario === "increased" ? page([item(1), item(2), item(3)], 28, 2)
      : scenario === "decreased" ? page([item(1)], 26, 2) : page([first[0], first[1]], 27, 2));
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
    expect(h.query).toHaveBeenCalledTimes(2); expect(h.input.previous).toEqual([]);
  });

  it("retries only an oversized first page at the same offset, then retains the successful smaller size", async () => {
    const h = harness(Array.from({ length: 13 }, (_, index) => item(index + 1))), dispatch = h.query.getMockImplementation()!;
    h.query.mockImplementation(async body => { if (body.material_type === "video" && body.page_size === 25) throw new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "synthetic oversized"); return dispatch(body); });
    expect(await readOfficialMaterialLibrary(h.input)).toHaveLength(13);
    expect(h.query.mock.calls.map(([body]) => [body.material_type, body.page, body.page_size])).toEqual([["video", 1, 25], ["video", 1, 12], ["video", 2, 12], ["image", 1, 25]]);
  });

  it("never changes page size after page 1, where changing offsets could skip materials", async () => {
    const h = harness(Array.from({ length: 26 }, (_, index) => item(index + 1))), dispatch = h.query.getMockImplementation()!;
    h.query.mockImplementation(async body => { if (body.page === 2) throw new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "synthetic oversized"); return dispatch(body); });
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code: "OFFICIAL_MCP_RESPONSE_TOO_LARGE" });
    expect(h.query.mock.calls.map(([body]) => [body.page, body.page_size])).toEqual([[1, 25], [2, 25]]);
  });

  it("obeys original composed minimum sizes and stops shrinking when none is legal", async () => {
    const h = harness(); h.document.request_schema.allOf = [{ if: { properties: { material_type: { const: "video" } } }, then: { properties: { page_size: { minimum: 10 } } } }];
    h.query.mockRejectedValue(new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "synthetic oversized"));
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_PAGE_TOO_LARGE" });
    expect(h.query.mock.calls.map(([body]) => body.page_size)).toEqual([25, 12, 10]);
  });

  it.each(["OFFICIAL_AUTH_REQUIRED", "OFFICIAL_MCP_INVALID_RESPONSE", "OFFICIAL_MCP_TRANSPORT_INTERRUPTED"])("does not replay a non-size failure %s", async code => {
    const h = harness(); h.query.mockRejectedValue(new AppError(code, "synthetic failure"));
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code }); expect(h.query).toHaveBeenCalledTimes(1);
  });

  it("retains original URLs, local marks, old first-seen time and known quality only for the same original", async () => {
    const h = harness([item(42, "video", { tag_list: ["liked"], post_cdn_url: "https://example.invalid/preview.jpg" })]);
    const [before] = await readOfficialMaterialLibrary(h.input);
    const previous: PlatformResult = { ...before, marked: true, outputPath: "C:/synthetic/retained.mp4", createdAt: "2025-01-01T00:00:00.000Z",
      officialMaterial: { ...before.officialMaterial!, videoQuality: { draft: true, resolution: "4k" } } };
    const same = harness([item(42)]); same.input.previous = [previous];
    const [again] = await readOfficialMaterialLibrary(same.input);
    expect(again).toMatchObject({ marked: true, outputPath: previous.outputPath, outputUrl: before.outputUrl, createdAt: previous.createdAt,
      officialMaterial: { timestampSource: "first-seen", videoQuality: { draft: true, resolution: "4k" } } });
    expect(again).not.toHaveProperty("platformMarked");
    const changed = harness([item(42, "video", { cdn_url: "https://example.invalid/replacement.mp4", width: 3840, height: 2160 })]); changed.input.previous = [previous];
    const [replacement] = await readOfficialMaterialLibrary(changed.input);
    expect(replacement.officialMaterial?.videoQuality).toEqual({ resolution: "4k" }); expect(replacement.marked).toBe(true);
    expect(replacement.outputPath).toBeNull(); // A cached old file is not the replacement original.
    const missing = harness([item(42, "video", { cdn_url: null })]); missing.input.previous = [previous];
    const [omitted] = await readOfficialMaterialLibrary(missing.input);
    expect(omitted.outputPath).toBe(previous.outputPath);
    expect(omitted.officialMaterial?.videoQuality).toEqual(previous.officialMaterial?.videoQuality);
    expect(previous.officialMaterial?.videoQuality?.draft).toBe(true);
  });

  it("does not turn API omissions, names, ID order, preview dimensions or undeclared snapshots into generation facts", async () => {
    const h = harness([item(999, "video", { material_name: "4K sample", post_cdn_url: "https://example.invalid/4k-preview.jpg",
      task_create_parmas: { resolution: "4k", is_draft: true, prompt: "do not adopt" }, show_updated_time: "2099-01-01T00:00:00Z" })]);
    const [row] = await readOfficialMaterialLibrary(h.input);
    expect(row.createdAt).toBe(h.input.syncedAt); expect(row.officialMaterial?.timestampSource).toBe("first-seen");
    expect(row.officialMaterial?.videoQuality).toBeUndefined(); expect(row.prompt).toBe(""); expect(row.parameters).toBeUndefined();
  });

  it.each(["duplicate", "wrong-kind", "wrong-project", "string-id", "zero-id", "bad-name", "bad-tags", "http-original", "credential-url"])("rejects invalid identity/content %s while leaving old rows untouched", async scenario => {
    const rows: any[] = [item(42), item(43)];
    if (scenario === "duplicate") rows[1].material_id = 42;
    if (scenario === "wrong-kind") rows[1].material_type = "image";
    if (scenario === "wrong-project") rows[1].project_id = "other-project";
    if (scenario === "string-id") rows[1].material_id = "43";
    if (scenario === "zero-id") rows[1].material_id = 0;
    if (scenario === "bad-name") rows[1].material_name = {};
    if (scenario === "bad-tags") rows[1].tag_list = [1];
    if (scenario === "http-original") rows[1].cdn_url = "http://example.invalid/original.mp4";
    if (scenario === "credential-url") rows[1].cdn_url = "https://user:secret@example.invalid/original.mp4";
    const h = harness(rows), previous = structuredClone(h.input.previous);
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" }); expect(h.input.previous).toEqual(previous);
  });

  it("requires explicit current-conversation membership before reading a personal library", async () => {
    const h = harness(); h.input.source = "personal";
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_SESSION_REQUIRED" }); expect(h.query).not.toHaveBeenCalled();
  });

  it("includes every mapped output across image/video tasks but never unmapped other-session assets", async () => {
    const h = harness([item(42), item(99)], [item(50, "image"), item(51, "image"), item(98, "image")]); h.input.source = "personal";
    const createdAt = "2026-12-01T10:00:00.000Z";
    h.input.sessionMaterials = new Map([[42, { mediaKind: "video", prompt: "selected video", createdAt }],
      [50, { mediaKind: "image", prompt: "selected image batch", createdAt }], [51, { mediaKind: "image", prompt: "selected image batch", createdAt }]]);
    const rows = await readOfficialMaterialLibrary(h.input);
    expect(rows.map(row => row.officialMaterial?.materialId)).toEqual([42, 50, 51]);
    expect(rows.map(row => row.prompt)).toEqual(["selected video", "selected image batch", "selected image batch"]);
    for (const row of rows) expect(row).toMatchObject({ source: "personal", createdAt, officialMaterial: { sessionId: context.avp_session_id, timestampSource: "server" } });
    expect(h.query.mock.calls.every(([body]) => !Object.hasOwn(body, "filter_avp_session_id"))).toBe(true);
  });

  it("does not allow a selected-conversation material to change its known media kind", async () => {
    const h = harness(); h.input.source = "personal"; h.input.sessionMaterials = new Map([[42, { mediaKind: "image" }]]);
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
  });

  it("an empty verified conversation map returns no project neighbours", async () => {
    const h = harness(); h.input.source = "personal"; h.input.sessionMaterials = new Map();
    expect(await readOfficialMaterialLibrary(h.input)).toEqual([]);
  });

  it.each(["during-read", "after-size-rejection"])("discards stale data after a project/account change %s", async scenario => {
    const h = harness(); let changed = false;
    h.query.mockImplementation(async () => { changed = true; if (scenario === "after-size-rejection") throw new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "synthetic oversized"); return page([item(42)]); });
    h.assertCurrent.mockImplementation(() => { if (changed) throw Error("selection changed"); });
    await expect(readOfficialMaterialLibrary(h.input)).rejects.toThrow("selection changed"); expect(h.query).toHaveBeenCalledTimes(1);
  });
});
