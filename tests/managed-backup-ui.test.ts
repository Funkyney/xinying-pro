// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManagedBackupProgress, ManagedBackupSettings } from "../src/renderer/ManagedBackupSettings";
import { MANAGED_BACKUP_COVERAGE, type ManagedBackupApi, type ManagedBackupState, type ManagedBackupInspectionState, type ManagedBackupInspectionReport } from "../src/shared/managed-backup";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, api: ManagedBackupApi, listener: (state: ManagedBackupState) => void;
let inspectionListener: (state: ManagedBackupInspectionState) => void;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { state: vi.fn().mockResolvedValue({ phase: "idle", message: "" }), createAndQuit: vi.fn().mockResolvedValue(undefined), cancel: vi.fn().mockResolvedValue(undefined),
    inspectionState: vi.fn().mockResolvedValue({ phase: "idle", message: "" }), inspect: vi.fn().mockResolvedValue(undefined), cancelInspection: vi.fn().mockResolvedValue(undefined),
    onInspectionState: callback => { inspectionListener = callback; return vi.fn(); },
    exit: vi.fn().mockResolvedValue(undefined), dismiss: vi.fn().mockResolvedValue(undefined), onState: callback => { listener = callback; return vi.fn(); } };
  window.xinying = { backup: api } as XinyingApi;
});

const reviewReport = (): ManagedBackupInspectionReport => ({ directory: "C:\\synthetic\\备份", backupId: "a877a158-0384-40b3-b7ae-a4e9583ad87a", createdAt: "2026-11-29T00:00:00Z", checkedAt: "2026-11-29T01:00:00Z", formatVersion: 1,
  files: 2, directories: 0, bytes: 50, manifestSha256: "a".repeat(64), unrecognizedCount: 3,
  coverage: Object.keys(MANAGED_BACKUP_COVERAGE).map(kind => ({ kind: kind as keyof typeof MANAGED_BACKUP_COVERAGE, present: kind === "database" || kind === "recovery", files: kind === "database" || kind === "recovery" ? 1 : 0, directories: 0, bytes: kind === "database" ? 40 : kind === "recovery" ? 10 : 0 })),
  scope: "managed-state-not-complete-app", activation: "review-required-no-replay", permitsActivation: false, encrypted: false });

describe("read-only archive inspection settings", () => {
  it("does not inspect automatically, displays honest scope and never opens a shutdown modal", async () => {
    await act(async () => root.render(createElement(ManagedBackupSettings)));
    expect(api.inspect).not.toHaveBeenCalled(); await act(async () => button("选择已有备份").click()); expect(api.inspect).toHaveBeenCalledOnce();
    await act(async () => inspectionListener({ phase: "passed", message: "核对通过，不是完整恢复", directory: reviewReport().directory, report: reviewReport() }));
    expect(host.textContent).toContain("Skill 与版本副本"); expect(host.textContent).toContain("未包含"); expect(host.textContent).toContain("3 项源目录条目");
    expect(host.textContent).toContain("此旧格式不含选定界面恢复草稿"); expect(host.textContent).toContain("不证明来源可信"); expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(api.createAndQuit).not.toHaveBeenCalled(); expect(api.exit).not.toHaveBeenCalled();
  });
  it("keeps stop available while checking, removes old success and cancels on collapse", async () => {
    await act(async () => root.render(createElement(ManagedBackupSettings)));
    await act(async () => { host.querySelector("details")!.open = true; });
    await act(async () => inspectionListener({ phase: "checking", message: "正在核对", entriesChecked: 7, bytes: 100 }));
    expect(button("选择位置").disabled).toBe(true); expect(host.textContent).toContain("7 项");
    await act(async () => button("停止核对").click()); expect(api.cancelInspection).toHaveBeenCalledOnce();
    await act(async () => { const details = host.querySelector("details")!; const toggled = new Promise(resolve => details.addEventListener("toggle", resolve, { once: true })); details.open = false; await toggled; });
    expect(api.cancelInspection).toHaveBeenCalledTimes(2);
    await act(async () => inspectionListener({ phase: "stopping", message: "正在停止核对" })); expect(button("正在停止核对").disabled).toBe(true);
    await act(async () => inspectionListener({ phase: "failed", message: "文件核对未通过" }));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("核对未通过"); expect(host.querySelector('[aria-label="备份覆盖范围"]')).toBeNull();
  });
  it("ignores a stale initial snapshot and cancels active work on unmount", async () => {
    let resolve!: (state: ManagedBackupInspectionState) => void;
    vi.mocked(api.inspectionState).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await act(async () => root.render(createElement(ManagedBackupSettings)));
    await act(async () => inspectionListener({ phase: "checking", message: "当前核对" }));
    await act(async () => resolve({ phase: "passed", message: "过期结果", report: reviewReport() })); expect(host.textContent).not.toContain("过期结果");
    await act(async () => root.render(null)); expect(api.cancelInspection).toHaveBeenCalledOnce();
  });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.includes(text))!;

describe("managed backup settings and non-inert progress", () => {
  it("uses a collapsed, honest managed-scope entry and performs no backup until clicked", async () => {
    await act(async () => root.render(createElement(ManagedBackupSettings)));
    expect(host.querySelector("details")?.open).toBe(false); expect(host.textContent).toContain("不是完整 App 备份"); expect(host.textContent).toContain("未额外加密");
    expect(api.createAndQuit).not.toHaveBeenCalled(); await act(async () => button("选择位置").click()); expect(api.createAndQuit).toHaveBeenCalledOnce();
  });
  it("keeps cancellation outside an inert root and preserves a failed backup's explicit exit", async () => {
    await act(async () => root.render(createElement(ManagedBackupProgress))); host.inert = true;
    await act(async () => listener({ phase: "copy", message: "正在复制", directory: "C:\\synthetic\\备份", files: 3, bytes: 4096 }));
    const dialog = document.querySelector('[role="dialog"]')!; expect(host.contains(dialog)).toBe(false); expect(dialog.textContent).toContain("不是整体百分比");
    expect(document.activeElement).toBe(button("取消备份")); await act(async () => button("取消备份").click()); expect(api.cancel).toHaveBeenCalledOnce();
    await act(async () => listener({ phase: "stopping", message: "正在停止" })); expect(button("正在停止").disabled).toBe(true);
    await act(async () => listener({ phase: "failed", paused: true, message: "目录保留" })); expect(document.activeElement).toBe(button("退出心影Pro"));
    await act(async () => button("退出心影Pro").click()); expect(api.exit).toHaveBeenCalledOnce(); expect(api.dismiss).not.toHaveBeenCalled();
  });
  it("offers a return path to fix a draft when the backend has not stopped", async () => {
    await act(async () => root.render(createElement(ManagedBackupProgress)));
    await act(async () => listener({ phase: "failed", paused: false, message: "草稿未保存" }));
    await act(async () => button("返回设置处理草稿").click()); expect(api.dismiss).toHaveBeenCalledOnce(); expect(api.exit).not.toHaveBeenCalled();
    await act(async () => listener({ phase: "idle", message: "" })); expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("ignores a late initial state that would erase current backup progress", async () => {
    let resolve!: (state: ManagedBackupState) => void; vi.mocked(api.state).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await act(async () => root.render(createElement(ManagedBackupProgress)));
    await act(async () => listener({ phase: "verify", message: "正在核对最新备份" }));
    await act(async () => resolve({ phase: "idle", message: "" })); expect(document.querySelector('[role="dialog"]')?.textContent).toContain("正在核对最新备份");
  });
});
