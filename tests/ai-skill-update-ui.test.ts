// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillsSettings } from "../src/renderer/AiSkillsSettings";
import type { AiApi, AiSkill, AiSkillUpdatePreview } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let root: Root, host: HTMLDivElement, api: AiApi, skill: AiSkill, preview: AiSkillUpdatePreview;
const render = () => act(async () => root.render(createElement(AiSkillsSettings)));
const choose = (kind = "folder") => act(async () => { const select = host.querySelector<HTMLSelectElement>('[aria-label="director-fixture 更新来源"]')!; select.value = kind; select.dispatchEvent(new Event("change", { bubbles: true })); });
const click = (label: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!.click());
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  skill = { name: "director-fixture", version: "1", description: "An isolated Skill", enabled: false, path: "/private/skills/director-fixture/SKILL.md", source: "/source", license: "MIT", fileCount: 2, totalBytes: 300, missingReferences: [], previousVersions: [], hasScripts: true };
  preview = { name: skill.name, token: "a".repeat(64), source: "/chosen/new-source", currentVersion: "1", candidate: { ...skill, version: "2" }, expiresAt: "2026-11-28T10:00:00.000Z",
    changes: { added: 1, modified: 1, removed: 0, unchanged: 0, truncated: false, items: [{ path: "SKILL.md", kind: "modified" }, { path: "scripts/new.cjs", kind: "added" }] } };
  api = { skills: vi.fn(async () => structuredClone([skill])), previewSkillUpdate: vi.fn(async () => structuredClone(preview)),
    applySkillUpdate: vi.fn(async () => { skill.version = "2"; return structuredClone(skill); }), discardSkillUpdate: vi.fn(async () => {}), skillBackups: vi.fn(), setSkillEnabled: vi.fn() } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("explicit Skill update preview UI", () => {
  it("never reads a source at mount and only previews the chosen source kind, with no implicit apply", async () => {
    await render(); expect(api.previewSkillUpdate).not.toHaveBeenCalled(); await choose("zip");
    expect(api.previewSkillUpdate).toHaveBeenCalledExactlyOnceWith("director-fixture", "zip"); expect(api.applySkillUpdate).not.toHaveBeenCalled();
    const panel = host.querySelector('[aria-label="技能更新预览"]')!; expect(panel.textContent).toContain("v1 → v2"); expect(panel.textContent).toContain("保持停用");
    expect(panel.textContent).toContain("新增 1 项"); expect(panel.textContent).toContain("scripts/new.cjs"); expect(panel.textContent).toContain("不代表上游最新");
  });
  it("keeps a valid preview after cancelling native apply, then applies only once after another explicit click", async () => {
    vi.mocked(api.applySkillUpdate).mockResolvedValueOnce(null); await render(); await choose(); await click("确认更新");
    expect(host.textContent).toContain("已取消更新"); expect(host.querySelector('[aria-label="技能更新预览"]')).not.toBeNull(); expect(api.discardSkillUpdate).not.toHaveBeenCalled();
    await click("确认更新"); expect(api.applySkillUpdate).toHaveBeenCalledTimes(2); expect(api.applySkillUpdate).toHaveBeenLastCalledWith(preview.token);
    expect(host.querySelector('[aria-label="技能更新预览"]')).toBeNull(); expect(host.textContent).toContain("旧版完整备份已保留");
  });
  it("closes and token-discards a preview without updating, while no-change previews disable confirmation", async () => {
    preview.changes = { added: 0, modified: 0, removed: 0, unchanged: 2, truncated: false, items: [] }; await render(); await choose();
    expect([...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("确认更新"))!.disabled).toBe(true);
    await click("关闭预览"); expect(api.discardSkillUpdate).toHaveBeenCalledExactlyOnceWith(preview.token); expect(api.applySkillUpdate).not.toHaveBeenCalled(); expect(host.querySelector('[aria-label="技能更新预览"]')).toBeNull();
  });
  it("synchronously excludes duplicate source selections and native update confirmations", async () => {
    let finish!: (result: AiSkillUpdatePreview) => void; vi.mocked(api.previewSkillUpdate).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await choose(); await choose(); expect(api.previewSkillUpdate).toHaveBeenCalledOnce(); await act(async () => finish(preview));
    let apply!: (result: AiSkill) => void; vi.mocked(api.applySkillUpdate).mockImplementationOnce(() => new Promise(resolve => { apply = resolve; }));
    await click("确认更新"); await click("确认更新"); expect(api.applySkillUpdate).toHaveBeenCalledOnce(); await act(async () => apply(skill));
  });
  it("invalidates a failed/stale preview and never retries it automatically", async () => {
    vi.mocked(api.applySkillUpdate).mockRejectedValueOnce(Error("当前技能已变化，请重新预览")); await render(); await choose(); await click("确认更新");
    expect(host.textContent).toContain("当前技能已变化"); expect(api.applySkillUpdate).toHaveBeenCalledOnce(); expect(api.discardSkillUpdate).toHaveBeenCalledExactlyOnceWith(preview.token);
    expect(host.querySelector('[aria-label="技能更新预览"]')).toBeNull();
  });
  it("distinguishes a completed update from its subsequent catalog refresh failure", async () => {
    await render(); await choose(); vi.mocked(api.skills).mockRejectedValueOnce(Error("fixture read failed")); await click("确认更新");
    expect(host.textContent).toContain("技能已更新"); expect(host.textContent).toContain("更新已完成，但界面刷新失败"); expect(host.textContent).toContain("不要重复更新");
    expect(api.applySkillUpdate).toHaveBeenCalledOnce(); expect(host.querySelector('[aria-label="技能更新预览"]')).toBeNull();
  });
  it("discards a late preview after the settings component has been removed", async () => {
    let finish!: (result: AiSkillUpdatePreview) => void; vi.mocked(api.previewSkillUpdate).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await choose(); await act(async () => root.render(null)); await act(async () => finish(preview));
    expect(api.discardSkillUpdate).toHaveBeenCalledExactlyOnceWith(preview.token); expect(api.applySkillUpdate).not.toHaveBeenCalled(); expect(host.textContent).toBe("");
  });
  it("preserves the current preview when a replacement source chooser is cancelled", async () => {
    await render(); await choose(); vi.mocked(api.previewSkillUpdate).mockResolvedValueOnce(null); await choose("zip");
    expect(host.querySelector('[aria-label="技能更新预览"]')).not.toBeNull(); expect(api.applySkillUpdate).not.toHaveBeenCalled();
  });
});
