import { createHash } from "node:crypto";
import { z } from "zod";
import type { AiMessage } from "../../shared/ai-contracts";
import { quickPlanInput, type AiQuickGenerationInput, type AiQuickGenerationResult } from "../../shared/ai-quick-generation";
import type { AiStore } from "./store";
import type { AiWorkspaceService } from "./workspace";
import type { AiAttachmentService } from "./attachments";
import type { AiGenerationPlanService } from "./generation-plan";
import type { AiGenerationSubmissionService } from "./generation-submission";
import { throwIfAiAborted } from "./cancellation";
import { redactAiError } from "./security";
import { imageProcessingPromptIssue, isPromptlessImageProcessingSelection } from "../../shared/promptless-image-processing";

const common = { modelName: z.string().min(1).max(200), aspectRatio: z.string().min(1).max(30), resolution: z.string().min(1).max(30), count: z.number().int().min(1).max(20), networkEnabled: z.boolean() };
export const aiQuickGenerationSchema = z.object({
  conversationId: z.string().uuid(), requestId: z.string().uuid(), text: z.string().max(100_000),
  attachmentIds: z.array(z.string().uuid()).max(50), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2),
  options: z.union([
    z.object({ ...common, mode: z.enum(["text-image", "reference-image"]), imageBackground: z.enum(["default", "auto", "opaque", "transparent"]), imageOutputFormat: z.enum(["default", "png", "gif"]).optional() }).strict(),
    // Shape validation only. quickPlanInput still checks the exact selected
    // model profile; -1 is never an alias of the existing adaptive 0 choice.
    z.object({ ...common, mode: z.literal("video"), duration: z.union([z.literal(-1), z.literal(0), z.number().int().min(2).max(60)]), audioEnabled: z.boolean(), draftMode: z.boolean(), videoFormat: z.enum(["mp4", "mov"]) }).strict(),
  ]), personChecks: z.array(z.object({ attachmentId: z.string().uuid(), containsPerson: z.boolean() }).strict()).max(10).optional(),
}).strict().superRefine((value, context) => {
  const processingIssue = imageProcessingPromptIssue({ modelName: value.options.modelName, mode: value.options.mode === "video" ? undefined : "image-generation" }, value.text);
  if (processingIssue) context.addIssue({ code: "custom", path: ["text"], message: processingIssue });
  // IDs alone prove no media kind. This is only a bounded preliminary gate;
  // run() checks the actual selected attachments and exact project target.
  if (!value.text.trim() && !(value.options.mode === "reference-image" && value.attachmentIds.length >= 1 && value.attachmentIds.length <= 14
    && isPromptlessImageProcessingSelection({ modelName: value.options.modelName, mode: "image-generation" }))) {
    context.addIssue({ code: "custom", path: ["text"], message: "请输入生成提示词；仅已适配图片高清可凭 1–14 张图片直接处理" });
  }
});

/** Direct-to-existing-executor path. No API key, agent runtime, Skill loading,
 * model rewriting, remote target switch, or alternative web route. */
export class AiQuickGeneration {
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService,
    private readonly attachments: AiAttachmentService, private readonly plans: AiGenerationPlanService,
    private readonly submissions: AiGenerationSubmissionService, private readonly emit: (event: import("../../shared/ai-contracts").AiEvent) => void) {}

  async run(raw: AiQuickGenerationInput, signal: AbortSignal, assertOwner: () => void): Promise<AiQuickGenerationResult> {
    const input = aiQuickGenerationSchema.parse(raw);
    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const result = (message: AiMessage): AiQuickGenerationResult => {
      const record = message.quickGeneration!;
      const plan = this.store.generationPlan(input.conversationId);
      const submission = record.planId && record.planRevision ? this.store.submissionForPlan(record.planId, record.planRevision) : null;
      return { requestId: input.requestId, plan: plan && plan.id === record.planId && plan.revision === record.planRevision ? plan : null,
        submission, status: submission ? "submitted" : record.status === "prepared" ? "prepared" : record.status === "cancelled" ? "cancelled" : "attention",
        message: submission ? "已交给官方 MCP 提交流程，结果将在聊天和结果库显示" : record.message };
    };
    // An immutable request is journaled BEFORE native confirmation. Replaying
    // it (including after restart) never opens another dialog or creates a run.
    const previous = this.store.database.db.prepare("SELECT data_json FROM ai_messages WHERE id = ?").get(input.requestId) as { data_json: string } | undefined;
    if (previous) {
      const message = JSON.parse(previous.data_json) as AiMessage;
      if (message.conversationId !== input.conversationId || message.operation !== "quick-generation" || message.quickGeneration?.fingerprint !== fingerprint) throw Error("快捷请求编号已用于其他内容，未生成新任务");
      this.store.getConversation(input.conversationId); return result(message);
    }
    throwIfAiAborted(signal); assertOwner();
    const items = this.attachments.forSend(input.conversationId, input.attachmentIds);
    const before = this.plans.context(input.conversationId);
    const proposal = quickPlanInput(input.text, input.options, items, input.personChecks, before.project.platformUrl);
    // The existing context reader pins a legacy chat's current project target
    // locally. Snapshot only after that normalization, never before it.
    const conversation = this.store.getConversation(input.conversationId);
    if (before.planRevision !== input.expectedRevision) throw Error("生成方案已变化，请查看最新方案后重试；未覆盖");
    if (!before.target.sessionId) throw Error("请先选择生成项目与 MCP 会话，快捷模式不会自动新建或切换");
    const version = this.plans.workbenchVersion(before.project), grant = JSON.stringify(conversation.workspace);
    const check = () => {
      throwIfAiAborted(signal); assertOwner();
      const current = this.store.getConversation(input.conversationId);
      if (current.projectId !== conversation.projectId || (current.targetRevision ?? 0) !== (conversation.targetRevision ?? 0)
        || JSON.stringify(current.workspace) !== grant || JSON.stringify(current.generationTarget) !== JSON.stringify(conversation.generationTarget)) throw Error("生成目标或文件权限已变化，未继续快捷生成");
      this.plans.assertWorkbenchContext(input.conversationId, version);
      if (JSON.stringify(this.attachments.forSend(input.conversationId, input.attachmentIds)) !== JSON.stringify(items)) throw Error("参考素材草稿已变化，未继续快捷生成");
      for (const item of items) {
        const info = this.workspace.fileInfo(input.conversationId, item.path);
        if (info.version !== item.sourceVersion || info.path !== item.path) throw Error(`参考素材已变化，请重新添加：${item.name}`);
      }
    };
    check();
    const archived = await this.attachments.archive.stage(input.conversationId, input.requestId, items, signal, check);
    let persisted = false;
    const message: AiMessage = { id: input.requestId, conversationId: input.conversationId, role: "user", text: input.text,
      operation: "quick-generation", quickGeneration: { revision: 1, fingerprint, options: input.options, status: "preparing", message: "快捷生成准备未完成，请核对方案；不会自动重发" },
      ...(items.length ? { attachments: archived.attachments } : {}), status: "completed", createdAt: new Date().toISOString() };
    const publish = () => { this.store.saveMessage(message); this.emit({ type: "message", message: structuredClone(message) }); };
    try {
      check(); archived.commit(() => this.store.saveMessage(message)); persisted = true;
      const plan = await this.plans.saveAsync(input.conversationId, proposal, input.expectedRevision, false, check);
      message.quickGeneration = { ...message.quickGeneration!, revision: message.quickGeneration!.revision! + 1, status: "prepared", planId: plan.id, planRevision: plan.revision, message: "方案已准备；尚未上传或生成" };
      this.store.saveMessage(message); this.emit({ type: "generation-plan", conversationId: input.conversationId, plan });
      if (plan.referenceReview) throw Error("新素材与原方案引用不同，请在右侧方案核对引用后确认生成；未上传或提交");
      check();
      this.emit({ type: "stage", conversationId: input.conversationId, label: "正在核对模型、参数和素材并提交生成" });
      const submission = await this.submissions.request(input.conversationId, plan.revision, signal, check);
      // Once accepted, retain that exact submission regardless of a subsequent
      // stop/navigation. Never throw it away or authorize a fresh retry.
      message.quickGeneration = { ...message.quickGeneration!, revision: message.quickGeneration!.revision! + 1, status: "submitted", message: "已交给官方 MCP 提交流程" };
      this.store.consumeSubmittedDraft(input.conversationId, input.text.trim(), conversation.draftVersion, input.attachmentIds);
      const current = this.store.getConversation(input.conversationId);
      if (current.title === "新的导演对话" && input.text.trim()) this.store.update(input.conversationId, { title: input.text.trim().slice(0, 32) });
      publish(); return { ...result(message), submission };
    } catch (error) {
      if (!persisted) throw error;
      const detail = redactAiError(error);
      message.quickGeneration = { ...message.quickGeneration!, revision: message.quickGeneration!.revision! + 1, status: detail.startsWith("已取消生成") ? "cancelled" : "attention", message: detail };
      publish(); return result(message);
    } finally { archived.discard(); }
  }
}
