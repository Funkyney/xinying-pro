import { describe, expect, it } from "vitest";
import { mergeOfficialConversation, mergeProjectConversations } from "../src/shared/conversation-list";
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

it("merges exact same-project website rows while keeping provenance separate from execution evidence", () => {
  const website = [{ ...official, title: "官网改名", source: undefined, isPinned: true }, { ...official, id: "old-only", source: undefined }];
  const rows = mergeProjectConversations([...website, website[0], { ...official, projectId: "foreign" }], [official, { ...official, id: "mcp-only" }, { ...official, id: "foreign", projectId: "foreign" }], "p");
  expect(rows.map(row => [row.id, row.hasWebsiteHistory, row.canContinue])).toEqual([[official.id, true, true], ["old-only", true, false], ["mcp-only", false, true]]);
  expect(rows[0].title).toBe("官网改名"); expect(rows[0].isPinned).toBe(true);
  expect(rows[1].source).toBeUndefined();
});
