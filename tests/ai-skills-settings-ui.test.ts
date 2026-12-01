// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSkillsSettings } from "../src/renderer/AiSkillsSettings";
import type { AiApi, AiSkill, AiSkillBackupPage } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let root: Root, host: HTMLDivElement, api: AiApi, records: AiSkill[];
let backups: AiSkillBackupPage;
const backup = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const healthy = (): AiSkill => ({ name: "healthy-fixture", description: "Isolated usable Skill", version: "1", enabled: true, path: "/fixture/healthy/SKILL.md", source: "/fixture/source", license: "MIT", fileCount: 3, totalBytes: 120, missingReferences: [], previousVersions: [], hasScripts: false });
const broken = (): AiSkill => ({ ...healthy(), name: "broken-fixture", enabled: false, version: "不可用", fileCount: 0, totalBytes: 0, previousVersions: [backup], loadError: "子技能 YAML 元信息损坏" });
const render = () => act(async () => root.render(createElement(AiSkillsSettings)));
const click = (label: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!.click());
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("confirm", vi.fn(() => true));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); records = [broken(), healthy()];
  backups = { items: [{ name: "broken-fixture", versionId: backup, installed: true }], nextCursor: null };
  api = { skills: vi.fn(async () => structuredClone(records)), importSkill: vi.fn(async () => null),
    skillBackups: vi.fn(async () => structuredClone(backups)),
    inspectSkillBackup: vi.fn(async (name: string, versionId: string) => ({ name, versionId, skill: { ...healthy(), name }, current: { installed: records.some(skill => skill.name === name), version: null, enabled: false }, token: "a".repeat(64) })),
    restoreSkillBackup: vi.fn(async () => { records = [{ ...healthy(), name: "broken-fixture" }, ...records.filter(item => item.name !== "broken-fixture")]; return records; }),
    setSkillEnabled: vi.fn(), rollbackSkill: vi.fn(async () => { records[0] = { ...healthy(), name: "broken-fixture" }; return records; }),
    removeSkill: vi.fn(async name => { records = records.filter(skill => skill.name !== name); return records; }) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("unavailable Skill repair controls", () => {
  it("isolates a damaged Skill, disables enable, keeps repair actions, and does not claim verified zero-file counts", async () => {
    await render(); const [bad, good] = [...host.querySelectorAll("article")];
    expect(bad.querySelector<HTMLInputElement>('input[type="checkbox"]')).toMatchObject({ disabled: true, checked: false });
    expect(good.querySelector<HTMLInputElement>('input[type="checkbox"]')).toMatchObject({ disabled: false, checked: true });
    expect(bad.querySelector('[role="alert"]')!.textContent).toContain("其他技能不受影响"); expect(bad.textContent).not.toContain("0 个文件");
    expect(bad.querySelector<HTMLSelectElement>("select")!.disabled).toBe(false); expect(bad.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
    expect(api.rollbackSkill).not.toHaveBeenCalled(); expect(api.setSkillEnabled).not.toHaveBeenCalled();
  });
  it("repairs only the explicitly selected backup and refreshes the actual restored version", async () => {
    await render(); const select = host.querySelector<HTMLSelectElement>("select")!;
    await act(async () => { select.value = backup; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(api.inspectSkillBackup).toHaveBeenCalledExactlyOnceWith("broken-fixture", backup); expect(api.restoreSkillBackup).not.toHaveBeenCalled();
    await click("恢复此备份"); expect(api.restoreSkillBackup).toHaveBeenCalledExactlyOnceWith("broken-fixture", backup, "a".repeat(64)); expect(api.rollbackSkill).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull(); expect(host.textContent).toContain("技能已从备份恢复"); expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  });
  it("refreshes after a failed import without retrying the import or hiding its error", async () => {
    records = [healthy()]; vi.mocked(api.importSkill).mockRejectedValueOnce(Error("子技能无效，旧版保留")); await render(); await click("导入文件夹");
    expect(api.importSkill).toHaveBeenCalledExactlyOnceWith("folder"); expect(api.skills).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("旧版保留"); expect(host.querySelector<HTMLInputElement>("input")!.checked).toBe(true);
  });
  it("can uninstall a damaged Skill only after confirmation and explains how to access retained backups", async () => {
    await render(); vi.mocked(confirm).mockReturnValueOnce(false); await click("卸载"); expect(api.removeSkill).not.toHaveBeenCalled();
    await click("卸载"); expect(api.removeSkill).toHaveBeenCalledExactlyOnceWith("broken-fixture");
    expect(host.querySelectorAll("article")).toHaveLength(1); expect(host.textContent).toContain("保留备份与恢复"); expect(host.textContent).toContain("无需重新导入原始文件夹");
  });
  it("blocks repeated actions while a native import is still unresolved", async () => {
    let finish!: () => void; vi.mocked(api.importSkill).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(null); }));
    await render(); await click("导入 ZIP"); await click("导入 ZIP"); expect(api.importSkill).toHaveBeenCalledOnce();
    expect([...host.querySelectorAll<HTMLButtonElement>("button")].every(button => button.disabled)).toBe(true);
    await act(async () => finish()); expect(host.textContent).not.toContain("技能压缩包已完整导入");
  });
  it("updates a toggle immediately while IPC saves, then restores verified state on failure", async () => {
    records = [healthy()]; let fail!: (error: Error) => void;
    vi.mocked(api.setSkillEnabled).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    await render(); await act(async () => host.querySelector<HTMLInputElement>("input")!.click());
    expect(host.querySelector<HTMLInputElement>("input")).toMatchObject({ checked: false, disabled: true });
    expect(api.setSkillEnabled).toHaveBeenCalledExactlyOnceWith("healthy-fixture", false);
    await act(async () => fail(Error("fixture failed to save toggle")));
    expect(host.querySelector<HTMLInputElement>("input")).toMatchObject({ checked: true, disabled: false });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("failed to save");
  });
  const expand = () => act(async () => { const details = host.querySelector<HTMLDetailsElement>(".ai-skill-backups")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
  it("keeps backup discovery collapsed and lazy, including for an empty active catalog", async () => {
    records = []; backups.items[0].installed = false; await render(); expect(host.querySelector<HTMLDetailsElement>("details")!.open).toBe(false);
    expect(api.skillBackups).not.toHaveBeenCalled(); expect(api.inspectSkillBackup).not.toHaveBeenCalled(); await expand();
    expect(api.skillBackups).toHaveBeenCalledOnce(); expect(host.textContent).toContain("当前未安装"); expect(host.querySelectorAll("article")).toHaveLength(0);
    await click("校验并查看"); expect(api.inspectSkillBackup).toHaveBeenCalledOnce(); expect(host.textContent).toContain("当前未安装，可直接恢复");
  });
  it("does not show success or retry when native restore was cancelled", async () => {
    await render(); await expand(); await click("校验并查看"); vi.mocked(api.restoreSkillBackup).mockResolvedValueOnce(null); await click("恢复此备份");
    expect(api.restoreSkillBackup).toHaveBeenCalledOnce(); expect(host.textContent).not.toContain("技能已从备份恢复"); expect(host.querySelector('[role="alert"]')!.textContent).toContain("未加载");
  });
  it("shows invalid backup diagnostics without a restore action or an implicit enable", async () => {
    vi.mocked(api.inspectSkillBackup).mockResolvedValueOnce({ name: "broken-fixture", versionId: backup, skill: null, current: { installed: false, version: null, enabled: null }, token: null, error: "备份子技能损坏" });
    await render(); await expand(); await click("校验并查看"); const panel = host.querySelector('[aria-label="所选技能备份"]')!;
    expect(panel.textContent).toContain("备份不可恢复"); expect(panel.querySelector("button")).toBeNull(); expect(api.setSkillEnabled).not.toHaveBeenCalled();
  });
  it("pages discovery only on explicit request and does not treat order as a backup date", async () => {
    backups.nextCursor = "broken-fixture/" + backup; await render(); await expand();
    vi.mocked(api.skillBackups).mockResolvedValueOnce({ items: [{ name: "second-fixture", versionId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff", installed: false }], nextCursor: null });
    expect(api.skillBackups).toHaveBeenCalledOnce(); await click("更多备份"); expect(api.skillBackups).toHaveBeenLastCalledWith("broken-fixture/" + backup);
    expect(host.querySelectorAll("li")).toHaveLength(2); expect(host.textContent).toContain("不代表时间顺序");
  });
  it("exposes restore failure, refreshes actual state, and requires a new inspection instead of replaying", async () => {
    await render(); await expand(); await click("校验并查看"); vi.mocked(api.restoreSkillBackup).mockRejectedValueOnce(Error("备份或当前技能已变化"));
    await click("恢复此备份"); expect(api.restoreSkillBackup).toHaveBeenCalledOnce(); expect(host.textContent).toContain("备份或当前技能已变化");
    expect(host.querySelector('[aria-label="所选技能备份"]')).toBeNull(); expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
  });
  it("does not misreport a completed restore as failed when its following catalog read fails", async () => {
    await render(); await expand(); await click("校验并查看"); vi.mocked(api.skills).mockRejectedValueOnce(Error("fixture catalog read failed"));
    await click("恢复此备份"); expect(api.restoreSkillBackup).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("技能已从备份恢复"); expect(host.textContent).toContain("操作已完成，但界面刷新失败"); expect(host.textContent).toContain("不要重复执行");
    expect(host.querySelector('[aria-label="所选技能备份"]')).toBeNull();
  });
});
