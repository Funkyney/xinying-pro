import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AiContentSearchInput, AiContentSearchPage, AiDirectoryPage, AiFileEntry } from "../../shared/ai-contracts";
import { throwIfAiAborted } from "./cancellation";

export const aiContentSearchInputSchema = z.object({
  query: z.string().min(1).max(120).refine(value => Boolean(value.trim()), "请输入正文搜索词"),
  path: z.string().min(1).max(2048).optional(),
  cursor: z.string().regex(/^[a-f0-9-]{36}:[1-9]\d{0,8}$/).optional(),
}).strict();
const EXTENSIONS = new Set([".txt", ".md", ".mdx", ".json", ".csv", ".yaml", ".yml", ".toml", ".xml", ".html", ".css", ".srt", ".vtt", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".sh", ".ps1", ".sql"]);
const MB = 1024 * 1024, TTL = 5 * 60_000;
interface Directory { path: string; stamp: string }
interface Frame extends Directory { entries: AiFileEntry[]; index: number; loaded: boolean; nextCursor: string | null }
export interface AiContentSearchFile extends AiFileEntry { stamp: string }
interface Document { file: AiContentSearchFile; version: string }
interface PartialFile { file: AiContentSearchFile; version?: string; offset: number; line: number }
interface Access {
  grantKey(): string;
  directory(path?: string): Directory;
  page(path: string, cursor?: string): AiDirectoryPage;
  file(entry: AiFileEntry): AiContentSearchFile | null;
  read(file: AiContentSearchFile): { path: string; text: string; version: string; stamp: string; size: number };
}
interface Search {
  id: string; conversationId: string; query: string; path: string; cloud: boolean; grantKey: string;
  frames: Frame[]; file?: PartialFile; entries: number; files: number; skippedFiles: number; skippedDirectories: number; bytes: number; lines: number;
  nextPage: number; expiresAt: number; busy: boolean;
  last?: { page: number; result: AiContentSearchPage; directories: Directory[]; documents: Document[] };
}
const cursorError = () => Error("正文搜索游标已过期或与当前对话、搜索词、范围、权限不一致，请重新搜索");
const changedFile = () => Error("搜索文件已变化，请重新搜索，未返回旧文件片段");
const frame = (directory: Directory): Frame => ({ ...directory, entries: [], index: 0, loaded: false, nextCursor: null });
const inaccessible = (error: unknown) => ["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Bounded private checkpoints retain offsets and identities, not file bodies
 * or open handles. Every continuation rereads the partial file and verifies its
 * original version. This is not a full-tree atomic snapshot or a disk index. */
export class AiContentSearch {
  private readonly searches = new Map<string, Search>();
  invalidate(conversationId?: string): void {
    for (const [key, search] of this.searches) if (conversationId === undefined || search.conversationId === conversationId) this.searches.delete(key);
  }
  private reserve(conversationId: string): void {
    for (const [key, search] of this.searches) if (!search.busy && search.expiresAt <= Date.now()) this.searches.delete(key);
    for (const local of [true, false]) {
      const selected = [...this.searches.values()].filter(search => !local || search.conversationId === conversationId).sort((a, b) => a.expiresAt - b.expiresAt);
      while (selected.length >= (local ? 4 : 12)) {
        const index = selected.findIndex(search => !search.busy);
        if (index < 0) throw Error("正文搜索过多，请等待正在进行的搜索完成");
        this.searches.delete(selected.splice(index, 1)[0].id);
      }
    }
  }
  async page(conversationId: string, input: AiContentSearchInput, cloud: boolean, signal: AbortSignal, access: Access): Promise<AiContentSearchPage> {
    const value = aiContentSearchInputSchema.parse(input); throwIfAiAborted(signal);
    const grantKey = access.grantKey(); let search: Search, pageNumber = 0;
    if (value.cursor) {
      const [key, number] = value.cursor.split(":"), existing = this.searches.get(key); pageNumber = Number(number);
      if (!existing || existing.expiresAt <= Date.now() || existing.conversationId !== conversationId || existing.query !== value.query || existing.cloud !== cloud || existing.grantKey !== grantKey) throw cursorError();
      if (access.directory(value.path ?? existing.path).path !== existing.path) throw cursorError();
      search = existing;
      if (search.busy) throw Error("这次正文搜索仍在进行，请等待后继续");
      if (pageNumber !== search.nextPage && pageNumber !== search.last?.page) throw cursorError();
      if (!search.frames.length && !search.file && pageNumber !== search.last?.page) throw cursorError();
    } else {
      const scope = access.directory(value.path); this.reserve(conversationId);
      search = { id: randomUUID(), conversationId, query: value.query, path: scope.path, cloud, grantKey, frames: [frame(scope)],
        entries: 0, files: 0, skippedFiles: 0, skippedDirectories: 0, bytes: 0, lines: 0, nextPage: 0, expiresAt: Date.now() + TTL, busy: false };
      this.searches.set(search.id, search);
    }
    const observed = new Map<string, Directory>(), documents = new Map<string, Document>();
    const validateFile = (file: AiContentSearchFile) => { const current = access.file(file); if (!current || current.path !== file.path || current.stamp !== file.stamp) throw changedFile(); };
    const validate = (complete = false) => {
      throwIfAiAborted(signal);
      if (this.searches.get(search.id) !== search || access.grantKey() !== search.grantKey) throw cursorError();
      if (access.directory(search.path).path !== search.path) throw Error("搜索目录已变化，请重新搜索");
      for (const directory of [...search.frames, ...observed.values()]) {
        const current = access.directory(directory.path);
        if (current.path !== directory.path || current.stamp !== directory.stamp) throw Error("搜索目录已变化，请重新搜索");
      }
      if (search.file) validateFile(search.file.file);
      if (complete) for (const document of documents.values()) validateFile(document.file);
    };
    const yieldAndValidate = async () => { await new Promise<void>(resolve => setImmediate(resolve)); validate(); };
    search.busy = true;
    try {
      // Establish an async boundary even for a cached page, so cancellation and
      // overlapping advancement have identical behavior for small scripts.
      await yieldAndValidate();
      if (search.last?.page === pageNumber) {
        for (const directory of search.last.directories) observed.set(directory.path, directory);
        for (const document of search.last.documents) {
          validateFile(document.file);
          const snapshot = access.read(document.file);
          if (snapshot.version !== document.version) throw changedFile();
          documents.set(document.file.path, document);
          if (documents.size % 20 === 0) await yieldAndValidate();
        }
        validate(true); search.expiresAt = Date.now() + TTL; return structuredClone(search.last.result);
      }
      const matches: AiContentSearchPage["matches"] = [];
      let scannedEntries = 0, scannedFiles = 0, skippedFiles = 0, scannedBytes = 0, scannedLines = 0, batches = 0;
      let loaded: { path: string; text: string } | undefined;
      const needle = value.query.toLocaleLowerCase();
      while ((search.frames.length || search.file) && matches.length < 100 && scannedLines < 20_000) {
        if (search.file) {
          const current = search.file;
          if (!loaded) {
            // Reserve a full allowed file before opening it: stale directory
            // sizes cannot make a changed file exceed the page read budget.
            if (scannedBytes + MB > 16 * MB || documents.size >= 1_000) break;
            validateFile(current.file);
            let snapshot: ReturnType<Access["read"]>;
            try { snapshot = access.read(current.file); }
            catch (error) {
              validate();
              if (current.version || !(inaccessible(error) || /UTF-8|不超过 1 MB/.test(String((error as Error).message)))) throw error;
              skippedFiles++; search.skippedFiles++; search.file = undefined; continue;
            }
            if (snapshot.path !== current.file.path || snapshot.stamp !== current.file.stamp || (current.version && snapshot.version !== current.version)) throw changedFile();
            if (!current.version) { scannedFiles++; search.files++; current.version = snapshot.version; }
            scannedBytes += snapshot.size; search.bytes += snapshot.size;
            documents.set(snapshot.path, { file: { ...current.file }, version: snapshot.version });
            loaded = { path: snapshot.path, text: snapshot.text };
          }
          const text = loaded.text, newline = /\r\n|\r|\n/g; newline.lastIndex = current.offset;
          const separator = newline.exec(text), end = separator ? separator.index : text.length;
          const line = text.slice(current.offset, end), match = line.toLocaleLowerCase().indexOf(needle);
          if (match >= 0) {
            const start = Math.max(0, match - 80), finish = Math.min(line.length, match + needle.length + 120);
            matches.push({ path: current.file.path, line: current.line, preview: `${start ? "…" : ""}${line.slice(start, finish)}${finish < line.length ? "…" : ""}` });
          }
          current.line++; current.offset = separator ? newline.lastIndex : text.length + 1; scannedLines++; search.lines++;
          if (current.offset > text.length) { search.file = undefined; loaded = undefined; }
          if (scannedLines % 200 === 0) await yieldAndValidate();
          continue;
        }
        if (scannedEntries >= 5_000) break;
        const current = search.frames.at(-1)!; observed.set(current.path, { path: current.path, stamp: current.stamp });
        if (current.index >= current.entries.length) {
          if (current.loaded && !current.nextCursor) { search.frames.pop(); continue; }
          if (batches >= 20) break;
          let page: AiDirectoryPage;
          try { page = access.page(current.path, current.loaded ? current.nextCursor! : undefined); }
          catch (error) {
            if (search.frames.length === 1 || !inaccessible(error)) throw error;
            observed.delete(current.path); search.skippedDirectories++; search.frames.pop(); continue;
          }
          batches++; current.entries = page.entries; current.index = 0; current.nextCursor = page.nextCursor; current.loaded = true;
          if (search.frames.reduce((total, pending) => total + pending.entries.length, 0) > 10_000) throw Error("正文搜索状态达到安全上限，请选择更具体的素材子目录");
          await yieldAndValidate(); continue;
        }
        const entry = current.entries[current.index++]; scannedEntries++; search.entries++;
        if (entry.directory) {
          if (search.frames.length >= 256) throw Error("目录嵌套超过256层，请选择更具体的素材子目录");
          try { search.frames.push(frame(access.directory(entry.path))); }
          catch (error) { if (!inaccessible(error)) throw error; search.skippedDirectories++; }
        } else if (!EXTENSIONS.has(path.extname(entry.path).toLowerCase()) || entry.size > MB) { skippedFiles++; search.skippedFiles++; }
        else {
          const file = access.file(entry);
          if (!file || file.directory || file.size > MB) { skippedFiles++; search.skippedFiles++; }
          else search.file = { file, offset: 0, line: 1 };
        }
        if (scannedEntries % 50 === 0) await yieldAndValidate();
      }
      // Keep the containing directory checkpoint while a file is unfinished,
      // including when that file was the directory's final entry.
      while (!search.file && search.frames.length) {
        const current = search.frames.at(-1)!;
        if (current.loaded && current.index >= current.entries.length && !current.nextCursor) search.frames.pop(); else break;
      }
      validate(true); search.nextPage = pageNumber + 1; search.expiresAt = Date.now() + TTL;
      const nextCursor = search.frames.length || search.file ? `${search.id}:${search.nextPage}` : null;
      const result: AiContentSearchPage = { path: search.path, query: search.query, matches, scannedFiles, skippedFiles, scannedEntries, scannedBytes, scannedLines,
        totalScannedEntries: search.entries, totalScannedFiles: search.files, totalSkippedFiles: search.skippedFiles,
        totalScannedBytes: search.bytes, totalScannedLines: search.lines, skippedDirectories: search.skippedDirectories,
        nextCursor, truncated: Boolean(nextCursor) || search.skippedDirectories > 0 };
      search.last = { page: pageNumber, result, directories: [...observed.values()], documents: [...documents.values()] };
      if (!nextCursor && pageNumber === 0) this.searches.delete(search.id);
      return structuredClone(result);
    } catch (error) { this.searches.delete(search.id); throw error; }
    finally { search.busy = false; }
  }
}
