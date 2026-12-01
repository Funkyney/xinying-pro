import fs from "node:fs";

interface DirectoryState { path: string; stamp: string; offset: number; directory: fs.Dir; lookahead?: fs.Dirent | null }
interface DirectoryCursor { readonly offset: number; next(): fs.Dirent | null; hasMore(): boolean }

/** One request, at most one native directory handle and one lookahead entry.
 * Callers still authorize/stat every batch. No handle survives the request. */
export class AiDirectoryReadSession {
  private current?: DirectoryState;
  private ended = false;
  private release(): void { const previous = this.current; this.current = undefined; previous?.directory.closeSync(); }
  close(): void { this.ended = true; this.release(); }
  read<T>(file: string, stamp: string, offset: number, scan: (cursor: DirectoryCursor) => T): T {
    if (this.ended) throw Error("目录读取请求已结束");
    try {
      if (!this.current || this.current.path !== file || this.current.stamp !== stamp || this.current.offset !== offset) {
        this.release();
        this.current = { path: file, stamp, offset: 0, directory: fs.opendirSync(file) };
      }
      const current = this.current;
      const next = () => {
        if (this.ended || this.current !== current) throw Error("目录读取请求已结束");
        const entry = current.lookahead === undefined ? current.directory.readSync() : current.lookahead;
        current.lookahead = entry === null ? null : undefined;
        if (entry) current.offset++;
        return entry;
      };
      while (current.offset < offset) if (!next()) throw Error("目录已变化，请刷新");
      return scan({ get offset() { return current.offset; }, next, hasMore: () => {
        if (this.ended || this.current !== current) throw Error("目录读取请求已结束");
        if (current.lookahead === undefined) current.lookahead = current.directory.readSync();
        return current.lookahead !== null;
      } });
    } catch (error) { this.release(); throw error; }
  }
}
