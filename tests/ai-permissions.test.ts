import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { deniedEngineRequest, expandsWorkspacePermission, isTrustedAiFrame } from "../src/main/ai/permissions";
import type { AiWorkspaceGrant } from "../src/shared/ai-contracts";

describe("AI main-process authorization boundary", () => {
  const entry = path.resolve("dist/index.html");
  const trusted = { senderId: 17, expectedSenderId: 17, frameIsMain: true, url: pathToFileURL(entry).href, entryPath: entry };
  it("only accepts the exact app entry in the known main window and main frame", () => {
    expect(isTrustedAiFrame(trusted)).toBe(true);
    expect(isTrustedAiFrame({ ...trusted, senderId: 18 })).toBe(false);
    expect(isTrustedAiFrame({ ...trusted, frameIsMain: false })).toBe(false);
    expect(isTrustedAiFrame({ ...trusted, url: "https://blueaivideo.com/home" })).toBe(false);
    expect(isTrustedAiFrame({ ...trusted, url: pathToFileURL(path.resolve("dist/other.html")).href })).toBe(false);
    expect(isTrustedAiFrame({ ...trusted, url: "not a URL" })).toBe(false);
  });
  it("requires the exact development origin and route, not another page or port", () => {
    expect(isTrustedAiFrame({ ...trusted, devUrl: "http://127.0.0.1:5173/", url: "http://127.0.0.1:5173/" })).toBe(true);
    for (const url of ["http://127.0.0.1:5174/", "http://127.0.0.1:5173/other", "https://example.org/"]) expect(isTrustedAiFrame({ ...trusted, devUrl: "http://127.0.0.1:5173/", url })).toBe(false);
  });
  const grant: AiWorkspaceGrant = { root: path.resolve("fixture"), mode: "read-only", cloudAnalysis: false, platformUpload: false };
  it("prompts for each independent permission expansion, including read-only to write", () => {
    expect(expandsWorkspacePermission(null, grant)).toBe(true);
    expect(expandsWorkspacePermission(grant, { ...grant })).toBe(false);
    expect(expandsWorkspacePermission(grant, { ...grant, mode: "workspace-write" })).toBe(true);
    expect(expandsWorkspacePermission(grant, { ...grant, mode: "full-access" })).toBe(true);
    expect(expandsWorkspacePermission(grant, { ...grant, cloudAnalysis: true })).toBe(true);
    expect(expandsWorkspacePermission(grant, { ...grant, platformUpload: true })).toBe(true);
    expect(expandsWorkspacePermission(grant, { ...grant, root: path.resolve("another-fixture") })).toBe(true);
    expect(expandsWorkspacePermission({ ...grant, mode: "full-access", cloudAnalysis: true, platformUpload: true }, grant)).toBe(false);
  });
  it("declines different engine request types with their actual schemas, never a blanket accept", () => {
    expect(deniedEngineRequest("item/permissions/requestApproval")).toEqual({ permissions: {}, scope: "turn" });
    expect(deniedEngineRequest("item/commandExecution/requestApproval")).toEqual({ decision: "decline" });
    expect(deniedEngineRequest("item/fileChange/requestApproval")).toEqual({ decision: "decline" });
    expect(deniedEngineRequest("mcpServer/elicitation/request")).toEqual({ action: "decline", content: null });
    expect(deniedEngineRequest("item/tool/requestUserInput")).toEqual({ answers: {} });
    expect(deniedEngineRequest("unknown/requestApproval")).toBeUndefined();
  });
});
