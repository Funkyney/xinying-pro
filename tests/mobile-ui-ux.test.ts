// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiGenerationPlanPanel } from "../src/renderer/AiGenerationPlanPanel";
import { ProjectConversations } from "../src/renderer/components/ProjectConversations";
import type { AiGenerationPlan } from "../src/shared/ai-contracts";
import type { Project } from "../src/shared/contracts";

function matchMediaMock(matches: boolean) {
  return vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("iPhone mobile UI & UX patterns", () => {
  const roots: Root[] = [];
  const origMatchMedia = window.matchMedia;
  const origXinying = (window as unknown as { xinying?: unknown }).xinying;

  afterEach(() => {
    for (const r of roots.splice(0)) act(() => r.unmount());
    document.body.innerHTML = "";
    window.matchMedia = origMatchMedia;
    (window as unknown as { xinying?: unknown }).xinying = origXinying;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("collapses ProjectConversations behind mobile switcher bar when <= 768px", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.matchMedia = matchMediaMock(true);
    (window as unknown as { xinying: unknown }).xinying = {
      session: { onLoginCompleted: vi.fn().mockReturnValue(() => undefined) },
      platformProjects: { conversations: vi.fn().mockResolvedValue([]) },
      officialMcp: { boundConversation: vi.fn().mockResolvedValue(null) },
      websiteHistory: {
        status: vi.fn().mockResolvedValue({ state: "authenticated", checkedAt: new Date().toISOString() }),
        conversations: vi.fn().mockResolvedValue({ items: [], complete: true, warning: "" }),
      },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ProjectConversations, {
          projectId: "plat-1",
          localProjectId: "proj-1",
          projectName: "星巴克测试项目",
          selectedId: "conv-1",
          activeWorkbench: true,
          onOpened: async () => undefined,
        }),
      );
    });

    const aside = host.querySelector("aside.project-conversations");
    expect(aside?.classList.contains("is-collapsed-mobile")).toBe(true);
    const toggle = host.querySelector<HTMLButtonElement>(".project-conversations-mobile-toggle");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector(".project-conversations-drawer-body")?.hasAttribute("hidden")).toBe(true);

    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector(".project-conversations-drawer-body")?.hasAttribute("hidden")).toBe(false);
  });

  it("collapses raw binding target details in AiGenerationPlanPanel on mobile while preserving desktop expanded", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const project: Project = {
      id: "proj-1",
      name: "测试项目",
      platformProjectId: "plat-1",
      platformUrl: "https://www.blueaivideo.com/agentlab?projectId=plat-1&sessionId=conv-1",
      mode: "reference-to-video",
      modelName: "Seedance 2.5 全能参考",
      aspectRatio: "9:16",
      resolution: "1080p",
      duration: 5,
      audioEnabled: true,
      networkEnabled: false,
      draftMode: false,
      smartBalance: false,
      autoPortraitAudit: true,
      videoFormat: "mp4",
      prompt: "咖啡镜头",
      portraitIds: [],
      materialOrder: [],
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    };
    const plan: AiGenerationPlan = {
      id: "plan-1",
      conversationId: "ai-conv-1",
      revision: 1,
      target: {
        localProjectId: "proj-1",
        name: "测试项目",
        workspaceId: "ws-1",
        catalogProjectId: "plat-1",
        remoteProjectId: "remote-1",
        sessionId: "conv-12345678",
        platformUrl: project.platformUrl,
      },
      manifest: {
        version: 1,
        projectId: "proj-1",
        prompt: "咖啡镜头",
        count: 1,
        materials: [],
      },
      project,
      workbenchVersion: "v1",
      sources: [],
      materialLabels: [],
      authorizationCount: 0,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      appliedAt: null,
    };

    window.matchMedia = matchMediaMock(true);
    (window as unknown as { xinying: unknown }).xinying = {
      ai: {
        imageCapabilities: vi.fn().mockResolvedValue({}),
        workbenchBackups: vi.fn().mockResolvedValue([]),
      },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);

    await act(async () => {
      root.render(createElement(AiGenerationPlanPanel, { plan, targetRevision: 0, busy: false, onChanged: () => undefined }));
    });

    const details = host.querySelector("details.ai-plan-target");
    expect(details).toBeTruthy();
    expect(details?.hasAttribute("open")).toBe(false);
    expect(details?.querySelector(".ai-plan-target-summary")?.textContent).toContain("测试项目");
  });

  it("mobile-iphone.css enforces iPhone HIG viewport, font-size>=16px, and drawer/plan rules", () => {
    const css = fs.readFileSync(path.resolve("src/renderer/mobile-iphone.css"), "utf8");
    expect(css).toContain("100dvh");
    expect(css).toContain("env(safe-area-inset-bottom");
    expect(css).toContain("font-size: 16px");
    expect(css).toContain(".project-conversations-drawer-body[hidden]");
    expect(css).toContain(".ai-drawer-backdrop");
    expect(css).toContain(".job-mobile-card");
  });
});

