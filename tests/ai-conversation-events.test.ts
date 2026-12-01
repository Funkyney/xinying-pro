import { describe, expect, it } from "vitest";
import { AI_MODEL, type AiConversationDetail, type AiEvent } from "../src/shared/ai-contracts";
import { AiPendingConversationEvents, aiEventConversation, applyAiConversationEvent, mergeAiConversationRead } from "../src/renderer/ai-conversation-events";

const detail = (): AiConversationDetail => ({ conversation: { id: "chat", title: "原名", projectId: null, engineThreadId: null, workspace: null, draft: "", createdAt: "", updatedAt: "" },
  messages: [{ id: "reply", conversationId: "chat", role: "assistant", status: "streaming", text: "", createdAt: "" }], eventSequence: 0 });
const delta = (offset: number, text: string, sequence: number): AiEvent => ({ type: "delta", conversationId: "chat", messageId: "reply", offset, text, sequence });

describe("local conversation snapshot/event reconciliation", () => {
  it("keeps global lifecycle status outside chat snapshots and bounded pending-event buffers", () => {
    const event: AiEvent = { type: "status", sequence: 1000, status: { configured: true, secureStorageAvailable: true, baseUrl: "https://fixture.invalid/v1", maskedKey: "••••ture", model: AI_MODEL, runtimeVersion: "fixture", runtimeAvailable: true, running: false, supportedEfforts: [], modelVerified: false, verificationNote: "synthetic" } };
    const current = detail(), pending = new AiPendingConversationEvents(1, 1);
    expect(aiEventConversation(event)).toBeNull(); expect(applyAiConversationEvent(current, event)).toBe(current);
    pending.add(event); pending.add(event); expect(pending.overflow).toBe(false); expect(pending.after()).toEqual([]);
  });
  it("compacts thousands of tiny contiguous deltas without a per-chunk full-text IPC payload", () => {
    const buffer = new AiPendingConversationEvents(2, 20_000);
    for (let index = 0; index < 5000; index++) buffer.add(delta(index, "字", index + 1));
    expect(buffer.overflow).toBe(false); expect(buffer.after(2500)).toHaveLength(1);
    const snapshot = detail(); snapshot.messages[0].text = "字".repeat(2500); snapshot.eventSequence = 2500;
    const restored = buffer.after(2500).reduce(applyAiConversationEvent, snapshot);
    expect(restored.messages[0].text).toBe("字".repeat(5000)); expect(restored.eventSequence).toBe(5000);
    expect(buffer.after(5000)).toEqual([]);
  });
  it("bounds both event count and retained characters and signals overflow rather than partial replay", () => {
    const count = new AiPendingConversationEvents(1, 1000), size = new AiPendingConversationEvents(100, 150);
    count.add({ type: "stage", conversationId: "chat", label: "一", sequence: 1 }); count.add({ type: "stage", conversationId: "chat", label: "二", sequence: 2 });
    size.add(delta(0, "字".repeat(200), 1));
    for (const buffer of [count, size]) { expect(buffer.overflow).toBe(true); buffer.add(delta(0, "不能假装完整", 3)); expect(buffer.after()).toEqual([]); }
  });
  it("ignores duplicate sequence numbers, other conversations and deltas after a terminal reply", () => {
    let state = applyAiConversationEvent(detail(), delta(0, "完成", 1));
    state = applyAiConversationEvent(state, { type: "message", message: { ...state.messages[0], status: "completed" }, sequence: 2 });
    expect(applyAiConversationEvent(state, delta(0, "重复", 1))).toBe(state);
    expect(applyAiConversationEvent(state, { type: "error", conversationId: "other", message: "不能混入", sequence: 20 })).toBe(state);
    expect(applyAiConversationEvent(state, delta(2, "不能续写终态", 3)).messages[0]).toEqual(state.messages[0]);
  });
  it("accepts append-only overlap but never invents a missing prefix or a conflicting replacement", () => {
    const state = detail(); state.messages[0].text = "前段";
    expect(applyAiConversationEvent(state, delta(0, "前段后段", 1)).messages[0].text).toBe("前段后段");
    expect(applyAiConversationEvent(state, delta(3, "缺口", 1)).messages[0].text).toBe("前段");
    expect(applyAiConversationEvent(state, delta(0, "冲突", 1)).messages[0].text).toBe("前段");
  });
  it("keeps expanded history and advances a fresh snapshot rather than pinning an older streaming prefix", () => {
    const before = detail(), current = structuredClone(before), received = structuredClone(before);
    current.messages.unshift({ id: "old", conversationId: "chat", role: "user", text: "更早历史", status: "completed", createdAt: "" });
    current.olderCursor = null; received.olderCursor = "old"; received.messages[0].text = "新的完整回复"; received.eventSequence = 2;
    const merged = mergeAiConversationRead(current, received, before);
    expect(merged.messages.map(message => message.text)).toEqual(["更早历史", "新的完整回复"]); expect(merged.olderCursor).toBeNull();
  });
});
