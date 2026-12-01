import path from "node:path";
import { createHash } from "node:crypto";

type Row = Record<string, unknown>;
interface Context { source: string; ordinal: string; recordFingerprint: string }
export interface ManagedDerivedFileReference extends Context {
  field: string; storedPathSha256: string; location: "derived-copy";
  relativePath?: string; sha256?: string; bytes?: number;
  issue?: "identity-mismatch" | "invalid-path" | "recycled-or-unknown";
}
const object = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const content = (sha256: unknown, bytes: unknown): boolean => typeof sha256 === "string" && /^[a-f0-9]{64}$/.test(sha256)
  && Number.isSafeInteger(bytes) && (bytes as number) >= 0;
const key = (conversation: unknown, message: unknown, attachment: unknown) => JSON.stringify([conversation, message, attachment]);

/** Only fixed production copy recipes, never recursive searches or disk reads.
 * Metadata ownership and content evidence do not authorize history rewrites,
 * access to the source path, permission restoration or engine activation. */
export function managedDerivedFileReferences(limit: number, check: () => void) {
  const owners = new Map<string, string | null>(), recycled = new Set<string>();
  const registrations = new Map<string, number>(), ownerRecords = new Map<string, { context: Context; field: string; identity: unknown }>();
  const copyRegistrations = new Map<string, number>();
  const pending: Array<{ reference: ManagedDerivedFileReference; owner?: string; attachmentDigest?: string; messageId?: string; copyIdentity?: string }> = [];
  const add = (context: Context, field: string, identity: unknown, value: Omit<ManagedDerivedFileReference, keyof Context | "field" | "storedPathSha256" | "location">,
    extra: Omit<typeof pending[number], "reference"> = {}) => {
    check(); if (pending.length >= limit) throw Error("派生文件引用超过核对上限，未截断报告");
    pending.push({ reference: { ...context, field, storedPathSha256: digest(identity), location: "derived-copy", ...value }, ...extra });
  };
  return {
    observeRow(context: Context, row: Row): void {
      check();
      const copyId = context.source === "ai_text_backups" ? row.id : context.source === "ai_script_runs" ? row.request_id : undefined;
      const copyIdentity = uuid(copyId) ? `${context.source}:${copyId}` : undefined;
      if (copyIdentity) {
        if (!copyRegistrations.has(copyIdentity) && copyRegistrations.size >= limit) throw Error("派生历史副本所属记录超过核对上限，未截断报告");
        copyRegistrations.set(copyIdentity, (copyRegistrations.get(copyIdentity) ?? 0) + 1);
      }
      if (context.source !== "ai_text_backups") return;
      const identity = [row.id, row.conversation_id, row.content_sha256, row.size];
      const valid = uuid(row.id) && uuid(row.conversation_id) && typeof row.path === "string" && content(row.content_sha256, row.size);
      add(context, "@derived/text-backup-copy", identity, valid ? {
        relativePath: `ai-file-history/${row.id}.txt`, sha256: row.content_sha256 as string, bytes: row.size as number,
      } : { issue: "identity-mismatch" }, { copyIdentity });
    },
    observe(context: Context, row: Row, value: unknown): void {
      check(); if (!object(value)) return;
      if (context.source === "ai_script_runs" && Object.hasOwn(value, "startedAt") && value.startedAt !== null) {
        // startedAt records that the private source archive was written, NOT
        // that the process or its external business operation succeeded.
        const extension = typeof value.path === "string" ? path.posix.extname(value.path).toLowerCase() : "";
        const time = typeof value.startedAt === "string" ? Date.parse(value.startedAt) : NaN;
        const valid = uuid(row.request_id) && uuid(row.conversation_id) && value.requestId === row.request_id
          && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256)
          && typeof value.path === "string" && extension === path.win32.extname(value.path).toLowerCase()
          && (value.runtime === "node" && [".js", ".mjs", ".cjs"].includes(extension) || value.runtime === "python" && extension === ".py")
          && Number.isFinite(time) && new Date(time).toISOString() === value.startedAt
          && ["running", "completed", "failed", "stopped", "timed-out", "unknown"].includes(String(value.status));
        const identity = [row.request_id, row.conversation_id, value.path, value.sha256, value.runtime, value.startedAt];
        add(context, "@derived/script-source-copy", identity, valid ? {
          // The durable receipt has a full hash, but no source byte count.
          // sourcePreview is truncated and must never be used as a size.
          relativePath: `ai-script-runs/${row.request_id}/source${extension}`, sha256: value.sha256 as string,
        } : { issue: "identity-mismatch" }, { copyIdentity: uuid(row.request_id) ? `${context.source}:${row.request_id}` : undefined });
      }
      if (context.source === "ai_messages" && Array.isArray(value.attachments)) {
        for (const [index, item] of value.attachments.entries()) {
          check(); if (!object(item) || !object(item.archive)) continue;
          const id = key(row.conversation_id, row.id, item.id);
          const valid = uuid(row.id) && uuid(row.conversation_id) && value.id === row.id && value.conversationId === row.conversation_id
            && uuid(item.id) && item.archive.messageId === row.id;
          owners.set(id, valid && !owners.has(id) ? digest(item) : null);
          ownerRecords.set(id, { context, field: `@derived/attachments/${index}`, identity: [row.conversation_id, row.id, item.id, item.archive] });
          if (owners.size > limit) throw Error("派生附件所属记录超过核对上限，未截断报告");
        }
      }
      if (context.source === "ai_attachment_recycling") {
        // Either identifier blocks use. A corrupt journal must not turn a
        // present copy into an apparently available historical attachment.
        for (const id of [row.message_id, value.messageId]) if (typeof id === "string") recycled.add(id);
        if (recycled.size > limit) throw Error("附件回收记录超过核对上限，未截断报告");
      }
      if (context.source === "ai_attachment_archives" && object(value.attachment) && Object.hasOwn(value.attachment, "archive")) {
        const item = value.attachment, archive = item.archive;
        const identity = [row.conversation_id, row.message_id, row.attachment_id, item.name, archive];
        const registration = key(row.conversation_id, row.message_id, row.attachment_id);
        registrations.set(registration, (registrations.get(registration) ?? 0) + 1);
        const valid = object(archive) && uuid(row.conversation_id) && uuid(row.message_id) && uuid(row.attachment_id)
          && value.conversationId === row.conversation_id && item.id === row.attachment_id && archive.messageId === row.message_id
          && typeof item.name === "string" && typeof item.path === "string" && ["text", "image", "document", "audio", "video"].includes(String(item.kind))
          && content(archive.sha256, item.size);
        if (!valid) { add(context, "@derived/attachment-copy", identity, { issue: "identity-mismatch" }); return; }
        const extension = path.posix.extname(item.name as string).toLowerCase();
        if (extension !== path.win32.extname(item.name as string).toLowerCase() || extension && !/^\.[a-z0-9]{1,10}$/.test(extension)) {
          add(context, "@derived/attachment-copy", identity, { issue: "invalid-path" }); return;
        }
        add(context, "@derived/attachment-copy", identity, {
          relativePath: `ai-chat-attachments/${row.message_id}/${row.attachment_id}${extension}`, sha256: (archive as Row).sha256 as string, bytes: item.size as number,
        }, { owner: key(row.conversation_id, row.message_id, row.attachment_id), attachmentDigest: digest(item), messageId: row.message_id as string });
      }
      if (context.source === "ai_generation_plan_backups" && Object.hasOwn(value, "mediaCopies")) {
        const copies = value.mediaCopies, references = value.references, project = value.project;
        const valid = uuid(row.id) && uuid(row.conversation_id) && object(project) && uuid(project.id) && Array.isArray(copies) && Array.isArray(references)
          && copies.length === references.length && references.every(item => object(item) && uuid(item.id) && item.projectId === project.id && content(item.sha256, item.fileSize))
          && new Set(references.map(item => (item as Row).id)).size === references.length
          && copies.every(item => object(item) && uuid(item.referenceId)) && new Set(copies.map(item => (item as Row).referenceId)).size === copies.length;
        if (!valid) { add(context, "@derived/mediaCopies", copies, { issue: "identity-mismatch" }); return; }
        const byId = new Map((references as Row[]).map(item => [item.id, item]));
        for (const [index, copy] of (copies as Row[]).entries()) {
          check(); const reference = byId.get(copy.referenceId), field = `@derived/mediaCopies/${index}`;
          if (!reference) { add(context, field, copy, { issue: "identity-mismatch" }); continue; }
          const validName = typeof copy.fileName === "string" && new RegExp(`^${copy.referenceId}\\.(?:png|jpe?g|mp4|mov|mp3|wav)$`, "i").test(copy.fileName);
          add(context, field, copy, validName ? {
            relativePath: `ai-workbench-backups/${row.id}/${copy.fileName}`, sha256: reference.sha256 as string, bytes: reference.fileSize as number,
          } : { issue: "invalid-path" });
        }
      }
    },
    finish(): ManagedDerivedFileReference[] {
      check(); const unresolved: ManagedDerivedFileReference[] = [];
      for (const [id, record] of ownerRecords) {
        check(); if (registrations.has(id)) continue;
        if (pending.length + unresolved.length >= limit) throw Error("派生文件引用超过核对上限，未截断报告");
        unresolved.push({ ...record.context, field: record.field, storedPathSha256: digest(record.identity), location: "derived-copy", issue: "identity-mismatch" });
      }
      return [...pending.map(({ reference, owner, attachmentDigest, messageId, copyIdentity }) => {
        check(); const issue = reference.issue ?? (owner && (owners.get(owner) !== attachmentDigest || registrations.get(owner) !== 1) ? "identity-mismatch"
          : copyIdentity && copyRegistrations.get(copyIdentity) !== 1 ? "identity-mismatch"
          : messageId && recycled.has(messageId) ? "recycled-or-unknown" : undefined);
        // Unresolved ownership/recycling never produces a usable path hint.
        if (issue) { const { relativePath: _path, sha256: _sha, bytes: _bytes, ...rest } = reference; return { ...rest, issue }; }
        return reference;
      }), ...unresolved];
    },
  };
}
