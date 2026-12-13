import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { defaultHomeCoverState, HOME_COVER_LIMITS, HOME_COVER_SCHEME, type HomeCoverAsset, type HomeCoverState, type HomeCoverTarget, type HomeCoverUpdate, type HomeCoverReset } from "../shared/home-cover";
import { AiMediaProcessor, type AiMediaReader } from "./ai/media";
import { localVideoResponse } from "./local-video-response";

interface ManagedAsset extends Omit<HomeCoverAsset, "url" | "posterUrl"> { file: string; poster: string }
interface StoredConfig { schemaVersion: 1; revision: number; light: StoredChoice; dark: StoredChoice; assets: ManagedAsset[] }
interface StoredChoice { mode: "builtin-static" | "builtin-motion" | "custom"; dynamic: boolean; position: { x: number; y: number }; assetId: string | null }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const extensions: Record<string, HomeCoverAsset["mimeType"]> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm" };
const same = (a: string, b: string) => process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
function targets(theme: HomeCoverTarget): ("light" | "dark")[] {
  if (theme !== "light" && theme !== "dark" && theme !== "both") throw Error("请选择日间、夜间或日夜共用封面");
  return theme === "both" ? ["light", "dark"] : [theme];
}
function position(value: unknown): { x: number; y: number } {
  const item = value as { x: unknown; y: unknown };
  if (!item || Object.keys(item).sort().join() !== "x,y" || ![item.x, item.y].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100)) throw Error("封面位置必须是0至100之间的横向与纵向百分比");
  return { x: item.x as number, y: item.y as number };
}
function fresh(): StoredConfig {
  const choice = (): StoredChoice => ({ mode: "builtin-motion", dynamic: true, position: { x: 50, y: 50 }, assetId: null });
  return { schemaVersion: 1, revision: 0, light: choice(), dark: choice(), assets: [] };
}
function validSignature(bytes: Buffer, extension: string): boolean {
  if (extension === ".jpg" || extension === ".jpeg") return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (extension === ".png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === ".webp") return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (extension === ".mp4") return bytes.toString("ascii", 4, 8) === "ftyp" && /(?:isom|iso[2-9]|mp4[12]|avc1|M4V )/.test(bytes.toString("ascii", 8, 64));
  return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && bytes.subarray(0, 4096).includes(Buffer.from("webm"));
}
async function ordinary(file: string, directory = false): Promise<fs.Stats> {
  const stat = await fs.promises.lstat(file);
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) || !same(await fs.promises.realpath(file), file)) throw Error("封面位置包含链接或不是普通本地文件；原文件未修改");
  return stat;
}

/** Owns only <explicit app-data>/home-cover. No DB, credentials, cloud or models. */
export class HomeCoverService {
  private config = fresh();
  private warning = "";
  private initialized?: Promise<void>;
  private serial: Promise<unknown> = Promise.resolve();
  private readonly files: string;
  private readonly configPath: string;
  constructor(readonly root: string, private readonly media: Pick<AiMediaReader, "image" | "probe" | "frame"> = new AiMediaProcessor()) {
    if (!path.isAbsolute(root) || path.basename(root) !== "home-cover") throw Error("封面必须使用独立的受控应用目录");
    this.files = path.join(root, "files"); this.configPath = path.join(root, "home-cover.json");
  }
  private async initialize(): Promise<void> {
    if (!this.initialized) this.initialized = (async () => {
      await ordinary(path.dirname(this.root), true);
      for (const directory of [this.root, this.files]) {
        try { await fs.promises.mkdir(directory, { mode: 0o700 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
        await ordinary(directory, true);
      }
      try {
        const stat = await ordinary(this.configPath);
        if (stat.size > 64 * 1024) throw Error("封面配置超过安全大小");
        this.config = this.parse(JSON.parse(await fs.promises.readFile(this.configPath, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.warning = "本地封面配置无法读取，暂用默认封面。重新选择或恢复默认可修复；原素材未修改。";
      }
    })();
    await this.initialized;
  }
  private parse(input: any): StoredConfig {
    if (!input || input.schemaVersion !== 1 || !Number.isSafeInteger(input.revision) || input.revision < 0 || !Array.isArray(input.assets) || input.assets.length > 2) throw Error("封面配置无效");
    const assets: ManagedAsset[] = input.assets.map((asset: any) => {
      if (!asset || !uuid.test(asset.id) || typeof asset.name !== "string" || asset.name.length > 240 || !["image", "video"].includes(asset.kind)
        || typeof asset.file !== "string" || !new RegExp(`^${asset.id}\\.(?:jpg|jpeg|png|webp|mp4|webm)$`).test(asset.file)
        || asset.poster !== `${asset.id}.poster.jpg` || extensions[path.extname(asset.file)] !== asset.mimeType
        || asset.kind !== (asset.mimeType.startsWith("image/") ? "image" : "video") || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1
        || asset.bytes > (asset.kind === "image" ? HOME_COVER_LIMITS.imageBytes : HOME_COVER_LIMITS.videoBytes)
        || ![asset.width, asset.height].every(n => Number.isSafeInteger(n) && n > 0) || asset.width * asset.height > HOME_COVER_LIMITS.pixels
        || asset.kind === "video" && (!Number.isFinite(asset.durationSeconds) || asset.durationSeconds <= 0 || asset.durationSeconds > HOME_COVER_LIMITS.videoSeconds)) throw Error("封面素材登记无效");
      return { id: asset.id, name: asset.name, kind: asset.kind, mimeType: asset.mimeType, bytes: asset.bytes, width: asset.width, height: asset.height,
        ...(asset.kind === "video" ? { durationSeconds: asset.durationSeconds } : {}), file: asset.file, poster: asset.poster };
    });
    if (new Set(assets.map(asset => asset.id)).size !== assets.length) throw Error("封面素材重复登记");
    const choice = (value: any): StoredChoice => {
      if (!value || !["builtin-static", "builtin-motion", "custom"].includes(value.mode) || typeof value.dynamic !== "boolean"
        || value.assetId !== null && !assets.some(asset => asset.id === value.assetId) || value.mode === "custom" && !value.assetId) throw Error("封面选择无效");
      return { mode: value.mode, dynamic: value.dynamic, position: position(value.position), assetId: value.assetId };
    };
    return { schemaVersion: 1, revision: input.revision, light: choice(input.light), dark: choice(input.dark), assets };
  }
  private state(): HomeCoverState {
    const result = defaultHomeCoverState(); result.revision = this.config.revision;
    for (const theme of ["light", "dark"] as const) {
      const choice = this.config[theme], asset = this.config.assets.find(item => item.id === choice.assetId);
      result[theme] = { mode: choice.mode, dynamic: choice.dynamic, position: clone(choice.position), asset: asset ? {
        id: asset.id, name: asset.name, kind: asset.kind, mimeType: asset.mimeType, bytes: asset.bytes, width: asset.width, height: asset.height,
        ...(asset.durationSeconds ? { durationSeconds: asset.durationSeconds } : {}),
        url: `${HOME_COVER_SCHEME}://asset/${asset.id}`, posterUrl: `${HOME_COVER_SCHEME}://asset/${asset.id}/poster`,
      } : null };
    }
    if (this.warning) result.warning = this.warning;
    return result;
  }
  async get(): Promise<HomeCoverState> { await this.serial; await this.initialize(); return this.state(); }
  private exclusive<T>(action: () => Promise<T>): Promise<T> {
    const operation = this.serial.then(async () => { await this.initialize(); return action(); });
    this.serial = operation.catch(() => undefined); return operation;
  }
  private revision(expected: number): void {
    if (!Number.isSafeInteger(expected) || expected !== this.config.revision) throw Error("封面设置已在其他位置更新，请刷新后再操作；未覆盖新设置");
  }
  private async commit(input: StoredConfig): Promise<HomeCoverState> {
    const next = this.parse(input), active = new Set([next.light.assetId, next.dark.assetId]);
    next.assets = next.assets.filter(asset => active.has(asset.id));
    await ordinary(this.root, true); await ordinary(this.files, true);
    try { await ordinary(this.configPath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const temporary = path.join(this.root, `config-${randomUUID()}.tmp`);
    let temporaryOwned = false;
    try {
      const handle = await fs.promises.open(temporary, "wx", 0o600); temporaryOwned = true;
      try { await handle.writeFile(JSON.stringify(next) + "\n"); await handle.sync(); } finally { await handle.close(); }
      await fs.promises.rename(temporary, this.configPath);
    } catch (error) {
      if (temporaryOwned) { try { await ordinary(temporary); await fs.promises.unlink(temporary); } catch { /* Never remove an unowned/link path. */ } }
      throw error;
    }
    const obsolete = this.config.assets.filter(asset => !next.assets.some(item => item.id === asset.id));
    this.config = next; this.warning = "";
    // Only obsolete copies generated and registered by this service are removed;
    // never follow links or delete a source selected in the native picker.
    for (const asset of obsolete) for (const leaf of [asset.file, asset.poster]) {
      const file = path.join(this.files, leaf);
      try { await ordinary(file); await fs.promises.unlink(file); } catch { /* An in-use old copy can be retained safely. */ }
    }
    return this.state();
  }
  update(input: HomeCoverUpdate): Promise<HomeCoverState> {
    return this.exclusive(async () => {
      if (!input || Object.keys(input).some(key => !["theme", "expectedRevision", "mode", "dynamic", "position"].includes(key))) throw Error("封面设置参数无效");
      this.revision(input.expectedRevision); const themes = targets(input.theme), next = clone(this.config);
      if (input.mode !== undefined && !["builtin-static", "builtin-motion", "custom"].includes(input.mode)) throw Error("封面模式无效");
      if (input.dynamic !== undefined && typeof input.dynamic !== "boolean") throw Error("动态封面开关无效");
      const nextPosition = input.position === undefined ? undefined : position(input.position);
      for (const theme of themes) {
        if (input.mode === "custom" && !next[theme].assetId) throw Error("请先为该主题选择本地图片或视频");
        if (input.mode !== undefined) next[theme].mode = input.mode;
        if (input.dynamic !== undefined) next[theme].dynamic = input.dynamic;
        if (nextPosition) next[theme].position = { ...nextPosition };
      }
      next.revision++; return this.commit(next);
    });
  }
  reset(input: HomeCoverReset): Promise<HomeCoverState> {
    return this.exclusive(async () => {
      if (!input || Object.keys(input).sort().join() !== "expectedRevision,theme") throw Error("恢复封面参数无效");
      this.revision(input.expectedRevision); const next = clone(this.config), defaults = fresh();
      for (const theme of targets(input.theme)) next[theme] = defaults[theme];
      next.revision++; return this.commit(next);
    });
  }
  importFile(source: string, theme: HomeCoverTarget, expectedRevision: number): Promise<HomeCoverState> {
    return this.exclusive(async () => {
      this.revision(expectedRevision); const themes = targets(theme);
      if (typeof source !== "string" || !path.isAbsolute(source)) throw Error("请通过本机文件选择器选择封面");
      const relativeSource = path.relative(this.root, source);
      if (same(source, this.root) || relativeSource !== ".." && !relativeSource.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeSource)) throw Error("请选择应用封面目录之外的原始素材；现有受控副本不会作为原件重新导入");
      const extension = path.extname(source).toLowerCase(), mimeType = extensions[extension];
      if (!mimeType) throw Error("请选择 JPEG、PNG、WebP 图片或 MP4、WebM 视频");
      const kind = mimeType.startsWith("image/") ? "image" : "video", maximum = kind === "image" ? HOME_COVER_LIMITS.imageBytes : HOME_COVER_LIMITS.videoBytes;
      const before = await ordinary(source);
      if (!before.size || before.size > maximum) throw Error(`封面${kind === "image" ? "图片不能超过64 MB" : "视频不能超过256 MB"}；原文件未修改`);
      await ordinary(this.files, true);
      const id = randomUUID(), file = `${id}${extension}`, poster = `${id}.poster.jpg`, destination = path.join(this.files, file), posterPath = path.join(this.files, poster);
      let destinationOwned = false, posterOwned = false;
      try {
        const input = await fs.promises.open(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        try {
          const opened = await input.stat();
          if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs) throw Error("所选文件正在变化，请稍后重试");
          const output = await fs.promises.open(destination, "wx", 0o600);
          destinationOwned = true;
          try {
            const chunk = Buffer.allocUnsafe(1024 * 1024); let total = 0;
            for (;;) {
              const { bytesRead } = await input.read(chunk, 0, chunk.length, null); if (!bytesRead) break;
              total += bytesRead; if (total > maximum || total > before.size) throw Error("所选文件在导入时变大，请稍后重试");
              let written = 0; while (written < bytesRead) written += (await output.write(chunk, written, bytesRead - written, null)).bytesWritten;
            }
            const after = await input.stat(), current = await ordinary(source);
            if (total !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || current.ino !== before.ino || current.dev !== before.dev || current.size !== before.size || current.mtimeMs !== before.mtimeMs) throw Error("所选文件在导入时发生变化，请重新选择");
            await output.sync();
          } finally { await output.close(); }
        } finally { await input.close(); }
        await ordinary(destination);
        const handle = await fs.promises.open(destination, "r"), header = Buffer.alloc(4096);
        try { await handle.read(header, 0, header.length, 0); } finally { await handle.close(); }
        if (!validSignature(header, extension)) throw Error("文件内容与扩展名不符，请选择真实的图片或视频；原文件未修改");
        let width: number | undefined, height: number | undefined, durationSeconds: number | undefined, preview: Awaited<ReturnType<AiMediaReader["image"]>>;
        if (kind === "image") {
          preview = await this.media.image(await fs.promises.readFile(destination));
          width = preview.originalWidth ?? preview.width; height = preview.originalHeight ?? preview.height;
        } else {
          const info = await this.media.probe(destination);
          if (info.kind !== "video" || !(extension === ".mp4" ? /(?:^|,)mp4(?:,|$)/.test(info.format) : /(?:^|,)webm(?:,|$)/.test(info.format))) throw Error("视频容器或画面轨道无效，请重新导出为 MP4 或 WebM");
          width = info.width; height = info.height; durationSeconds = info.durationSeconds;
          if (!durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds > HOME_COVER_LIMITS.videoSeconds) throw Error("封面视频需为120秒以内的有效短片");
          preview = await this.media.frame(destination, 0);
        }
        if (!width || !height || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 320 || height < 180 || width * height > HOME_COVER_LIMITS.pixels) throw Error("封面至少需320×180，且不能超过4000万像素");
        const posterBytes = Buffer.from(preview.data, "base64");
        if (preview.mimeType !== "image/jpeg" || posterBytes.length < 3 || posterBytes.length > 3 * 1024 * 1024 || !validSignature(posterBytes, ".jpg")) throw Error("无法生成安全的静态封面，请换一个文件重试");
        const posterHandle = await fs.promises.open(posterPath, "wx", 0o600); posterOwned = true;
        try { await posterHandle.writeFile(posterBytes); await posterHandle.sync(); } finally { await posterHandle.close(); }
        const next = clone(this.config);
        next.assets.push({ id, name: path.basename(source).slice(0, 240), kind, mimeType, bytes: before.size, width, height, ...(durationSeconds ? { durationSeconds } : {}), file, poster });
        for (const target of themes) next[target] = { mode: "custom", dynamic: true, position: { x: 50, y: 50 }, assetId: id };
        const active = new Set([next.light.assetId, next.dark.assetId]); next.assets = next.assets.filter(asset => active.has(asset.id));
        next.revision++; return await this.commit(next);
      } catch (error) {
        for (const [owned, created] of [[destination, destinationOwned], [posterPath, posterOwned]] as const) {
          if (created) { try { await ordinary(owned); await fs.promises.unlink(owned); } catch { /* Keep nonordinary/unknown paths untouched. */ } }
        }
        throw error;
      }
    });
  }
  async response(request: Request): Promise<Response> {
    try {
      await this.serial; await this.initialize();
      const url = new URL(request.url), match = /^\/([a-f0-9-]{36})(\/poster)?$/.exec(url.pathname);
      if (url.protocol !== `${HOME_COVER_SCHEME}:` || url.hostname !== "asset" || url.port || url.username || url.password || url.search || url.hash || !match || !["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 404 });
      const asset = this.config.assets.find(item => item.id === match[1]); if (!asset) return new Response(null, { status: 404 });
      await ordinary(this.root, true); await ordinary(this.files, true);
      const poster = Boolean(match[2]), file = path.join(this.files, poster ? asset.poster : asset.file), stat = await ordinary(file);
      if (!stat.size || stat.size > (poster ? 3 * 1024 * 1024 : asset.bytes) || !poster && stat.size !== asset.bytes) return new Response(null, { status: 404 });
      const response = await localVideoResponse(file, poster ? "image/jpeg" : asset.mimeType, request);
      response.headers.set("X-Content-Type-Options", "nosniff"); response.headers.set("Cache-Control", "no-store");
      response.headers.set("Content-Security-Policy", "default-src 'none'"); return response;
    } catch { return new Response(null, { status: 404 }); }
  }
}
