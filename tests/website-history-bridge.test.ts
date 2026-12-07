import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { websiteHistoryRequestScript, type WebsiteHistoryQuery } from "../src/main/website-history-bridge";

function run(query: WebsiteHistoryQuery, data: unknown = {}, href = "https://blueaivideo.com/home") {
  const client = vi.fn().mockResolvedValue(data), location = new URL(href);
  const sandbox = { location, window: { __: { a: client } }, setTimeout };
  return { client, sandbox, result: () => vm.runInNewContext(websiteHistoryRequestScript(query), sandbox) as Promise<any> };
}
describe("website history uses only the deployed site's own read client", () => {
  it.each([
    [{ kind: "project", projectId: "p" }, "/project/getProjectTypeAndTeamInfo", { project_id: "p" }],
    [{ kind: "overview", projectId: "p", teamId: "t" }, "/skill/sidebarOverview", { project_id: "p", team_id: "t", spaces_only: true }],
    [{ kind: "group", projectId: "p", groupKey: "space:outside", offset: 20 }, "/skill/workbenchGroupSessions", { project_id: "p", group_key: "space:outside", offset: 20 }],
    [{ kind: "sessions", projectId: "p", page: 2 }, "/session/list", { project_id: "p", page: 2, session_biz_type: "stooory" }],
    [{ kind: "history", projectId: "p", sessionId: "s", beforeEventId: "123" }, "contentChat/getGenerationTask", { project_id: "p", avp_session_id: "s", event_id: 123 }],
    [{ kind: "history", projectId: "p", sessionId: "s", eventId: "123" }, "contentChat/getGenerationTask", { project_id: "p", avp_session_id: "s", check_event_ids: "123" }],
  ])("dispatches fixed read key and exact parameters: %j", async (query, key, params) => {
    const h = run(query as WebsiteHistoryQuery, query.kind === "project" ? { project_id: "p", team_group_info: { team_detail: { team_id: "t" } } } : { items: [] });
    await expect(h.result()).resolves.toEqual({ ok: true, data: query.kind === "project" ? { projectId: "p", teamId: "t" } : { items: [] } });
    expect(h.client).toHaveBeenCalledExactlyOnceWith(key, expect.objectContaining(params), {
      needLoading: false, needGlobalCodeTip: false, axiosReqConfig: { timeout: 15000 },
    });
    expect(websiteHistoryRequestScript(query as WebsiteHistoryQuery)).not.toMatch(/localStorage|sessionStorage|document\.cookie|Authorization|access_token|fetch\(/);
  });
  it("projects account to the nonsecret exact UID only", async () => {
    const h = run({ kind: "account" }, { user_info: { user_uid: 42, private: "do-not-return" }, token: "do-not-return" });
    expect(await h.result()).toEqual({ ok: true, data: { uid: "42" } });
  });
  it("projects only exact project/team identity, including explicit personal-space null", async () => {
    const h = run({ kind: "project", projectId: "p" }, { project_id: "p", team_group_info: { team_detail: null, group_detail: { private: "never-return" } }, private: "never-return" });
    expect(await h.result()).toEqual({ ok: true, data: { projectId: "p", teamId: "" } });
  });
  it.each([
    { project_id: "other", team_group_info: { team_detail: { team_id: "t" } } },
    { project_id: "p", team_group_info: {} },
    { project_id: "p", has_permission: false, team_group_info: { team_detail: null } },
    { project_id: "p", team_group_info: { team_detail: { team_id: "t&foreign=x" } } },
  ])("rejects ambiguous or foreign project identity: %j", async data => {
    expect(await run({ kind: "project", projectId: "p" }, data).result()).toEqual({ ok: false, code: "WEBSITE_HISTORY_READ_FAILED" });
  });
  it.each(["https://example.com/home", "http://blueaivideo.com/home", "https://blueaivideo.com.evil.test/home", "https://blueaivideo.com/login"])("does not request outside logged-in official origin: %s", async href => {
    const h = run({ kind: "account" }, {}, href);
    expect(await h.result()).toMatchObject({ ok: false, code: "WEBSITE_HISTORY_LOGIN_REQUIRED" }); expect(h.client).not.toHaveBeenCalled();
  });
  it("sanitizes raw request failures, including their headers", async () => {
    const h = run({ kind: "account" }); h.client.mockRejectedValue({ config: { headers: { secret: "never-return" } }, message: "never-return" });
    expect(await h.result()).toEqual({ ok: false, code: "WEBSITE_HISTORY_READ_FAILED" });
  });
  it("rejects responses after an authentication redirect", async () => {
    const h = run({ kind: "account" }); h.client.mockImplementation(async () => { h.sandbox.location = new URL("https://blueaivideo.com/login"); return { user_uid: 42 }; });
    expect(await h.result()).toMatchObject({ ok: false, code: "WEBSITE_HISTORY_LOGIN_REQUIRED" });
  });
  it.each([
    { kind: "delete", projectId: "p" }, { kind: "sessions", projectId: "p&other=x", page: 1 },
    { kind: "group", projectId: "p", groupKey: "x", offset: -1 },
    { kind: "history", projectId: "p", sessionId: "s", beforeEventId: "1", eventId: "2" },
    { kind: "history", projectId: "p", sessionId: "s", eventId: "9007199254740992" },
  ])("rejects invalid dispatch input without executing a page: %j", query => {
    expect(() => websiteHistoryRequestScript(query as any)).toThrow();
  });
});
