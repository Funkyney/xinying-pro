import crypto from "node:crypto";
import { AppError } from "../../core/errors";
import type { XinyingDatabase } from "../../core/database";
import { parseOfficialContextResponse } from "./context-response";
import type { OfficialContext } from "./plan";

const PREFIX = "official_conversation_v1:";
export interface RememberedOfficialConversation { context: OfficialContext; checkedAt: string }

/** Main-process evidence store, partitioned by the app's own OAuth identity.
 * An entry is a previously verified opaque context, not a fabricated website
 * conversation, and must be rechecked before use after selecting it. */
export class OfficialConversations {
  constructor(private readonly database: XinyingDatabase, private readonly actor: string) {}
  private key(projectId: string, sessionId: string): string {
    return PREFIX + this.actor + ":" + crypto.createHash("sha256").update(JSON.stringify([projectId, sessionId])).digest("hex");
  }
  remember(value: OfficialContext): void {
    const context = parseOfficialContextResponse({ active_context: value });
    if (!context || context.mode !== "capability" || !/^[a-f0-9]{64}$/.test(this.actor)) return;
    const checkedAt = new Date().toISOString();
    this.database.db.prepare(`INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
      .run(this.key(context.project_id, context.avp_session_id), JSON.stringify({ actor: this.actor, context, checkedAt }), checkedAt);
  }
  private parse(row: { key: string; value_json: string } | undefined, projectId: string): RememberedOfficialConversation | null {
    if (!row) return null;
    try {
      const value = JSON.parse(row.value_json);
      if (value?.actor !== this.actor || typeof value.checkedAt !== "string" || !Number.isFinite(Date.parse(value.checkedAt))) return null;
      const context = parseOfficialContextResponse({ active_context: value.context });
      if (!context || context.mode !== "capability" || context.project_id !== projectId || row.key !== this.key(context.project_id, context.avp_session_id)) return null;
      return { context, checkedAt: value.checkedAt };
    } catch { return null; /* Malformed cache is not context identity evidence. */ }
  }
  list(projectId: string): RememberedOfficialConversation[] {
    if (!/^[a-f0-9]{64}$/.test(this.actor)) return [];
    const entries: RememberedOfficialConversation[] = [];
    const rows = this.database.db.prepare("SELECT key,value_json FROM settings WHERE key LIKE ? ORDER BY updated_at DESC LIMIT 10000").all(`${PREFIX}${this.actor}:%`) as Array<{ key: string; value_json: string }>;
    for (const row of rows) {
      const entry = this.parse(row, projectId);
      if (entry) entries.push(entry);
    }
    return entries;
  }
  lookup(projectId: string, sessionId: string): OfficialContext | null {
    // Exact identity evidence must not depend on a bounded UI history scan.
    // This is still only a local hint: the service rechecks the opaque context
    // with the official server before changing the binding.
    const row = /^[a-f0-9]{64}$/.test(this.actor)
      ? this.database.db.prepare("SELECT key,value_json FROM settings WHERE key=?").get(this.key(projectId, sessionId)) as { key: string; value_json: string } | undefined : undefined;
    const entry = this.parse(row, projectId);
    return entry?.context.avp_session_id === sessionId ? entry.context : null;
  }
  selection(projectId: string, sessionId: string): OfficialContext {
    const context = this.lookup(projectId, sessionId);
    if (!context) throw new AppError("OFFICIAL_CONVERSATION_UNVERIFIED", "此会话尚未由 Pro 的官方连接核实；完整官网聊天目录的官方映射仍在核实，未通过网页定位或另建会话");
    return context;
  }
}
