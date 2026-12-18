import os from "node:os";
import type { AiWorkspaceGrant } from "../../shared/ai-contracts";
import { hasAiFullAccess } from "../../shared/ai-access";
import type { AiStore } from "./store";
import type { AiWorkspaceService } from "./workspace";
import { throwIfAiAborted } from "./cancellation";

export type AiFullAccessConsentMode = "full-access" | "reference-upload";

/** Host-owned permission change, never callable by the agent's tool server. */
export class AiFullAccessController {
  private pending = new Map<string, AbortController>();
  constructor(private readonly store: AiStore, private readonly workspace: AiWorkspaceService,
    private readonly busy: () => boolean, private readonly assertOwner: () => void,
    private readonly confirm: (signal: AbortSignal, mode?: AiFullAccessConsentMode) => Promise<boolean>, private readonly defaultRoot = os.homedir()) {}

  cancelPending(): void { for (const controller of this.pending.values()) controller.abort(); }

  async set(conversationId: string, enabled: boolean): Promise<AiWorkspaceGrant | null> {
    this.assertOwner();
    const previous = this.store.getConversation(conversationId).workspace;
    if (!enabled) {
      this.pending.get(conversationId)?.abort();
      // Revocation must remain available during a turn or a pending read.
      this.workspace.revoke(conversationId); return null;
    }
    if (this.pending.has(conversationId)) throw Error("完全访问授权正在处理，请稍候");
    if (hasAiFullAccess(previous) && previous?.platformUpload === true) return previous;
    if (this.busy()) throw Error("请先停止当前 AI 或文件操作，再开启完全访问");
    const controller = new AbortController(); this.pending.set(conversationId, controller);
    const unchanged = () => {
      this.assertOwner(); throwIfAiAborted(controller.signal);
      if (JSON.stringify(this.store.getConversation(conversationId).workspace) !== JSON.stringify(previous)) throw Error("文件权限已变化，未采用旧的授权确认");
      if (this.busy()) throw Error("AI 或文件操作已开始，未更改权限，请停止后再开启");
    };
    try {
      // Existing file/analysis consent must not silently acquire the newly
      // disclosed reference-upload permission. The host explains this once.
      const approved = await this.confirm(controller.signal, hasAiFullAccess(previous) ? "reference-upload" : "full-access"); unchanged();
      if (!approved) return previous;
      // This is only a relative-path base. No folder picker, directory listing,
      // disk scan, network request, model call or platform upload occurs here.
      return this.workspace.grant(conversationId, { root: previous?.root ?? this.defaultRoot, mode: "full-access", cloudAnalysis: true,
        automaticAnalysis: true, platformUpload: true });
    } finally { if (this.pending.get(conversationId) === controller) this.pending.delete(conversationId); }
  }
}
