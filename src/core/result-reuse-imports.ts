import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReferenceAsset } from "../shared/contracts";
import type { XinyingDatabase } from "./database";
import { AppError } from "./errors";

export const RESULT_EDIT_REQUEST = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export interface ResultEditScope { resultId: string; requestId: string; sourceJobId: string; projectId: string; mixedMedia?: boolean }
const formats: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav" };
const sameFile = (a: fs.Stats, b: fs.Stats) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

/** Native-picked files or host-resolved result originals only. This registry
 * is separate from the workbench and shared library. */
export class ResultReuseImports {
  readonly root: string;
  constructor(private db: XinyingDatabase, dataDir: string) { this.root = path.join(dataDir, "result-edit-imports"); }
  directory(requestId: string) {
    if (!RESULT_EDIT_REQUEST.test(requestId)) throw new AppError("RESULT_REUSE_REQUEST_REQUIRED", "图片编辑请求编号无效");
    return path.join(this.root, requestId);
  }
  private assertDirectories(requestId: string) {
    for (const directory of [this.root, this.directory(requestId)]) {
      if (fs.existsSync(directory) && (fs.lstatSync(directory).isSymbolicLink() || !fs.lstatSync(directory).isDirectory())) {
        throw new AppError("RESULT_EDIT_CACHE_INVALID", "图片编辑缓存目录异常，未读取或清理");
      }
    }
  }
  list(scope: ResultEditScope): ReferenceAsset[] {
    this.directory(scope.requestId); this.assertDirectories(scope.requestId);
    const rows = this.db.db.prepare("SELECT result_id, source_job_id, data_json FROM result_reuse_imports WHERE request_id = ? ORDER BY created_at, id").all(scope.requestId) as Array<{ result_id: string; source_job_id: string; data_json: string }>;
    if (rows.some(row => row.result_id !== scope.resultId || row.source_job_id !== scope.sourceJobId)) throw new AppError("RESULT_EDIT_SCOPE_CONFLICT", "编辑素材属于另一结果或请求，未借用");
    return rows.map(row => {
      const reference = JSON.parse(row.data_json) as ReferenceAsset;
      if (reference.projectId !== scope.projectId || path.dirname(reference.filePath) !== this.directory(scope.requestId)
        || !RESULT_EDIT_REQUEST.test(reference.id) || path.basename(reference.filePath) !== `${reference.id}${path.extname(reference.filePath)}`) {
        throw new AppError("RESULT_EDIT_CACHE_INVALID", "图片编辑素材记录损坏，未采用其他图片替代");
      }
      return reference;
    });
  }
  async add(scope: ResultEditScope, filePaths: string[], stillAllowed: () => boolean, revalidate: () => void = () => {}, names?: string[], original?: ReferenceAsset["resultEditOriginal"]): Promise<ReferenceAsset[]> {
    const previous = this.list(scope);
    if (!filePaths.length) return [];
    if (filePaths.length > 100 || previous.length + filePaths.length > 256) throw new AppError("RESULT_EDIT_IMPORT_LIMIT", "一次最多导入100张，单份编辑草稿最多缓存256张；请先整理草稿");
    this.assertDirectories(scope.requestId);
    const directory = this.directory(scope.requestId), prepared: ReferenceAsset[] = [], created: string[] = [];
    fs.mkdirSync(directory, { recursive: true }); this.assertDirectories(scope.requestId);
    try {
      for (const filePath of filePaths) {
        if (!stillAllowed()) throw new AppError("RESULT_EDIT_CLOSED", "编辑窗口已失效，未导入");
        const extension = path.extname(filePath).toLowerCase(), mimeType = formats[extension];
        const source = fs.lstatSync(filePath);
        if (!mimeType || !scope.mixedMedia && !mimeType.startsWith("image/") || !source.isFile() || source.isSymbolicLink() || source.size <= 0 || source.size > 500 * 1024 * 1024) {
          throw new AppError("RESULT_EDIT_FILE_INVALID", scope.mixedMedia ? "仅支持不超过500MB的 PNG、JPEG、WebP、MP4、MOV、MP3、WAV 普通文件" : "仅支持不超过500MB的 PNG、JPEG、WebP 普通图片文件");
        }
        const handle = await fs.promises.open(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
        const id = crypto.randomUUID(), destination = path.join(directory, `${id}${extension}`);
        try {
          if (!sameFile(source, await handle.stat())) throw new AppError("REFERENCE_CHANGED", "选中的图片已变化，请重新选择");
          const header = Buffer.alloc(16); await handle.read(header, 0, header.length, 0);
          const valid = extension === ".png" ? header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : extension === ".webp" ? header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP"
            : extension === ".mp4" || extension === ".mov" ? header.toString("ascii", 4, 8) === "ftyp"
            : extension === ".wav" ? header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WAVE"
            : extension === ".mp3" ? header.toString("ascii", 0, 3) === "ID3" || header[0] === 255 && (header[1] & 0xe0) === 0xe0
            : header[0] === 255 && header[1] === 216 && header[2] === 255;
          if (!valid) throw new AppError("RESULT_EDIT_FILE_INVALID", "图片文件内容与格式不符，未作为参考图导入");
          const hash = crypto.createHash("sha256");
          // Open the destination exclusively before recording ownership for cleanup.
          const output = await fs.promises.open(destination, "wx"); created.push(destination);
          let inputStream: fs.ReadStream | undefined, outputStream: fs.WriteStream | undefined;
          try {
            inputStream = handle.createReadStream({ start: 0, end: source.size - 1, autoClose: false });
            outputStream = output.createWriteStream({ autoClose: false });
            await pipeline(inputStream, new Transform({ transform(chunk, _encoding, callback) {
              if (!stillAllowed()) return callback(new AppError("RESULT_EDIT_CLOSED", "编辑窗口已失效，未导入"));
              hash.update(chunk); callback(null, chunk);
            } }), outputStream);
            if ((await output.stat()).size !== source.size) throw new AppError("REFERENCE_CHANGED", "图片复制不完整，未导入");
            if (!sameFile(source, await handle.stat()) || !sameFile(source, fs.lstatSync(filePath)) || fs.lstatSync(filePath).isSymbolicLink()) throw new AppError("REFERENCE_CHANGED", "复制期间图片已变化，未导入");
            await output.sync();
          } finally { inputStream?.destroy(); outputStream?.destroy(); await output.close(); }
          prepared.push({ id, projectId: scope.projectId, sourceSharedMediaId: null, name: path.basename(names?.[prepared.length] ?? filePath), filePath: destination,
            mimeType, fileSize: source.size, position: 0, role: "other", sha256: hash.digest("hex"), createdAt: new Date().toISOString(), ...(original ? { resultEditOriginal: original } : {}) });
        } finally { await handle.close(); }
      }
      if (!stillAllowed()) throw new AppError("RESULT_EDIT_CLOSED", "编辑窗口已失效，未导入");
      this.assertDirectories(scope.requestId); this.list(scope); revalidate();
      this.db.transaction(() => {
        const insert = this.db.db.prepare("INSERT INTO result_reuse_imports (id, request_id, result_id, source_job_id, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)");
        for (const reference of prepared) insert.run(reference.id, scope.requestId, scope.resultId, scope.sourceJobId, JSON.stringify(reference), reference.createdAt);
      });
      return prepared;
    } catch (error) {
      this.assertDirectories(scope.requestId);
      for (const destination of created) if (path.dirname(destination) === directory) fs.rmSync(destination, { force: true });
      throw error;
    }
  }
  discard(scope: ResultEditScope) {
    const references = this.list(scope);
    for (const reference of references) {
      this.assertDirectories(scope.requestId);
      if (fs.existsSync(reference.filePath)) fs.unlinkSync(reference.filePath);
    }
    this.db.db.prepare("DELETE FROM result_reuse_imports WHERE request_id = ? AND result_id = ? AND source_job_id = ?").run(scope.requestId, scope.resultId, scope.sourceJobId);
    const directory = this.directory(scope.requestId);
    if (fs.existsSync(directory) && !fs.readdirSync(directory).length) fs.rmdirSync(directory);
  }
}
