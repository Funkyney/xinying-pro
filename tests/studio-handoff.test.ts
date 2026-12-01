// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, StudioHandoff } from "../src/shared/contracts";
import { recoverProjectDraft } from "../src/shared/project-draft";
import { assertStudioHandoffReady, reconcileStudioHandoffs, rememberStudioGenerationCount, studioGenerationCount, studioHandoffCursor } from "../src/renderer/studio-handoff";

const projectId = "project";
const draftKey = `xinying:studio-draft:v1:${projectId}`;
const countKey = `xinying:studio-count:v1:${projectId}`;
const pendingKey = `xinying:studio-handoff-pending:v1:${projectId}`;
const plan: StudioHandoff = { id: "apply", backupId: "apply", sequence: 1, kind: "plan", count: 3 };
const restore: StudioHandoff = { id: "restore", backupId: "restore", restoredBackupId: "apply", sequence: 2, kind: "restore" };
const recovery = (prompt: string, receipt?: StudioHandoff) => JSON.stringify({ version: 1, projectId, editId: prompt, base: { prompt: "数据库原文" }, value: { prompt }, handoffId: receipt?.id ?? null, handoffSequence: receipt?.sequence ?? 0 });
const project = (receipt?: StudioHandoff) => ({ id: projectId, studioHandoff: receipt } as Project);
const reconcile = (target = restore, entries = [plan, restore]) => reconcileStudioHandoffs(project(target), async after => ({ items: entries.filter(item => item.sequence > after), head: target.sequence }));
const originalDraft = recovery("原稿的最后一句");
const replacementDraft = recovery("填入后尚未保存的输入", plan);
async function beforeRestore() {
  localStorage.setItem(draftKey, originalDraft); localStorage.setItem(countKey, "7");
  await reconcile(plan); localStorage.setItem(draftKey, replacementDraft); localStorage.setItem(countKey, "5");
}
function expectRestored() {
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toMatchObject({ handoffId: "restore", handoffSequence: 2, value: { prompt: "原稿的最后一句" } });
  expect(studioGenerationCount(projectId)).toBe(7); expect(studioHandoffCursor(projectId)).toEqual({ id: "restore", sequence: 2 });
  expect(localStorage.getItem(pendingKey)).toBeNull(); expect(localStorage.getItem("xinying:studio-before-plan:restore")).toBe(replacementDraft);
  expect(localStorage.getItem("xinying:studio-count-before-plan:restore")).toBe("5"); expect(() => assertStudioHandoffReady(project(restore))).not.toThrow();
}

beforeEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
describe("SQLite/browser workbench handoff reconciliation", () => {
  it("replays a committed restore before loading stale cache and keeps replay idempotent", async () => {
    await beforeRestore(); await reconcile(); expectRestored();
    const newer = recovery("恢复之后的新输入", restore); localStorage.setItem(draftKey, newer); localStorage.setItem(countKey, "9");
    await reconcile(); expect(localStorage.getItem(draftKey)).toBe(newer); expect(studioGenerationCount(projectId)).toBe(9);
    expect(localStorage.getItem("xinying:studio-before-plan:restore")).toBe(replacementDraft);
  });
  it("replays multiple missed backend commits in order, including their browser-only draft/count archives", async () => {
    localStorage.setItem(draftKey, originalDraft); localStorage.setItem(countKey, "7");
    await reconcile();
    expect(JSON.parse(localStorage.getItem(draftKey)!).value.prompt).toBe("原稿的最后一句"); expect(studioGenerationCount(projectId)).toBe(7);
    expect(localStorage.getItem("xinying:studio-before-plan:apply")).toBe(originalDraft);
    expect(localStorage.getItem("xinying:studio-before-plan:restore")).toBe("null");
    const undo: StudioHandoff = { id: "undo", backupId: "undo", restoredBackupId: "restore", kind: "restore", sequence: 3 };
    await reconcile(undo, [plan, restore, undo]); expect(localStorage.getItem(draftKey)).toBeNull(); expect(studioGenerationCount(projectId)).toBe(3);
  });
  it.each(["before", "after"] as const)("recovers from interruption %s every browser write without losing either draft", async timing => {
    // journal, two immutable archives, restored draft, count, commit marker,
    // and journal removal are each independent localStorage operations.
    for (let at = 1; at <= 7; at++) {
      localStorage.clear(); await beforeRestore();
      const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem; let writes = 0;
      const perform = (operation: () => void) => {
        const crash = ++writes === at;
        if (crash && timing === "before") throw Error("fixture renderer crash");
        operation();
        if (crash && timing === "after") throw Error("fixture renderer crash");
      };
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) { perform(() => set.call(this, key, value)); });
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (key) { perform(() => remove.call(this, key)); });
      await expect(reconcile()).rejects.toThrow("fixture renderer crash"); vi.restoreAllMocks();
      // A fresh process re-reads only durable storage and the backend log.
      await reconcile(); expectRestored();
    }
  });
  it("does not replay a committed journal over later input if its cleanup was interrupted", async () => {
    await beforeRestore(); const remove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (key) { if (key === pendingKey) throw Error("fixture cleanup crash"); remove.call(this, key); });
    await expect(reconcile()).rejects.toThrow("fixture cleanup crash"); vi.restoreAllMocks();
    const newer = recovery("已经恢复后的新输入", restore); localStorage.setItem(draftKey, newer);
    await reconcile(); expect(localStorage.getItem(draftKey)).toBe(newer); expect(localStorage.getItem(pendingKey)).toBeNull();
  });
  it("blocks the editor during an incomplete browser handoff", async () => {
    await beforeRestore(); const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) { if (key === countKey) throw Error("storage full"); set.call(this, key, value); });
    await expect(reconcile()).rejects.toThrow("storage full"); vi.restoreAllMocks();
    expect(() => assertStudioHandoffReady(project(restore))).toThrow("正在核对");
    rememberStudioGenerationCount(projectId, 19, plan.id); expect(studioGenerationCount(projectId)).toBe(5);
    await reconcile(); expectRestored();
  });
  it("handles concurrent refreshes without double archiving or clearing newer input", async () => {
    await beforeRestore(); await Promise.all([reconcile(), reconcile()]); expectRestored();
    expect(await reconcileStudioHandoffs(project(plan), async () => { throw Error("must not fetch an old log"); })).toBe(false);
    expectRestored();
  });
  it("rejects a missing log entry, cursor corruption or archive conflict without adopting stale recovery", async () => {
    localStorage.setItem(draftKey, originalDraft);
    await expect(reconcile(restore, [restore])).rejects.toThrow("不连续"); expect(localStorage.getItem(draftKey)).toBe(originalDraft);
    localStorage.setItem("xinying:studio-handoff-applied:v1:project", "broken"); await expect(reconcile()).rejects.toThrow();
    localStorage.removeItem("xinying:studio-handoff-applied:v1:project"); localStorage.setItem("xinying:studio-before-plan:apply", "更早的备份");
    await expect(reconcile(plan)).rejects.toThrow("归档冲突"); expect(localStorage.getItem(draftKey)).toBe(originalDraft);
  });
  it("rejects recovery from an old editor epoch even if the draft key was written late", () => {
    const remote = { ...project(restore), prompt: "恢复后的数据库内容", portraitIds: [], materialOrder: [] } as unknown as Project;
    expect(recoverProjectDraft(remote, JSON.parse(replacementDraft)).prompt).toBe("恢复后的数据库内容");
  });
});
