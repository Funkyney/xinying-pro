import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
import * as resolution from "../src/main/ai/skill-dependency-resolution";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), choose: vi.fn(), confirm: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showOpenDialog: electron.choose, showMessageBox: electron.confirm }, shell: {},
  ipcMain: { removeHandler: (channel: string) => electron.handlers.delete(channel), handle: (channel: string, handler: any) => electron.handlers.set(channel, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("trusted read-only Skill resolution lifecycle", () => {
  let root: string, source: string, ai: AiDirectorService, db: XinyingDatabase, release: () => void, frame: { url: string }, event: any, destroyed: boolean;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-resolution-ipc-")); source = path.join(root, "source"); fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: fixture\ndescription: Never execute\n---\n"); fs.writeFileSync(path.join(source, "main.cjs"), "throw Error('NEVER');"); fs.writeFileSync(path.join(source, "package.json"), '{"dependencies":{"fixture-absent":"*"}}');
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text }), new AiRuntime(path.join(root, "private"), () => path.join(root, "NO-ENGINE")), () => { throw Error("NO MODEL"); }, undefined, null);
    ai.skillManager.importDirectory(source); frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; destroyed = false; event = { sender: { id: 73 }, senderFrame: frame };
    release = registerAiIpc({ isDestroyed: () => destroyed, webContents: { id: 73, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
    electron.confirm.mockReset(); electron.choose.mockReset();
  });
  afterEach(async () => { release(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); expect(fs.realpathSync(root)).toBe(root); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-resolution-ipc-/); fs.rmSync(root, { recursive: true, force: true }); });
  const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
  const check = (id = randomUUID()) => call(IPC.aiSkillDependencyResolve, "fixture", "main.cjs", id);
  const hold = () => {
    const actual = resolution.resolveSkillDependencies; let finish!: () => void, signal: AbortSignal | undefined;
    vi.spyOn(resolution, "resolveSkillDependencies").mockImplementationOnce(async (target, options) => {
      signal = options?.signal; await new Promise<void>(resolve => { finish = resolve; }); return actual(target, options);
    }); return { finish: () => finish(), signal: () => signal };
  };
  it("uses the real runtime without closing an idle engine, native approval, source selection, model or jobs", async () => {
    const close = vi.spyOn(ai, "close"), result = await check(); expect(result).toMatchObject({ status: "completed", script: "main.cjs" }); expect(result.packages[0].state).toBe("missing");
    expect(close).not.toHaveBeenCalled(); expect(electron.confirm).not.toHaveBeenCalled(); expect(electron.choose).not.toHaveBeenCalled(); expect(ai.status().running).toBe(false);
    expect(fs.readFileSync(path.join(source, "main.cjs"), "utf8")).toContain("NEVER");
  });
  it.each(["other-window", "subframe", "remote-page"])("rejects %s before starting or cancelling a probe", async kind => {
    const spy = vi.spyOn(resolution, "resolveSkillDependencies"), stop = vi.spyOn(ai, "stopSkillDependencyResolution");
    if (kind === "other-window") event.sender.id = 5; if (kind === "subframe") event.senderFrame = { ...frame }; if (kind === "remote-page") frame.url = "https://blueaivideo.com/home";
    await expect(check()).rejects.toThrow("无权"); await expect(call(IPC.aiSkillDependencyStop, randomUUID())).rejects.toThrow("无权"); expect(spy).not.toHaveBeenCalled(); expect(stop).not.toHaveBeenCalled();
  });
  it("validates names, selected paths and request IDs before a subprocess", async () => {
    const spy = vi.spyOn(resolution, "resolveSkillDependencies");
    for (const args of [["../fixture", "main.cjs", randomUUID()], ["fixture", "../main.cjs", randomUUID()], ["fixture", "main.cjs", "not-a-uuid"], ["fixture", "missing.py", randomUUID()]]) await expect(call(IPC.aiSkillDependencyResolve, ...args)).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
  it("keeps mutation excluded, cancels only a matching request and releases after actual completion", async () => {
    const pendingProbe = hold(), id = randomUUID(), pending = check(id); await vi.waitFor(() => expect(pendingProbe.signal()).toBeDefined());
    await expect(ai.changeSkills(() => ai.skillManager.remove("fixture"))).rejects.toThrow("管理技能"); await expect(check()).rejects.toThrow("等待当前操作");
    await call(IPC.aiSkillDependencyStop, randomUUID()); expect(pendingProbe.signal()!.aborted).toBe(false);
    await call(IPC.aiSkillDependencyStop, id); expect(pendingProbe.signal()!.aborted).toBe(true); pendingProbe.finish(); await expect(pending).rejects.toThrow("停止");
    expect((await check()).status).toBe("completed");
  });
  it("rejects a result after package metadata changes rather than retaining stale readiness", async () => {
    const pendingProbe = hold(), pending = check(); await vi.waitFor(() => expect(pendingProbe.signal()).toBeDefined());
    fs.appendFileSync(path.join(ai.skillManager.skillRoot, "fixture/package.json"), "\n"); pendingProbe.finish(); await expect(pending).rejects.toThrow("变化");
  });
  it.each(["navigation", "destroy", "shutdown"])("does not adopt results after %s", async action => {
    const pendingProbe = hold(), pending = check(); await vi.waitFor(() => expect(pendingProbe.signal()).toBeDefined());
    let closing: Promise<void> | undefined;
    if (action === "navigation") frame.url = "https://blueaivideo.com/home"; if (action === "destroy") destroyed = true; if (action === "shutdown") closing = ai.shutdown();
    pendingProbe.finish(); await expect(pending).rejects.toThrow(); await closing;
  });
});
