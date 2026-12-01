// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Locator } from "playwright-core";
import type { Job } from "../src/shared/contracts";
import { assertBoundWebComposer } from "../src/main/web-composer-scope";

function fixture(options: { standalone?: boolean; quickEntry?: boolean; session?: string; project?: string; cycle?: boolean } = {}) {
  const query = { projectId: options.project ?? "project", sessionId: options.session ?? "approved" };
  const container: any = { type: { __name: "ContentChatContainer" }, props: { quickEntry: options.quickEntry }, proxy: { $route: { query } } };
  const input: any = { type: { __name: "ContentChatInput" }, props: { config: options.standalone ? undefined : {} },
    proxy: { $route: { query } }, parent: options.standalone ? null : container };
  if (options.cycle) input.parent = input;
  const root = document.createElement("div"), field = document.createElement("div"); root.append(field);
  (root as any).__vueParentComponent = input;
  const locator = { evaluate: async (callback: (element: Element) => unknown) => callback(field) } as Locator;
  const job = { parameters: { platformUrl: "https://blueaivideo.com/agentlab?projectId=project&sessionId=approved" } } as Job;
  return { job, locator, input };
}
describe("official generation composer identity", () => {
  it("accepts the actual selected conversation's config-bound composer without mutating it", async () => {
    const { job, locator, input } = fixture(); const snapshot = JSON.stringify(input);
    await expect(assertBoundWebComposer(job, locator)).resolves.toBeUndefined();
    expect(JSON.stringify(input)).toBe(snapshot);
  });
  it.each([{ standalone: true }, { quickEntry: true }])("rejects a new-session welcome composer despite a matching URL: %j", async options => {
    const { job, locator } = fixture(options);
    await expect(assertBoundWebComposer(job, locator)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
  });
  it.each([{ session: "different" }, { project: "different" }, { session: "" }])("rejects a stale router identity: %j", async options => {
    const { job, locator } = fixture(options);
    await expect(assertBoundWebComposer(job, locator)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
  });
  it("fails closed for a changed component tree, without looping or changing the route", async () => {
    const { job, locator, input } = fixture({ cycle: true });
    await expect(assertBoundWebComposer(job, locator)).rejects.toThrow("欢迎输入框");
    expect(input.parent).toBe(input);
  });
});
