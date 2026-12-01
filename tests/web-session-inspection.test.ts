import { describe, expect, it, vi } from "vitest";
import { inspectWebSessionMetadata, webSessionInspectionMessage, webSessionMetadata } from "../src/main/web-session-inspection";
vi.mock("electron", () => ({ BrowserWindow: class {}, WebContentsView: class {}, app: {}, session: {}, shell: {} }));
import { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";

const expected = { projectId: "approved-project", sessionId: "approved-session" };
const actual = "https://blueaivideo.com/agentlab?projectId=approved-project&tab=generation";
const envelope = (data: unknown) => ({ code: 0, data });
describe("bounded manual session metadata inspection", () => {
  it("requests only the original exact IDs using the two declared GET paths", async () => {
    const get = vi.fn(async () => envelope({ avp_session_id: expected.sessionId, project_id: expected.projectId, session_biz_type: "skill_studio", read_only: false }));
    const result = await inspectWebSessionMetadata(expected, () => actual, get);
    expect(get.mock.calls.map(args => args[0])).toEqual([
      "/api/avp_agent/session/detail?avp_session_id=approved-session",
      "/api/agentproxy/api/avp_agent/session/config?avp_session_id=approved-session&project_id=approved-project",
    ]);
    expect(result?.detail).toEqual({ status: "returned", code: 0, session: "matches", project: "matches", kind: "skill_studio", readOnly: false });
  });
  it.each([
    "https://blueaivideo.com/agentlab?projectId=other", "https://evil.test/agentlab?projectId=approved-project",
    `${actual}&projectId=other`, `${actual}&sessionId=a&sessionId=b`, "http://blueaivideo.com/agentlab?projectId=approved-project",
  ])("does not touch an invalid or different project page: %s", async url => {
    const get = vi.fn(); expect(await inspectWebSessionMetadata(expected, () => url, get)).toBeNull(); expect(get).not.toHaveBeenCalled();
  });
  it("does not query an uninitialized session", async () => {
    const get = vi.fn(); expect(await inspectWebSessionMetadata({ ...expected, sessionId: "" }, () => actual, get)).toBeNull(); expect(get).not.toHaveBeenCalled();
  });
  it.each([" ", " padded", "x".repeat(1025)])("does not query malformed saved identities: %s", async sessionId => {
    const get = vi.fn(); expect(await inspectWebSessionMetadata({ ...expected, sessionId }, () => actual, get)).toBeNull(); expect(get).not.toHaveBeenCalled();
  });
  it("drops a late response after navigation and does not send the second request", async () => {
    let url = actual;
    const get = vi.fn(async () => { url += "&sessionId=changed"; return envelope({ avp_session_id: expected.sessionId }); });
    expect(await inspectWebSessionMetadata(expected, () => url, get)).toBeNull(); expect(get).toHaveBeenCalledOnce();
  });
  it("does not adopt, follow or look up a different returned identity", async () => {
    const get = vi.fn(async () => envelope({ avp_session_id: "other", project_id: expected.projectId }));
    const result = await inspectWebSessionMetadata(expected, () => actual, get);
    expect(get).toHaveBeenCalledOnce(); expect(result?.detail.session).toBe("differs"); expect(result?.config.status).toBe("unavailable");
  });
  it("keeps failures bounded and never copies raw server errors, arbitrary types or private fields", async () => {
    const get = vi.fn().mockResolvedValueOnce({ code: 403, message: "PRIVATE token secret", data: { history: "PRIVATE" } })
      .mockResolvedValueOnce(envelope({ session_biz_type: "PRIVATE", context_ref: "PRIVATE", session_title: "PRIVATE" }));
    const result = (await inspectWebSessionMetadata(expected, () => actual, get))!;
    expect(JSON.stringify(result)).not.toContain("PRIVATE"); expect(webSessionInspectionMessage(result)).not.toContain("PRIVATE");
    expect(result.detail).toEqual({ status: "rejected", code: 403, session: "absent", project: "absent" });
    expect(result.config).toEqual({ status: "returned", code: 0, session: "absent", project: "absent", kind: "other" });
    expect(webSessionInspectionMessage(result)).toContain("不等于会话已删除");
  });
  it("does not turn transport failures or empty responses into proof of missing sessions", async () => {
    const get = vi.fn().mockRejectedValueOnce(Error("PRIVATE")).mockResolvedValueOnce({ code: 0, data: null });
    const result = (await inspectWebSessionMetadata(expected, () => actual, get))!;
    expect(result.detail.status).toBe("unavailable"); expect(result.config.status).toBe("invalid"); expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });
  it("rejects conflicting aliases, arrays, missing status and malformed status without guessing", () => {
    expect(webSessionMetadata(envelope({ avp_session_id: expected.sessionId, session_id: "different" }), expected).session).toBe("differs");
    for (const payload of [[], null, {}, { code: "0", data: {} }, { code: Infinity, data: {} }, envelope([])]) {
      expect(webSessionMetadata(payload, expected).status).toBe("invalid");
    }
  });
  it("the real manual adapter still refuses before any composer, upload or submit operation", async () => {
    const page = { url: () => actual, locator: vi.fn(), goto: vi.fn(), evaluate: vi.fn(async () => ({ url: actual, denied: false })) };
    const authenticatedGet = vi.fn(async () => envelope({ avp_session_id: expected.sessionId }));
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page: vi.fn(async () => page), authenticatedGet });
    const target = { platformUrl: `${actual}&sessionId=approved-session` };
    await expect(adapter.inspectWebComposer(target)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(authenticatedGet).toHaveBeenCalledTimes(2); expect(page.locator).not.toHaveBeenCalled(); expect(page.goto).not.toHaveBeenCalled();
  });
  it("does not issue metadata GETs or look for controls after an explicit denial on the selected session", async () => {
    const url = `${actual}&sessionId=approved-session`;
    const page = { url: () => url, locator: vi.fn(), goto: vi.fn(), evaluate: vi.fn(async () => ({ url, denied: true })) };
    const authenticatedGet = vi.fn();
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page: vi.fn(async () => page), authenticatedGet });
    await expect(adapter.inspectWebComposer({ platformUrl: url })).rejects.toMatchObject({ code: "GENERATION_SESSION_ACCESS_DENIED" });
    expect(authenticatedGet).not.toHaveBeenCalled(); expect(page.locator).not.toHaveBeenCalled(); expect(page.goto).not.toHaveBeenCalled();
  });
  it("the adapter rejects ambiguous saved targets before touching a browser", async () => {
    const page = vi.fn(); const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page });
    await expect(adapter.inspectWebComposer({ platformUrl: `${actual}&sessionId=first&sessionId=second` })).rejects.toThrow();
    expect(page).not.toHaveBeenCalled();
  });
});
