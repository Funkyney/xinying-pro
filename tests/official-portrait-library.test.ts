import { describe, expect, it, vi } from "vitest";
import { parseOfficialPortraitWindow, platformPortraitRows, readOfficialPortraits, readOfficialPublicPortraitPage } from "../src/main/official-mcp/portrait-library";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";

describe("official virtual portrait library", () => {
  it("uses exact official IDs and source assets, never preview-derived identities or approvals", () => {
    const rows = parseOfficialPortraitWindow(portraitDocument(), portraitWindow([
      portraitRecord(), portraitRecord("video", { asset_type: "Video", material_type: "video", source_asset_id: "real-video-asset" }),
      portraitRecord("public", { owner_type: "public" }), portraitRecord("reviewing", { liveness_status: "reviewing" }),
      portraitRecord("rejected", { liveness_status: "rejected" }), portraitRecord("disabled", { __disableInfo: { disabled: true } }),
    ]), "remote");
    const mapped = platformPortraitRows(rows.records, "workspace", "checked");
    expect(mapped.map(item => item.officialPortraitId)).toEqual(["portrait-one", "portrait-video", "portrait-public"]);
    expect(mapped[1]).toMatchObject({ mediaKind: "video", platformAssetId: "real-video-asset", workspaceId: "workspace", lastSeenAt: "checked" });
    expect(mapped[2].canDelete).toBe(false); expect(mapped[0].id).not.toBe("one.png");
    expect(platformPortraitRows(rows.records, "another")[0].id).not.toBe(mapped[0].id);
  });
  it.each(["owner", "kind", "source", "status", "asset", "id", "duplicate", "unsafe-url", "count", "total-pages", "flag", "wrong-project"])("rejects malformed consumed state: %s", failure => {
    const response = portraitWindow() as any, item = response.data.portraits[0];
    if (failure === "owner") item.owner_type = "foreign";
    if (failure === "kind") item.material_type = "video";
    if (failure === "source") item.source = "liveness";
    if (failure === "status") item.liveness_status = "SUCCESS";
    if (failure === "asset") item.source_asset_id = {};
    if (failure === "id") item.portrait_id = "filename.png";
    if (failure === "duplicate") { response.data.portraits.push(item); response.data.page_info.count = 2; }
    if (failure === "unsafe-url") item.thumbnail_url = "https://user:password@media.bluemediacdn.com/a.png";
    if (failure === "count") response.data.page_info.count++;
    if (failure === "total-pages") response.data.page_info.total_page++;
    if (failure === "flag") response.data.has_more_after = "false";
    if (failure === "wrong-project") response.data.project_id = "another";
    expect(() => parseOfficialPortraitWindow(portraitDocument(), response, "remote")).toThrow("官方人像");
  });
  it("reads every cursor page without inventing undeclared numeric paging fields", async () => {
    const first = portraitRecord("one"), second = portraitRecord("two"), third = portraitRecord("three");
    const query = vi.fn(async (body: any) => body.after_portrait_id ? portraitWindow([third], { total: 3, size: 2, before: true }) : portraitWindow([first, second], { total: 3, size: 2, after: true }));
    const rows = await readOfficialPortraits({ projectId: "remote", document: portraitDocument(), query, assertCurrent: () => {} });
    expect(rows.map(row => row.id)).toEqual([first.portrait_id, second.portrait_id, third.portrait_id]);
    expect(query.mock.calls.map(([body]) => body)).toEqual([{ project_id: "remote", source: ["virtual"] }, { project_id: "remote", source: ["virtual"], after_portrait_id: second.portrait_id }]);
  });
  it.each(["duplicate", "changed-total", "missing-tail", "empty-continuation", "wrong-first-window"])("never treats an incomplete catalog as authoritative: %s", async failure => {
    const query = vi.fn(async (body: any) => body.after_portrait_id
      ? portraitWindow(failure === "empty-continuation" || failure === "missing-tail" ? [] : [portraitRecord(failure === "duplicate" ? "one" : "two")], { total: failure === "changed-total" ? 4 : 2, size: 1, before: true, after: failure === "empty-continuation" })
      : portraitWindow([portraitRecord()], { total: 2, size: 1, after: true, before: failure === "wrong-first-window" }));
    await expect(readOfficialPortraits({ projectId: "remote", document: portraitDocument(), query, assertCurrent: () => {} })).rejects.toThrow();
  });
  it("uses documented around-ID windows for exact presence/absence, not a name or thumbnail match", async () => {
    const query = vi.fn(async () => portraitWindow([portraitRecord("same-name", { display_name: "same" })], { total: 50, before: true, after: true }));
    const rows = await readOfficialPortraits({ projectId: "remote", document: portraitDocument(), query, assertCurrent: () => {}, aroundId: "portrait-exact" });
    expect(rows.find(row => row.id === "portrait-exact")).toBeUndefined();
    expect(query).toHaveBeenCalledExactlyOnceWith({ project_id: "remote", source: ["virtual"], around_portrait_id: "portrait-exact" });
  });
  it("filters owned sync server-side on every cursor page", async () => {
    const query = vi.fn(async (body: any) => portraitWindow([portraitRecord(body.after_portrait_id ? "two" : "one")], { total: 2, size: 1, before: Boolean(body.after_portrait_id), after: !body.after_portrait_id }));
    await readOfficialPortraits({ projectId: "remote", document: portraitDocument(), ownerTypes: ["team", "user"], query, assertCurrent: () => {} });
    expect(query.mock.calls.map(([body]) => body.owner_type)).toEqual([["team", "user"], ["team", "user"]]);
  });
  it("does not silently accept a public row in an owned response", async () => {
    await expect(readOfficialPortraits({ projectId: "remote", document: portraitDocument(), ownerTypes: ["team", "user"],
      query: async () => portraitWindow([portraitRecord("public", { owner_type: "public" })]), assertCurrent: () => {} })).rejects.toThrow();
  });
  it("requires a declared owner filter even with a permissive request schema", async () => {
    const document = portraitDocument(), query = vi.fn(); delete (document.request_schema.properties as any).owner_type;
    document.request_schema.additionalProperties = true;
    await expect(readOfficialPortraits({ projectId: "remote", document, ownerTypes: ["team", "user"], query, assertCurrent: () => {} })).rejects.toMatchObject({ code: "OFFICIAL_PORTRAITS_CONTRACT" });
    expect(query).not.toHaveBeenCalled();
  });
  it("reads only one public window and forwards documented cursor and keyword filters", async () => {
    const query = vi.fn(async () => portraitWindow([portraitRecord("two", { owner_type: "public" })], { total: 12084, size: 20, before: true, after: true }));
    expect(await readOfficialPublicPortraitPage({ projectId: "remote", document: portraitDocument(), query, assertCurrent: () => {},
      afterPortraitId: "portrait-one", keyword: "  成人  " })).toMatchObject({ total: 12084, moreAfter: true });
    expect(query).toHaveBeenCalledExactlyOnceWith({ project_id: "remote", source: ["virtual"], owner_type: ["public"], after_portrait_id: "portrait-one", keyword: "成人" });
  });
  it.each(["owner", "repeated-cursor", "empty-more", "wrong-first", "keyword", "cursor", "contract", "contract-keyword", "contract-cursor"])("rejects invalid public paging without unfiltered fallback: %s", async failure => {
    const document = portraitDocument();
    if (failure === "contract") delete (document.request_schema.properties as any).owner_type;
    if (failure === "contract-keyword") { delete (document.request_schema.properties as any).keyword; document.request_schema.additionalProperties = true; }
    if (failure === "contract-cursor") { delete (document.request_schema.properties as any).after_portrait_id; document.request_schema.additionalProperties = true; }
    const query = vi.fn(async () => portraitWindow(failure === "empty-more" ? [] : [portraitRecord(failure === "repeated-cursor" ? "one" : "two", { owner_type: failure === "owner" ? "team" : "public" })],
      { total: 100, after: true, before: failure === "wrong-first" }));
    await expect(readOfficialPublicPortraitPage({ projectId: "remote", document, query, assertCurrent: () => {},
      ...(["repeated-cursor", "contract-cursor"].includes(failure) ? { afterPortraitId: "portrait-one" } : failure === "cursor" ? { afterPortraitId: "filename.png" } : {}),
      ...(failure === "keyword" ? { keyword: "x".repeat(513) } : failure === "contract-keyword" ? { keyword: "adult" } : {}) })).rejects.toThrow();
    expect(query.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
