import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ BrowserWindow: class {}, WebContentsView: class {}, app: {}, session: {}, shell: {} }));
import { webGenerationUrl } from "../src/main/web-generation-url";
import { PlatformViewManager } from "../src/main/platform-view";
import { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";

const legacy = "https://blueaivideo.com/avpAgent?projectId=approved-project&sessionId=approved-session";
describe("one exact content-generation entry", () => {
  it("normalizes old links without changing project/session or requiring a saved-data migration", () => {
    const url = webGenerationUrl(legacy);
    expect(url.pathname).toBe("/agentlab");
    expect(Object.fromEntries(url.searchParams)).toEqual({ projectId: "approved-project", sessionId: "approved-session", tab: "generation" });
    expect(legacy).toContain("/avpAgent?");
    expect(webGenerationUrl(url.toString()).toString()).toBe(url.toString());
  });
  it("retains restrictions so navigation cannot make a read-only/evaluation session editable", () => {
    const url = webGenerationUrl(`${legacy}&view=designer&tab=creation&subagentReadonly=1&hideLeftPanel=1&evalTestRunId=7`);
    expect(url.searchParams.has("view")).toBe(false);
    for (const [key, value] of Object.entries({ subagentReadonly: "1", hideLeftPanel: "1", evalTestRunId: "7" })) expect(url.searchParams.get(key)).toBe(value);
  });
  it.each([
    "http://blueaivideo.com/avpAgent?projectId=p", "https://blueaivideo.com.evil.test/avpAgent?projectId=p",
    "https://user:secret@blueaivideo.com/avpAgent?projectId=p", "https://blueaivideo.com:444/avpAgent?projectId=p",
    "https://blueaivideo.com/home?projectId=p", "https://blueaivideo.com/avpAgent",
    `${legacy}&projectId=other`, `${legacy}&sessionId=other`, `${legacy}&sessionId=`,
    "https://blueaivideo.com/agentlab?projectId=%20p", "https://blueaivideo.com/agentlab?projectId=p&sessionId=",
  ])("rejects ambiguous or invalid links before navigation: %s", value => {
    expect(() => webGenerationUrl(value)).toThrow();
  });
  it("preserves an intentional new conversation without inventing an ID", () => {
    expect(webGenerationUrl("https://blueaivideo.com/avpAgent?projectId=p").searchParams.has("sessionId")).toBe(false);
  });
  it("visible navigation and the real submission adapter choose the same URL without business writes", async () => {
    let currentUrl = "https://blueaivideo.com/home?projectId=approved-project";
    const loadURL = vi.fn(async () => undefined), goto = vi.fn(async (value: string) => { currentUrl = value; });
    const visible = Object.assign(Object.create(PlatformViewManager.prototype), { optionalView: { webContents: { loadURL } }, cancelLogin: vi.fn(), show: vi.fn() });
    await visible.openUrl(legacy);
    const page = { url: () => currentUrl, goto, evaluate: vi.fn(async () => ({ url: currentUrl, denied: false })) };
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), {
      page: vi.fn(async () => page), checkpoint: vi.fn(async () => null), waitForVisible: vi.fn(async () => ({})), selectors: { generation: { composer: [] } },
    });
    await adapter.ensureGenerationPage({ parameters: { platformUrl: legacy } });
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(webGenerationUrl(legacy).toString());
    expect(goto).toHaveBeenCalledExactlyOnceWith(loadURL.mock.calls[0][0], { waitUntil: "domcontentloaded", timeout: 30_000 });
    expect(visible.show).toHaveBeenCalledOnce();
  });
  it("rejects invalid visible links without cancelling login or loading a page", async () => {
    const visible = Object.assign(Object.create(PlatformViewManager.prototype), { optionalView: { webContents: { loadURL: vi.fn() } }, cancelLogin: vi.fn(), show: vi.fn() });
    await expect(visible.openUrl(`${legacy}&sessionId=other`)).rejects.toThrow();
    expect(visible.cancelLogin).not.toHaveBeenCalled(); expect(visible.show).not.toHaveBeenCalled(); expect(visible.view.webContents.loadURL).not.toHaveBeenCalled();
  });
});
