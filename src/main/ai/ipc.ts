import path from "node:path";
import { BrowserWindow, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { aiFileSearchInputSchema } from "./file-search";
import { aiContentSearchInputSchema } from "./content-search";
import { aiConversationHistoryInputSchema, aiConversationRemovalInputSchema, aiConversationGroupChangeSchema, aiConversationOrganizationSchema } from "./conversation-history";
import { aiVideoStoryboardOptionsSchema } from "./media-schema";
import { IPC } from "../../shared/ipc";
import { AiDirectorService } from "./service";
import type { AiEvent, AiWorkspaceGrant } from "../../shared/ai-contracts";
import { redactAiError } from "./security";
import { expandsWorkspacePermission, isTrustedAiFrame } from "./permissions";
import { aiGenerationMaterialPreviewSchema, aiGenerationPlanInputSchema } from "./generation-plan";
import { aiEditTextSchema, aiRestoreTextSchema } from "./text-approval";
import { aiFileOperationSchema } from "./file-operation-schema";
import { aiGenerationConversationSchema } from "./generation-target";
import { aiScriptSchema } from "./script-schema";
import { aiTranscriptionInputSchema } from "./audio-transcription";
import { aiCreativeChangeSchema } from "./creative-context";
import { aiProjectMediaSelectionSchema, aiProjectResultDownloadSchema } from "./project-media";
import { seedanceEvaluationInputSchema } from "./seedance-evaluation";
import { generationTargetDescription } from "../../shared/ai-generation-target-label";
import { REFERENCE_FILE_EXTENSIONS } from "../../shared/reference-formats";
import { resultDownloadName, resultMediaExtension } from "../../shared/download-naming";
import { AiFullAccessController } from "./full-access";
import { aiQuickGenerationSchema } from "./quick-generation";
import { hasAiFullAccess } from "../../shared/ai-access";
import { aiConversationMediaInputSchema, aiConversationMessagesInputSchema, conversationMedia, conversationMessages } from "./conversation-media";
import { aiChatResultReuseSchema } from "./chat-generation-results";
import { readClipboardFiles } from "./clipboard-files";

export function registerAiIpc(window: BrowserWindow, ai: AiDirectorService, activity?: import("../app-activity").AppActivityGate): () => void {
  let disposed = false;
  let quickWindowEpoch = 0;
  const materialPreviews = new Map<string, { conversationId: string; controller: AbortController }>();
  let compactionOperation: { conversationId: string; controller: AbortController } | null = null;
  const stopCompaction = () => { compactionOperation?.controller.abort(); };
  const stopPlayback = () => { void ai.mediaPreviews?.closeAll(); };
  const releaseCompactionFreeze = activity?.onFreeze(stopCompaction);
  // Browser reload/process death does not reliably run React effect cleanup.
  // Cancel on the host boundary as well, including an as-yet-unreported start.
  const stopEvaluation = () => { quickWindowEpoch++; fullAccess.cancelPending(); stopCompaction(); stopPlayback(); ai.cancelSeedanceEvaluation?.(); for (const operation of materialPreviews.values()) operation.controller.abort(); };
  const navigation = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) stopEvaluation(); };
  window.webContents.on?.("did-start-navigation", navigation);
  window.webContents.on?.("render-process-gone", stopEvaluation);
  window.webContents.on?.("destroyed", stopEvaluation);
  const entryPath = path.join(__dirname, "../../../dist/index.html");
  const channels: string[] = [];
  const assertTranscriptionWindow = () => {
    if (disposed || window.isDestroyed() || !isTrustedAiFrame({ senderId: window.webContents.id, expectedSenderId: window.webContents.id,
      frameIsMain: true, url: window.webContents.mainFrame.url, entryPath, devUrl: process.env.VITE_DEV_SERVER_URL })) throw Error("原功能页面已关闭或变化，本次操作未继续");
  };
  const fullAccess = new AiFullAccessController(ai.store, ai.workspace,
    () => ai.status().operationInProgress || ai.workspace.isBusy() || Boolean(ai.generationSubmissions?.isBusy()), assertTranscriptionWindow,
    async (signal, mode) => {
      assertTranscriptionWindow();
      const referenceUpload = mode === "reference-upload";
      const uploadDisclosure = "仅将你主动加入生成参考、或明确要求导演纳入生成方案的素材上传至心影官方 MCP，可在点击生成前提前申请视频审核，通过后自动回绑。普通聊天分析附件和目录浏览不会仅因此上传。请仅纳入你有权使用、并已取得必要人物授权的素材；开启不替代这些权利，也不会免除官方审核。不代表审核一定通过；提前送审不会提交生成。";
      const response = await dialog.showMessageBox(window, { type: "warning", title: referenceUpload ? "生成参考自动送审" : "完全访问", message: referenceUpload ? "允许本对话的生成参考自动上传并送审？" : "开启本对话的完全访问与参考自动送审？",
        detail: referenceUpload
          ? `${uploadDisclosure}\n\n已有文件访问与云端分析权限保留；本次只新增当前对话的生成参考上传和提前审核许可。关闭完全访问或撤销心影上传许可，会停止后续自动上传；已发出的内容和审核请求无法撤回。`
          : `AI 可按你的聊天指令直接访问本机各磁盘的普通文件和文件夹，不再逐个目录授权。读取的文字、图片及视频抽帧会发送给已配置的模型服务。\n\n需要理解歌曲或台词时，也允许使用已配置 API 的 gpt-transcribe 辅助音轨转写，会单独消耗 API 额度，无需每份音频再确认；这不代表完整理解旋律或音色。请只分析你有权使用的资料。\n\n${uploadDisclosure}\n\n不会自动扫描全盘。密钥、凭据和浏览器数据仍禁止访问，不绕过操作系统权限。删除、覆盖和执行脚本仍需单独确认。用户明确提出的心影生成请求将直接提交，可能计费，不再弹出二次费用确认。\n\n授权仅保存在当前 AI 对话，关闭输入框下方的开关即撤销后续文件读取、云端分析和参考素材上传；已发送的内容无法撤回。`,
        buttons: ["取消", referenceUpload ? "开启参考自动送审" : "开启完全访问与参考自动送审"], defaultId: 0, cancelId: 0, signal });
      assertTranscriptionWindow(); return !signal.aborted && response.response === 1;
    });
  const resumeGrantedVideoReferences = (conversationId: string, previous: AiWorkspaceGrant | null, grant: AiWorkspaceGrant | null, epoch: number) => {
    if (previous?.platformUpload || !grant?.platformUpload || !ai.generationPlans) return;
    const expectedGrant = JSON.stringify(grant);
    const assertOwner = () => {
      assertTranscriptionWindow();
      if (quickWindowEpoch !== epoch || JSON.stringify(ai.store.getConversation(conversationId).workspace) !== expectedGrant) {
        throw Error("原页面或上传权限已变化，参考视频自动送审已暂停");
      }
    };
    // Queue preparation separately from the permission receipt. A bad/stale
    // reference must not make a successfully stored grant look like failure.
    void Promise.resolve().then(() => { assertOwner(); return ai.generationPlans!.resumeVideoReferencesAfterUploadGrant(conversationId, assertOwner); })
      .catch(error => {
        if (disposed || window.isDestroyed()) return;
        const event: AiEvent = { type: "error", conversationId,
          message: `参考视频提前送审未开始：${redactAiError(error)}。权限设置已保留，未因此提交生成。` };
        window.webContents.send(IPC.aiEvent, event);
      });
  };
  const releaseProjectMediaConfirmation = ai.projectMediaTools?.setConfirmation(async (media, signal) => {
    assertTranscriptionWindow(); if (signal.aborted) return false;
    const download = media.action === "download";
    const items = media.items.map((item, index) => `${index + 1}. ${item.name}（${item.mediaKind}${item.size === null ? "，大小以实际原件为准" : `，${item.size.toLocaleString()}字节`}）`).join("\n");
    const result = await dialog.showMessageBox(window, { type: "question", title: download ? "确认下载结果原件" : "确认引用项目原件",
      message: `${download ? "下载" : "复制"}「${media.projectName}」的${media.items.length}份原件到工作区？`,
      detail: `目标目录：${media.destination}\n${items}\n\n${download ? "将通过HTTPS下载所选结果的原始文件，不下载预览、不裁剪；站点可能收到访问IP与原件请求。" : "只在本机按以上顺序复制，不联网下载。"}\n创建独立副本，不覆盖原件，不修改下一条聊天草稿、附件或工作台。副本可由本轮AI按已授权范围分析；复制／下载本身不会把媒体内容发送给模型。\n不上传心影、不提交生成、不授予其他权限。中断可能保留已完成副本；未知回执不自动重试。`,
      buttons: ["取消", download ? "仅下载本次原件" : "仅复制本次原件"], defaultId: 0, cancelId: 0, signal });
    assertTranscriptionWindow(); return !signal.aborted && result.response === 1;
  }, assertTranscriptionWindow);
  const releaseReferenceConfirmation = ai.webReferences?.setConfirmation(async (reference, signal) => {
    assertTranscriptionWindow(); if (signal.aborted) return false;
    const result = await dialog.showMessageBox(window, { type: "question", title: "确认读取公开资料", message: `读取 ${reference.hostname} 的公开资料？`,
      detail: `完整地址：${reference.url}\n\n只发送固定HTTPS GET，不带Cookie、API密钥或登录态，不上传本地文件、不提交心影生成。站点仍会收到访问IP、域名和完整路径。仅允许lang或redirect=1查询参数。\n每个响应最多${reference.maxBytes.toLocaleString()}字节，最多3次同站跳转；每次重新检查并固定公开IP，不访问内网。确认后网络总时限15秒，不自动重试。\n\n只提取静态HTML或UTF-8文本，不执行网页脚本、自动下载资源或打开登录页面；结果可能不完整。页面文字会随本次AI工具结果发送至你配置的模型服务。读取时间不是发布日期，也不是接口权限、审核规则或Skill已更新的证明。`,
      checkboxLabel: "仅批准本次资料联网读取及将结果发送给已配置模型", checkboxChecked: false,
      buttons: ["取消", "读取本次资料"], defaultId: 0, cancelId: 0, signal });
    assertTranscriptionWindow(); return !signal.aborted && result.response === 1 && result.checkboxChecked === true;
  }, assertTranscriptionWindow);
  const releaseTranscriptionConfirmation = ai.transcription?.setConfirmation(async (audio, signal) => {
    assertTranscriptionWindow();
    if (signal.aborted) return false;
    // Consent is conversation-specific, not inherited from old full-access
    // grants or another chat. The audio service rechecks it before each chunk.
    if (hasAiFullAccess(ai.store.getConversation(audio.conversationId).workspace)) return true;
    const sourceLabel = audio.archive ? `历史消息附件副本（不是当前同名文件）\n消息：${audio.archive.messageId}\n附件：${audio.archive.attachmentId}\n归档时间：${audio.archive.createdAt}\n来源原路径：${audio.path}` : `当前源文件：${audio.path}`;
    const result = await dialog.showMessageBox(window, { type: "warning", title: "确认辅助音频转写（可能收费）", message: `转写「${path.basename(audio.path)}」的${audio.completeSource ? "完整第一音轨" : "所选音频区间"}？`,
      detail: `${sourceLabel}\nSHA-256：${audio.sourceSha256}\n服务：${audio.baseUrl}\n辅助模型：${audio.model}（此设置仅用于辅助转写）\n范围：${audio.startSeconds.toFixed(3)}–${audio.endSeconds.toFixed(3)} 秒，实际音频 ${audio.durationSeconds.toFixed(3)} 秒。\n上传：${audio.chunks} 段，总计 ${audio.uploadBytes.toLocaleString()} 字节；每段最多5分钟，约9.6MB。\n\n只上传本地提取的16kHz单声道音轨，不上传视频画面、不上传心影。使用已配置API密钥，独立产生转写服务费用；Pro无法预先核实最终金额。\n转写可能听错，没有词级时间戳；长音频的分段边界可能切开语句。停止不能撤销已发送请求或费用，回执未知不会自动重试。`,
      buttons: ["取消", "仅批准本次音频上传与转写"], defaultId: 0, cancelId: 0, signal });
    assertTranscriptionWindow(); return !signal.aborted && result.response === 1;
  });
  const releaseGenerationConfirmation = ai.generationSubmissions?.setConfirmation(async (_plan, signal) => {
    if (disposed || window.isDestroyed() || signal.aborted) return false;
    // Standing direct-generation policy: an explicit generation request goes
    // straight through the app-owned gate. The model still cannot provide an
    // approval flag, replace the frozen plan or bypass owner/source checks.
    assertTranscriptionWindow();
    return !signal.aborted;
  });
  const releaseScriptConfirmation = ai.workspace.setScriptConfirmation(async (script, signal) => {
    if (window.isDestroyed()) throw new Error("主窗口已关闭，未运行脚本");
    const result = await dialog.showMessageBox(window, { type: "warning", title: "确认运行本地脚本（完全访问）", message: `运行「${path.basename(script.path)}」？`,
      detail: `脚本：${script.path}\nSHA-256：${script.sha256}\n解释器：${script.interpreter}\n工作目录：${script.cwd}\n参数（独立argv，不经过Shell）：${JSON.stringify(script.args)}\n超时：${script.timeoutMs / 1000} 秒。\n\n这是非沙箱的完整访问进程：代码可以读写当前系统账户有权限的文件、访问网络或启动其他进程；普通文件工具的目录和敏感路径排除不能约束它。Pro 不传入 API／登录凭据，但不能阻止批准的代码自行读取系统可访问的文件。\n只运行可信代码；不要用脚本绕过登录、审核或付费确认。停止不撤回副作用，也不保证终止刻意脱离的后台进程。\n将执行同目录的固定源码副本，__file__／__filename会变化；依赖文件没有冻结，可能产生缓存。不会自动安装依赖。\n\n以下仅为源码前1600字符，不是全部：\n${script.sourcePreview}`,
      checkboxLabel: "我已检查代码、依赖及参数，理解这是非沙箱完整访问执行", checkboxChecked: false,
      buttons: ["取消", "仅批准本次运行"], defaultId: 0, cancelId: 0, signal });
    return !window.isDestroyed() && result.response === 1 && result.checkboxChecked === true;
  });
  const releaseFileOperations = ai.workspace.setFileOperations({
    confirm: async (change, signal) => {
      if (window.isDestroyed()) throw new Error("主窗口已关闭，未操作文件");
      const kind = change.directory ? "文件夹" : "文件";
      const labels = { copy: `复制${kind}`, move: `移动${kind}`, rename: `重命名${kind}`, trash: "移入系统回收站", mkdir: "新建文件夹" };
      const result = await dialog.showMessageBox(window, { type: "warning", title: "确认本地文件整理", message: labels[change.action],
        detail: `完整路径：${change.path}${change.destination ? `\n目标路径：${change.destination}` : ""}\n${change.action === "mkdir" ? "只创建此文件夹，不递归创建父目录。" : `${change.directory ? `整份目录：${change.fileCount} 个文件、${change.directoryCount} 个子文件夹（包含空目录）。总大小` : "文件大小"}：${change.size.toLocaleString()} 字节。` }\n${change.action === "trash" ? "只调用系统回收站，可从回收站恢复；失败时不会改用永久删除。系统回收操作开始后不能中途撤回。" : "目标已存在时拒绝覆盖；移动发生部分失败时保留两端供核对。"}${change.directory && change.action !== "trash" ? "\n文件夹采用逐文件复制并校验内容；移动／重命名完成前会把原目录移入系统回收站，需要额外磁盘空间。保留常规权限和修改时间，不保留所有者、ACL、扩展属性或硬链接关系。含敏感文件或符号链接时整项停止，不会跳过后继续。中断可能留下不完整目标，供人工核对。" : ""}\n不运行脚本、不上传心影、不向模型传输文件内容。`,
        buttons: ["取消", `确认${labels[change.action]}`], defaultId: 0, cancelId: 0, signal });
      return !window.isDestroyed() && result.response === 1;
    },
    trash: file => shell.trashItem(file),
  });
  const releaseTextConfirmation = ai.workspace.setTextConfirmation(async (change, signal) => {
    if (window.isDestroyed()) throw new Error("主窗口已关闭，未修改文件");
    const response = await dialog.showMessageBox(window, { type: "warning", title: change.kind === "edit" ? "确认修改本地文件" : "确认恢复文件副本",
      message: `${change.kind === "edit" ? "修改" : "恢复"}「${path.basename(change.path)}」`,
      detail: `完整路径：${change.path}\n修改前 ${change.beforeCharacters} 字符 → 修改后 ${change.afterCharacters} 字符。\n覆盖前会保存本地历史副本；只修改本地文件，不运行脚本、不上传心影。\n以下仅为前400字符片段，不是完整差异：\n\n【修改前】\n${change.beforePreview}\n\n【修改后】\n${change.afterPreview}`,
      buttons: ["取消", "确认修改并保留副本"], defaultId: 0, cancelId: 0, signal });
    return !window.isDestroyed() && response.response === 1;
  });
  const handle = (channel: string, callback: (...args: any[]) => unknown) => {
    ipcMain.removeHandler(channel); channels.push(channel);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (disposed) throw new Error("AI功能已关闭");
      if (!isTrustedAiFrame({ senderId: event.sender.id, expectedSenderId: window.webContents.id,
        frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "", entryPath, devUrl: process.env.VITE_DEV_SERVER_URL })) {
        throw new Error("此页面无权调用 AI 或本地文件能力");
      }
      try { return await (activity ? activity.run(() => callback(...args)) : callback(...args)); }
      catch (error) { if (disposed) throw new Error("AI功能已关闭，本次操作未继续"); throw new Error(redactAiError(error, [ai.store.settings().apiKey])); }
    });
  };
  const id = z.string().uuid();
  handle(IPC.aiStatus, () => ai.status());
  const aiApiProtocolSchema = z.enum(["auto", "openai-completions", "openai-responses", "anthropic-messages", "google-genai"]);
  const aiSavedModelSchema = z.object({
    id: z.string().min(1).max(200),
    label: z.string().max(200).optional(),
    api: aiApiProtocolSchema.optional(),
    providerId: z.string().max(80).optional(),
    baseUrl: z.string().max(2048).optional(),
    reasoning: z.boolean().optional(),
    efforts: z.array(z.enum(["none", "minimal", "low", "medium", "high", "xhigh"])).max(10).optional(),
    contextWindow: z.number().int().min(1).max(10_000_000).optional(),
    maxTokens: z.number().int().min(1).max(10_000_000).optional(),
    vision: z.boolean().optional(),
  }).strict();
  const aiProviderProfileInputSchema = z.object({
    id: z.string().max(80).optional(),
    name: z.string().min(1).max(80),
    baseUrl: z.string().min(1).max(2048),
    apiKey: z.string().max(8192).optional(),
    api: aiApiProtocolSchema,
    models: z.array(aiSavedModelSchema).max(200).optional(),
    setActive: z.boolean().optional(),
  }).strict();
  const aiQuestionAnswerSchema = z.object({
    id: z.string().min(1).max(80),
    selected: z.array(z.string().max(200)).max(10),
    custom: z.string().max(2000).optional(),
  }).strict();

  handle(IPC.aiPullModels, (providerId?: unknown) => ai.pullModels(providerId ? z.string().max(80).parse(providerId) : undefined));
  handle(IPC.aiSelectModel, (model, providerId?: unknown) => ai.selectModel(z.string().min(1).max(200).parse(model), providerId ? z.string().max(80).parse(providerId) : undefined));
  handle(IPC.aiSaveModels, (models, providerId?: unknown) => ai.saveModels(z.array(aiSavedModelSchema).max(200).parse(models), providerId ? z.string().max(80).parse(providerId) : undefined));
  handle(IPC.aiSaveProvider, input => {
    const parsed = aiProviderProfileInputSchema.parse(input);
    return ai.saveProvider({ id: parsed.id, name: parsed.name, baseUrl: parsed.baseUrl, apiKey: parsed.apiKey, api: parsed.api, models: parsed.models ?? [] });
  });
  handle(IPC.aiRemoveProvider, providerId => ai.removeProvider(z.string().min(1).max(80).parse(providerId)));
  handle(IPC.aiSetEngineMode, mode => ai.setEngineMode(z.enum(["harness", "codex"]).parse(mode)));
  handle(IPC.aiSetPlanMode, (conversationId, enabled) => ai.setPlanMode(id.parse(conversationId), z.boolean().parse(enabled)));
  handle(IPC.aiAnswerQuestion, (conversationId, requestId, answers) => ai.answerQuestion(id.parse(conversationId), z.string().min(1).max(120).parse(requestId), answers === null ? null : z.array(aiQuestionAnswerSchema).max(10).parse(answers)));
  handle(IPC.aiEnqueueMessage, (conversationId, text) => ai.enqueueMessage(id.parse(conversationId), z.string().min(1).max(8000).parse(text)));
  handle(IPC.aiClearQueue, conversationId => ai.clearQueue(id.parse(conversationId)));
  handle(IPC.aiTranscriptionStatus, () => ai.transcription.status());
  handle(IPC.aiTranscriptionConfigure, enabled => ai.transcription.configure(z.boolean().parse(enabled)));
  handle(IPC.aiAudioTranscribe, (value, input) => ai.transcription.request(id.parse(value), aiTranscriptionInputSchema.parse(input), undefined, assertTranscriptionWindow));
  handle(IPC.aiAudioTranscriptions, value => ai.transcription.list(id.parse(value)));
  handle(IPC.aiAudioTranscription, (value, requestId, offset) => ai.transcription.read(id.parse(value), id.parse(requestId), false, offset === undefined ? 0 : z.number().int().min(0).max(1_000_000).parse(offset)));
  handle(IPC.aiAudioTranscriptionStop, (value, requestId) => ai.transcription.stop(id.parse(value), id.parse(requestId)));
  handle(IPC.aiAudioTranscriptionStorage, before => ai.transcription.listStorage(before === undefined ? undefined : z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(before)));
  handle(IPC.aiAudioTranscriptionStorageInspect, requestId => ai.transcription.inspectStorage(id.parse(requestId)));
  handle(IPC.aiAudioTranscriptionStorageClear, (requestId, token, confirm) => {
    const target = id.parse(requestId), expected = z.string().regex(/^[a-f0-9]{64}$/).parse(token); z.literal(true).parse(confirm);
    return ai.transcription.clearStorageText(target, expected, async (snapshot, signal) => {
      assertTranscriptionWindow(); if (signal.aborted) return false;
      const entry = snapshot.entry;
      const result = await dialog.showMessageBox(window, { type: "warning", title: "清理本机转写文字", message: `清理「${path.basename(entry.path)}」已保存的转写文字？`,
        detail: `对话：${entry.title}\n请求：${entry.requestId}\n原路径：${entry.path}\n已保存文字：${entry.textCharacters.toLocaleString()} 字符，UTF-8 ${entry.textBytes.toLocaleString()} 字节。\n\n仅清除此条本机回执中的文字，不删除原媒体、其他转写或已引用到聊天／文件中的内容，也不会请求服务商删除数据。\n请求编号、音轨哈希、分段状态及可能收费的未知回执全部保留，清理不等于未发送、退款或允许重发，不会自动重新上传。\n本入口无法恢复清理的文字，请先另行保存需要的内容。文字字节数不是数据库文件大小；SQLite旧页、日志或系统备份可能仍有副本，不是安全擦除，也不保证数据库文件立即缩小。`,
        buttons: ["取消", "仅清理文字，保留回执"], defaultId: 0, cancelId: 0, signal });
      assertTranscriptionWindow(); return !signal.aborted && result.response === 1;
    });
  });
  handle(IPC.aiPythonCacheStatus, () => ai.pythonCacheStatus());
  handle(IPC.aiPythonCacheRecycle, (token, confirm) => {
    const expected = z.string().regex(/^[a-f0-9]{64}$/).parse(token); z.literal(true).parse(confirm);
    const assertCurrent = () => {
      if (disposed || window.isDestroyed() || !isTrustedAiFrame({ senderId: window.webContents.id, expectedSenderId: window.webContents.id,
        frameIsMain: true, url: window.webContents.mainFrame.url, entryPath, devUrl: process.env.VITE_DEV_SERVER_URL })) throw Error("原设置页面已关闭或变化，未继续清理缓存");
    };
    return ai.recyclePythonCache(expected, async (snapshot, signal) => {
      assertCurrent();
      const response = await dialog.showMessageBox(window, { type: "warning", title: "重置 Python 私有缓存", message: "将可重建的 Python 环境移入系统回收站？",
        detail: `仅此目录：${snapshot.path}\n文件：${snapshot.files} 个；大小：${snapshot.bytes.toLocaleString()} 字节；环境：${snapshot.environments} 个；未完成暂存：${snapshot.staging} 个。\n不会清理随包原件、API、授权、对话、Skill、素材或结果。下次运行 Python 脚本前，将从随包固定原件重新准备并全量校验，无须下载，不会自动继续旧脚本。\n仅移入系统回收站，不永久删除；可在系统回收站恢复。磁盘空间需由系统实际回收后释放。失败不改用永久删除，也不自动重试。`,
        buttons: ["取消", "移入回收站，下次重建"], defaultId: 0, cancelId: 0, signal });
      assertCurrent(); return !signal.aborted && response.response === 1;
    }, file => { assertCurrent(); return shell.trashItem(file); });
  });
  handle(IPC.aiConfigure, (input) => ai.configure(z.object({ baseUrl: z.string().max(2048), apiKey: z.string().max(8192).optional(), api: aiApiProtocolSchema.optional(), engineMode: z.enum(["harness", "codex"]).optional() }).strict().parse(input)));
  handle(IPC.aiClearKey, () => ai.clearKey());
  handle(IPC.aiTest, () => ai.test());
  handle(IPC.aiApiDiagnostics, () => ai.apiDiagnostics.status());
  handle(IPC.aiSeedanceEvaluationPreview, () => ai.previewSeedanceEvaluation());
  handle(IPC.aiSeedanceEvaluationStatus, () => ai.seedanceEvaluation.status());
  handle(IPC.aiSeedanceEvaluationStop, requestId => ai.stopSeedanceEvaluation(id.parse(requestId)));
  handle(IPC.aiSeedanceEvaluationRun, (input, confirm) => {
    const selection = seedanceEvaluationInputSchema.parse(input); z.literal(true).parse(confirm);
    return ai.runSeedanceEvaluation(selection, async (report, signal) => {
      assertTranscriptionWindow(); if (signal.aborted) return false;
      const result = await dialog.showMessageBox(window, { type: "warning", title: "Seedance20 模型评测（可能收费）",
        message: `发送选定的 ${report.results.length} 个案例及技能上下文进行作答和评审？`,
        detail: `服务：${report.baseUrl}\n固定模型：gpt-6.1-sol（作答和评审均相同，不换模型）\n技能版本：${report.version}\n案例：${report.results.map(item => item.id).join("、")}\n最多${report.maxRequests}次模型请求，每次最多4096输出Token；实际输入含引擎上下文，费用无法预先核实。\n\n会发送所选案例提示词、断言、根技能、期望子技能、对应状态样例及评分规则；预览已列出包内文件、哈希和截断范围。内容来自已导入Skill，不代表可信。\n不读取工作台素材、用户对话或外部账号，不执行Skill脚本，不允许工具，不上传心影或生成。\n使用Pro私有独立引擎；API Key不传给脚本。预置子技能的文字评测不证明动态激活、真实媒体分析、平台新鲜度或发布就绪。\n停止、离开技能页或失败后不自动重试；已发送内容和费用不能撤回。结果仅本次启动保存，独立引擎现场保留，不写入普通导演对话。`,
        checkboxLabel: "允许仅本次案例及列明技能上下文发送至已配置模型，并接受API费用", checkboxChecked: false,
        buttons: ["取消", "仅运行本次评测"], defaultId: 0, cancelId: 0, signal });
      assertTranscriptionWindow(); return !signal.aborted && result.response === 1 && result.checkboxChecked === true;
    }, assertTranscriptionWindow);
  });
  handle(IPC.aiApiDiagnosticsStop, value => ai.apiDiagnostics.stop(id.parse(value)));
  handle(IPC.aiApiDiagnosticsRun, confirm => {
    z.literal(true).parse(confirm);
    const assertCurrent = () => {
      if (disposed || window.isDestroyed() || !isTrustedAiFrame({ senderId: window.webContents.id, expectedSenderId: window.webContents.id,
        frameIsMain: true, url: window.webContents.mainFrame.url, entryPath, devUrl: process.env.VITE_DEV_SERVER_URL })) throw Error("原设置页面已关闭或变化，API验证未继续");
    };
    return ai.runApiDiagnostics(async (report, signal) => {
      assertCurrent(); if (signal.aborted) return false;
      const result = await dialog.showMessageBox(window, { type: "warning", title: "逐项验证 AI API（可能收费）", message: "验证已保存API的模型、多轮、流式、图片和工具能力？",
        detail: `服务：${report.baseUrl}\n固定模型：gpt-6.1-sol，不自动更换。\n最多5次模型请求，每次最多2048输出Token；输入用量包含官方引擎上下文，最终费用无法预先核实。\n\n仅发送随机文字、一张双色合成图片，以及无副作用测试工具的随机值。不读取用户文件、Skill、对话或心影账号，不上传心影、不生图或生视频。\n测试使用独立临时引擎，结束后尝试清理合成目录；不会写入普通导演对话。\n可停止后续请求，但不能撤回已发送请求和费用；失败不自动重试。通过只代表本次对应合成测试，不等于真实创作或全部能力验收。`,
        buttons: ["取消", "仅批准本次API验证"], defaultId: 0, cancelId: 0, signal });
      assertCurrent(); return !signal.aborted && result.response === 1;
    }, assertCurrent);
  });
  handle(IPC.aiConversations, () => ai.store.list());
  handle(IPC.aiConversationHistory, input => ai.store.history(aiConversationHistoryInputSchema.parse(input === undefined ? {} : input)));
  handle(IPC.aiConversationOrganize, (value, input) => ai.store.organizeConversation(id.parse(value), aiConversationOrganizationSchema.parse(input)));
  handle(IPC.aiConversationGroup, input => ai.store.changeConversationGroup(aiConversationGroupChangeSchema.parse(input)));
  handle(IPC.aiConversationsRemove, input => ai.manageConversations(aiConversationRemovalInputSchema.parse(input), true));
  handle(IPC.aiConversationsRestore, input => ai.manageConversations(aiConversationRemovalInputSchema.parse(input), false));
  handle(IPC.aiCreativeContext, value => ai.creativeContext.get(id.parse(value)));
  handle(IPC.aiCreativeContextChange, (value, input) => ai.changeCreativeContext(id.parse(value), aiCreativeChangeSchema.parse(input)));
  handle(IPC.aiConversationCreate, (projectId) => {
    const detail = ai.store.create(projectId === undefined ? undefined : id.parse(projectId));
    ai.generationTargets?.state(detail.conversation.id);
    return ai.conversation(detail.conversation.id);
  });
  handle(IPC.aiConversation, (value, before) => {
    const conversationId = id.parse(value); ai.generationTargets?.state(conversationId);
    return ai.conversation(conversationId, before === undefined ? undefined : id.parse(before));
  });
  const targets = () => { if (!ai.generationTargets) throw new Error("生成目标服务尚未就绪"); return ai.generationTargets; };
  handle(IPC.aiGenerationTarget, (value, selectedProjectId) => targets().state(id.parse(value), selectedProjectId === undefined ? undefined : id.parse(selectedProjectId)));
  handle(IPC.aiGenerationTargetFollow, (value, raw) => {
    const version = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
    const input = z.object({ expectedRevision: version, expectedPlanRevision: version, plan: aiGenerationPlanInputSchema.optional() }).strict().parse(raw);
    assertTranscriptionWindow();
    if (!ai.generationPlans) throw Error("生成方案服务尚未就绪");
    return targets().followCurrent(id.parse(value), input, ai.generationPlans);
  });
  handle(IPC.aiGenerationTargetRebind, (value, raw) => {
    const conversationId = id.parse(value), version = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
    const input = z.object({ expectedRevision: version, expectedPlanRevision: version, plan: aiGenerationPlanInputSchema.optional(),
      target: z.object({ localProjectId: id, name: z.string().min(1).max(512), workspaceId: z.string().min(1).max(512),
        catalogProjectId: z.string().min(1).max(512), remoteProjectId: z.string().min(1).max(512), sessionId: z.string().min(1).max(512), platformUrl: z.string().min(1).max(8192) }).strict() }).strict().parse(raw);
    assertTranscriptionWindow();
    if (!ai.generationPlans) throw Error("生成方案服务尚未就绪");
    return targets().rebindCurrent(conversationId, input, ai.generationPlans);
  });
  handle(IPC.aiGenerationProjectSelect, (value, projectId, version) => targets().selectProject(id.parse(value), projectId === null ? null : id.parse(projectId), z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).parse(version)));
  handle(IPC.aiGenerationProjects, (value, query, page) => targets().projects(id.parse(value), query === undefined ? "" : z.string().max(200).parse(query), page === undefined ? 1 : z.number().int().min(1).max(10000).parse(page)));
  handle(IPC.aiGenerationOfficialProjectSelect, (value, contextRef, version) => targets().selectOfficialProject(id.parse(value), z.string().min(1).max(8192).parse(contextRef), z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).parse(version)));
  handle(IPC.aiGenerationConversations, value => targets().conversations(id.parse(value)));
  handle(IPC.aiGenerationConversationSelect, async (value, data) => {
    const conversationId = id.parse(value); const input = aiGenerationConversationSchema.parse(data); const service = targets();
    const token = service.confirmationToken(conversationId, input.expectedRevision, input); const state = service.state(conversationId);
    const localAdoption = input.action === "select" && input.sessionId === state.workbenchTarget?.sessionId && !state.pendingCreation;
    const response = await dialog.showMessageBox(window, { type: "question", title: input.action === "new" ? "新建心影会话" : "选择心影会话",
      message: `${input.action === "new" ? "新建空白会话；本地草稿" : "切换生成目标；本地草稿"}：${state.workbenchTarget?.name ?? "未绑定项目"}`,
      detail: `${state.workbenchTarget ? generationTargetDescription(state.workbenchTarget) : "尚未绑定心影项目"}\n目标会话：${input.action === "new" ? "由心影返回真实新会话编号" : input.sessionId}\n${localAdoption ? "仅让此 AI 对话采用工作台已经选定的当前会话；不访问官网、不切换工作台、不退出历史重新编辑，也不处理或重试旧任务。正式生成仍须核对官方目标与参数。" : "会更新此项目工作台的会话绑定，并退出原历史重新编辑关联；不修改提示词和参考素材。"}\n其他 AI 对话保留各自原目标，旧生成方案需要重新保存确认。\n本次不上传素材、不提交生成，不产生生成费用。${input.action === "new" ? "\n如回执不明，先刷新并选择已有会话，不自动重复新建。" : ""}`,
      buttons: ["取消", input.action === "new" ? "确认新建" : "确认选择"], defaultId: 0, cancelId: 0 });
    if (response.response !== 1 || window.isDestroyed()) throw new Error("已取消，未切换或新建会话");
    return service.selectConversation(conversationId, input, token);
  });
  handle(IPC.aiConversationUpdate, (value, input) => {
    const conversationId = id.parse(value);
    const parsed = z.object({ title: z.string().trim().min(1).max(120).optional(), draft: z.string().max(100_000).optional(), skillName: z.string().regex(/^(?:[a-z0-9][a-z0-9_-]{0,79})?$/).nullable().optional(),
      generationModels: z.object({ imageModel: z.string().min(1).max(200), videoModel: z.string().min(1).max(200) }).strict().optional(), expectedGenerationModelsRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).optional() }).strict().parse(input);
    if (parsed.generationModels || parsed.expectedGenerationModelsRevision !== undefined) {
      if (!parsed.generationModels || parsed.expectedGenerationModelsRevision === undefined || Object.keys(parsed).length !== 2) throw Error("请单独保存当前模型选择及其版本，不能混入草稿或其他修改");
      return ai.setGenerationModels(conversationId, parsed.generationModels, parsed.expectedGenerationModelsRevision);
    }
    return ai.store.update(conversationId, parsed);
  });
  handle(IPC.aiAttachmentsAdd, (value, paths) => ai.attachments.add(id.parse(value), z.array(z.string().min(1).max(2048)).min(1).max(50).parse(paths)));
  handle(IPC.aiProjectMedia, (value, kind, query, page) => {
    if (!ai.projectMedia) throw Error("项目素材服务不可用");
    return ai.projectMedia.list(id.parse(value), z.enum(["workbench", "result"]).parse(kind), query === undefined ? "" : z.string().max(120).parse(query), page === undefined ? 1 : z.number().int().min(1).max(100_000).parse(page));
  });
  handle(IPC.aiProjectMediaReference, (value, selection) => ai.referenceProjectMedia(id.parse(value), aiProjectMediaSelectionSchema.parse(selection), async root => {
    assertTranscriptionWindow();
    const selected = await dialog.showOpenDialog(window, { title: "复制原件到工作区并引用（不上传、不生成）", defaultPath: root, buttonLabel: "复制到此文件夹并引用", properties: ["openDirectory"] });
    assertTranscriptionWindow(); return selected.canceled ? null : selected.filePaths[0] ?? null;
  }, assertTranscriptionWindow));
  handle(IPC.aiProjectResultDownload, (value, selection) => ai.downloadProjectResult(id.parse(value), aiProjectResultDownloadSchema.parse(selection), async root => {
    assertTranscriptionWindow();
    const selected = await dialog.showOpenDialog(window, { title: "下载心影原件到工作区并引用（不发送模型、不生成）", defaultPath: root, buttonLabel: "下载到此文件夹并引用", properties: ["openDirectory"] });
    assertTranscriptionWindow(); return selected.canceled ? null : selected.filePaths[0] ?? null;
  }, assertTranscriptionWindow));
  handle(IPC.aiProjectMediaCancel, value => ai.cancelProjectMedia(id.parse(value)));
  handle(IPC.aiAttachmentRemove, (value, attachmentId) => ai.attachments.remove(id.parse(value), id.parse(attachmentId)));
  handle(IPC.aiAttachmentsPaste, async value => {
    const conversationId = id.parse(value);
    const before = ai.store.getConversation(conversationId), epoch = quickWindowEpoch;
    if (!before.workspace) throw Error("请先开启完全访问或选择已授权的工作区；粘贴不会扩大文件权限");
    const paths = await readClipboardFiles(clipboard);
    assertTranscriptionWindow();
    const current = ai.store.getConversation(conversationId);
    if (epoch !== quickWindowEpoch || JSON.stringify(current.workspace) !== JSON.stringify(before.workspace)
      || JSON.stringify(current.draftAttachments) !== JSON.stringify(before.draftAttachments)) throw Error("粘贴期间窗口、权限或附件已变化，请重新粘贴");
    return paths.length ? ai.attachments.add(conversationId, paths) : null;
  });
  handle(IPC.aiAttachmentsReorder, (value, input) => ai.attachments.reorder(id.parse(value), z.object({ expectedIds: z.array(id).max(50), attachmentIds: z.array(id).max(50) }).strict().parse(input)));
  handle(IPC.aiAttachmentArchivePreview, (value, messageId, attachmentId) => ai.attachments.archive.preview(id.parse(value), id.parse(messageId), id.parse(attachmentId)));
  handle(IPC.aiAttachmentStorage, before => ai.attachmentStorage.list(before === undefined ? undefined : z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(before)));
  handle(IPC.aiAttachmentStorageInspect, (value, messageId) => ai.inspectAttachmentStorage(id.parse(value), id.parse(messageId)));
  handle(IPC.aiAttachmentStorageRecover, (value, messageId) => ai.recoverAttachmentStorage(id.parse(value), id.parse(messageId)));
  handle(IPC.aiAttachmentStorageRecycle, (value, rawMessageId, rawToken, confirm) => {
    const conversationId = id.parse(value), messageId = id.parse(rawMessageId), token = z.string().regex(/^[a-f0-9]{64}$/).parse(rawToken); z.literal(true).parse(confirm);
    const assertCurrent = () => {
      if (disposed || window.isDestroyed() || !isTrustedAiFrame({ senderId: window.webContents.id, expectedSenderId: window.webContents.id,
        frameIsMain: true, url: window.webContents.mainFrame.url, entryPath, devUrl: process.env.VITE_DEV_SERVER_URL })) throw Error("原设置页面已关闭或变化，未继续回收附件");
    };
    return ai.recycleAttachmentStorage(conversationId, messageId, token, async (snapshot, signal) => {
      assertCurrent();
      const response = await dialog.showMessageBox(window, { type: "warning", title: "回收此消息的附件副本", message: `回收「${snapshot.title}」中一条消息的本地附件副本？`,
        detail: `仅此目录：${snapshot.path}\n消息编号：${snapshot.messageId}\n${snapshot.files} 个文件，共 ${snapshot.bytes.toLocaleString()} 字节。\n\n这些副本不是可自动重建的缓存，可能是原素材移动或删除后仅存的一份。请先另存需要保留的附件。\n不会删除原素材、聊天文字、草稿、心影素材或生成结果。回收后这条消息的附件无法预览、另存或再次供模型分析；不会改读原位置的同名文件。已发送给服务商的数据不会因此撤回。\n仅调用系统回收站，不永久删除。可在系统回收站恢复此完整目录后，回到此处点击“核对恢复”，全部内容校验通过后重新启用。空间需由系统实际释放。结果未知时不会自动重试。`,
        buttons: ["取消", "将此消息附件副本移入回收站"], defaultId: 0, cancelId: 0, signal });
      assertCurrent(); return !signal.aborted && response.response === 1;
    }, file => { assertCurrent(); return shell.trashItem(file); });
  });
  const exportingAttachments = new Set<string>();
  handle(IPC.aiAttachmentArchiveExport, async (value, rawMessageId, rawAttachmentId) => {
    const conversationId = id.parse(value), messageId = id.parse(rawMessageId), attachmentId = id.parse(rawAttachmentId);
    const key = `${conversationId}:${messageId}:${attachmentId}`;
    if (exportingAttachments.has(key)) throw new Error("正在另存此附件，请等待原操作完成");
    exportingAttachments.add(key);
    try {
      const item = ai.attachments.archive.attachment(conversationId, messageId, attachmentId);
      const grant = ai.store.getConversation(conversationId).workspace;
      if (!grant || grant.mode === "read-only") throw new Error("另存归档需要项目读写或完全访问权限；只读仍可本机预览");
      const selected = await dialog.showSaveDialog(window, { title: "另存附件归档原件（不覆盖已有文件）", defaultPath: path.join(grant.root, item.name), buttonLabel: "保存副本" });
      if (selected.canceled || !selected.filePath || disposed || window.isDestroyed()) return null;
      if (JSON.stringify(ai.store.getConversation(conversationId).workspace) !== JSON.stringify(grant)) throw new Error("另存期间权限已变化，未写入文件");
      return ai.attachments.archive.export(conversationId, messageId, attachmentId, selected.filePath);
    } finally { exportingAttachments.delete(key); }
  });
  handle(IPC.aiAttachmentsPick, async (value, rawKind) => {
    const conversationId = id.parse(value); const kind = z.enum(["files", "directory"]).parse(rawKind);
    const grant = ai.store.getConversation(conversationId).workspace;
    if (!grant) throw new Error("请先从右上角“文件”选择并授权本地工作区；添加附件不会自动扩大权限");
    const selected = await dialog.showOpenDialog(window, { title: kind === "directory" ? "引用目录（不自动读取全部文件）" : "添加对话附件（不上传心影）", defaultPath: grant.root,
      properties: kind === "directory" ? ["openDirectory"] : ["openFile", "multiSelections"] });
    if (selected.canceled || window.isDestroyed()) return null;
    if (JSON.stringify(ai.store.getConversation(conversationId).workspace) !== JSON.stringify(grant)) throw new Error("选择附件期间工作区权限已变化，请重新选择");
    return ai.attachments.add(conversationId, selected.filePaths);
  });
  handle(IPC.aiSend, (input) => ai.send(z.object({ conversationId: id, text: z.string().max(100_000), attachmentIds: z.array(id).max(50).optional(), effort: z.string().max(30).optional(), skillName: z.string().max(80).nullable().optional(), expectedGenerationModelsRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).optional(), planMode: z.boolean().optional(), model: z.string().max(200).optional(), providerId: z.string().max(80).optional() }).strict().parse(input)));
  handle(IPC.aiQuickGenerate, input => {
    const epoch = quickWindowEpoch;
    return ai.quickGenerate(aiQuickGenerationSchema.parse(input), () => {
      assertTranscriptionWindow();
      if (epoch !== quickWindowEpoch) throw Error("主窗口已变化，未继续快捷生成");
    });
  });
  handle(IPC.aiReplyRetry, (value, messageId) => ai.retryReply(id.parse(value), id.parse(messageId)));
  handle(IPC.aiCompactContext, async (value, confirm) => {
    const conversationId = id.parse(value); z.literal(true).parse(confirm);
    if (compactionOperation) throw Error("已有上下文整理确认或操作，请先等待或停止");
    const conversation = ai.store.getConversation(conversationId), status = ai.status(), frame = window.webContents.mainFrame, connectionRevision = ai.connectionRevision();
    if (!conversation.engineThreadId && !(status.engineMode === "harness" && ai.store.get(conversationId).messages.length > 0)) throw Error("此对话尚无模型历史，无需整理");
    const operation = { conversationId, controller: new AbortController() }; compactionOperation = operation;
    try {
      assertTranscriptionWindow();
      const result = await dialog.showMessageBox(window, { type: "question", title: "整理模型上下文",
        message: `整理「${conversation.title}」的模型上下文？`,
        detail: `服务：${status.baseUrl}\n当前模型：${status.model}。\n\n将把此模型对话已有的云端历史交给已配置 API 整理为摘要，会产生模型 API 用量；无法保证每次都更省。摘要可能省略细节，继续时应核对已存方案或创作备忘，完整 Skill 会重新载入。\n本机完整聊天记录、未发送草稿、附件、方案、素材顺序、参数和心影会话均保留。\n不重新读取工作区文件，不上传心影、不授权、不生成，不自动重试。停止不能撤回已经发送的请求或费用。`,
        buttons: ["取消", "仅整理当前上下文"], defaultId: 0, cancelId: 0, signal: operation.controller.signal });
      assertTranscriptionWindow();
      if (operation.controller.signal.aborted || result.response !== 1) return;
      const current = ai.store.getConversation(conversationId), currentStatus = ai.status();
      if (frame !== window.webContents.mainFrame || current.engineThreadId !== conversation.engineThreadId || JSON.stringify(current.workspace) !== JSON.stringify(conversation.workspace)
        || ai.connectionRevision() !== connectionRevision || currentStatus.baseUrl !== status.baseUrl || currentStatus.maskedKey !== status.maskedKey) throw Error("确认期间原对话、权限或 API 已变化，请重新核对，未整理");
      await ai.compactContext(conversationId, operation.controller.signal);
    } finally { if (compactionOperation === operation) compactionOperation = null; }
  });
  handle(IPC.aiInterrupt, (value) => ai.interrupt(id.parse(value)));
  handle(IPC.aiSkills, () => ai.skillManager.list());
  handle(IPC.aiSkillImport, async (value) => {
    const kind = z.enum(["folder", "zip"]).parse(value);
    const selected = await dialog.showOpenDialog(window, kind === "folder"
      ? { title: "选择包含 SKILL.md 的完整技能文件夹", properties: ["openDirectory"] }
      : { title: "选择 Skill 压缩包", properties: ["openFile"], filters: [{ name: "Skill 压缩包", extensions: ["zip"] }] });
    if (selected.canceled || !selected.filePaths[0]) return null;
    return ai.changeSkills(() => kind === "folder" ? ai.skillManager.importDirectory(selected.filePaths[0]) : ai.skillManager.importZip(selected.filePaths[0]));
  });
  const skillName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/);
  handle(IPC.aiSkillDependencyResolve, (name, script, requestId) => ai.resolveSkillDependencies(skillName.parse(name), z.string().min(1).max(2048).parse(script), id.parse(requestId), assertTranscriptionWindow));
  handle(IPC.aiSkillDependencyStop, requestId => ai.stopSkillDependencyResolution(id.parse(requestId)));
  const skillUpdateToken = z.string().regex(/^[a-f0-9]{64}$/);
  handle(IPC.aiSkillUpdatePreview, (name, kind) => {
    const target = skillName.parse(name), sourceKind = z.enum(["folder", "zip"]).parse(kind);
    return ai.previewSkillUpdate(target, sourceKind, async () => {
      const selected = await dialog.showOpenDialog(window, sourceKind === "folder"
        ? { title: `选择 ${target} 的新版完整文件夹（先预览）`, properties: ["openDirectory"] }
        : { title: `选择 ${target} 的新版 ZIP（先预览）`, properties: ["openFile"], filters: [{ name: "Skill 压缩包", extensions: ["zip"] }] });
      return selected.canceled ? null : selected.filePaths[0] ?? null;
    }, assertTranscriptionWindow);
  });
  handle(IPC.aiSkillUpdateApply, token => ai.applySkillUpdate(skillUpdateToken.parse(token), async (preview, signal) => {
    assertTranscriptionWindow(); if (signal.aborted) return false;
    const response = await dialog.showMessageBox(window, { type: "warning", title: "确认更新完整 Skill", message: `更新 ${preview.name}：v${preview.currentVersion} → v${preview.candidate.version}？`,
      detail: `来源：${preview.source}\n新增 ${preview.changes.added} 项，修改 ${preview.changes.modified} 项，移除 ${preview.changes.removed} 项（含空目录）。\n将使用已预览的冻结副本，不重新读取来源。当前技能与副本确认后再次核对，变化或过期则停止。\n先保留当前完整备份，再整体替换。更新后${preview.candidate.enabled ? "启用" : "保持停用"}，不自动安装依赖或执行脚本。\n不会修改原始来源、调用模型、上传素材或提交生成。版本号由来源声明，不代表已核实上游最新版本或可信性。`,
      buttons: ["取消", "确认更新并保留备份"], defaultId: 0, cancelId: 0, signal });
    assertTranscriptionWindow(); return !signal.aborted && response.response === 1;
  }));
  handle(IPC.aiSkillUpdateDiscard, token => ai.discardSkillUpdate(skillUpdateToken.parse(token)));
  handle(IPC.aiSkillBackups, cursor => ai.skillManager.listBackups(cursor === undefined ? undefined : z.string().min(1).max(128).parse(cursor)));
  handle(IPC.aiSkillBackupInspect, (name, versionId) => ai.skillManager.inspectBackup(skillName.parse(name), id.parse(versionId)));
  handle(IPC.aiSkillBackupRestore, (name, versionId, token) => ai.restoreSkillBackup(skillName.parse(name), id.parse(versionId), z.string().regex(/^[a-f0-9]{64}$/).parse(token), async (inspection, signal) => {
    const assertCurrent = () => {
      if (disposed || window.isDestroyed() || !isTrustedAiFrame({ senderId: window.webContents.id, expectedSenderId: window.webContents.id,
        frameIsMain: true, url: window.webContents.mainFrame.url, entryPath, devUrl: process.env.VITE_DEV_SERVER_URL })) throw Error("原技能设置页面已关闭或变化，未继续恢复");
    };
    assertCurrent(); if (signal.aborted || !inspection.skill) return false;
    const skill = inspection.skill;
    const response = await dialog.showMessageBox(window, { type: "warning", title: "恢复完整 Skill 备份", message: `恢复 ${skill.name} · v${skill.version}？`,
      detail: `备份编号：${inspection.versionId}\n${inspection.current.installed ? `当前版本：${inspection.current.version ?? "文件不可用"}；将先保留完整备份，再替换。` : "当前未安装；将从 Pro 保留备份恢复，不需要原始文件夹。"}\n恢复后状态：${skill.enabled ? "启用" : "停用"}（沿用所选备份的记录，不继承当前开关）。\n完整技能：${skill.fileCount} 个文件，${skill.totalBytes.toLocaleString()} 字节；${skill.license}。\n来源记录：${skill.source}\n\n已核对完整文件树与内容；确认后再核对，变化则停止。所选备份会移入已安装目录，不额外复制一份。不会修改原始来源、执行脚本、调用模型、上传素材或提交生成。启用不代表批准执行脚本。`,
      buttons: ["取消", "确认恢复此备份"], defaultId: 0, cancelId: 0, signal });
    assertCurrent(); return !signal.aborted && response.response === 1;
  }));
  handle(IPC.aiSkillEnable, (name, enabled) => ai.changeSkills(() => ai.skillManager.setEnabled(skillName.parse(name), z.boolean().parse(enabled))));
  handle(IPC.aiSkillRollback, (name, versionId) => ai.changeSkills(() => ai.skillManager.rollback(skillName.parse(name), id.parse(versionId))));
  handle(IPC.aiSkillRemove, (name) => ai.changeSkills(() => ai.skillManager.remove(skillName.parse(name))));
  handle(IPC.aiWorkspacePick, async (value) => {
    const conversationId = id.parse(value); ai.store.getConversation(conversationId);
    const selected = await dialog.showOpenDialog(window, { title: "选择 AI 工作区（默认只读，不自动发送文件到云端）", properties: ["openDirectory"] });
    if (selected.canceled || !selected.filePaths[0]) return null;
    return ai.workspace.grant(conversationId, { root: selected.filePaths[0], mode: "read-only", cloudAnalysis: false, platformUpload: false });
  });
  handle(IPC.aiWorkspaceConfigure, async (value, input) => {
    const conversationId = id.parse(value);
    const grant = z.object({ root: z.string().min(1).max(2048), mode: z.enum(["read-only", "workspace-write", "full-access"]), cloudAnalysis: z.boolean(), platformUpload: z.boolean() }).strict().parse(input);
    const previous = ai.store.getConversation(conversationId).workspace;
    const epoch = quickWindowEpoch, previousGrant = JSON.stringify(previous);
    const assertCurrent = () => {
      assertTranscriptionWindow();
      if (quickWindowEpoch !== epoch || JSON.stringify(ai.store.getConversation(conversationId).workspace) !== previousGrant) throw Error("工作区权限已变化，未采用旧的授权确认");
    };
    assertCurrent();
    if (expandsWorkspacePermission(previous, grant)) {
      const result = await dialog.showMessageBox(window, { type: "warning", title: "确认工作区权限", message: `工作区：${grant.root}`,
        detail: `文件权限：${grant.mode === "full-access" ? "完全访问（文件工具可访问项目外普通文件，仍排除凭据）" : grant.mode === "workspace-write" ? "项目内读写" : "只读"}\n云端模型分析：${grant.cloudAnalysis ? "允许：按指令读取的文件内容会发送至已配置的 AI 服务" : "不允许"}\n心影上传：${grant.platformUpload ? "允许将主动加入生成参考、或明确要求纳入生成方案的素材上传心影官方 MCP；可在点击生成前提前申请视频审核并回绑，不自动上传普通聊天分析附件，不代表官方审核通过，也不提交生成。请仅纳入你有权使用、并已取得必要人物授权的素材；开启不替代这些权利，也不会免除官方审核" : "不允许"}\n不会自动扫描全盘，覆盖、删除和运行脚本仍需单独处理。脚本执行不是目录或网络沙箱，必须再逐次批准风险。`, buttons: ["取消", "确认授权"], defaultId: 0, cancelId: 0 });
      if (result.response !== 1) throw new Error("已取消权限变更");
    }
    assertCurrent();
    const saved = ai.workspace.grant(conversationId, grant);
    resumeGrantedVideoReferences(conversationId, previous, saved, epoch);
    return saved;
  });
  handle(IPC.aiFullAccess, async (value, enabled) => {
    const conversationId = id.parse(value), previous = ai.store.getConversation(conversationId).workspace, epoch = quickWindowEpoch;
    const grant = await fullAccess.set(conversationId, z.boolean().parse(enabled));
    resumeGrantedVideoReferences(conversationId, previous, grant, epoch);
    return grant;
  });
  handle(IPC.aiWorkspaceRevoke, (value) => ai.workspace.revoke(id.parse(value)));
  handle(IPC.aiFiles, (value, file, cursor) => ai.workspace.page(id.parse(value), file === undefined ? undefined : z.string().max(2048).parse(file), false, cursor === undefined ? undefined : z.string().max(16_384).parse(cursor)));
  handle(IPC.aiFileSearch, (value, query) => ai.workspace.search(id.parse(value), z.string().min(1).max(120).parse(query)));
  handle(IPC.aiFileSearchPage, (value, input) => ai.workspace.searchPage(id.parse(value), aiFileSearchInputSchema.parse(input)));
  handle(IPC.aiContentSearch, (value, query) => ai.workspace.searchContent(id.parse(value), z.string().min(1).max(120).parse(query)));
  handle(IPC.aiContentSearchPage, (value, input) => ai.workspace.searchContentPage(id.parse(value), aiContentSearchInputSchema.parse(input)));
  handle(IPC.aiFileInfo, (value, file) => ai.workspace.fileInfo(id.parse(value), z.string().min(1).max(2048).parse(file)));
  handle(IPC.aiFolderInfo, (value, file) => ai.workspace.folderInfo(id.parse(value), z.string().min(1).max(2048).parse(file)));
  handle(IPC.aiWorkspaceStop, value => { const conversationId = id.parse(value); ai.store.getConversation(conversationId); ai.workspace.cancelPending(conversationId); });
  handle(IPC.aiFileOrganize, (value, input) => ai.workspace.organizeFile(id.parse(value), aiFileOperationSchema.parse(input)));
  handle(IPC.aiFileOperations, (value, requestId) => ai.workspace.fileOperations(id.parse(value), requestId === undefined ? undefined : id.parse(requestId)));
  handle(IPC.aiScriptRun, (value, input) => ai.workspace.runScript(id.parse(value), aiScriptSchema.parse(input)));
  handle(IPC.aiScriptRuns, (value, requestId) => ai.workspace.scriptRuns(id.parse(value), requestId === undefined ? undefined : id.parse(requestId)));
  handle(IPC.aiScriptStop, (value, requestId) => ai.workspace.stopScript(id.parse(value), id.parse(requestId)));
  handle(IPC.aiTextEdit, (value, input) => ai.workspace.editText(id.parse(value), aiEditTextSchema.parse(input)));
  handle(IPC.aiTextBackups, (value, file) => ai.workspace.textBackups(id.parse(value), z.string().min(1).max(2048).parse(file)));
  handle(IPC.aiTextRestore, (value, backupId, version) => {
    const input = aiRestoreTextSchema.parse({ backupId, expectedVersion: version });
    return ai.workspace.restoreTextBackup(id.parse(value), input.backupId, input.expectedVersion);
  });
  handle(IPC.aiFileRead, (value, file) => ai.workspace.readContent(id.parse(value), z.string().min(1).max(2048).parse(file)));
  handle(IPC.aiImageView, (value, file) => ai.workspace.viewImage(id.parse(value), z.string().min(1).max(2048).parse(file)));
  handle(IPC.aiMediaInfo, (value, file) => ai.workspace.inspectMedia(id.parse(value), z.string().min(1).max(2048).parse(file)));
  handle(IPC.aiMediaPlaybackOpen, (value, input) => ai.mediaPreviews.open(id.parse(value), z.discriminatedUnion("source", [
    z.object({ source: z.literal("workspace"), path: z.string().min(1).max(2048), sourceVersion: z.string().min(1).max(256) }).strict(),
    z.object({ source: z.literal("archive"), messageId: id, attachmentId: id }).strict(),
  ]).parse(input)));
  handle(IPC.aiMediaPlaybackClose, (value, token) => ai.mediaPreviews.close(id.parse(value), id.parse(token)));
  handle(IPC.aiVideoFrame, (value, file, seconds) => ai.workspace.videoFrame(id.parse(value), z.string().min(1).max(2048).parse(file), z.number().min(0).max(86_400).parse(seconds)));
  handle(IPC.aiVideoStoryboard, (value, file, options) => ai.workspace.videoStoryboard(id.parse(value), z.string().min(1).max(2048).parse(file), aiVideoStoryboardOptionsSchema.parse(options)));
  handle(IPC.aiFileAudit, (value) => ai.workspace.audit(id.parse(value)));
  handle(IPC.aiGenerationPlan, value => ai.store.generationPlan(id.parse(value)));
  handle(IPC.aiGenerationMaterialPreview, async (value, raw) => {
    const conversationId = id.parse(value), input = aiGenerationMaterialPreviewSchema.parse(raw);
    if (!ai.generationPlans) throw Error("生成方案服务尚未启用");
    assertTranscriptionWindow();
    if (materialPreviews.has(input.requestId) || materialPreviews.size >= 2) throw Error("素材预览仍在处理，请等待停止完成后再试");
    const controller = new AbortController(); materialPreviews.set(input.requestId, { conversationId, controller });
    try { return await ai.generationPlans.previewMaterial(conversationId, input, controller.signal, assertTranscriptionWindow); }
    finally { materialPreviews.delete(input.requestId); }
  });
  handle(IPC.aiGenerationMaterialPreviewCancel, (value, request) => {
    const conversationId = id.parse(value), requestId = id.parse(request);
    const operation = materialPreviews.get(requestId);
    if (operation?.conversationId === conversationId) operation.controller.abort();
  });
  const workbench = () => { if (!ai.generationPlans) throw new Error("工作台恢复服务尚未启用"); return ai.generationPlans.workbench; };
  handle(IPC.aiWorkbenchBackups, (value, cursor) => workbench().list(id.parse(value), cursor === undefined ? undefined : id.parse(cursor)));
  handle(IPC.aiWorkbenchBackupPreview, (value, backupId) => workbench().preview(id.parse(value), id.parse(backupId)));
  const restoringWorkbenches = new Set<string>();
  handle(IPC.aiWorkbenchBackupRestore, async (value, backupId, token, confirm) => {
    const conversationId = id.parse(value), savedId = id.parse(backupId), expected = z.string().regex(/^[a-f0-9]{64}$/).parse(token); z.literal(true).parse(confirm);
    if (restoringWorkbenches.has(conversationId)) throw new Error("正在确认恢复，请等待本次操作结束");
    const preview = workbench().preview(conversationId, savedId);
    if (preview.token !== expected) throw new Error("工作台、方案或生成目标已变化，请重新预览后恢复");
    if (preview.issues.length) throw new Error(preview.issues.join("；"));
    restoringWorkbenches.add(conversationId);
    try {
      const response = await dialog.showMessageBox(window, { type: "warning", title: "恢复工作台草稿", message: `恢复「${preview.backup.projectName}」的工作台？`,
        detail: `备份时间：${preview.backup.createdAt}\n心影会话：${new URL(preview.project.platformUrl).searchParams.get("sessionId")}\n参考素材：${preview.backup.referenceCount} 项；人像引用：${preview.backup.portraitCount} 项。\n将恢复提示词、参数、素材顺序及本地副本，并先备份当前工作台。\n${preview.warnings?.length ? `${preview.warnings.join("\n")}\n` : ""}原 AI 方案保留，需重新保存后才能再次填入或生成。不会切换会话、取消任务、重新提交、上传或收费。`,
        buttons: ["取消", "确认恢复并备份当前草稿"], defaultId: 0, cancelId: 0 });
      if (response.response !== 1 || window.isDestroyed()) throw new Error("已取消恢复，工作台未改变");
      return workbench().restore(conversationId, savedId, expected, true);
    } finally { restoringWorkbenches.delete(conversationId); }
  });
  const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
  handle(IPC.aiGenerationPlanConfirmReferences, (value, version) => {
    if (!ai.generationPlans) throw new Error("生成方案服务尚未启用");
    return ai.generationPlans.confirmReferences(id.parse(value), revision.parse(version));
  });
  handle(IPC.aiGenerationPlanSave, (value, input, version) => {
    if (!ai.generationPlans) throw new Error("生成方案服务尚未启用");
    const conversationId = id.parse(value);
    ai.store.ensureGenerationModels(conversationId);
    return ai.generationPlans.saveAsync(conversationId, aiGenerationPlanInputSchema.parse(input), revision.parse(version));
  });
  handle(IPC.aiGenerationPlanApply, async (value, version, confirm) => {
    const conversationId = id.parse(value); const expectedRevision = revision.parse(version); z.literal(true).parse(confirm);
    if (!ai.generationPlans) throw new Error("生成方案服务尚未启用");
    const plan = ai.store.generationPlan(conversationId);
    if (!plan || plan.revision !== expectedRevision) throw new Error("生成方案已更新，请重新查看后确认");
    const response = await dialog.showMessageBox(window, { type: "question", title: "填入生成工作台", message: `将方案填入本地草稿「${plan.target.name}」`,
      detail: `${generationTargetDescription(plan.target)}\n素材：${plan.manifest.materials.length} 项；生成数量：${plan.manifest.count} 条。\n将替换该项目工作台中的提示词、参数和参考素材，并保留原工作台快照。\n本次只修改本地草稿，不上传、不提交生成、不收费。`, buttons: ["取消", "确认填入"], defaultId: 0, cancelId: 0 });
    if (response.response !== 1) throw new Error("已取消填入，工作台未改变");
    // Recheck the version, target, files and grants AFTER the native dialog.
    return ai.generationPlans.applyAsync(conversationId, expectedRevision, true);
  });
  handle(IPC.aiGenerationSubmission, value => ai.generationSubmissions?.latest(id.parse(value)) ?? null);
  const resultIdSchema = z.string().min(1).max(250);
  handle(IPC.aiChatImageReference, (value, submission, result, expectedIds) => ai.referenceChatImage(
    id.parse(value), id.parse(submission), resultIdSchema.parse(result), z.array(id).max(50).parse(expectedIds), assertTranscriptionWindow));
  handle(IPC.aiChatMediaReference, (value, submission, result, expectedIds) => ai.referenceChatMedia(
    id.parse(value), id.parse(submission), resultIdSchema.parse(result), z.array(id).max(50).parse(expectedIds), assertTranscriptionWindow));
  handle(IPC.aiChatGenerationResult, (value, submission, result) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    return ai.chatGenerations.result(id.parse(value), id.parse(submission), resultIdSchema.parse(result));
  });
  handle(IPC.aiConversationMedia, (value, input) => {
    const conversationId = id.parse(value);
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    return conversationMedia(ai.store, conversationId, aiConversationMediaInputSchema.parse(input ?? {}),
      (submissionId, resultId) => ai.chatGenerations!.result(conversationId, submissionId, resultId));
  });
  handle(IPC.aiConversationMessages, (value, input) => conversationMessages(ai.store, id.parse(value), aiConversationMessagesInputSchema.parse(input)));
  handle(IPC.aiChatGenerationEditSource, (value, submission, result) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    return ai.chatGenerations.editSource(id.parse(value), id.parse(submission), resultIdSchema.parse(result));
  });
  handle(IPC.aiChatGenerationReuseState, (value, submission, result, request) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    return ai.chatGenerations.reeditState(id.parse(value), id.parse(submission), resultIdSchema.parse(result), id.parse(request));
  });
  handle(IPC.aiChatGenerationReuse, (value, submission, result, raw) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    const input = aiChatResultReuseSchema.parse(raw), epoch = quickWindowEpoch;
    const check = () => { assertTranscriptionWindow(); if (quickWindowEpoch !== epoch) throw Error("原页面已变化，未继续重新编辑"); };
    return ai.chatGenerations.reedit(id.parse(value), id.parse(submission), resultIdSchema.parse(result), input, async () => {
      check(); return true;
    }, check);
  });
  handle(IPC.aiChatGenerationEditReference, (value, submission, result, requestId, source) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    const reference = z.object({ conversationId: id, submissionId: id, resultId: resultIdSchema }).strict().parse(source);
    return ai.chatGenerations.importEditReference(id.parse(value), id.parse(submission), resultIdSchema.parse(result), id.parse(requestId), reference, assertTranscriptionWindow);
  });
  handle(IPC.aiChatImageQuickEditState, (value, submission, result, request) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    return ai.chatGenerations.quickEditState(id.parse(value), id.parse(submission), resultIdSchema.parse(result), id.parse(request));
  });
  handle(IPC.aiChatImageQuickEdit, (value, submission, result, rawInput) => {
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    const input = z.object({ requestId: id, prompt: z.string().trim().min(1).max(100_000), modelName: z.string().min(1).max(200),
      aspectRatio: z.string().min(1).max(20), resolution: z.string().min(1).max(20), imageOutputFormat: z.enum(["default", "png", "gif"]).optional() }).strict().parse(rawInput);
    const originalEpoch = quickWindowEpoch;
    const check = () => { assertTranscriptionWindow(); if (quickWindowEpoch !== originalEpoch) throw Error("原页面已变化，未继续改图"); };
    return ai.chatGenerations.quickEdit(id.parse(value), id.parse(submission), resultIdSchema.parse(result), input, async () => {
      check(); return true;
    }, check);
  });
  const chatDownloads = new Set<string>();
  handle(IPC.aiChatGenerationDownload, async (value, submission, result) => {
    const conversationId = id.parse(value), submissionId = id.parse(submission), resultId = resultIdSchema.parse(result);
    if (!ai.chatGenerations) throw Error("聊天生成结果服务尚未就绪");
    const key = `${conversationId}:${submissionId}:${resultId}`;
    if (chatDownloads.has(key)) throw Error("此原件正在下载，请等待，不重复下载");
    chatDownloads.add(key);
    try {
      const original = ai.chatGenerations.result(conversationId, submissionId, resultId);
      if (!original.canDownload) throw Error("官方原件尚未就绪，不会下载预览替代");
      const fullResult = ai.chatGenerations.resultRecord?.(conversationId, submissionId, resultId) ?? null;
      const defaultFileName = fullResult
        ? resultDownloadName(fullResult, resultMediaExtension(fullResult))
        : resultDownloadName({ name: original.name, mediaKind: original.mediaKind }, original.mediaKind === "image" ? ".png" : ".mp4");
      const selected = await dialog.showSaveDialog(window, { title: "下载生成原件", defaultPath: defaultFileName });
      if (selected.canceled || !selected.filePath || window.isDestroyed() || disposed) return null;
      assertTranscriptionWindow();
      return await ai.chatGenerations.download(conversationId, submissionId, resultId, selected.filePath);
    } finally { chatDownloads.delete(key); }
  });
  handle(IPC.aiGenerationReceiptCandidates, (value, submission, job, cursor) => {
    if (!ai.generationSubmissions) throw new Error("生成执行器尚未启用");
    return ai.generationSubmissions.candidates(id.parse(value), id.parse(submission), id.parse(job), cursor === undefined ? undefined : z.number().int().positive().max(Number.MAX_SAFE_INTEGER).parse(cursor));
  });
  handle(IPC.aiGenerationReceiptReconcile, async (value, submission, job, selection) => {
    const conversationId = id.parse(value), submissionId = id.parse(submission), jobId = id.parse(job), selectionId = id.parse(selection);
    if (!ai.generationSubmissions) throw new Error("生成执行器尚未启用");
    const current = ai.generationSubmissions.latest(conversationId);
    if (current?.id !== submissionId || !current.jobs.some(item => item.id === jobId && item.canQueryOfficial)) throw new Error("此任务不属于当前待核对批次");
    const choice = ai.generationSubmissions.receiptSelection(conversationId, submissionId, jobId, selectionId);
    const response = await dialog.showMessageBox(window, { type: "question", title: "关联原官方任务回执", message: "将所选官网记录关联到这条原提交？",
      detail: `${generationTargetDescription(current.target)}\n官方任务：${choice.taskId}；事件：${choice.eventId}\n模型：${choice.modelVariant}\n提示词片段：${choice.prompt.slice(0, 1000)}\n只更新本地任务回执。确认后会再次向官方回读，核对任务编号、完整已发送参数和素材顺序。\n不会上传、重新生成或扣费，也不会自动继续批次剩余条目。\n若不能确定这是原提交，请取消。`,
      buttons: ["取消", "确认关联原回执"], defaultId: 0, cancelId: 0 });
    if (response.response !== 1 || window.isDestroyed()) throw new Error("已取消关联，原提交保留，不重提");
    return ai.generationSubmissions.reconcile(conversationId, submissionId, jobId, selectionId);
  });
  handle(IPC.aiGenerationSubmissionContinue, async (value, submission, confirm) => {
    const conversationId = id.parse(value), submissionId = id.parse(submission); z.literal(true).parse(confirm);
    if (!ai.generationSubmissions) throw new Error("生成执行器尚未启用");
    assertTranscriptionWindow();
    const preview = ai.generationSubmissions.continuationToken(conversationId, submissionId);
    assertTranscriptionWindow();
    return ai.generationSubmissions.continue(conversationId, submissionId, preview.token);
  });
  handle(IPC.aiGenerationPlanSubmit, async (value, version, confirm) => {
    const conversationId = id.parse(value); const expectedRevision = revision.parse(version); z.literal(true).parse(confirm);
    if (!ai.generationPlans || !ai.generationSubmissions) throw new Error("心影生成执行器尚未启用");
    const epoch = quickWindowEpoch;
    const assertOwner = () => { assertTranscriptionWindow(); if (quickWindowEpoch !== epoch) throw Error("原页面已变化，未上传或提交"); };
    assertOwner();
    return ai.generationSubmissions.submitFromUser(conversationId, expectedRevision, assertOwner);
  });
  handle(IPC.aiGenerationPlanRepeat, async (value, version, previous, confirm) => {
    const conversationId = id.parse(value), expectedRevision = revision.parse(version), previousId = id.parse(previous); z.literal(true).parse(confirm);
    if (!ai.generationSubmissions) throw new Error("心影生成执行器尚未启用");
    const epoch = quickWindowEpoch;
    const assertOwner = () => { assertTranscriptionWindow(); if (quickWindowEpoch !== epoch) throw Error("原页面已变化，未新增生成"); };
    assertOwner();
    return ai.generationSubmissions.repeatFromUser(conversationId, expectedRevision, previousId, assertOwner);
  });
  handle(IPC.aiGenerationMaterialsPick, async (value, singleValue) => {
    const single = z.boolean().optional().parse(singleValue) ?? false;
    const conversationId = id.parse(value); const grant = ai.store.getConversation(conversationId).workspace;
    if (!grant) throw new Error("请先选择并授权本地工作区");
    const selected = await dialog.showOpenDialog(window, { title: "选择生成参考素材（仍受当前工作区权限限制）", defaultPath: grant.root,
      properties: single ? ["openFile"] : ["openFile", "multiSelections"], filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }] });
    if (selected.canceled) return [];
    if (single && selected.filePaths.length !== 1) throw new Error("替换素材时请选择一个文件，原素材保持不变");
    if (selected.filePaths.length > 50) throw new Error("一次最多选择50项素材");
    return selected.filePaths.map(file => ai.workspace.generationSource(conversationId, file).path);
  });
  handle(IPC.aiVideoReferenceAuthorization, (value, files, startValue) => {
    if (!ai.generationPlans) throw Error("生成方案服务尚未启用");
    return ai.generationPlans.videoReferences(id.parse(value), z.array(z.string().min(1).max(2048)).max(50).parse(files), z.boolean().optional().parse(startValue) ?? false);
  });
  const listener = (event: AiEvent) => { if (!window.isDestroyed()) window.webContents.send(IPC.aiEvent, event); };
  ai.on("event", listener);
  return () => { disposed = true; releaseCompactionFreeze?.(); window.webContents.removeListener?.("did-start-navigation", navigation); window.webContents.removeListener?.("render-process-gone", stopEvaluation); window.webContents.removeListener?.("destroyed", stopEvaluation); stopEvaluation(); ai.apiDiagnostics?.cancelPending(); ai.cancelSkillChanges(); ai.attachments.archive.cancelStorageMaintenance(); releaseProjectMediaConfirmation?.(); releaseReferenceConfirmation?.(); releaseTranscriptionConfirmation?.(); releaseGenerationConfirmation?.(); releaseFileOperations(); releaseTextConfirmation(); releaseScriptConfirmation(); ai.removeListener("event", listener); for (const channel of channels) ipcMain.removeHandler(channel); };
}
