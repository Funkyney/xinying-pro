import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AiProjectMediaKind, AiWorkspaceGrant } from "../../shared/ai-contracts";
import { AiStore } from "./store";
import { AiWorkspaceService, isSensitiveAiPath } from "./workspace";
import { AiProjectMediaService, type AiProjectMediaSummary } from "./project-media";
import { aiProjectMediaRequestSchema } from "./project-media-schema";
import { throwIfAiAborted, watchAiAbort } from "./cancellation";

export interface AiProjectMediaReceipt {
  requestId: string; projectId: string; action: "copy" | "download";
  status: "awaiting-confirmation" | "running" | "completed" | "cancelled" | "failed" | "unknown";
  paths: string[]; message: string; createdAt: string; updatedAt: string;
}
type Confirmation = AiProjectMediaSummary & { destination: string };
interface Stored { conversation_id: string; root: string; signature: string; record: string }

/** Model-facing adapter, not a second copy/downloader or composer importer.
 * A UUID is a durable request identity, never permission to write or network. */
export class AiProjectMediaTools {
  private native?: { confirm(input: Confirmation, signal: AbortSignal): Promise<boolean>; assertCurrent(): void };
  private readonly active = new Map<string, { conversationId: string; abort: AbortController }>();
  private readonly pending = new Set<Promise<AiProjectMediaReceipt>>();
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService, private readonly media: AiProjectMediaService) {
    store.database.migrateSchema("ai-project-media-requests", () => {
      store.database.db.exec(`CREATE TABLE IF NOT EXISTS ai_project_media_requests (
        request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, root TEXT NOT NULL, signature TEXT NOT NULL, record TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS ai_project_media_requests_conversation ON ai_project_media_requests(conversation_id);`);
    });
    for (const row of store.database.db.prepare("SELECT record FROM ai_project_media_requests WHERE json_extract(record, '$.status') IN ('awaiting-confirmation','running')").all() as { record: string }[]) {
      const receipt = JSON.parse(row.record) as AiProjectMediaReceipt;
      this.update(receipt, receipt.status === "running" ? "unknown" : "cancelled", receipt.status === "running"
        ? "上次复制／下载中断，可能已有副本或网络请求；请核对工作区，不会自动重试。"
        : "上次原生确认未完成，未自动继续复制或下载。");
    }
  }
  available(): boolean { return Boolean(this.native); }
  setConfirmation(confirm: NonNullable<AiProjectMediaTools["native"]>["confirm"], assertCurrent: () => void = () => {}): () => void {
    this.cancelPending(); const native = { confirm, assertCurrent }; this.native = native;
    return () => { if (this.native === native) { this.native = undefined; this.cancelPending(); } };
  }
  cancelPending(conversationId?: string): void {
    for (const operation of this.active.values()) if (!conversationId || operation.conversationId === conversationId) operation.abort.abort();
  }
  async drain(): Promise<void> { while (this.pending.size) await Promise.allSettled([...this.pending]); }
  private access(conversationId: string): { projectId: string; grant: AiWorkspaceGrant } {
    const conversation = this.store.getConversation(conversationId), grant = conversation.workspace;
    if (!grant) throw Error("请先选择工作区并明确允许云端分析，再由AI查询或引用项目素材");
    const root = this.workspace.fileInfo(conversationId, grant.root, true);
    if (root.path !== grant.root || fs.lstatSync(grant.root).isSymbolicLink()) throw Error("工作区位置已变化，请重新授权");
    if (!conversation.projectId) throw Error("请先为此AI对话选择本地项目");
    return { projectId: conversation.projectId, grant };
  }
  list(conversationId: string, kind: AiProjectMediaKind, query = "", page = 1) {
    this.access(conversationId); return this.media.list(conversationId, kind, query, page);
  }
  receipts(conversationId: string, requestId?: string): AiProjectMediaReceipt[] {
    if (requestId !== undefined) z.string().uuid().parse(requestId);
    const access = this.access(conversationId);
    const rows = requestId ? this.store.database.db.prepare("SELECT * FROM ai_project_media_requests WHERE conversation_id = ? AND request_id = ?").all(conversationId, requestId)
      : this.store.database.db.prepare("SELECT * FROM ai_project_media_requests WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 12").all(conversationId);
    return (rows as Stored[]).flatMap(row => {
      const receipt = JSON.parse(row.record) as AiProjectMediaReceipt;
      if (row.root !== access.grant.root || receipt.projectId !== access.projectId) return [];
      // Missing copies are still historical receipts, not permission to read a
      // new same-name file. Validate existing paths or their parent before exposure.
      try {
        for (const file of receipt.paths) {
          if (!path.isAbsolute(file) || isSensitiveAiPath(file)) return [];
          this.workspace.fileInfo(conversationId, fs.existsSync(file) ? file : path.dirname(file), true);
        }
        return [receipt];
      } catch { return []; }
    });
  }
  request(conversationId: string, raw: unknown, signal?: AbortSignal, assertOwner: () => void = () => {}): Promise<AiProjectMediaReceipt> {
    const operation = this.run(conversationId, raw, signal, assertOwner); this.pending.add(operation);
    void operation.then(() => this.pending.delete(operation), () => this.pending.delete(operation)); return operation;
  }
  private async run(conversationId: string, raw: unknown, external: AbortSignal | undefined, assertOwner: () => void): Promise<AiProjectMediaReceipt> {
    const input = aiProjectMediaRequestSchema.parse(raw), access = this.access(conversationId);
    throwIfAiAborted(external); assertOwner();
    const signature = createHash("sha256").update(JSON.stringify([access.projectId, access.grant.root, input])).digest("hex");
    const existing = this.store.database.db.prepare("SELECT * FROM ai_project_media_requests WHERE request_id = ?").get(input.requestId) as Stored | undefined;
    if (existing) {
      if (existing.conversation_id !== conversationId || existing.signature !== signature) throw Error("此素材请求编号已用于不同请求；未复制或下载");
      const receipt = this.receipts(conversationId, input.requestId)[0];
      if (!receipt) throw Error("原请求不在当前允许的项目或工作区，未返回路径或重试");
      return receipt;
    }
    if (access.grant.mode === "read-only") throw Error("请先开启项目读写权限；AI不会扩大工作区权限");
    const native = this.native;
    if (!native) throw Error("项目素材引用需要Pro主窗口的独立原生确认，当前不可用");
    if (this.active.size) throw Error("已有项目素材请求待确认或执行，请核对原编号，不要重复提交");
    const abort = new AbortController(), signal = AbortSignal.any([abort.signal, ...(external ? [external] : [])]);
    const snapshot = JSON.stringify(access.grant);
    const directory = fs.lstatSync(access.grant.root);
    this.active.set(input.requestId, { conversationId, abort });
    const current = () => {
      throwIfAiAborted(signal); assertOwner(); native.assertCurrent();
      const conversation = this.store.getConversation(conversationId);
      if (this.native !== native || conversation.projectId !== access.projectId || JSON.stringify(conversation.workspace) !== snapshot) throw Error("原项目、工作区或原生确认已变化，未继续引用素材");
      const root = fs.lstatSync(access.grant.root);
      if (root.dev !== directory.dev || root.ino !== directory.ino || !root.isDirectory() || root.isSymbolicLink()) throw Error("工作区目录身份已变化，请重新授权");
    };
    try {
      const outcome = await this.workspace.withScriptsIdle(async () => {
        current();
        const now = new Date().toISOString();
        const receipt: AiProjectMediaReceipt = { requestId: input.requestId, projectId: access.projectId, action: input.action,
          status: "awaiting-confirmation", paths: [], message: "等待原件校验与本次原生确认；尚未复制或下载。", createdAt: now, updatedAt: now };
        this.store.database.db.prepare("INSERT INTO ai_project_media_requests(request_id,conversation_id,root,signature,record) VALUES (?,?,?,?,?)")
          .run(input.requestId, conversationId, access.grant.root, signature, JSON.stringify(receipt));
        const choose = async (root: string, summary: AiProjectMediaSummary) => {
          current(); if (root !== access.grant.root || summary.projectId !== access.projectId || summary.action !== input.action) throw Error("素材引用范围不一致");
          let unwatch = () => {};
          let approved: boolean;
          try {
            const cancelled = new Promise<boolean>((_resolve, reject) => { unwatch = watchAiAbort(signal, reject); });
            approved = await Promise.race([native.confirm({ ...summary, destination: root }, signal), cancelled]);
          } finally { unwatch(); }
          current(); if (!approved) return null;
          this.update(receipt, "running", "已确认，正在创建工作区原件副本；不会修改聊天草稿、上传心影或生成。");
          return root;
        };
        const options = { forModel: true, onPublished: (file: string) => {
          // Persist each published copy immediately. Later failures do not erase
          // completed originals or pretend the entire batch was untouched.
          receipt.paths.push(file); this.update(receipt, "running", `已保存${receipt.paths.length}份原件副本，正在收尾核对。`);
        } };
        try {
          const paths = input.action === "copy"
            ? await this.media.copy(conversationId, input.selection, choose, signal, current, options)
            : await this.media.download(conversationId, input.selection, choose, signal, current, options);
          current();
          if (!paths) return this.update(receipt, "cancelled", "已取消本次原生确认，未复制、下载或修改聊天草稿。");
          return this.update(receipt, "completed", "原件副本已保存到授权工作区；未查看内容、未添加聊天附件、未上传心影或生成。后续分析需使用view_image／媒体工具。");
        } catch {
          // Never copy arbitrary filesystem/HTTP exception strings (possibly
          // containing a private managed path or signed URL) into model output.
          return this.update(receipt, receipt.status === "running" ? "unknown" : signal.aborted ? "cancelled" : "failed", receipt.status === "running"
            ? `复制／下载未确认完整结束，已记录${receipt.paths.length}份副本；可能有其他已完成文件或网络请求，请核对工作区，不会自动重试。`
            : "原件校验或原生确认未完成，未开始复制／下载；请核对素材版本、项目、权限和窗口，不会自动重试。");
        }
      });
      current(); return outcome;
    } finally { this.active.delete(input.requestId); }
  }
  private update(receipt: AiProjectMediaReceipt, status: AiProjectMediaReceipt["status"], message: string): AiProjectMediaReceipt {
    receipt.status = status; receipt.message = message; receipt.updatedAt = new Date().toISOString();
    this.store.database.db.prepare("UPDATE ai_project_media_requests SET record = ? WHERE request_id = ?").run(JSON.stringify(receipt), receipt.requestId);
    return structuredClone(receipt);
  }
}
