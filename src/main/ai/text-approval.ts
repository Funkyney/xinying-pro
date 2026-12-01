import { z } from "zod";
import { aiFileOperationSchema } from "./file-operation-schema";
import { aiScriptSchema } from "./script-schema";
import { aiGenerationRequestSchema } from "./generation-request-schema";
import { aiTranscriptionInputSchema } from "./audio-transcription";
import { aiProjectMediaRequestSchema } from "./project-media-schema";

export const aiFileVersionSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const aiEditTextSchema = z.object({ path: z.string().min(1).max(2048), text: z.string().max(1_000_000), expectedVersion: aiFileVersionSchema }).strict();
export const aiRestoreTextSchema = z.object({ backupId: z.string().uuid(), expectedVersion: z.union([aiFileVersionSchema, z.literal("missing")]) }).strict();
const schemas = { edit_text: aiEditTextSchema, restore_text_backup: aiRestoreTextSchema, organize_file: aiFileOperationSchema, run_script: aiScriptSchema, request_generation: aiGenerationRequestSchema, transcribe_audio: aiTranscriptionInputSchema, request_project_media: aiProjectMediaRequestSchema };
const emptyForm = z.object({ type: z.literal("object"), properties: z.object({}).strict() }).strict();

/** The pinned engine inserts its own connector-approval step for destructive
 * annotations. Delegate ONLY an observed, identical call to our app-owned file
 * handlers or the native generation-confirmation gate. This is not human approval: the handlers still require current
 * grants, content versions and a cancel-default native confirmation. Never
 * grant session/always approval, raw fs/shell access or external MCP requests. */
export class AiTextToolApprovalGate {
  private readonly pending = new Map<string, { tool: keyof typeof schemas; arguments: string }>();
  observe(method: string, item: any): void {
    if (method === "item/completed") { this.pending.delete(item?.id); return; }
    if (method !== "item/started" || item?.type !== "mcpToolCall" || item.server !== "xinying_pro" || item.status !== "inProgress"
      || item.readOnlyHint !== false || (item.environmentId !== null && item.environmentId !== undefined)
      || typeof item.id !== "string" || typeof item.tool !== "string" || !Object.hasOwn(schemas, item.tool)) return;
    const tool = item.tool as keyof typeof schemas;
    const parsed = schemas[tool].safeParse(item.arguments);
    if (!parsed.success || this.pending.size >= 16) return;
    this.pending.set(item.id, { tool, arguments: JSON.stringify(parsed.data) });
  }
  delegate(method: string, params: any, context: { threadId: string; turnId: string; nativeConfirmationReady: boolean; fileOperationsReady?: boolean; scriptConfirmationReady?: boolean; generationConfirmationReady?: boolean; transcriptionConfirmationReady?: boolean; projectMediaConfirmationReady?: boolean }): { action: "accept"; content: Record<string, never> } | undefined {
    if (!context.turnId || method !== "mcpServer/elicitation/request" || params?.threadId !== context.threadId
      || params.turnId !== context.turnId || params.serverName !== "xinying_pro" || params.mode !== "form"
      || (params.environmentId !== null && params.environmentId !== undefined) || !emptyForm.safeParse(params.requestedSchema).success) return;
    const metadata = params._meta;
    if (metadata?.codex_approval_kind !== "mcp_tool_call" || typeof metadata.tool_name !== "string" || !Object.hasOwn(schemas, metadata.tool_name)
      || metadata.tool_annotations?.readOnlyHint !== false || metadata.tool_annotations?.destructiveHint !== true) return;
    const tool = metadata.tool_name as keyof typeof schemas;
    if (metadata.tool_annotations?.openWorldHint !== (tool === "run_script" || tool === "request_generation" || tool === "transcribe_audio" || tool === "request_project_media")) return;
    if (tool === "request_project_media" ? !context.projectMediaConfirmationReady : tool === "transcribe_audio" ? !context.transcriptionConfirmationReady : tool === "request_generation" ? !context.generationConfirmationReady : tool === "run_script" ? !context.scriptConfirmationReady : tool === "organize_file" ? !context.fileOperationsReady : !context.nativeConfirmationReady) return;
    const parsed = schemas[tool].safeParse(metadata.tool_params);
    if (!parsed.success) return;
    const encoded = JSON.stringify(parsed.data);
    const match = [...this.pending].find(([, item]) => item.tool === tool && item.arguments === encoded);
    if (!match) return;
    this.pending.delete(match[0]);
    return { action: "accept", content: {} };
  }
}
