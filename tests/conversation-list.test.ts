import { describe, expect, it } from "vitest";
import { mergeOfficialConversation } from "../src/shared/conversation-list";
import type { PlatformConversation } from "../src/shared/contracts";

const official: PlatformConversation = { id: "confirmed-mcp-session", projectId: "p", title: "官方 MCP 对话", updatedAt: "", isCurrent: false, source: "official-mcp" };
describe("confirmed MCP conversation rows", () => {
  it("shows the confirmed empty session without a webpage index", () => {
    expect(mergeOfficialConversation([], official, "p")).toEqual([official]);
  });
  it("deduplicates the webpage index while keeping the real title, date and pin", () => {
    const indexed = { ...official, source: undefined, title: "用户重命名的对话", updatedAt: "2026-11-27T00:00:00Z", isPinned: true };
    expect(mergeOfficialConversation([indexed, indexed], official, "p")).toEqual([{ ...indexed, source: "official-mcp" }]);
  });
  it("does not leak another project's official session", () => {
    const rows = [{ ...official, id: "ordinary", source: undefined }];
    expect(mergeOfficialConversation(rows, official, "other")).toBe(rows);
  });
  it("does not invent a session without a confirmed binding", () => {
    expect(mergeOfficialConversation([], null, "p")).toEqual([]);
    expect(mergeOfficialConversation([], { ...official, source: undefined }, "p")).toEqual([]);
  });
});
