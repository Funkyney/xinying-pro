import { describe, expect, it } from "vitest";
import type { AiGenerationTarget } from "../src/shared/ai-contracts";
import { homeQuickProjectBinding, homeQuickTargetReady } from "../src/renderer/home-quick-target";

const platformUrl = "https://blueaivideo.com/home?projectId=remote-1&sessionId=session-1";
const projectBinding = JSON.stringify([platformUrl, "workspace-1", "catalog-1"]);
const target: AiGenerationTarget = {
  localProjectId: "local-1", name: "项目一", workspaceId: "workspace-1", catalogProjectId: "catalog-1",
  remoteProjectId: "remote-1", sessionId: "session-1", platformUrl,
};
const readyInput = () => ({ projectId: "local-1", projectBinding, sharedTargetActive: true, target: { ...target } });

describe("home quick project binding", () => {
  it("projects a complete active binding without mutating its strings", () => {
    expect(homeQuickProjectBinding("local-1", projectBinding, true)).toEqual({
      platformUrl, workspaceId: "workspace-1", catalogProjectId: "catalog-1", sessionId: "session-1",
    });
  });

  it.each([undefined, "", "   "])("rejects missing local project %s", projectId => {
    expect(homeQuickProjectBinding(projectId, projectBinding, true)).toBeNull();
  });

  it.each([undefined, false])("rejects inactive shared binding %s", active => {
    expect(homeQuickProjectBinding("local-1", projectBinding, active)).toBeNull();
  });

  it.each([
    undefined, "", "not-json", "null", "{}", '"binding"', "[]",
    JSON.stringify([platformUrl, "workspace-1"]),
    JSON.stringify([platformUrl, "workspace-1", "catalog-1", "extra"]),
    JSON.stringify([platformUrl, null, "catalog-1"]),
    JSON.stringify([platformUrl, "workspace-1", 17]),
    JSON.stringify([platformUrl, " ", "catalog-1"]),
    JSON.stringify([platformUrl, "workspace-1", ""]),
    JSON.stringify(["/home?sessionId=session-1", "workspace-1", "catalog-1"]),
    JSON.stringify(["file:///home?sessionId=session-1", "workspace-1", "catalog-1"]),
    JSON.stringify(["javascript:alert(1)?sessionId=session-1", "workspace-1", "catalog-1"]),
    JSON.stringify(["https://blueaivideo.com/home?projectId=remote-1", "workspace-1", "catalog-1"]),
    JSON.stringify(["https://blueaivideo.com/home?sessionId=", "workspace-1", "catalog-1"]),
    JSON.stringify(["https://blueaivideo.com/home?sessionId=%20%20", "workspace-1", "catalog-1"]),
    JSON.stringify(["https://blueaivideo.com/home?sessionId=one&sessionId=two", "workspace-1", "catalog-1"]),
  ])("rejects incomplete, malformed or ambiguous tuple %s", binding => {
    expect(homeQuickProjectBinding("local-1", binding, true)).toBeNull();
  });

  it("accepts HTTP(S) and compares decoded session ids", () => {
    const url = "http://localhost/home?sessionId=session%2Fone";
    expect(homeQuickProjectBinding("local-1", JSON.stringify([url, "workspace-1", "catalog-1"]), true))
      .toEqual({ platformUrl: url, workspaceId: "workspace-1", catalogProjectId: "catalog-1", sessionId: "session/one" });
  });
});

describe("home quick target readiness", () => {
  it("accepts the already-bound same project and MCP conversation", () => {
    const input = readyInput(), snapshot = JSON.stringify(input);
    expect(homeQuickTargetReady(input)).toBe(true);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it.each([undefined, null])("requires an actual target %s", missing => {
    expect(homeQuickTargetReady({ ...readyInput(), target: missing })).toBe(false);
  });

  it.each([
    { localProjectId: "other-project" }, { workspaceId: "other-workspace" },
    { catalogProjectId: "other-catalog" }, { sessionId: "other-session" }, { sessionId: "" },
    { platformUrl: `${platformUrl}&different=1` },
  ])("rejects mismatched target field %j", patch => {
    expect(homeQuickTargetReady({ ...readyInput(), target: { ...target, ...patch } })).toBe(false);
  });

  it.each([{ syncing: true }, { outOfSync: true }, { syncing: true, outOfSync: true }])("rejects pending target synchronization %j", state => {
    expect(homeQuickTargetReady({ ...readyInput(), ...state })).toBe(false);
  });

  it("requires a complete active project tuple even if the old target still exists", () => {
    expect(homeQuickTargetReady({ ...readyInput(), projectBinding: undefined })).toBe(false);
    expect(homeQuickTargetReady({ ...readyInput(), sharedTargetActive: false })).toBe(false);
    expect(homeQuickTargetReady({ ...readyInput(), projectId: undefined })).toBe(false);
    expect(homeQuickTargetReady({ ...readyInput(), projectBinding: JSON.stringify([
      "https://blueaivideo.com/home?projectId=remote-1", "workspace-1", "catalog-1",
    ]) })).toBe(false);
  });
});
