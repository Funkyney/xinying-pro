import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AiDirectoryPage, AiFileEntry, AiFileSearchInput, AiFileSearchPage } from "../../shared/ai-contracts";
import { throwIfAiAborted } from "./cancellation";

export const aiFileSearchInputSchema = z.object({
  query: z.string().min(1).max(120).refine(value => Boolean(value.trim()), "请输入文件名搜索词"),
  path: z.string().min(1).max(2048).optional(),
  cursor: z.string().regex(/^[a-f0-9-]{36}:[1-9]\d{0,8}$/).optional(),
}).strict();
interface Directory { path: string; stamp: string }
interface Frame extends Directory { entries: AiFileEntry[]; index: number; loaded: boolean; nextCursor: string | null }
interface Search {
  id: string; conversationId: string; cloud: boolean; query: string; path: string; grantKey: string;
  frames: Frame[]; scanned: number; skipped: number; nextPage: number; expiresAt: number; busy: boolean;
  last?: { page: number; result: AiFileSearchPage; directories: Directory[] };
}
interface Access {
  grantKey(): string;
  directory(path?: string): Directory;
  page(path: string, cursor?: string): AiDirectoryPage;
  entry(entry: AiFileEntry): AiFileEntry | null;
  checkpoint(check: () => void): void;
}
const TTL = 5 * 60_000, MAX_PER_CONVERSATION = 4, MAX_SEARCHES = 12;
const cursorError = () => Error("搜索游标已过期或与当前对话、搜索词、范围、权限不一致，请重新搜索");
const frame = (directory: Directory): Frame => ({ ...directory, entries: [], index: 0, loaded: false, nextCursor: null });

/** Private in-memory checkpoints: no open filesystem handles, persisted paths or
 * model tokens. DFS retains bounded directory pages, never drops wide siblings.
 * A cursor is not authority: every call/yield rechecks the current file grant. */
export class AiFileSearch {
  private readonly searches = new Map<string, Search>();
  invalidate(conversationId?: string): void {
    for (const [key, search] of this.searches) if (conversationId === undefined || search.conversationId === conversationId) this.searches.delete(key);
  }
  private reserve(conversationId: string): void {
    for (const [key, search] of this.searches) if (!search.busy && search.expiresAt <= Date.now()) this.searches.delete(key);
    for (const sameConversation of [true, false]) {
      const limit = sameConversation ? MAX_PER_CONVERSATION : MAX_SEARCHES;
      const selected = [...this.searches.values()].filter(search => !sameConversation || search.conversationId === conversationId).sort((a, b) => a.expiresAt - b.expiresAt);
      while (selected.length >= limit) {
        const index = selected.findIndex(search => !search.busy);
        if (index < 0) throw Error("当前搜索过多，请等待正在进行的搜索完成");
        this.searches.delete(selected.splice(index, 1)[0].id);
      }
    }
  }
  async page(conversationId: string, input: AiFileSearchInput, cloud: boolean, signal: AbortSignal, access: Access): Promise<AiFileSearchPage> {
    const value = aiFileSearchInputSchema.parse(input); throwIfAiAborted(signal);
    const grantKey = access.grantKey();
    let search: Search, pageNumber = 0;
    if (value.cursor) {
      const [key, number] = value.cursor.split(":"), existing = this.searches.get(key); pageNumber = Number(number);
      if (!existing || existing.expiresAt <= Date.now() || existing.conversationId !== conversationId || existing.cloud !== cloud || existing.query !== value.query || existing.grantKey !== grantKey) throw cursorError();
      const scope = access.directory(value.path ?? existing.path);
      if (scope.path !== existing.path) throw cursorError();
      search = existing;
      if (search.busy) throw Error("这次文件搜索仍在进行，请等待后继续");
      if (pageNumber !== search.nextPage && pageNumber !== search.last?.page) throw cursorError();
      if (!search.frames.length && pageNumber !== search.last?.page) throw cursorError();
    } else {
      const directory = access.directory(value.path); this.reserve(conversationId);
      search = { id: randomUUID(), conversationId, cloud, query: value.query, path: directory.path, grantKey,
        frames: [frame(directory)], scanned: 0, skipped: 0, nextPage: 0, expiresAt: Date.now() + TTL, busy: false };
      this.searches.set(search.id, search);
    }
    const observed = new Map<string, Directory>();
    const validate = () => access.checkpoint(() => {
      throwIfAiAborted(signal);
      if (this.searches.get(search.id) !== search || access.grantKey() !== search.grantKey) throw cursorError();
      if (access.directory(search.path).path !== search.path) throw Error("搜索目录已变化，请重新搜索");
      for (const pending of [...search.frames, ...observed.values()]) {
        const current = access.directory(pending.path);
        if (current.path !== pending.path || current.stamp !== pending.stamp) throw Error("搜索目录已变化，请重新搜索，未返回旧目录结果");
      }
    });
    search.busy = true;
    try {
      validate();
      if (search.last?.page === pageNumber) {
        for (const directory of search.last.directories) observed.set(directory.path, directory);
        validate();
        const files = search.last.result.files.map(entry => { const current = access.entry(entry); if (!current) throw Error("搜索目录已变化，请重新搜索"); return current; });
        search.expiresAt = Date.now() + TTL; return { ...structuredClone(search.last.result), files };
      }
      const files: AiFileEntry[] = []; let scannedEntries = 0, batches = 0;
      const needle = search.query.toLocaleLowerCase();
      while (search.frames.length && scannedEntries < 5_000 && files.length < 100) {
        const current = search.frames.at(-1)!;
        observed.set(current.path, { path: current.path, stamp: current.stamp });
        if (current.index >= current.entries.length) {
          if (current.loaded && !current.nextCursor) { search.frames.pop(); continue; }
          if (batches >= 20) break;
          let batch: AiDirectoryPage;
          try { batch = access.page(current.path, current.loaded ? current.nextCursor! : undefined); }
          catch (error) {
            if (search.frames.length === 1 || !["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
            observed.delete(current.path); search.skipped++; search.frames.pop(); continue;
          }
          batches++;
          current.entries = batch.entries; current.index = 0; current.nextCursor = batch.nextCursor; current.loaded = true;
          if (search.frames.reduce((count, pending) => count + pending.entries.length, 0) > 10_000) throw Error("目录搜索状态达到安全上限，请选择更具体的素材子目录搜索");
          await new Promise<void>(resolve => setImmediate(resolve)); validate(); continue;
        }
        const entry = current.entries[current.index++]; scannedEntries++; search.scanned++;
        const live = entry.directory || entry.name.toLocaleLowerCase().includes(needle) ? access.entry(entry) : null;
        if (live) {
          if (live.name.toLocaleLowerCase().includes(needle)) files.push(live);
          if (live.directory) {
            if (search.frames.length >= 256) throw Error("目录嵌套超过256层，请选择更具体的素材子目录搜索");
            try { search.frames.push(frame(access.directory(live.path))); }
            catch (error) {
              if (!["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
              search.skipped++;
            }
          }
        } else if (entry.directory) search.skipped++;
        if (scannedEntries % 50 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); validate(); }
      }
      while (search.frames.length) {
        const current = search.frames.at(-1)!;
        if (current.loaded && current.index >= current.entries.length && !current.nextCursor) search.frames.pop(); else break;
      }
      validate(); search.nextPage = pageNumber + 1; search.expiresAt = Date.now() + TTL;
      const nextCursor = search.frames.length ? `${search.id}:${search.nextPage}` : null;
      const result: AiFileSearchPage = { path: search.path, query: search.query, files, scannedEntries, totalScannedEntries: search.scanned,
        skippedDirectories: search.skipped, nextCursor, truncated: Boolean(nextCursor) || search.skipped > 0 };
      search.last = { page: pageNumber, result, directories: [...observed.values()] }; if (!nextCursor && pageNumber === 0) this.searches.delete(search.id);
      return structuredClone(result);
    } catch (error) { this.searches.delete(search.id); throw error; }
    finally { search.busy = false; }
  }
}
