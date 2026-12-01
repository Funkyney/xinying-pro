import { describe, expect, it, vi } from "vitest";
import type { Job } from "../src/shared/contracts";
import { webHistoryResultOutcomes } from "../src/main/web-generation-results";
import { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";

const scope = { projectId: "p", sessionId: "accepted" };
const task = (executionId = "101", patch: Partial<Job> = {}) => ({ id: `job-${executionId}`, kind: "generation", status: "running",
  platformExecutionId: executionId, platformTaskId: "chat:p:accepted:0", promptSnapshot: "同样的提示词",
  parameters: { platformUrl: "https://blueaivideo.com/agentlab?projectId=p&sessionId=requested", mode: "reference-to-video" }, ...patch } as Job);
const record = (executionId: unknown = 101, patch: Record<string, unknown> = {}) => ({ event_id: 900, base_task_id: executionId, task_status: "SUCCESS",
  task_create_params: { text: "同样的提示词", model_name: "Seedance 2.5 全能参考", aspect: "4:3", duration: 6, resolution: "1080p", image: [] },
  img2video_result: { result: { videos: [{ cdn_url: "https://media.example/original.mp4", post_cdn_url: "https://media.example/cover.jpg" }] } }, ...patch });
const payload = (records = [record()], patch = {}) => ({ code: 0, data: { project_id: "p", avp_session_id: "accepted", grouped_records: records, has_more: false, ...patch } });

describe("web receipt result reconciliation", () => {
  it("matches the numeric execution ID, not an identical prompt, event ordinal or requested stale session", () => {
    const out = webHistoryResultOutcomes([task(), task("102")], payload([record(102, { event_id: 901 }), record()]), scope);
    expect(out.size).toBe(2);
    expect(out.get("job-101")).toMatchObject({ status: "completed", platformTaskId: "chat:p:accepted:0", platformExecutionId: "101", outputUrl: "https://media.example/original.mp4" });
    expect(webHistoryResultOutcomes([task("900")], payload(), scope).size).toBe(0);
    expect(webHistoryResultOutcomes([task()], payload([record(undefined, { base_task_id: undefined })]), scope).size).toBe(0);
  });
  it("does not recursively match an input video's task ID or accept duplicate/conflicting identity", () => {
    for (const records of [[record(202, { task_create_params: { video: [{ base_task_id: 101 }] } })], [record(), record()],
      [record(101, { task_id: 202 })], [record(101, { event_id: "invalid" })], [record(101, { event_id: 900 }), record(202, { event_id: 900 })]]) {
      expect(webHistoryResultOutcomes([task()], payload(records), scope).size).toBe(0);
    }
  });
  it("rejects another project/session and never treats unavailable/preview-only outputs as originals", () => {
    expect(() => webHistoryResultOutcomes([task()], payload(undefined, { project_id: "other" }), scope)).toThrow();
    expect(() => webHistoryResultOutcomes([task()], payload(undefined, { avp_session_id: "other" }), scope)).toThrow();
    for (const videos of [[], [{ post_cdn_url: "https://media.example/cover.jpg" }], [{ cdn_url: "https://user:secret@media.example/video.mp4" }],
      [{ cdn_url: "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/m/output_720p.mp4" }],
      [{ cdn_url: "https://media.example/one.mp4" }, { cdn_url: "https://media.example/two.mp4" }]]) {
      expect(webHistoryResultOutcomes([task()], payload([record(101, { img2video_result: { result: { videos } } })]), scope).size).toBe(0);
    }
    expect(webHistoryResultOutcomes([task()], payload([record(101, { task_status: "NEW_STATE" })]), scope).size).toBe(0);
  });
  it("keeps failures terminal and running tasks pending, with no resubmission", () => {
    expect(webHistoryResultOutcomes([task()], payload([record(101, { task_status: "FAIL" })]), scope).get("job-101"))
      .toMatchObject({ status: "failed", code: "PLATFORM_TASK_FAILED", platformExecutionId: "101" });
    expect(webHistoryResultOutcomes([task()], payload([record(101, { task_status: "PROCESSING" })]), scope).get("job-101"))
      .toMatchObject({ status: "running" });
    expect(webHistoryResultOutcomes([task("101", { status: "submitting" })], payload(), scope).size).toBe(0);
  });
  it("queries one shared receipt session once, without navigating or manipulating the composer", async () => {
    const page = { goto: vi.fn(), locator: vi.fn(), evaluate: vi.fn() };
    const get = vi.fn().mockResolvedValue(payload([record(), record(102, { event_id: 901 })]));
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page: vi.fn().mockResolvedValue(page),
      authenticatedGet: get, requireAuthenticatedPage: vi.fn() }) as PlaywrightXinyingAdapter;
    const results = await adapter.inspectGenerationReceipts([task(), task("102")]);
    expect(results.size).toBe(2); expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0][1]).toBe("/api/generation_history?project_id=p&avp_session_id=accepted");
    expect(page.goto).not.toHaveBeenCalled(); expect(page.locator).not.toHaveBeenCalled(); expect(page.evaluate).not.toHaveBeenCalled();
  });
  it("bounds pagination and ignores pending receipts without creating a page", async () => {
    const page = { goto: vi.fn() };
    const get = vi.fn().mockImplementation(async (_page, url: string) => {
      const cursor = new URL(url, "https://blueaivideo.com").searchParams.get("event_id");
      return payload([record(999, { event_id: cursor ? Number(cursor) - 1 : 800 })], { has_more: true });
    });
    const open = vi.fn().mockResolvedValue(page);
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { page: open,
      authenticatedGet: get, requireAuthenticatedPage: vi.fn() }) as PlaywrightXinyingAdapter;
    expect((await adapter.inspectGenerationReceipts([task("101", { platformTaskId: "pending-chat:p:accepted:0" })])).size).toBe(0);
    expect(open).not.toHaveBeenCalled();
    expect((await adapter.inspectGenerationReceipts([task()])).size).toBe(0);
    expect(get).toHaveBeenCalledTimes(3); expect(page.goto).not.toHaveBeenCalled();
  });
});
