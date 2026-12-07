import crypto from "node:crypto";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { XinyingDatabase } from "../src/core/database";
import { OfficialConversations } from "../src/main/official-mcp/conversations";
import type { OfficialContext } from "../src/main/official-mcp/plan";

const actor = crypto.createHash("sha256").update("test-app-oauth-identity").digest("hex");
const context: OfficialContext = { project_id: "project", avp_session_id: "session", context_ref: "server-issued-session", mode: "capability", project_name: "已核实项目" };
const key = (owner = actor, project = context.project_id, session = context.avp_session_id) =>
  `official_conversation_v1:${owner}:${crypto.createHash("sha256").update(JSON.stringify([project, session])).digest("hex")}`;
let db: InstanceType<typeof Database>;
let registry: OfficialConversations;
const put = (value: unknown, rowKey = key()) => db.prepare("INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
  .run(rowKey, typeof value === "string" ? value : JSON.stringify(value), "2026-12-02T01:00:00Z");
const record = (patch = {}) => ({ actor, context, checkedAt: "2026-12-02T01:00:00Z", ...patch });

beforeEach(() => {
  db = new Database(":memory:");
  db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY,value_json TEXT NOT NULL,updated_at TEXT NOT NULL)");
  registry = new OfficialConversations({ db } as unknown as XinyingDatabase, actor);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

describe("verified official conversation evidence", () => {
  it("selects an exact remembered context without scanning the limited display list", () => {
    registry.remember(context);
    const list = vi.spyOn(registry, "list").mockReturnValue([]);
    expect(registry.selection(context.project_id, context.avp_session_id)).toEqual(context);
    expect(list).not.toHaveBeenCalled();
  });

  it("can select older verified evidence beyond the cross-project display scan window", () => {
    registry.remember(context);
    const insert = db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)");
    db.transaction(() => {
      for (let index = 0; index < 10001; index++) {
        const other = { ...context, project_id: "other-project", avp_session_id: `session-${index}` };
        insert.run(key(actor, other.project_id, other.avp_session_id), JSON.stringify(record({ context: other })), "9999-12-31T00:00:00Z");
      }
    })();
    expect(registry.list(context.project_id)).toEqual([]);
    expect(registry.selection(context.project_id, context.avp_session_id)).toEqual(context);
  });

  it.each([
    "{", "null", "[]", record({ actor: "foreign-identity" }), record({ checkedAt: "invalid-date" }),
    record({ context: { ...context, project_id: "other-project" } }),
    record({ context: { ...context, avp_session_id: "other-session" } }),
    record({ context: { ...context, mode: "skill" } }),
    record({ context: { ...context, context_ref: "invalid\ncontext" } }),
  ])("rejects corrupt or mismatched exact-key evidence without treating it as an official absence: %j", value => {
    put(value);
    expect(() => registry.selection(context.project_id, context.avp_session_id)).toThrow("尚未由 Pro");
    expect(() => registry.selection(context.project_id, context.avp_session_id)).not.toThrow("官方未开放");
    expect(registry.list(context.project_id)).toEqual([]);
  });

  it("partitions exact selection by the app OAuth identity and never adopts similar IDs", () => {
    registry.remember(context);
    const otherActor = crypto.createHash("sha256").update("different-app-identity").digest("hex");
    const other = new OfficialConversations({ db } as unknown as XinyingDatabase, otherActor);
    expect(() => other.selection(context.project_id, context.avp_session_id)).toThrow("尚未由 Pro");
    expect(() => registry.selection(context.project_id + "-similar", context.avp_session_id)).toThrow();
    expect(() => registry.selection(context.project_id, context.avp_session_id + "-similar")).toThrow();
  });

  it("does not interpret malformed actor scopes as query patterns", () => {
    registry.remember(context);
    const other = new OfficialConversations({ db } as unknown as XinyingDatabase, "%");
    expect(other.list(context.project_id)).toEqual([]);
    expect(() => other.selection(context.project_id, context.avp_session_id)).toThrow("尚未由 Pro");
  });

  it("returns only validated context fields, not arbitrary cached metadata", () => {
    put(record({ context: { ...context, secret: "synthetic-not-a-key" }, extra: "ignored" }));
    expect(registry.selection(context.project_id, context.avp_session_id)).toEqual(context);
    expect(registry.list(context.project_id)).toEqual([{ context, checkedAt: "2026-12-02T01:00:00Z" }]);
  });

  it("does not count a well-formed context under a different hashed key as verified evidence", () => {
    put(record(), key(actor, "wrong-project", context.avp_session_id));
    expect(registry.list(context.project_id)).toEqual([]);
    expect(() => registry.selection(context.project_id, context.avp_session_id)).toThrow("尚未由 Pro");
  });
});
