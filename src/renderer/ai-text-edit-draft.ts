export interface AiTextDraftScope { conversationId: string; root: string; path: string }
export interface AiTextEditDraft extends AiTextDraftScope {
  version: 1;
  baseVersion: string;
  baseText: string;
  text: string;
  token: string;
  updatedAt: string;
}
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
export interface AiTextDraftRecord { draft: AiTextEditDraft | null; raw: string | null; durable: boolean; error: string }
export const AI_TEXT_DRAFT_EVENT = "xinying:ai-text-drafts-changed";
const prefix = (scope: Pick<AiTextDraftScope, "conversationId" | "root">) => `xinying:ai-text-draft:v1:${encodeURIComponent(scope.conversationId)}:${encodeURIComponent(scope.root)}:`;
export const aiTextDraftKey = (scope: AiTextDraftScope) => prefix(scope) + encodeURIComponent(scope.path);
// Only storage-failure recovery lives in memory. Keep it across sidebar/page
// unmounts. The UI warns it is not durable; do not intercept beforeunload after
// Electron's asynchronous quit coordinator has already drained/closed SQLite.
const volatile = new Map<string, { raw: string; diskRaw: string | null }>();
/** Only writes browser recovery drafts, never the original file. A newer
 * durable draft or unavailable storage must block normal exit, not be erased. */
export function flushVolatileAiTextDrafts(storage: DraftStorage): void {
  for (const [key, pending] of volatile) {
    if (storage.getItem(key) !== pending.diskRaw) throw Error("本机文本草稿已有新版本，请核对后再退出");
    storage.setItem(key, pending.raw); volatile.delete(key);
  }
}
function changed() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AI_TEXT_DRAFT_EVENT));
}
function parse(raw: string, scope: AiTextDraftScope): AiTextEditDraft {
  if (raw.length > 6 * 1024 * 1024) throw Error("文本草稿过大，原记录已保留");
  let draft: AiTextEditDraft;
  try { draft = JSON.parse(raw); } catch { throw Error("文本草稿损坏，原记录已保留"); }
  if (!draft || draft.version !== 1 || draft.conversationId !== scope.conversationId || draft.root !== scope.root || draft.path !== scope.path
    || typeof draft.baseVersion !== "string" || !/^[a-f0-9]{64}$/.test(draft.baseVersion)
    || typeof draft.baseText !== "string" || typeof draft.text !== "string" || draft.baseText.length > 1024 * 1024 || draft.text.length > 4 * 1024 * 1024
    || typeof draft.token !== "string" || !draft.token || typeof draft.updatedAt !== "string" || !Number.isFinite(Date.parse(draft.updatedAt))) {
    throw Error("文本草稿身份或内容异常，原记录已保留");
  }
  return draft;
}
export function readAiTextDraft(storage: DraftStorage, scope: AiTextDraftScope): AiTextDraftRecord {
  const key = aiTextDraftKey(scope); let raw: string | null = null;
  try {
    raw = volatile.get(key)?.raw ?? storage.getItem(key);
    return { draft: raw === null ? null : parse(raw, scope), raw, durable: !volatile.has(key), error: "" };
  } catch (error) { return { draft: null, raw, durable: false, error: error instanceof Error ? error.message : "本机文本草稿暂不可读取" }; }
}
export function saveAiTextDraft(storage: DraftStorage, draft: AiTextEditDraft, expectedRaw: string | null): AiTextDraftRecord {
  const key = aiTextDraftKey(draft), pending = volatile.get(key);
  const diskRaw = storage.getItem(key), currentRaw = pending?.raw ?? diskRaw;
  if (currentRaw !== expectedRaw || (pending && pending.diskRaw !== diskRaw)) throw Error("另一编辑器已更新此文件草稿，未覆盖；请先保留当前编辑再重新打开");
  const raw = JSON.stringify(draft); parse(raw, draft);
  try { storage.setItem(key, raw); volatile.delete(key); }
  catch { volatile.set(key, { raw, diskRaw }); }
  changed();
  return { draft, raw, durable: !volatile.has(key), error: "" };
}
export function clearAiTextDraft(storage: DraftStorage, scope: AiTextDraftScope, expectedRaw: string | null): void {
  const key = aiTextDraftKey(scope), pending = volatile.get(key), diskRaw = storage.getItem(key);
  if ((pending?.raw ?? diskRaw) !== expectedRaw) throw Error("另一编辑器已更新草稿，未清理其内容");
  // Discarding our memory-only recovery must never erase a newer durable draft.
  if (!pending || pending.diskRaw === diskRaw) storage.removeItem(key);
  volatile.delete(key); changed();
}
export function listAiTextDrafts(storage: DraftStorage, scope: Pick<AiTextDraftScope, "conversationId" | "root">): AiTextEditDraft[] {
  const start = prefix(scope), keys = new Set<string>();
  for (let index = 0; index < storage.length; index++) { const key = storage.key(index); if (key?.startsWith(start)) keys.add(key); }
  for (const key of volatile.keys()) if (key.startsWith(start)) keys.add(key);
  const drafts: AiTextEditDraft[] = [];
  for (const key of keys) {
    try { const record = readAiTextDraft(storage, { ...scope, path: decodeURIComponent(key.slice(start.length)) }); if (record.draft) drafts.push(record.draft); } catch { /* A damaged entry must not hide other recoverable drafts. */ }
  }
  return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const textareaText = (text: string) => text.replace(/\r\n?|\n/g, "\n");
/** Textarea normalizes EOLs. Preserve untouched original bytes, including mixed
 * line endings/BOM; only newly inserted breaks use the file's first EOL style. */
export function applyTextareaEdit(original: string, next: string): string {
  const before = textareaText(original), after = textareaText(next);
  if (before === after) return original;
  let start = 0, end = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const rawOffset = (offset: number) => {
    let raw = 0;
    for (let normalized = 0; normalized < offset; normalized++, raw++) if (original[raw] === "\r" && original[raw + 1] === "\n") raw++;
    return raw;
  };
  const eol = original.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  return original.slice(0, rawOffset(start)) + after.slice(start, after.length - end).replace(/\n/g, eol) + original.slice(rawOffset(before.length - end));
}
