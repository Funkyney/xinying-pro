import type { AiGenerationPlan } from "../src/shared/ai-contracts";

export function planFixture(revision = 1): AiGenerationPlan {
  const project = { id: "project-local", name: "测试宣传片", description: "", prompt: "工作台原草稿", modelName: "Seedance 2.5 全能参考", platformWorkspaceId: "team", platformProjectId: "catalog-project",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session", mode: "reference-to-video" as const, aspectRatio: "9:16", duration: 10,
    resolution: "1080p", audioEnabled: true, videoFormat: "mov" as const, networkEnabled: true, autoPortraitAudit: true, portraitIds: [], materialOrder: [], status: "draft" as const, createdAt: "", updatedAt: "" };
  const { id: _id, name: _name, description: _desc, prompt: _prompt, platformWorkspaceId: _space, platformProjectId: _catalog, platformUrl: _url, portraitIds: _portraits, materialOrder: _order, status: _status, createdAt: _created, updatedAt: _updated, ...settings } = project;
  return { id: "plan", conversationId: "conversation", revision, target: { localProjectId: project.id, name: project.name, workspaceId: "team", catalogProjectId: "catalog-project", remoteProjectId: "remote-project", sessionId: "official-session", platformUrl: project.platformUrl }, project,
    manifest: { version: 1, projectId: project.id, prompt: "  @图1 产品\n@图2 场景\n", count: 3, replaceMaterials: true, settings, materials: [{ kind: "file", path: "C:\\fixture\\second.png" }, { kind: "file", path: "C:\\fixture\\first.png" }] },
    workbenchVersion: "fixture-version", sources: [], materialLabels: ["@图1", "@图2"], authorizationCount: 0, createdAt: "", updatedAt: "", appliedAt: null };
}
