#!/usr/bin/env node
import path from "node:path";
import { Command, CommanderError } from "commander";
import type {
  CliEnvelope,
  DirectorRunPreparation,
  GenerationBatch,
  PlatformCatalogSnapshot,
  PlatformResult,
  PlatformProjectCreateInput,
  PortraitAgeGroup,
  PortraitApplicationScope,
  PortraitEthnicity,
  PortraitGender,
  PortraitMetadataInput,
  ProjectInput,
  ProjectMode,
  ReferenceRole,
} from "../shared/contracts";
import { loadDirectorManifest } from "../core/director-manifest";
import { createAppPaths } from "../core/paths";
import { XinyingDatabase } from "../core/database";
import { XinyingService } from "../core/service";
import { AppError, asAppError } from "../core/errors";
import { automationPortCandidates } from "../shared/automation-port";
import type { Browser } from "playwright-core";
import {
  compactBatch,
  compactCatalog,
  compactDirectorState,
  compactJob,
  compactPortrait,
  compactProject,
  compactReference,
} from "./compact";
import { runDirectorManifest } from "./director-run";
import { requireGenerationRequestId } from "../core/generation-batch-requests";
import { directorBatchApproval, directorManifestDigest } from "../core/director-batch";
import { manualSnapshotDigest } from "../core/generation-snapshot";
import { configurePackagedPreviewClient, localPreviewEndpoint } from "../shared/local-preview-profile";
import { configureProductionClient } from "../shared/production-profile";

const localPreview = configurePackagedPreviewClient(path.resolve(__dirname, "../.."), process.env);
if (!localPreview) configureProductionClient(path.resolve(__dirname, "../.."), process.env);

let currentCommand = "xinying";
let database: XinyingDatabase | null = null;
const commanderMessages: string[] = [];

function runtime() {
  const paths = createAppPaths();
  database = new XinyingDatabase(paths.databasePath);
  return { paths, database, service: new XinyingService(database, paths) };
}

function envelope<T>(ok: boolean, data?: T, error?: CliEnvelope["error"]): CliEnvelope<T> {
  return { ok, command: currentCommand, ...(data !== undefined ? { data } : {}), ...(error ? { error } : {}), timestamp: new Date().toISOString() };
}

function serializeEnvelope(value: CliEnvelope<unknown>): string {
  const json = JSON.stringify(value, null, 2);
  return process.env.XINYING_CLI_ASCII_JSON === "1"
    ? json.replace(/[\u0080-\uFFFF]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`)
    : json;
}

function output<T>(data: T): void {
  process.stdout.write(`${serializeEnvelope(envelope(true, data))}\n`);
}

function requireConfirm(confirm: boolean | undefined, action: string): void {
  if (!confirm) throw new AppError("CONFIRMATION_REQUIRED", `${action} 会改变心影或本地任务状态，请明确添加 --confirm`);
}

function parseBoolean(value: string): boolean {
  if (["true", "1", "yes", "on"].includes(value.toLowerCase())) return true;
  if (["false", "0", "no", "off"].includes(value.toLowerCase())) return false;
  throw new AppError("INVALID_BOOLEAN", `无法解析布尔值：${value}`);
}

function compactResult(result: PlatformResult) {
  return {
    id: result.id,
    projectId: result.projectId,
    source: result.source,
    mediaKind: result.mediaKind,
    name: result.name,
    platformTaskId: result.platformTaskId,
    promptPreview: result.prompt.slice(0, 160),
    outputUrl: result.outputUrl,
    previewUrl: result.previewUrl,
    outputPath: result.outputPath,
    marked: result.marked,
    available: result.available,
    createdAt: result.createdAt,
  };
}

type AppOperation = "app-ready" | "generation-options" | "platform-sync" | "platform-conversations" | "platform-open" | "platform-create" | "portrait-sync" | "portrait-delete" | "results-sync";

async function invokeRunningApp(operation: AppOperation, args: unknown[] = []): Promise<unknown> {
  const { chromium } = await import("playwright-core");
  const previewEndpoint = localPreview ? localPreviewEndpoint(localPreview) : null;
  const endpoints = localPreview ? (previewEndpoint ? [previewEndpoint] : []) : automationPortCandidates(createAppPaths().dataDir, process.env.XINYING_CDP_PORT).map(port => `http://127.0.0.1:${port}`);
  let remote: Browser | null = null;
  let connectionError: unknown;
  for (const endpoint of endpoints) {
    try {
      // Read/invoke the local bridge without overriding the user's focus,
      // media or download state (including a hidden optional WebContentsView).
      remote = await chromium.connectOverCDP(endpoint, { timeout: 3_500, noDefaults: true });
      break;
    } catch (error) {
      connectionError = error;
    }
  }
  if (!remote) throw new AppError("APP_NOT_RUNNING", "请先启动心影Pro APP，再执行需要官方 MCP 或上传组件的命令", connectionError);
  try {
    const renderer = remote.contexts().flatMap((context) => context.pages())
      .find((page) => page.url().startsWith("file:") || page.url().includes("127.0.0.1:5173"));
    if (!renderer) throw new AppError("APP_RENDERER_NOT_FOUND", "已连接 APP，但找不到心影Pro主界面");
    return await renderer.evaluate(async ({ operation: requested, args: values }) => {
      switch (requested) {
        case "app-ready": return { ready: Boolean(window.xinying?.jobs && window.xinying?.portraits) };
        case "generation-options": return window.xinying.generationCapabilities(values[0] as ProjectMode | undefined);
        case "platform-sync": return window.xinying.platformProjects.sync();
        case "platform-conversations": return window.xinying.platformProjects.conversations(String(values[0]));
        case "platform-open": return window.xinying.platformProjects.open(String(values[0]), values[1] ? String(values[1]) : undefined);
        case "platform-create": return window.xinying.platformProjects.create(values[0] as PlatformProjectCreateInput);
        case "portrait-sync": return window.xinying.portraits.sync(values[0] ? String(values[0]) : undefined);
        case "portrait-delete": return window.xinying.portraits.deletePlatform(String(values[0]), values[1] as string[]);
        case "results-sync": return window.xinying.results.sync(String(values[0]), values[1] === "project" ? "project" : "personal");
      }
    }, { operation, args });
  } finally {
    await remote.close().catch(() => undefined);
  }
}

const program = new Command();
program
  .name("xinying")
  .description("心影Pro Codex 友好命令行；所有输出均为 JSON")
  .version("0.5.0")
  .exitOverride()
  .configureOutput({
    writeOut: (value) => commanderMessages.push(value),
    writeErr: (value) => commanderMessages.push(value),
  })
  .hook("preAction", (_thisCommand, actionCommand) => {
    const parts: string[] = [];
    let cursor: Command | null = actionCommand;
    while (cursor) {
      parts.unshift(cursor.name());
      cursor = cursor.parent;
    }
    currentCommand = parts.join(" ");
  });

program.command("generation-options")
  .description("只读读取官方模型目录及当前 MCP 选项映射；不改草稿、不上传、不生成")
  .option("--mode <mode>", "text-to-video / image-to-video / reference-to-video / first-last-frame / image-generation", "reference-to-video")
  .action(async (options) => {
    if (!["text-to-video", "image-to-video", "reference-to-video", "first-last-frame", "image-generation"].includes(options.mode)) {
      throw new AppError("OFFICIAL_MODEL_MODE", "生成模式无效，未查询其他模型");
    }
    output(await invokeRunningApp("generation-options", [options.mode]));
  });

const project = program.command("project").description("管理本地项目");
project.command("list").description("列出项目").option("--full", "返回完整项目数据").action((options) => {
  const projects = runtime().service.listProjects();
  output(options.full ? projects : projects.map(compactProject));
});
project.command("show").argument("<id>").description("读取项目及参考素材").option("--full", "返回完整提示词与素材数据").action((id: string, options) => {
  const { service } = runtime();
  const selected = service.getProject(id);
  const references = service.listReferences(id);
  output(options.full
    ? { project: selected, references }
    : { project: compactProject(selected), references: references.map(compactReference) });
});
project.command("create")
  .requiredOption("--name <name>", "项目名称")
  .option("--description <text>", "项目说明")
  .option("--mode <mode>", "生成模式", "reference-to-video")
  .option("--prompt <text>", "提示词", "")
  .option("--model <name>", "心影模型名称", "Seedance 2.5 全能参考")
  .option("--platform-url <url>", "绑定的心影 avpAgent 会话链接", "")
  .option("--platform-workspace-id <id>", "绑定的心影空间目录 ID", "")
  .option("--platform-project-id <id>", "绑定的心影项目目录 ID", "")
  .option("--aspect-ratio <ratio>", "画幅", "16:9")
  .option("--duration <seconds>", "时长", "5")
  .option("--resolution <value>", "分辨率；auto 表示沿用心影当前值", "auto")
  .option("--audio <boolean>", "是否生成声音", "true")
  .option("--video-format <format>", "Seedance 2.5 输出格式：mp4 或 mov", "mp4")
  .option("--network <boolean>", "Seedance 2.0 / 2.5 是否开启联网搜索", "true")
  .option("--auto-portrait-audit <boolean>", "使用心影官方自动图片人像审核")
  .option("--prompt-optimizer <boolean>", "提示词优化")
  .option("--draft <boolean>", "480P MP4 样片模式")
  .option("--smart-balance <boolean>", "智能均衡模式")
  .option("--portrait-ids <ids>", "心影已同步虚拟人像 ID，逗号分隔", "")
  .option("--material-order <keys>", "最终素材顺序，逗号分隔；使用 portrait:<id> 或 reference:<id>", "")
  .action((options) => {
    const input: ProjectInput = {
      name: options.name,
      description: options.description,
      mode: options.mode,
      prompt: options.prompt,
      modelName: options.model,
      platformUrl: options.platformUrl,
      platformWorkspaceId: options.platformWorkspaceId,
      platformProjectId: options.platformProjectId,
      aspectRatio: options.aspectRatio,
      duration: Number(options.duration),
      resolution: options.resolution,
      audioEnabled: parseBoolean(options.audio),
      videoFormat: options.videoFormat.toLowerCase() as ProjectInput["videoFormat"],
      networkEnabled: parseBoolean(options.network),
      ...(options.autoPortraitAudit !== undefined ? { autoPortraitAudit: parseBoolean(options.autoPortraitAudit) } : {}),
      ...(options.promptOptimizer !== undefined ? { promptOptimizer: parseBoolean(options.promptOptimizer) } : {}),
      ...(options.draft !== undefined ? { draftMode: parseBoolean(options.draft) } : {}),
      ...(options.smartBalance !== undefined ? { smartBalance: parseBoolean(options.smartBalance) } : {}),
      portraitIds: options.portraitIds.split(",").map((item: string) => item.trim()).filter(Boolean),
      materialOrder: options.materialOrder.split(",").map((item: string) => item.trim()).filter(Boolean),
    };
    output(runtime().service.createProject(input));
  });
project.command("update")
  .argument("<id>")
  .option("--name <name>")
  .option("--description <text>")
  .option("--prompt <text>")
  .option("--model <name>")
  .option("--platform-url <url>")
  .option("--platform-workspace-id <id>")
  .option("--platform-project-id <id>")
  .option("--mode <mode>")
  .option("--aspect-ratio <ratio>")
  .option("--duration <seconds>")
  .option("--resolution <value>")
  .option("--audio <boolean>")
  .option("--video-format <format>")
  .option("--network <boolean>")
  .option("--auto-portrait-audit <boolean>")
  .option("--prompt-optimizer <boolean>")
  .option("--draft <boolean>")
  .option("--smart-balance <boolean>")
  .option("--portrait-ids <ids>", "心影已同步虚拟人像 ID，逗号分隔；传空字符串可清空")
  .option("--material-order <keys>", "最终素材顺序，逗号分隔；使用 portrait:<id> 或 reference:<id>")
  .action((id: string, options) => {
    const input: Partial<ProjectInput> = {
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
      ...(options.model !== undefined ? { modelName: options.model } : {}),
      ...(options.platformUrl !== undefined ? { platformUrl: options.platformUrl } : {}),
      ...(options.platformWorkspaceId !== undefined ? { platformWorkspaceId: options.platformWorkspaceId } : {}),
      ...(options.platformProjectId !== undefined ? { platformProjectId: options.platformProjectId } : {}),
      ...(options.mode !== undefined ? { mode: options.mode } : {}),
      ...(options.aspectRatio !== undefined ? { aspectRatio: options.aspectRatio } : {}),
      ...(options.duration !== undefined ? { duration: Number(options.duration) } : {}),
      ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
      ...(options.audio !== undefined ? { audioEnabled: parseBoolean(options.audio) } : {}),
      ...(options.videoFormat !== undefined ? { videoFormat: options.videoFormat.toLowerCase() as ProjectInput["videoFormat"] } : {}),
      ...(options.network !== undefined ? { networkEnabled: parseBoolean(options.network) } : {}),
      ...(options.autoPortraitAudit !== undefined ? { autoPortraitAudit: parseBoolean(options.autoPortraitAudit) } : {}),
      ...(options.promptOptimizer !== undefined ? { promptOptimizer: parseBoolean(options.promptOptimizer) } : {}),
      ...(options.draft !== undefined ? { draftMode: parseBoolean(options.draft) } : {}),
      ...(options.smartBalance !== undefined ? { smartBalance: parseBoolean(options.smartBalance) } : {}),
      ...(options.portraitIds !== undefined ? { portraitIds: options.portraitIds.split(",").map((item: string) => item.trim()).filter(Boolean) } : {}),
      ...(options.materialOrder !== undefined ? { materialOrder: options.materialOrder.split(",").map((item: string) => item.trim()).filter(Boolean) } : {}),
    };
    output(runtime().service.updateProject(id, input));
  });
project.command("remove").argument("<id>").option("--confirm", "确认删除").action((id: string, options) => {
  requireConfirm(options.confirm, "删除项目");
  const { service } = runtime();
  service.removeProject(id);
  output({ removed: id });
});

const platform = program.command("platform").description("读取并操控 APP 内已登录的心影空间与项目");
platform.command("catalog").description("读取最近一次同步的空间与项目目录").option("--full", "返回完整目录字段").action((options) => {
  const catalog = runtime().service.getPlatformCatalog();
  output(options.full ? catalog : compactCatalog(catalog));
});
platform.command("sync")
  .description("通过运行中的 APP 同步个人空间、团队空间和项目；默认复用十分钟内缓存")
  .option("--force", "忽略缓存并立即访问心影网页")
  .option("--max-age-minutes <number>", "目录缓存有效分钟数", "10")
  .option("--full", "返回完整目录字段")
  .action(async (options) => {
    const { service } = runtime();
    const cached = service.getPlatformCatalog();
    const maxAgeMinutes = Number(options.maxAgeMinutes);
    if (!Number.isFinite(maxAgeMinutes) || maxAgeMinutes < 0) {
      throw new AppError("INVALID_CACHE_AGE", "--max-age-minutes 必须是大于或等于 0 的数字");
    }
    const syncedAt = Date.parse(cached.syncedAt);
    const fresh = cached.projects.length > 0 && cached.workspaces.length > 0
      && Number.isFinite(syncedAt) && Date.now() - syncedAt <= maxAgeMinutes * 60_000;
    if (!options.force && fresh) {
      output({ source: "cache", catalog: options.full ? cached : compactCatalog(cached) });
      return;
    }
    const synced = await invokeRunningApp("platform-sync") as PlatformCatalogSnapshot;
    output({ source: "heart", catalog: options.full ? synced : compactCatalog(synced) });
  });
platform.command("conversations")
  .argument("<catalog-project-id>")
  .description("读取所选心影项目的历史对话，供后续精确复用")
  .action(async (projectId: string) => output(await invokeRunningApp("platform-conversations", [projectId])));
platform.command("open")
  .argument("<catalog-project-id>")
  .option("--conversation-id <id>", "复用该项目中的指定历史对话；省略时新建对话")
  .description("切换到目录中的心影项目并绑定新建或指定的生成对话")
  .action(async (projectId: string, options) => output(await invokeRunningApp("platform-open", [projectId, options.conversationId])));
platform.command("create")
  .requiredOption("--workspace-id <id>", "目标个人或团队空间目录 ID")
  .requiredOption("--name <name>", "项目名称")
  .option("--customer <name>", "团队空间的心影所属客户选项", "")
  .requiredOption("--creation-type <name>", "心影视频创作类型选项")
  .option("--confirm", "确认在心影中新建项目")
  .action(async (options) => {
    requireConfirm(options.confirm, "在心影中新建项目");
    const input: PlatformProjectCreateInput = {
      workspaceId: options.workspaceId,
      name: options.name,
      customer: options.customer,
      creationType: options.creationType,
    };
    output(await invokeRunningApp("platform-create", [input]));
  });

const refs = program.command("refs").description("管理参考素材及顺序");
refs.command("list").argument("<project-id>").action((projectId: string) => output(runtime().service.listReferences(projectId)));
refs.command("add")
  .argument("<project-id>")
  .requiredOption("--file <path...>", "一个或多个图片、视频或音频路径")
  .action((projectId: string, options) => output(runtime().service.addReferences(projectId, options.file.map((item: string) => path.resolve(item)))));
refs.command("reorder")
  .argument("<project-id>")
  .requiredOption("--ids <ids>", "按顺序排列的素材 ID，逗号分隔")
  .action((projectId: string, options) => output(runtime().service.reorderReferences(projectId, options.ids.split(",").map((item: string) => item.trim()))));
refs.command("role")
  .argument("<id>")
  .requiredOption("--role <role>")
  .action((id: string, options) => output(runtime().service.updateReferenceRole(id, options.role as ReferenceRole)));
refs.command("replace")
  .argument("<id>")
  .requiredOption("--file <path>")
  .action((id: string, options) => output(runtime().service.replaceReference(id, path.resolve(options.file))));
refs.command("batch-replace")
  .argument("<project-id>")
  .requiredOption("--file <path...>", "按当前卡片顺序提供全部替换文件")
  .action((projectId: string, options) => output(runtime().service.batchReplaceReferences(projectId, options.file.map((item: string) => path.resolve(item)))));
refs.command("remove").argument("<id>").option("--confirm").action((id: string, options) => {
  requireConfirm(options.confirm, "删除参考素材");
  const { service } = runtime();
  service.removeReference(id);
  output({ removed: id });
});

const library = program.command("library").description("管理 APP 级共享图片、视频和音频素材库");
library.command("list").description("按最新上传顺序列出共享素材").action(() => output(runtime().service.listSharedMedia()));
library.command("add")
  .requiredOption("--file <path...>", "上传一个或多个图片、视频或音频文件")
  .action((options) => output(runtime().service.addSharedMedia(options.file.map((item: string) => path.resolve(item)))));
library.command("project-add")
  .argument("<id>", "共享素材 ID")
  .requiredOption("--project-id <id>", "目标本地项目 ID")
  .action((id: string, options) => output(runtime().service.addSharedMediaToProject(options.projectId, id)));
library.command("project-remove")
  .argument("<id>", "共享素材 ID")
  .requiredOption("--project-id <id>", "目标本地项目 ID")
  .action((id: string, options) => output(runtime().service.removeSharedMediaFromProject(options.projectId, id)));
library.command("remove").argument("<id>").option("--confirm", "确认删除共享库母版").action((id: string, options) => {
  requireConfirm(options.confirm, "删除共享素材库母版");
  const { service } = runtime();
  service.removeSharedMedia(id);
  output({ removed: id });
});

const portrait = program.command("portrait").description("管理虚拟人像素材与审核任务");
portrait.command("list").action(() => output(runtime().service.listPortraits()));
portrait.command("platform-list")
  .description("列出 APP 已从心影同步、可直接调用的虚拟人像")
  .option("--workspace-id <id>", "只看指定个人或团队空间")
  .option("--include-unavailable", "同时列出历史上已失效或已迁移的缓存")
  .option("--full", "返回完整人像数据")
  .action((options) => {
    const rows = runtime().service.listPlatformPortraits(options.workspaceId);
    const selected = options.includeUnavailable ? rows : rows.filter((portrait) => portrait.available);
    output(options.full ? selected : selected.map(compactPortrait));
  });
portrait.command("platform-sync")
  .description("通过运行中的 APP 同步当前项目所属空间的虚拟人像库")
  .option("--project-id <id>", "本地已绑定的项目 ID")
  .action(async (options) => output(await invokeRunningApp("portrait-sync", [options.projectId])));
portrait.command("platform-delete")
  .description("通过运行中的 APP 从当前心影空间永久删除一批虚拟人像")
  .requiredOption("--project-id <id>", "本地已绑定的项目 ID")
  .requiredOption("--ids <ids>", "待删除的心影虚拟人像 ID，逗号分隔")
  .option("--confirm", "确认永久删除心影虚拟人像")
  .action(async (options) => {
    requireConfirm(options.confirm, "永久删除心影虚拟人像");
    const ids = options.ids.split(",").map((item: string) => item.trim()).filter(Boolean);
    output(await invokeRunningApp("portrait-delete", [options.projectId, ids]));
  });
portrait.command("add")
  .requiredOption("--file <path...>")
  .option("--consent", "确认原创虚拟人像合规承诺与授权，可由 APP 自动勾选心影承诺")
  .action((options) => output(runtime().service.addPortraits(options.file.map((item: string) => path.resolve(item)), Boolean(options.consent))));
portrait.command("update")
  .argument("<id>")
  .option("--name <name>", "心影角色库显示名称")
  .option("--gender <value>", "男、女或其他")
  .option("--age-group <value>", "心影年龄组选项")
  .option("--ethnicity <value>", "心影人种选项")
  .option("--scope <value>", "domestic、overseas 或 both")
  .action((id: string, options) => {
    const input: PortraitMetadataInput = {
      ...(options.name !== undefined ? { displayName: options.name } : {}),
      ...(options.gender !== undefined ? { gender: options.gender as PortraitGender } : {}),
      ...(options.ageGroup !== undefined ? { ageGroup: options.ageGroup as PortraitAgeGroup } : {}),
      ...(options.ethnicity !== undefined ? { ethnicity: options.ethnicity as PortraitEthnicity } : {}),
      ...(options.scope !== undefined ? { applicationScope: options.scope as PortraitApplicationScope } : {}),
    };
    output(runtime().service.updatePortraitMetadata(id, input));
  });
portrait.command("submit")
  .argument("<id>")
  .option("--project-id <id>", "用于上传审核的本地已绑定项目 ID")
  .option("--confirm", "确认创建审核任务")
  .action((id: string, options) => {
    requireConfirm(options.confirm, "提交虚拟人像审核");
    output(runtime().service.submitPortraitReview(id, options.projectId));
  });
portrait.command("reapply")
  .argument("<original-job-id>")
  .requiredOption("--request-id <uuid>", "独立新申请的固定 UUID，中断或重复点击沿用")
  .option("--confirm", "明确同意保留旧申请并重新申请，可能存在重复官方人像；不重复上传")
  .action((id: string, options) => {
    requireConfirm(options.confirm, "独立重新申请视频人像授权，可能存在重复官方记录");
    output(compactJob(runtime().service.reapplyPortraitReview(id, options.requestId, true)));
  });
portrait.command("authorize-reference")
  .argument("<reference-id>")
  .requiredOption("--project-id <id>", "参考图所属的本地已绑定项目 ID")
  .option("--confirm", "确认合规承诺并创建人像审核任务")
  .action((referenceId: string, options) => {
    requireConfirm(options.confirm, "授权参考图并提交虚拟人像审核");
    output(runtime().service.authorizeReference(referenceId, options.projectId, true));
  });

const job = program.command("job").description("预览、提交、查询和下载任务");
job.command("list")
  .option("--limit <number>", "默认只返回最近的任务数量", "20")
  .option("--full", "返回全部任务的提示词、参数与参考素材快照")
  .action((options) => {
  const jobs = runtime().service.listJobs();
  const limit = Number(options.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) {
    throw new AppError("INVALID_JOB_LIMIT", "--limit 必须是 1 到 1000 的整数");
  }
  output(options.full ? jobs : jobs.slice(0, limit).map(compactJob));
  });
job.command("preview").argument("<project-id>").action((projectId: string) => output(runtime().service.previewManualSubmission(projectId)));
job.command("submit")
  .argument("<project-id>")
  .option("--count <number>", "一次排队生成的条数（1-20）", "1")
  .option("--request-id <uuid>", "本批次固定 UUID；重试必须复用")
  .option("--snapshot-digest <sha256>", "job preview 返回的方案校验")
  .option("--confirm", "确认提交生成任务")
  .action((projectId: string, options) => {
    requireConfirm(options.confirm, "提交生成任务");
    const count = Number(options.count);
    const { service } = runtime();
    const submitted = service.submitManualGeneration(projectId, count, { requestId: options.requestId, snapshotDigest: options.snapshotDigest }, "automation");
    output(count === 1 ? compactJob(submitted.jobs[0]) : compactBatch(submitted));
  });
job.command("submission").argument("<project-id>").requiredOption("--request-id <uuid>").requiredOption("--snapshot-digest <sha256>")
  .option("--count <number>", "原批次条数", "1").description("只读核对原手动批次，不上传或生成")
  .action((projectId: string, options) => {
    const state = runtime().service.manualSubmissionState(projectId, Number(options.count), { requestId: options.requestId, snapshotDigest: options.snapshotDigest });
    output(state.state === "queued" ? { state: state.state, batch: compactBatch(state.batch) } : state);
  });
job.command("status").argument("<id>").option("--full", "返回提示词、参数与参考素材快照").action((id: string, options) => {
  const selected = runtime().service.getJob(id);
  output(options.full ? selected : compactJob(selected));
});
job.command("events").argument("<id>").action((id: string) => output(runtime().service.listJobEvents(id)));
job.command("diagnostics").argument("<id>").description("读取脱敏任务诊断和客户端分段耗时，不查询平台、不重投")
  .action((id: string) => output(runtime().service.jobDiagnostics(id)));
job.command("resume").argument("<id>").option("--confirm").action((id: string, options) => {
  requireConfirm(options.confirm, "恢复任务");
  output(runtime().service.resumeJob(id));
});
job.command("cancel").argument("<id>").option("--confirm").action((id: string, options) => {
  requireConfirm(options.confirm, "取消任务");
  output(runtime().service.cancelJob(id));
});
job.command("download")
  .argument("<id>")
  .requiredOption("--output <path>")
  .action(async (id: string, options) => output(await runtime().service.downloadJob(id, path.resolve(options.output))));

const results = program.command("results").description("同步、标记和下载当前心影项目结果库");
results.command("list")
  .option("--project-id <id>", "只列出指定本地项目")
  .option("--compact", "省略完整提示词，便于 Codex 批处理")
  .action((options) => {
    const items = runtime().service.listResults(options.projectId);
    output(options.compact ? items.map(compactResult) : items);
  });
results.command("sync")
  .requiredOption("--project-id <id>", "要同步素材的本地已绑定项目 ID")
  .option("--source <source>", "personal 同步个人生成；project 同步项目全员图片与视频", "personal")
  .action(async (options) => {
    if (!["personal", "project"].includes(options.source)) throw new AppError("INVALID_RESULT_SOURCE", "--source 必须是 personal 或 project");
    const items = await invokeRunningApp("results-sync", [options.projectId, options.source]) as PlatformResult[];
    output({
      count: items.filter((item) => item.source === options.source).length,
      downloadable: items.filter((item) => item.source === options.source && (item.outputUrl || item.outputPath)).length,
      results: items.filter((item) => item.source === options.source).map(compactResult),
    });
  });
results.command("mark")
  .requiredOption("--ids <ids>", "结果 ID，逗号分隔")
  .option("--value <boolean>", "true 标记，false 取消标记", "true")
  .action((options) => output(runtime().service.markResults(
    options.ids.split(",").map((item: string) => item.trim()).filter(Boolean),
    parseBoolean(options.value),
  ).map(compactResult)));
results.command("download")
  .argument("<id>")
  .requiredOption("--output <path>")
  .action(async (id: string, options) => output(compactResult(await runtime().service.exportResult(id, path.resolve(options.output)))));
results.command("batch-download")
  .requiredOption("--ids <ids>", "结果 ID，逗号分隔")
  .requiredOption("--output-dir <path>", "批量保存目录")
  .action(async (options) => {
    const ids = options.ids.split(",").map((item: string) => item.trim()).filter(Boolean);
    const destination = path.resolve(options.outputDir);
    const { service } = runtime();
    const downloaded = [];
    for (const [index, id] of ids.entries()) {
      downloaded.push(await service.exportResult(id, path.join(destination, `${String(index + 1).padStart(3, "0")}-${id}.mp4`)));
    }
    output(downloaded.map(compactResult));
  });

const director = program.command("director").description("执行 Seedance 导演任务清单：素材、授权、参数与批量生成");
director.command("validate")
  .requiredOption("--manifest <path>", "导演任务 JSON 清单")
  .option("--full", "返回完整清单与提示词")
  .action((options) => {
    const manifest = loadDirectorManifest(options.manifest);
    const validation = runtime().service.validateDirectorRun(manifest);
    output(options.full ? validation : compactDirectorState(validation));
  });
director.command("prepare")
  .requiredOption("--manifest <path>", "导演任务 JSON 清单")
  .option("--full", "返回完整清单与提示词")
  .description("按清单配置本地项目并给出人像授权与最终编号预检；不会提交心影")
  .action((options) => {
    const manifest = loadDirectorManifest(options.manifest);
    const preparation = runtime().service.prepareDirectorRun(manifest);
    output(options.full ? preparation : compactDirectorState(preparation));
  });
director.command("authorize")
  .requiredOption("--manifest <path>", "导演任务 JSON 清单")
  .option("--full", "返回完整清单、任务参数与素材快照")
  .option("--confirm", "确认合规承诺并把清单中标记的人物素材提交心影审核")
  .action((options) => {
    requireConfirm(options.confirm, "自动勾选合规承诺并提交清单中的人物素材授权");
    const manifest = loadDirectorManifest(options.manifest);
    const { service } = runtime();
    const preparation = service.prepareDirectorRun(manifest);
    const jobs = preparation.authorizationReferenceIds.map((referenceId) =>
      service.authorizeReference(referenceId, manifest.projectId, true));
    output(options.full
      ? { preparation, jobs }
      : { preparation: compactDirectorState(preparation), jobs: jobs.map(compactJob) });
  });
director.command("resolve")
  .requiredOption("--manifest <path>", "导演任务 JSON 清单")
  .option("--full", "返回完整清单与提示词")
  .description("同步心影角色库，并把审核通过的人物素材原位替换为已授权虚拟人像")
  .action(async (options) => {
    const manifest = loadDirectorManifest(options.manifest);
    await invokeRunningApp("portrait-sync", [manifest.projectId]);
    const preparation = runtime().service.prepareDirectorRun(manifest);
    output(options.full ? preparation : compactDirectorState(preparation));
  });
director.command("submit")
  .requiredOption("--manifest <path>", "导演任务 JSON 清单")
  .requiredOption("--request-id <id>", "本次用户生成的固定编号；中断重试必须沿用")
  .option("--count <number>", "覆盖清单中的生成条数（1-20）")
  .option("--full", "返回完整清单、任务参数与素材快照")
  .option("--confirm", "确认按指定数量创建可能扣费的心影生成任务")
  .action((options) => {
    requireConfirm(options.confirm, "按导演任务清单提交可能扣费的心影生成任务");
    const requestId = requireGenerationRequestId(options.requestId);
    const manifest = loadDirectorManifest(options.manifest);
    const { service } = runtime();
    const count = options.count === undefined ? manifest.count : Number(options.count);
    const previous = service.generationBatchForRequest(requestId);
    if (previous) {
      directorBatchApproval(previous, manifest, count);
      output({ preparation: null, recovered: true, batch: options.full ? previous : compactBatch(previous) });
      return;
    }
    service.bindDirectorGenerationRequest(requestId, manifest, count);
    const alreadyQueued = Symbol("director-submit-original-batch");
    let recovered: GenerationBatch | null = null, preparation: DirectorRunPreparation;
    try {
      preparation = service.prepareDirectorRun(manifest, { beforePreparation: () => {
        const original = service.generationBatchForRequest(requestId);
        if (original) {
          directorBatchApproval(original, manifest, count);
          recovered = original; throw alreadyQueued;
        }
      } });
    } catch (error) {
      if (error === alreadyQueued && recovered) {
        output({ preparation: null, recovered: true, batch: options.full ? recovered : compactBatch(recovered) });
        return;
      }
      throw error;
    }
    const unresolved = preparation.materials.filter((material) =>
      material.referenceId && material.authorizationState !== "not-needed");
    if (unresolved.length) {
      throw new AppError(
        "PORTRAIT_AUTHORIZATION_PENDING",
        "人物素材尚未全部替换为心影已授权虚拟人像；请先完成 director authorize，再执行 director resolve",
        unresolved,
      );
    }
    const batch = service.submitGenerationBatch(manifest.projectId, count, requestId, manifest.execution, {
      inputDigest: directorManifestDigest(manifest, count), snapshotDigest: manualSnapshotDigest(preparation.preview),
      summary: { materialRouting: null, authorization: { required: 0, reused: 0, jobs: [] },
        mapping: { materialCount: preparation.materialCount, orderedLabels: preparation.preview.orderedLabels } },
    });
    output(options.full
      ? { preparation, batch }
      : { preparation: compactDirectorState(preparation), batch: compactBatch(batch) });
  });

director.command("run")
  .requiredOption("--manifest <path>", "导演任务 JSON 清单")
  .requiredOption("--request-id <id>", "本次用户生成的固定编号；中断重试必须沿用")
  .option("--count <number>", "覆盖清单中的生成条数（1-20）")
  .option("--timeout-minutes <number>", "等待授权及全部提交进入生成中的最长分钟数", "45")
  .option("--confirm", "确认授权人物素材并提交可能扣费的生成任务")
  .description("一条命令完成准备、人物授权、原位替换、批量提交，并在全部显示生成中后返回")
  .action(async (options) => {
    requireConfirm(options.confirm, "自动授权人物素材并提交可能扣费的心影生成任务");
    const requestId = requireGenerationRequestId(options.requestId);
    const timeoutMinutes = Number(options.timeoutMinutes);
    if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
      throw new AppError("INVALID_TIMEOUT", "--timeout-minutes 必须是大于 0 的数字");
    }
    const count = options.count === undefined ? undefined : Number(options.count);
    const manifest = loadDirectorManifest(options.manifest);
    const { service } = runtime();
    output(await runDirectorManifest(service, manifest, {
      count,
      requestId,
      timeoutMs: timeoutMinutes * 60_000,
      ensureAppReady: () => invokeRunningApp("app-ready"),
      syncPortraits: (projectId) => invokeRunningApp("portrait-sync", [projectId]),
    }));
  });

const media = program.command("media").description("读取素材检查缓存，减少 Codex 重复看图与视频");
media.command("cache")
  .requiredOption("--file <path...>", "一个或多个图片、视频或音频路径")
  .action((options) => output(runtime().service.mediaAnalysisCache(
    options.file.map((item: string) => path.resolve(item)),
  )));

program.command("doctor").description("检查本地数据和 APP 队列状态").action(() => {
  const { paths, database: activeDatabase } = runtime();
  const count = (table: "projects" | "jobs", where = "") => Number((activeDatabase.db.prepare(
    `SELECT COUNT(*) AS count FROM ${table}${where}`,
  ).get() as { count: number }).count);
  output({
    dataDir: paths.dataDir,
    databasePath: paths.databasePath,
    databaseHealth: activeDatabase.db.pragma("quick_check", { simple: true }),
    databasePages: activeDatabase.db.pragma("page_count", { simple: true }),
    reclaimablePages: activeDatabase.db.pragma("freelist_count", { simple: true }),
    projects: count("projects"),
    jobs: count("jobs"),
    queuedJobs: count("jobs", " WHERE status = 'queued'"),
    note: "databaseHealth 应为 ok；CLI 将方案写入共享 SQLite 队列，启动心影Pro APP 后由官方 MCP 与上传组件执行，不操作官网页面。",
  });
});

program.parseAsync(process.argv)
  .catch((error: unknown) => {
    if (error instanceof CommanderError && error.exitCode === 0) {
      output({ text: commanderMessages.join("").trim() });
      return;
    }
    const appError = error instanceof CommanderError
      ? new AppError("CLI_USAGE_ERROR", error.message, {
        commanderCode: error.code,
        usage: commanderMessages.join("").trim() || undefined,
      })
      : asAppError(error);
    process.stdout.write(`${serializeEnvelope(envelope(false, undefined, { code: appError.code, message: appError.message, details: appError.details }))}\n`);
    process.exitCode = 1;
  })
  .finally(() => database?.close());
