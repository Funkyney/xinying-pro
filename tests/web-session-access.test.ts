// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright-core";
import { createWebSessionAccessGuard, webSessionAccessSnapshot } from "../src/main/web-session-access";
import { withSelectedConversationComposer, selectedComposerPresentation } from "../src/main/web-composer-presentation";

const url = "https://blueaivideo.com/agentlab?tab=generation&projectId=project&sessionId=approved";
const job = { parameters: { platformUrl: url } };
let currentUrl: string;
const toast = (parent = document.body) => parent.insertAdjacentHTML("beforeend", '<div class="el-message el-message--error" role="alert"><p class="el-message__content">暂无权限查看其他成员创建的对话</p></div>');
function pageFixture() {
  return { url: () => currentUrl, evaluate: vi.fn(async (callback: Function) => callback()), waitForTimeout: vi.fn(async () => undefined) } as unknown as Page;
}
beforeEach(() => {
  document.body.replaceChildren(); currentUrl = url;
  vi.stubGlobal("location", { get href() { return currentUrl; } });
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("official session access refusal", () => {
  it("reads only the exact visible official error, without altering the document", async () => {
    toast(); const before = document.documentElement.outerHTML;
    expect(webSessionAccessSnapshot()).toEqual({ url, denied: true });
    await expect(createWebSessionAccessGuard(job, pageFixture())()).rejects.toMatchObject({ code: "GENERATION_SESSION_ACCESS_DENIED" });
    expect(document.documentElement.outerHTML).toBe(before);
  });
  it("recognizes a just-cleared route only after observing the approved session", async () => {
    const check = createWebSessionAccessGuard(job, pageFixture()); await check();
    currentUrl = "https://blueaivideo.com/agentlab?tab=generation&projectId=project"; toast();
    await expect(check()).rejects.toMatchObject({ code: "GENERATION_SESSION_ACCESS_DENIED" });
  });
  it("does not infer denial from a missing session or an old toast without the exact original route", async () => {
    currentUrl = "https://blueaivideo.com/agentlab?tab=generation&projectId=project"; toast();
    await expect(createWebSessionAccessGuard(job, pageFixture())()).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
  });
  it.each(["ContentChatListItem", "ContentChatInput", "mention-editor"])("does not treat content in %s as a platform rejection", async className => {
    const content = document.createElement("div"); content.className = className; document.body.append(content); toast(content);
    expect(webSessionAccessSnapshot().denied).toBe(false);
    await expect(createWebSessionAccessGuard(job, pageFixture())()).resolves.toBeUndefined();
  });
  it.each(["display:none", "visibility:hidden", "opacity:0"])("ignores hidden official toasts: %s", async style => {
    const parent = document.createElement("div"); parent.setAttribute("style", style); document.body.append(parent); toast(parent);
    await expect(createWebSessionAccessGuard(job, pageFixture())()).resolves.toBeUndefined();
  });
  it("ignores arbitrary alert text and similar, but nonexact, messages", async () => {
    document.body.innerHTML = '<p role="alert">暂无权限查看其他成员创建的对话</p><div class="el-message el-message--error">历史提示：暂无权限查看其他成员创建的对话</div>';
    await expect(createWebSessionAccessGuard(job, pageFixture())()).resolves.toBeUndefined();
  });
  it.each(["projectId=other", "sessionId=other"])("never attributes an error from another scope: %s", async change => {
    const check = createWebSessionAccessGuard(job, pageFixture()); await check();
    const foreign = new URL(currentUrl), [key, value] = change.split("="); foreign.searchParams.set(key, value); currentUrl = foreign.toString(); toast();
    await expect(check()).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
  });
  it("discards an async observation from a document no longer current", async () => {
    const page = pageFixture(); toast();
    const check = createWebSessionAccessGuard(job, page);
    vi.mocked(page.evaluate).mockImplementationOnce(async () => { const prior = webSessionAccessSnapshot(); currentUrl = url.replace("sessionId=approved", "sessionId=other"); return prior; });
    await expect(check()).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
  });
  it("keeps intentional new sessions separate and does not scan their content", async () => {
    const page = pageFixture(); toast();
    await expect(createWebSessionAccessGuard({ parameters: { platformUrl: "https://blueaivideo.com/agentlab?projectId=project" } }, page)()).resolves.toBeUndefined();
    expect(page.evaluate).not.toHaveBeenCalled();
  });
  it.each([`${url}&sessionId=foreign`, `${url}&projectId=foreign`, url.replace(".com/", ".com:444/"), url.replace("blueaivideo.com", "blueaivideo.com.evil.test")])("does not diagnose permission on an ambiguous or foreign route: %s", async value => {
    currentUrl = value; toast();
    await expect(createWebSessionAccessGuard(job, pageFixture())()).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
  });
  it("stops late editor hydration before the action and before presentation changes", async () => {
    const page = pageFixture(), check = createWebSessionAccessGuard(job, page), action = vi.fn();
    vi.mocked(page.evaluate).mockImplementation(async (callback: Function) => callback === selectedComposerPresentation ? { status: "waiting" } : callback());
    vi.mocked(page.waitForTimeout).mockImplementationOnce(async () => { toast(); currentUrl = "https://blueaivideo.com/agentlab?projectId=project&tab=generation"; });
    await expect(withSelectedConversationComposer(job, page, action, check)).rejects.toMatchObject({ code: "GENERATION_SESSION_ACCESS_DENIED" });
    expect(action).not.toHaveBeenCalled(); expect(document.querySelector("style")).toBeNull();
  });
});
