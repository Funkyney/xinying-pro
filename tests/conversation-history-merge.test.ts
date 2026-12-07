import { describe, expect, it } from "vitest";
import type { ConversationHistoryEntry } from "../src/shared/contracts";
import { mergeConversationHistoryEntries } from "../src/shared/conversation-history";

const row = (eventId: string, extra: Partial<ConversationHistoryEntry> = {}): ConversationHistoryEntry => ({
  eventId, prompt: "相同提示词不能成为合并依据", status: "running", createdAt: "", outputUrl: null, previewUrl: null, settings: {}, editUnavailableReason: "",
  source: { remoteProjectId: "project-a", sessionId: "session-a", eventId, prompt: "相同提示词不能成为合并依据", materials: [] }, ...extra,
});
describe("independent history source merge", () => {
  it("prefers local evidence for exact task/event duplicates without mutating the sealed source", () => {
    const remote = row("100", { officialTaskId: 900 });
    const local = { ...remote, eventId: "", source: { ...remote.source, eventId: "", localJobId: "job-1", bindingId: "a".repeat(64) } };
    const before = structuredClone(local);
    expect(mergeConversationHistoryEntries([local], [remote, row("99")])).toEqual([local, row("99")]);
    expect(local).toEqual(before);
  });
  it("keeps equal task IDs in different projects/sessions and distinct task-only local records", () => {
    const first = row("", { officialTaskId: 9 }); first.source.localJobId = "first";
    const otherSession = { ...first, source: { ...first.source, sessionId: "session-b" } };
    const otherProject = { ...first, source: { ...first.source, remoteProjectId: "project-b" } };
    const second = row(""); second.source.localJobId = "second";
    expect(mergeConversationHistoryEntries([first, otherSession, otherProject, second], [first])).toEqual([first, otherSession, otherProject, second]);
    expect(mergeConversationHistoryEntries([row("1"), row("2")])).toHaveLength(2);
  });
  it("merges overlapping pagination and orders records by date without reordering materials", () => {
    const older = row("1", { createdAt: "2026-12-01T01:00:00Z" }), newer = row("2", { createdAt: "2026-12-02T01:00:00Z" });
    expect(mergeConversationHistoryEntries([older], [newer, older])).toEqual([newer, older]);
  });
});
