// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OfficialMcpStatus, Project, XinyingApi } from "../src/shared/contracts";
import type { ResultLibraryProject } from "../src/shared/result-library-scope";
import { ResultLibraryProjectPicker, ResultProjectLibrarySync } from "../src/renderer/components/ResultLibraryProjectPicker";

let host: HTMLDivElement, root: Root;
const scope: ResultLibraryProject = { id: "catalog", name: "官网项目", workspaceId: "team", workspaceName: "团队",
  remoteProjectId: "remote", localProjectIds: ["draft", "bound"] };
const projects = [{ id: "draft", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=other" },
  { id: "bound", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=current" }] as Project[];
const connected = { connected: true, enabled: true, connecting: false, remoteProjectId: "remote", sessionId: "current" } as OfficialMcpStatus;
const run = vi.fn(async (action: () => Promise<unknown>, _success?: string) => { await action(); });
const status = vi.fn(), sync = vi.fn(), bind = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  status.mockResolvedValue(connected); sync.mockResolvedValue([]);
  window.xinying = { officialMcp: { status, createConversation: bind }, results: { sync } } as unknown as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
const renderSync = async (patch: Partial<Parameters<typeof ResultProjectLibrarySync>[0]> = {}) => {
  await act(async () => root.render(createElement(ResultProjectLibrarySync, { scope, projects, source: "personal", run, ...patch })));
};

it("uses a labelled native project selector with workspace groups and exact IDs, without binding or syncing", async () => {
  const onChange = vi.fn();
  const entries = [scope, { ...scope, id: "other", remoteProjectId: "other-id", localProjectIds: ["other"] },
    { ...scope, id: "team-2-project", workspaceId: "team-2", workspaceName: "第二团队" }];
  await act(async () => root.render(createElement(ResultLibraryProjectPicker, { projects: entries, value: scope.id, onChange })));
  const select = host.querySelector("select")!;
  expect(select.getAttribute("aria-label")).toBe("查看官网项目");
  expect(host.querySelectorAll("optgroup")).toHaveLength(2);
  expect([...select.options].map(option => option.value)).toEqual(["catalog", "other", "team-2-project"]);
  expect(select.options[0].textContent).toContain("remote"); expect(select.options[1].textContent).toContain("other-id");
  const trigger = host.querySelector<HTMLButtonElement>(".result-project-picker-trigger")!;
  await act(async () => trigger.click());
  const options = [...host.querySelectorAll<HTMLButtonElement>('.result-project-picker-popover [role="option"]')];
  expect(options).toHaveLength(3);
  await act(async () => options[1].click());
  expect(onChange).toHaveBeenCalledExactlyOnceWith("other");
  expect(host.querySelector(".result-project-picker-popover")).toBeNull();
  onChange.mockClear();
  act(() => { select.value = "team-2-project"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(onChange).toHaveBeenCalledExactlyOnceWith("team-2-project");
  expect(status).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled(); expect(bind).not.toHaveBeenCalled();
  await act(async () => root.render(createElement(ResultLibraryProjectPicker, { projects: [], value: "", onChange })));
  expect(host.querySelector("select")!.disabled).toBe(true); expect(host.textContent).toContain("暂无项目记录");
});

it("only synchronizes the already bound conversation on an explicit click", async () => {
  await renderSync();
  expect(sync).not.toHaveBeenCalled(); expect(bind).not.toHaveBeenCalled();
  const button = host.querySelector("button")!; expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(sync).toHaveBeenCalledExactlyOnceWith("bound", "personal");
  expect(run.mock.calls[0][1]).toBeUndefined(); // Scope-specific feedback is inline, never a blanket success toast.
  expect(host.querySelector('[role="status"]')?.textContent).toContain("暂无法确认同步范围");
  expect(status).toHaveBeenCalledTimes(2); expect(bind).not.toHaveBeenCalled();
});

it.each(["project", "session", "disconnected", "disabled", "connecting", "mismatch", "failed"])("shows neutral cached-only feedback for %s without switching context", async kind => {
  if (kind === "failed") status.mockRejectedValue(Error("offline"));
  else status.mockResolvedValue({ ...connected, ...(kind === "project" ? { remoteProjectId: "other" }
    : kind === "session" ? { sessionId: "unknown" } : kind === "disconnected" ? { connected: false }
    : kind === "disabled" ? { enabled: false } : kind === "connecting" ? { connecting: true } : { contextMismatch: {} }) });
  await renderSync();
  expect(host.querySelector("button")!.disabled).toBe(true);
  expect(host.querySelector('[role="status"]')?.textContent).toMatch(/已有结果|仅显示缓存/);
  expect(host.querySelector('[role="alert"], .danger-text')).toBeNull();
  host.querySelector("button")!.click(); expect(sync).not.toHaveBeenCalled(); expect(bind).not.toHaveBeenCalled();
});

it("ignores a late status response after changing the browsed project", async () => {
  let resolve!: (value: OfficialMcpStatus) => void;
  status.mockReturnValueOnce(new Promise<OfficialMcpStatus>(done => { resolve = done; }));
  await renderSync(); expect(host.querySelector("button")!.disabled).toBe(true);
  await renderSync({ scope: { ...scope, id: "other", remoteProjectId: "other" } });
  await act(async () => resolve(connected));
  expect(host.querySelector("button")!.disabled).toBe(true); expect(sync).not.toHaveBeenCalled(); expect(bind).not.toHaveBeenCalled();
});

it("invalidates a previous match while the same scope's local targets are being checked again", async () => {
  await renderSync(); expect(host.querySelector("button")!.disabled).toBe(false);
  let resolve!: (value: OfficialMcpStatus) => void;
  status.mockReturnValueOnce(new Promise<OfficialMcpStatus>(done => { resolve = done; }));
  await renderSync({ projects: projects.map(project => ({ ...project, platformUrl: project.platformUrl + "-changed" })) });
  expect(host.querySelector("button")!.disabled).toBe(true);
  await act(async () => resolve(connected));
  expect(host.querySelector("button")!.disabled).toBe(true); expect(sync).not.toHaveBeenCalled();
});
