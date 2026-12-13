import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiGenerationTargetService } from "../src/main/ai/generation-target";
import type { AiDirectorService } from "../src/main/ai/service";

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => Promise<any>>(),
  showMessageBox: vi.fn(),
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
}));
vi.mock("electron", () => ({
  BrowserWindow: class {},
  dialog: {
    showMessageBox: electron.showMessageBox,
    showOpenDialog: electron.showOpenDialog,
    showSaveDialog: electron.showSaveDialog,
  },
  shell: { trashItem: vi.fn() },
  ipcMain: {
    removeHandler: (channel: string) => electron.handlers.delete(channel),
    handle: (channel: string, handler: any) => electron.handlers.set(channel, handler),
  },
}));

import { registerAiIpc } from "../src/main/ai/ipc";

describe("AI Director auto-approves generation without native confirmation dialogs", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, store: AiStore;
  let runs: AiGenerationSubmissionService, targets: AiGenerationTargetService;
  let cleanup: (() => void) | undefined, id: string, event: any;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-auto-approve-"));
    const paths = createAppPaths(path.join(root, "data"));
    db = new XinyingDatabase(paths.databasePath);
    core = new XinyingService(db, paths);
    const project = core.createProject({
      name: "目标项目",
      mode: "text-to-video",
      platformWorkspaceId: "space",
      platformProjectId: "catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session",
    });
    store = new AiStore(db, { available: () => false, encrypt: (x) => x, decrypt: (x) => x });
    id = store.create(project.id).conversation.id;
    const workspace = new AiWorkspaceService(store, db);
    const plans = new AiGenerationPlanService(store, workspace, core);
    plans.save(id, { prompt: "日落海浪镜头", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    targets = new AiGenerationTargetService(store, core);
    runs = new AiGenerationSubmissionService(store, workspace, plans, core, {
      ensureAppReady: async () => ({ ready: true }),
      timeoutMs: 1000,
      sleep: async () => {
        core.listJobsByKind("generation").filter((job) => job.status === "queued")
          .forEach((job) => core.updateJob(job.id, { status: "running", platformTaskId: `official:fixture-${job.id}` }));
      },
    });
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    const win = {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      show: vi.fn(),
      restore: vi.fn(),
      focus: vi.fn(),
      webContents: { id: 19, mainFrame: frame, send: vi.fn() },
    } as unknown as BrowserWindow;
    event = { sender: { id: 19 }, senderFrame: frame };
    electron.showMessageBox.mockReset();

    const chatResults = {
      quickEdit: vi.fn(async (_c: string, _s: string, _r: string, _i: any, confirm: (d: string) => Promise<boolean>, check: () => void) => {
        check();
        return { submitted: await confirm("detail"), pending: false };
      }),
      reedit: vi.fn(async (_c: string, _s: string, _r: string, _i: any, confirm: (d: string) => Promise<boolean>, check: () => void) => {
        check();
        return { submitted: await confirm("detail"), pending: false };
      }),
    };
    const ai = Object.assign(new EventEmitter(), {
      store,
      workspace,
      chatGenerations: chatResults,
      attachments: new AiAttachmentService(store, workspace),
      generationPlans: plans,
      generationSubmissions: runs,
      generationTargets: targets,
      saveModels: (models: any[], providerId?: string) => { store.saveModels(models, providerId); return { savedModels: store.savedModels() }; },
      cancelSkillChanges: vi.fn(),
    });
    cleanup = registerAiIpc(win, ai as unknown as AiDirectorService);
  });

  afterEach(async () => {
    cleanup?.();
    await Promise.all([runs.shutdown(), targets.shutdown()]);
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("round-trips the renderer's complete saved-model metadata through trusted IPC", async () => {
    db.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run("ai_director_api_v1", JSON.stringify({ baseUrl: "https://fixture.example.test/v1", encryptedKey: "" }), new Date().toISOString());
    const save = electron.handlers.get(IPC.aiSaveModels)!;
    const input = [{ id: "gpt-6.2-sol", label: "导演模型", api: "openai-responses", reasoning: true, efforts: ["low", "high"], contextWindow: 128000, maxTokens: 8192, vision: true }];
    const first = await save(event, input, "default");
    const again = await save(event, first.savedModels, "default");
    expect(again.savedModels).toEqual(first.savedModels);
    expect(again.savedModels[0].label).toBe("导演模型");
  });

  it("submits plan, repeats batch, and quick-edits without invoking showMessageBox", async () => {
    const submit = electron.handlers.get(IPC.aiGenerationPlanSubmit)!;
    const first = await submit(event, id, 1, true);
    await runs.drain();
    expect(first.id).toBeTruthy();
    expect(electron.showMessageBox).not.toHaveBeenCalled();

    const repeat = electron.handlers.get(IPC.aiGenerationPlanRepeat)!;
    const repeated = await repeat(event, id, 1, first.id, true);
    await runs.drain();
    expect(repeated.submission.repeatedFromSubmissionId).toBe(first.id);
    expect(electron.showMessageBox).not.toHaveBeenCalled();

    const quickEdit = electron.handlers.get(IPC.aiChatImageQuickEdit)!;
    const qeRes = await quickEdit(event, id, randomUUID(), "res-1", {
      requestId: randomUUID(),
      prompt: "改为蓝天",
      modelName: "Seedream 5.5",
      aspectRatio: "1:1",
      resolution: "2K",
    });
    expect(qeRes).toEqual({ submitted: true, pending: false });
    expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
});

