import { describe, expect, it } from "vitest";
import { portraitLibraryNavigation } from "../src/main/portrait-source-filter";

const approved = "https://blueaivideo.com/avpAgent?projectId=approved-project&sessionId=mcp-context";
describe("project-wide role-library navigation, never a generation target", () => {
  it("does not carry an MCP execution context into the browser role query", () => {
    const value = portraitLibraryNavigation(approved, "https://blueaivideo.com/aiCharacter?projectId=approved-project")!;
    expect(value.pathname).toBe("/agentlab");
    expect(value.searchParams.get("projectId")).toBe("approved-project");
    expect(value.searchParams.get("tab")).toBe("generation");
    expect(value.searchParams.has("sessionId")).toBe(false);
    expect(approved).toContain("sessionId=mcp-context");
  });
  it.each(["approved-browser-session", "other-browser-session", ""])("leaves an already-open same-project composer and its draft untouched: %s", session => {
    const current = `https://blueaivideo.com/agentlab?tab=generation&projectId=approved-project${session ? `&sessionId=${session}` : ""}`;
    expect(portraitLibraryNavigation(approved, current)).toBeNull();
  });
  it("never adopts the project or conversation currently open elsewhere", () => {
    const value = portraitLibraryNavigation(approved, "https://blueaivideo.com/agentlab?tab=generation&projectId=other-project&sessionId=other-session")!;
    expect(value.searchParams.get("projectId")).toBe("approved-project");
    expect(value.searchParams.has("sessionId")).toBe(false);
  });
  it("does not strip read-only or evaluation flags from the approved URL", () => {
    const value = portraitLibraryNavigation(`${approved}&readonly=true&evaluation=true`, "about:blank")!;
    expect(value.searchParams.get("readonly")).toBe("true");
    expect(value.searchParams.get("evaluation")).toBe("true");
  });
  it.each([
    "https://example.com/agentlab?projectId=a&sessionId=b",
    "http://blueaivideo.com/agentlab?projectId=a&sessionId=b",
    "https://blueaivideo.com/agentlab?projectId=a&projectId=b",
    "https://blueaivideo.com/agentlab?projectId=a&sessionId=b&sessionId=c",
    "https://blueaivideo.com/agentlab?sessionId=b",
    "https://blueaivideo.com/agentlab?projectId=",
    "https://user:secret@blueaivideo.com/agentlab?projectId=a",
  ])("refuses invalid or ambiguous approved targets: %s", value => {
    expect(() => portraitLibraryNavigation(value, "about:blank")).toThrow();
  });
});
