import { describe, expect, it } from "vitest";
import { generationTargetDescription, generationTargetShortId } from "../src/shared/ai-generation-target-label";
import type { AiGenerationTarget } from "../src/shared/ai-contracts";

const target: AiGenerationTarget = { localProjectId: "local-only", name: "Solon 本地创作稿", workspaceId: "space-only",
  catalogProjectId: "catalog-only", remoteProjectId: "remote-actual-project", sessionId: "official-session-original",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-actual-project&sessionId=official-session-original" };

describe("generation destination labels never infer official identity from local names", () => {
  it("labels the local draft and uses full remote project/session IDs, not the catalog or AI thread", () => {
    const original = structuredClone(target);
    expect(generationTargetDescription(target)).toBe("本地草稿：Solon 本地创作稿\n心影项目 ID：remote-actual-project\n心影会话：official-session-original");
    expect(target).toEqual(original);
  });
  it("preserves an unbound session instead of inventing a new or default session", () => {
    expect(generationTargetDescription({ ...target, sessionId: "" })).toContain("心影会话：尚未选择");
  });
  it.each(["", "short", "1234567890", "12345678901", "eca5efb3719144159a1ac9baef612913"])("abbreviates only a longer ID (%s)", id => {
    expect(generationTargetShortId(id)).toBe(id.length > 10 ? `${id.slice(0, 10)}…` : id);
  });
});
