import { describe, expect, it, vi } from "vitest";
import { readOfficialMaterialLibrary } from "../src/main/official-mcp/material-library";
import type { Project } from "../src/shared/contracts";
import { context } from "./official-mcp-fixture";
import { libraryDocument, libraryItem, libraryPage } from "./official-library-fixture";
import { AppError } from "../src/core/errors";
import { countResultQualities, resultVideoQuality } from "../src/shared/result-quality";
const project = { id: "local", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" } as Project;
const setup = (pages = [libraryPage([libraryItem(42)]), libraryPage()]) => {
  const query = vi.fn(async () => { const value = pages.shift(); if (!value) throw Error("Unexpected page"); return value; });
  const input = { project, context, source: "personal" as const, document: libraryDocument(), previous: [], query,
    assertCurrent: vi.fn(), syncedAt: "2026-12-02T03:00:00.000Z" };
  return { input, query };
};

describe("official result material library", () => {
  it("labels other members' originals from the same list response without local jobs or per-card queries", async () => {
    const examples = [[3840, 2160], [1080, 1920], [1280, 720], [854, 480], [854, 480], [3840, 2160]];
    const items = examples.map(([Width, Height], index) => ({ ...libraryItem(100 - index),
      source_info: { SourceInfo: { FileType: "video", NormalizedFileType: "video", Width, Height, VideoStreamMeta: { Width, Height } } },
      // Draft request says 4K, but its source is 480p. Final upgrade has a
      // distinct original and explicit false flag; do not inherit sample state.
      task_create_parmas: index >= 4 ? { is_draft: index === 4, resolution: "4k" } : null,
    }));
    const { input, query } = setup([libraryPage(items), libraryPage()]);
    const rows = await readOfficialMaterialLibrary({ ...input, source: "project" });
    expect(rows.map(resultVideoQuality)).toEqual([
      { draft: null, resolution: "4k" }, { draft: null, resolution: "1080p" }, { draft: null, resolution: "720p" },
      { draft: null, resolution: "480p" }, { draft: true, resolution: null }, { draft: false, resolution: "4k" },
    ]);
    expect(countResultQualities(rows)).toMatchObject({ all: 6, "4k": 2, "1080p": 1, "720p": 1, "480p": 1, draft: 1, unknown: 0 });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.every(([body]: any) => !Object.hasOwn(body, "filter_avp_session_id"))).toBe(true);
    for (const row of rows) { expect(row.jobId).toBeNull(); expect(row.parameters).toBeUndefined(); expect(row.references).toBeUndefined(); }
  });
  it("prefers actual original dimensions to a requested resolution and never uses a cover's size", async () => {
    const { input } = setup([libraryPage([
      { ...libraryItem(42), source_info: { SourceInfo: { FileType: "video", Width: 1920, Height: 1080 } }, task_create_parmas: { resolution: "4k" } },
      { ...libraryItem(41), source_info: { PosterInfo: { Width: 3840, Height: 2160 } } },
      { ...libraryItem(40), source_info: { SourceInfo: { FileType: "video", Width: 3840, Height: 2160 } }, cdn_url: null },
    ]), libraryPage()]);
    expect((await readOfficialMaterialLibrary(input)).map(resultVideoQuality)).toEqual([
      { draft: null, resolution: "1080p" }, { draft: null, resolution: null }, { draft: null, resolution: null },
    ]);
  });
  it("keeps known quality only for the same original and clears stale sample flags on replacement", async () => {
    const first = setup([libraryPage([{ ...libraryItem(42), task_create_parmas: { is_draft: true, resolution: "4k" } }]), libraryPage()]);
    const [row] = await readOfficialMaterialLibrary(first.input);
    const next = setup([libraryPage([{ ...libraryItem(42), cdn_url: "https://media.example/upgraded.mp4", source_info: {
      SourceInfo: { FileType: "video", Width: 3840, Height: 2160 },
    } }]), libraryPage()]);
    const [final] = await readOfficialMaterialLibrary({ ...next.input, previous: [row] });
    expect(final.officialMaterial?.videoQuality).toEqual({ resolution: "4k" });
    expect(resultVideoQuality(final)).toEqual({ draft: null, resolution: "4k" });
    const again = setup([libraryPage([{ ...libraryItem(42), cdn_url: final.outputUrl }]), libraryPage()]);
    expect((await readOfficialMaterialLibrary({ ...again.input, previous: [final] }))[0].officialMaterial?.videoQuality).toEqual({ resolution: "4k" });
  });
  it("projects only explicit sample/resolution metadata without making remote history reusable", async () => {
    const first = setup([libraryPage([{ ...libraryItem(42), task_create_parmas: { is_draft: true, resolution: "4K", prompt: "snapshot", secret_extra: "never-copy" } }]), libraryPage()]);
    const [row] = await readOfficialMaterialLibrary(first.input);
    expect(row.officialMaterial?.videoQuality).toEqual({ draft: true, resolution: "4k" });
    expect(row.parameters).toBeUndefined(); expect(row.prompt).toBe("snapshot");
    const next = setup(); const [again] = await readOfficialMaterialLibrary({ ...next.input, previous: [row] });
    expect(again.officialMaterial?.videoQuality).toEqual(row.officialMaterial?.videoQuality);
    const final = setup([libraryPage([{ ...libraryItem(42), task_create_parmas: { is_draft: false, resolution: "1080p" } }]), libraryPage()]);
    expect((await readOfficialMaterialLibrary({ ...final.input, previous: [row] }))[0].officialMaterial?.videoQuality).toEqual({ draft: false, resolution: "1080p" });
  });
  it("does not label from filenames, preview dimensions, malformed flags or an auto resolution", async () => {
    const first = setup([libraryPage([{ ...libraryItem(42), task_create_parmas: { is_draft: true, resolution: "4k" } }]), libraryPage()]);
    const [row] = await readOfficialMaterialLibrary(first.input);
    const next = setup([libraryPage([{ ...libraryItem(42), material_name: "4K-draft.mov", task_create_parmas: { is_draft: "false", resolution: "auto" } }]), libraryPage()]);
    expect((await readOfficialMaterialLibrary({ ...next.input, previous: [row] }))[0].officialMaterial?.videoQuality).toBeUndefined();
  });
  it("reads the exact selected session and retains original URL/material identity without a fabricated task", async () => {
    const { input, query } = setup();
    const rows = await readOfficialMaterialLibrary(input);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ projectId: "local", platformTaskId: "material:remote-project:42", jobId: null,
      officialMaterial: { materialId: 42, remoteProjectId: "remote-project", sessionId: "remote-session" },
      outputUrl: libraryItem(42).cdn_url, platformMarked: true, marked: false });
    expect(query.mock.calls.map(([body]: any) => body)).toEqual(["ai_video", "ai_image"].map(material_type => ({
      project_id: "remote-project", material_type, filter_avp_session_id: "remote-session", page_index: 1,
      page_size: 25, sortBy: "material_id", sortOrder: "desc" })));
  });
  it("queries project image/video materials without silently filtering to a conversation", async () => {
    const { input, query } = setup([libraryPage([libraryItem(42, "video")]), libraryPage()]);
    const rows = await readOfficialMaterialLibrary({ ...input, source: "project" });
    expect(rows[0].officialMaterial).toEqual({ materialId: 42, remoteProjectId: "remote-project", timestampSource: "first-seen" });
    expect(query.mock.calls.map(([body]: any) => body.material_type)).toEqual(["video", "image"]);
    expect(query.mock.calls.every(([body]: any) => !("filter_avp_session_id" in body))).toBe(true);
  });
  it("uses descending material cursor, not shifting page offsets, for all pages", async () => {
    const first = Array.from({ length: 25 }, (_, i) => libraryItem(1000 - i));
    const { input, query } = setup([libraryPage(first, 26, true), libraryPage([libraryItem(975)], 26), libraryPage()]);
    const rows = await readOfficialMaterialLibrary(input);
    expect(rows).toHaveLength(26); expect((query.mock.calls as any)[1][0].after_material_id).toBe(976);
    expect((query.mock.calls as any)[1][0].page_index).toBe(1);
  });
  it("preserves the first-seen date and prompt when the server has neither", async () => {
    const { input } = setup(); const [old] = await readOfficialMaterialLibrary(input);
    const next = setup();
    const [row] = await readOfficialMaterialLibrary({ ...next.input, previous: [{ ...old, prompt: "old", createdAt: "2026-11-01T00:00:00Z" }] });
    expect(row.prompt).toBe("old"); expect(row.createdAt).toBe("2026-11-01T00:00:00Z");
    expect(row.officialMaterial?.timestampSource).toBe("first-seen");
  });
  it("distinguishes official time from first-seen time and retains it through a later omitted server date", async () => {
    const first = setup([libraryPage([{ ...libraryItem(42), show_updated_time: "2026-12-01T10:00:00+08:00" }]), libraryPage()]);
    const [row] = await readOfficialMaterialLibrary(first.input);
    expect(row.createdAt).toBe("2026-12-01T02:00:00.000Z"); expect(row.officialMaterial?.timestampSource).toBe("server");
    const next = setup(); const [again] = await readOfficialMaterialLibrary({ ...next.input, previous: [row] });
    expect(again.createdAt).toBe(row.createdAt); expect(again.officialMaterial?.timestampSource).toBe("server");
  });
  it("does not infer originals from covers or unknown favorite flags", async () => {
    const raw: any = { ...libraryItem(42), cdn_url: null }; delete raw.tag_list;
    const { input } = setup([libraryPage([raw]), libraryPage()]);
    const [row] = await readOfficialMaterialLibrary(input);
    expect(row.outputUrl).toBeNull(); expect(row.previewUrl).toBe(raw.post_cdn_url); expect(row.platformMarked).toBeUndefined();
  });
  it.each([null, []])("treats explicit empty tags as unfavorited without touching the local mark: %j", async tag_list => {
    const { input } = setup([libraryPage([{ ...libraryItem(42), tag_list }]), libraryPage()]);
    expect((await readOfficialMaterialLibrary(input))[0]).toMatchObject({ platformMarked: false, marked: false });
  });
  it.each([
    { material_id: "42" }, { material_id: 0 }, { material_id: 1.5 }, { material_type: "audio" },
    { cdn_url: "file:///private/clip.mov" }, { cdn_url: "https://user:password@media.example/a.mov" },
    { tag_list: "liked" }, { tag_list: [1] }, { task_create_parmas: [] },
    { show_updated_time: "not-a-date" },
  ])("rejects malformed material records: %j", async patch => {
    const { input } = setup([libraryPage([{ ...libraryItem(42), ...patch }])]);
    await expect(readOfficialMaterialLibrary(input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
  });
  // A shared/reused original keeps the project or conversation that created it.
  // The query is already scoped, so a foreign origin must not abort the sync and
  // its snapshot must never be adopted as this project's prompt.
  it.each([
    { project_id: "different" },
    { task_create_parmas: { project_id: "different", prompt: "foreign-prompt" } },
    { task_create_parmas: { avp_session_id: "different", prompt: "foreign-prompt" } },
  ])("keeps a reused material whose recorded origin differs from the query scope: %j", async patch => {
    const { input } = setup([libraryPage([{ ...libraryItem(42), ...patch }]), libraryPage()]);
    const [row] = await readOfficialMaterialLibrary(input);
    expect(row.prompt).toBe("");
    expect(row.officialMaterial).toMatchObject({ materialId: 42, remoteProjectId: "remote-project" });
  });
  it("accepts an echoed workspace project that differs from the requested one", async () => {
    const page = { ...libraryPage([libraryItem(42)]), data: { ...libraryPage([libraryItem(42)]).data, project_id: "workspace-project" } };
    const { input } = setup([page, libraryPage()]);
    expect((await readOfficialMaterialLibrary(input))[0].officialMaterial).toMatchObject({ remoteProjectId: "remote-project" });
  });
  it("treats the reported page count as advisory when the server rounds it with another page size", async () => {
    const page = libraryPage([libraryItem(42)], 1, false, 25);
    (page.data.page_info as any).total_page = 2; // ceil(1 / 25) is 1; the count is advisory
    const { input } = setup([page, libraryPage()]);
    expect(await readOfficialMaterialLibrary(input)).toHaveLength(1);
  });
  it.each([
    { code: 3 }, { data: { items: [] } },
    { data: { ...libraryPage().data, avp_session_id: "different" } },
    { data: { ...libraryPage().data, page_info: { total_count: 10, total_page: 1, count: 0, page_index: 1 } } },
    { data: { ...libraryPage().data, has_more_after: true } },
  ])("rejects incomplete/error/wrong-scope pages before returning any snapshot: %j", async patch => {
    const { input } = setup([{ ...libraryPage(), ...patch } as any]);
    await expect(readOfficialMaterialLibrary(input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
  });
  it("rejects repeated/out-of-order cursors rather than truncate or loop", async () => {
    const first = Array.from({ length: 25 }, (_, i) => libraryItem(1000 - i));
    for (const second of [libraryPage([libraryItem(976)], 26), libraryPage([libraryItem(977)], 27)]) {
      const { input } = setup([libraryPage(first, 26, true), second]);
      await expect(readOfficialMaterialLibrary(input)).rejects.toThrow();
    }
  });
  it.each([27, 25])("finishes a descending cursor walk when concurrent inserts/deletions change total to %s", async total => {
    const first = Array.from({ length: 25 }, (_, i) => libraryItem(1000 - i));
    const { input, query } = setup([libraryPage(first, 26, true), libraryPage(total === 27 ? [libraryItem(975)] : [], total), libraryPage()]);
    const rows = await readOfficialMaterialLibrary(input);
    expect(rows).toHaveLength(total === 27 ? 26 : 25);
    expect(query).toHaveBeenCalledTimes(3);
  });
  it("does not accept a truncated tail merely because the total changed", async () => {
    const first = Array.from({ length: 25 }, (_, i) => libraryItem(1000 - i));
    const { input } = setup([libraryPage(first, 100, true), libraryPage([libraryItem(975)], 101)]);
    await expect(readOfficialMaterialLibrary(input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
  });
  it("selects a small page under complete request restrictions instead of deleting schema fields", async () => {
    const { input, query } = setup(); input.document.request_schema.properties.page_size = { type: "integer", minimum: 10, maximum: 100 } as any;
    expect(await readOfficialMaterialLibrary(input)).toHaveLength(1);
    expect(query.mock.calls.every(([body]: any) => body.page_size === 25)).toBe(true);
  });
  it("rejects a request restriction that cannot be satisfied by changing page size", async () => {
    const { input, query } = setup(); input.document.request_schema.properties.sortOrder = { const: "asc" } as any;
    await expect(readOfficialMaterialLibrary(input)).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_CONTRACT_CHANGED" });
    expect(query).not.toHaveBeenCalled();
  });
  it("shrinks only an oversized read at the same cursor, then keeps the successful size for later pages", async () => {
    const { input } = setup(); const calls: any[] = [];
    const first = Array.from({ length: 25 }, (_, i) => libraryItem(1000 - i));
    const next = Array.from({ length: 12 }, (_, i) => libraryItem(975 - i));
    const query = vi.fn(async body => {
      calls.push(body);
      if (body.material_type === "ai_image") return libraryPage([], 0, false, body.page_size);
      if (!body.after_material_id) return libraryPage(first, 38, true, body.page_size);
      if (body.after_material_id === 976 && body.page_size === 25) throw new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "too large");
      if (body.after_material_id === 976) return libraryPage(next, 38, true, body.page_size);
      return libraryPage([libraryItem(963)], 38, false, body.page_size);
    });
    const rows = await readOfficialMaterialLibrary({ ...input, query });
    expect(rows).toHaveLength(38);
    expect(calls.map(body => [body.material_type, body.after_material_id, body.page_size])).toEqual([
      ["ai_video", undefined, 25], ["ai_video", 976, 25], ["ai_video", 976, 12], ["ai_video", 964, 12], ["ai_image", undefined, 25],
    ]);
    expect(calls.every(body => body.project_id === "remote-project" && body.filter_avp_session_id === "remote-session" && body.page_index === 1)).toBe(true);
  });
  it("uses the original composed schema to find the minimum permitted smaller page and stops rather than looping", async () => {
    const { input } = setup();
    input.document.request_schema.properties.page_size = { type: "integer", minimum: 10, maximum: 100 } as any;
    const query = vi.fn(async () => { throw new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "too large"); });
    await expect(readOfficialMaterialLibrary({ ...input, query })).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_PAGE_TOO_LARGE" });
    expect(query.mock.calls.map(([body]: any) => body.page_size)).toEqual([25, 12, 10]);
  });
  it.each(["OFFICIAL_MCP_INVALID_RESPONSE", "OFFICIAL_AUTH_REQUIRED", "OFFICIAL_MCP_TRANSPORT_INTERRUPTED"])("does not shrink/replay a different failure: %s", async code => {
    const { input } = setup(); const query = vi.fn(async () => { throw new AppError(code, "not a size failure"); });
    await expect(readOfficialMaterialLibrary({ ...input, query })).rejects.toMatchObject({ code });
    expect(query).toHaveBeenCalledOnce();
  });
  it("does not start a smaller page if the target changes after an oversized response", async () => {
    const { input } = setup(); let changed = false;
    const query = vi.fn(async () => { changed = true; throw new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "too large"); });
    input.assertCurrent.mockImplementation(() => { if (changed) throw Error("target changed"); });
    await expect(readOfficialMaterialLibrary({ ...input, query })).rejects.toThrow("target changed"); expect(query).toHaveBeenCalledOnce();
  });
  it("rechecks target after each awaited read", async () => {
    const { input } = setup(); input.assertCurrent.mockImplementationOnce(() => undefined).mockImplementation(() => { throw Error("changed"); });
    await expect(readOfficialMaterialLibrary(input)).rejects.toThrow("changed");
  });
});
