import type { Project, StudioHandoff, StudioHandoffPage } from "../shared/contracts";

const draftKey = (id: string) => `xinying:studio-draft:v1:${id}`;
const countKey = (id: string) => `xinying:studio-count:v1:${id}`;
const archivedDraftKey = (id: string) => `xinying:studio-before-plan:${id}`;
const archivedCountKey = (id: string) => `xinying:studio-count-before-plan:${id}`;
const cursorKey = (id: string) => `xinying:studio-handoff-applied:v1:${id}`;
const journalKey = (id: string) => `xinying:studio-handoff-pending:v1:${id}`;
interface Cursor { id: string | null; sequence: number }
interface Journal {
  version: 1; receipt: StudioHandoff; previous: Cursor;
  beforeDraft: string | null; beforeCount: number; nextDraft: string | null; nextCount: number;
}
const validCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 20;
const validReceipt = (value: StudioHandoff) => value && typeof value.id === "string" && value.id === value.backupId
  && Number.isSafeInteger(value.sequence) && value.sequence >= 1
  && (value.kind === "restore" ? typeof value.restoredBackupId === "string" : ["plan", "submission"].includes(value.kind) && validCount(value.count));

export function studioHandoffCursor(projectId: string): Cursor {
  const raw = localStorage.getItem(cursorKey(projectId));
  if (raw === null) return { id: null, sequence: 0 };
  let cursor: Cursor;
  try { cursor = JSON.parse(raw) as Cursor; }
  catch { throw new Error("本机工作台交接标记损坏，已保留草稿，请勿清理缓存"); }
  if (!cursor || typeof cursor.id !== "string" || !Number.isSafeInteger(cursor.sequence) || cursor.sequence < 1) throw new Error("本机工作台交接标记损坏，已保留草稿，请勿清理缓存");
  return cursor;
}

/** No editor may load/autosave an old recovery while a durable handoff is pending. */
export function assertStudioHandoffReady(project: Pick<Project, "id" | "studioHandoff">): void {
  assertStudioDraftEpoch(project.id, project.studioHandoff?.id ?? null, project.studioHandoff?.sequence ?? 0);
}
export function assertStudioDraftEpoch(projectId: string, handoffId: string | null, sequence: number): void {
  const cursor = studioHandoffCursor(projectId);
  if (localStorage.getItem(journalKey(projectId)) !== null || cursor.id !== handoffId || cursor.sequence !== sequence) {
    throw new Error("工作台正在核对已填入或恢复的内容，暂未保存旧草稿；请等待刷新，勿清理本机缓存");
  }
}

function taggedDraft(raw: string | null, receipt: StudioHandoff): string | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw);
    if (value?.version === 1 && typeof value.projectId === "string" && value.base && value.value) {
      return JSON.stringify({ ...value, handoffId: receipt.id, handoffSequence: receipt.sequence });
    }
  } catch { /* Invalid legacy recovery remains archived, never interpreted. */ }
  return raw;
}

function finishJournal(projectId: string, journal: Journal): void {
  if (!journal || journal.version !== 1 || !validReceipt(journal.receipt) || !journal.previous || journal.previous.sequence !== journal.receipt.sequence - 1
    || !(journal.beforeDraft === null || typeof journal.beforeDraft === "string") || !(journal.nextDraft === null || typeof journal.nextDraft === "string")
    || !validCount(journal.beforeCount) || !validCount(journal.nextCount)) throw new Error("本机工作台交接日志损坏，未替换草稿");
  const cursor = studioHandoffCursor(projectId); const receipt = journal.receipt;
  // The commit marker is last. Never replay over edits made after a completed
  // transition, even when removal of its journal failed or the window crashed.
  if (cursor.sequence === receipt.sequence && cursor.id === receipt.id) { localStorage.removeItem(journalKey(projectId)); return; }
  if (cursor.id !== journal.previous.id || cursor.sequence !== journal.previous.sequence) throw new Error("本机工作台交接版本冲突，未覆盖较新的输入");
  const archive = (key: string, value: string) => {
    const existing = localStorage.getItem(key);
    if (existing === null) localStorage.setItem(key, value);
    else if (existing !== value) throw new Error("工作台原草稿归档冲突，未覆盖已有备份");
  };
  archive(archivedDraftKey(receipt.backupId), journal.beforeDraft ?? "null");
  archive(archivedCountKey(receipt.backupId), String(journal.beforeCount));
  if (journal.nextDraft === null) localStorage.removeItem(draftKey(projectId));
  else localStorage.setItem(draftKey(projectId), journal.nextDraft);
  localStorage.setItem(countKey(projectId), String(journal.nextCount));
  localStorage.setItem(cursorKey(projectId), JSON.stringify({ id: receipt.id, sequence: receipt.sequence }));
  localStorage.removeItem(journalKey(projectId));
}

/** Replay the authoritative, ordered SQLite log BEFORE mounting an editor.
 * Each browser transition is write-ahead journaled and restart-idempotent.
 * False means this dashboard snapshot is older than an already applied receipt.
 */
export async function reconcileStudioHandoffs(project: Project, load: (afterSequence: number) => Promise<StudioHandoffPage>): Promise<boolean> {
  const pending = localStorage.getItem(journalKey(project.id));
  if (pending !== null) {
    let journal: Journal;
    try { journal = JSON.parse(pending); }
    catch { throw new Error("本机工作台交接日志损坏，已保留原输入，请勿清理缓存"); }
    finishJournal(project.id, journal);
  }
  const target = project.studioHandoff?.sequence ?? 0;
  let cursor = studioHandoffCursor(project.id);
  if (cursor.sequence > target) return false;
  while (cursor.sequence < target) {
    const page = await load(cursor.sequence);
    if (!page.items.length || page.head < target) throw new Error("工作台交接记录不完整，未加载旧缓存");
    for (const receipt of page.items) {
      if (!validReceipt(receipt)) throw new Error("工作台交接记录无效，未替换草稿");
      if (receipt.sequence > target) break;
      // Another refresh may have advanced the same project during the await.
      cursor = studioHandoffCursor(project.id);
      if (receipt.sequence <= cursor.sequence) {
        if (receipt.sequence === cursor.sequence && receipt.id !== cursor.id) throw new Error("工作台交接版本冲突");
        continue;
      }
      if (receipt.sequence !== cursor.sequence + 1) throw new Error("工作台交接记录不连续，未替换草稿");
      const beforeDraft = localStorage.getItem(draftKey(project.id)); const beforeCount = studioGenerationCount(project.id);
      const archived = receipt.restoredBackupId ? localStorage.getItem(archivedDraftKey(receipt.restoredBackupId)) : null;
      const archivedCount = receipt.restoredBackupId ? Number(localStorage.getItem(archivedCountKey(receipt.restoredBackupId))) : 0;
      const journal: Journal = { version: 1, receipt, previous: cursor, beforeDraft, beforeCount,
        nextDraft: receipt.kind === "restore" ? taggedDraft(archived === "null" ? null : archived, receipt) : null,
        nextCount: receipt.kind === "restore" ? validCount(archivedCount) ? archivedCount : beforeCount : receipt.count! };
      // No cache mutation precedes this atomic, durable write.
      localStorage.setItem(journalKey(project.id), JSON.stringify(journal));
      finishJournal(project.id, journal);
    }
    const next = studioHandoffCursor(project.id);
    if (next.sequence <= cursor.sequence && next.sequence < target) throw new Error("工作台交接未取得进展，已停止核对");
    cursor = next;
  }
  if (cursor.sequence > target) return false;
  assertStudioHandoffReady(project); return true;
}

export function studioGenerationCount(projectId?: string): number {
  try {
    const value = Number(projectId ? localStorage.getItem(countKey(projectId)) : 1);
    return Number.isInteger(value) && value >= 1 && value <= 20 ? value : 1;
  } catch { return 1; }
}
export function rememberStudioGenerationCount(projectId: string, count: number, expectedHandoffId?: string | null): void {
  try {
    if (localStorage.getItem(journalKey(projectId)) !== null || expectedHandoffId !== undefined && studioHandoffCursor(projectId).id !== expectedHandoffId) return;
    localStorage.setItem(countKey(projectId), String(count));
  } catch { /* The AI plan keeps its confirmed count independently. */ }
}
