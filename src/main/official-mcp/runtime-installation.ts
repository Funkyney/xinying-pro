import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import crypto from "node:crypto";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError } from "../../core/errors";
import recipe from "../../shared/official-runtime.json";
import type { OfficialRuntimeSetup } from "../../shared/contracts";

export type RuntimeProgress = (progress: OfficialRuntimeSetup) => void;

export const OFFICIAL_RUNTIME_VERSION = recipe.version;
const DOWNLOAD_ORIGIN = "https://blueai-avp-agent-skills.tos-cn-beijing.volces.com";
export interface OfficialRuntimeArtifact { url: string; size: number; sha256: string }
const invalid = () => new AppError("OFFICIAL_RUNTIME_INVALID", "官方上传组件缺失、损坏或路径不是普通文件；未执行、覆盖或借用外部组件，请核对安装");

export function officialRuntimeArtifact(platform: NodeJS.Platform = process.platform, arch: string = process.arch): OfficialRuntimeArtifact {
  const system = ({ win32: "windows", darwin: "darwin", linux: "linux" } as Partial<Record<NodeJS.Platform, string>>)[platform];
  const cpu = ({ x64: "amd64", arm64: "arm64" } as Record<string, string>)[arch];
  const key = `${system}-${cpu}`;
  const entry = (recipe.platforms as Record<string, OfficialRuntimeArtifact>)[key];
  if (!entry || !system || !cpu) throw new AppError("OFFICIAL_RUNTIME_UNSUPPORTED", "此系统或架构尚无经过核对的官方上传组件，未使用其他平台的程序");
  const expected = `${DOWNLOAD_ORIGIN}/plugin-center/ideaswork-cli/native/release/${recipe.version}/ideaswork-${key}${platform === "win32" ? ".exe" : ""}`;
  if (recipe.schema !== 1 || recipe.package !== "@ideaswork/cli" || recipe.channel !== "release"
    || !/^[0-9a-f]{64}$/.test(recipe.sourceManifestSha256) || entry.url !== expected
    || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > 64 * 1024 * 1024 || !/^[0-9a-f]{64}$/.test(entry.sha256)) throw invalid();
  return entry;
}

/** Refuse links/junctions throughout the chosen Pro-owned location. This is
 * integrity protection, not a sandbox against another process with our uid. */
export function officialRuntimeDirectory(directory: string, create = false): void {
  if (!path.isAbsolute(directory)) throw invalid();
  const absolute = path.resolve(directory), root = path.parse(absolute).root;
  let current = root;
  for (const part of path.relative(root, absolute).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (create) {
      try { fs.mkdirSync(current, { mode: 0o700 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    }
    const stat = fs.lstatSync(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid();
  }
}

export function verifyOfficialRuntimeBinary(binary: string, artifact: OfficialRuntimeArtifact = officialRuntimeArtifact()): void {
  try {
    officialRuntimeDirectory(path.dirname(binary));
    const before = fs.lstatSync(binary);
    if (!before.isFile() || before.isSymbolicLink() || before.size !== artifact.size) throw invalid();
    const actual = crypto.createHash("sha256").update(fs.readFileSync(binary)).digest("hex");
    const after = fs.lstatSync(binary);
    if (actual !== artifact.sha256 || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw invalid();
  } catch { throw invalid(); }
}

type OpenDownload = (url: string, signal: AbortSignal) => Promise<Readable>;
export function openOfficialRuntimeDownload(url: string, signal: AbortSignal, redirects = 0): Promise<Readable> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.origin !== DOWNLOAD_ORIGIN || parsed.username || parsed.password || parsed.hash || parsed.search
      || !parsed.pathname.startsWith(`/plugin-center/ideaswork-cli/native/release/${recipe.version}/`)) {
      reject(new AppError("OFFICIAL_RUNTIME_DOWNLOAD_FAILED", "官方组件下载地址未通过来源校验")); return;
    }
    const request = https.get(parsed, { signal, headers: { "User-Agent": "XinyingPro-managed-runtime" } }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
        response.destroy();
        if (redirects >= 3 || !response.headers.location) reject(new Error("Invalid official redirect"));
        else {
          try { openOfficialRuntimeDownload(new URL(response.headers.location, parsed).toString(), signal, redirects + 1).then(resolve, reject); }
          catch { reject(new Error("Invalid official redirect")); }
        }
      } else if (response.statusCode !== 200) { response.destroy(); reject(new Error("Official download unavailable")); }
      else resolve(response);
    });
    request.on("error", reject);
  });
}

export async function downloadOfficialRuntime(artifact: OfficialRuntimeArtifact, destination: string,
  open: OpenDownload = openOfficialRuntimeDownload, timeout = 120_000, progress?: RuntimeProgress): Promise<void> {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeout);
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(destination, "wx", 0o600);
    progress?.({ phase: "downloading", downloadedBytes: 0, totalBytes: artifact.size });
    const response = await open(artifact.url, controller.signal);
    let bytes = 0;
    const hash = crypto.createHash("sha256");
    const counter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > artifact.size) callback(invalid());
      else { hash.update(chunk); progress?.({ phase: "downloading", downloadedBytes: bytes, totalBytes: artifact.size }); callback(null, chunk); }
    } });
    // pipeline waits for the writable's close as well as finish. Let the
    // FileHandle stream own that close; autoClose:false can deadlock cleanup.
    await pipeline(response, counter, handle.createWriteStream(), { signal: controller.signal });
    if (bytes !== artifact.size || hash.digest("hex") !== artifact.sha256) throw invalid();
  } catch {
    // Only a file successfully claimed by this call is ours to remove.
    if (handle) { await handle.close().catch(() => undefined); await fs.promises.unlink(destination).catch(() => undefined); }
    throw new AppError("OFFICIAL_RUNTIME_DOWNLOAD_FAILED", "官方组件下载或完整性校验失败；未执行、借用登录或切换下载来源，可稍后重新安装");
  } finally { clearTimeout(timer); await handle?.close().catch(() => undefined); }
}

/** Downloads the upstream byte-for-byte executable for application setup. No
 * redistributed CLI package, npm hooks, global install, PATH or OAuth state. */
export class OfficialRuntimeInstallation {
  readonly directory: string;
  readonly binary: string;
  readonly artifact: OfficialRuntimeArtifact;
  constructor(dataDirectory: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch) {
    if (!path.isAbsolute(dataDirectory)) throw invalid();
    this.artifact = officialRuntimeArtifact(platform, arch);
    this.directory = path.join(dataDirectory, "official-runtime", recipe.version, `${platform}-${arch}`);
    this.binary = path.join(this.directory, platform === "win32" ? "ideaswork.exe" : "ideaswork");
  }
  verify(): string { verifyOfficialRuntimeBinary(this.binary, this.artifact); return this.binary; }

  async install(probe: (binary: string) => Promise<void>, progress?: RuntimeProgress): Promise<void> {
    officialRuntimeDirectory(this.directory, true);
    const capacity = fs.statfsSync(this.directory, { bigint: true });
    if (capacity.bavail * capacity.bsize < 4n * 1024n ** 3n + BigInt(this.artifact.size) * 2n) {
      throw new AppError("OFFICIAL_RUNTIME_DISK_FULL", "安装官方组件后必须保留至少 4 GiB 磁盘空间，未开始下载或覆盖");
    }
    const lockFile = path.join(this.directory, "install.lock");
    let lock: fs.promises.FileHandle;
    try { lock = await fs.promises.open(lockFile, "wx", 0o600); }
    catch { throw new AppError("OFFICIAL_RUNTIME_INSTALL_BUSY", "官方组件安装锁已存在或无法建立；未覆盖另一安装，请先核对在途操作"); }
    const temporary = path.join(this.directory, `download-${crypto.randomUUID()}${path.extname(this.binary)}`);
    let ownsTemporary = false;
    try {
      officialRuntimeDirectory(this.directory);
      if (fs.lstatSync(this.binary, { throwIfNoEntry: false })) { progress?.({ phase: "verifying" }); this.verify(); await probe(this.binary); this.verify(); return; }
      // download owns and cleans an incomplete transfer; do not claim its file
      // until success, and never delete an EEXIST file belonging to another run.
      await downloadOfficialRuntime(this.artifact, temporary, undefined, undefined, progress); ownsTemporary = true;
      progress?.({ phase: "verifying", downloadedBytes: this.artifact.size, totalBytes: this.artifact.size });
      verifyOfficialRuntimeBinary(temporary, this.artifact);
      await fs.promises.chmod(temporary, 0o755);
      await probe(temporary);
      verifyOfficialRuntimeBinary(temporary, this.artifact);
      officialRuntimeDirectory(this.directory);
      // Exclusive publication cannot overwrite an existing or dangling-link
      // target. The final file is verified again before becoming available.
      await fs.promises.copyFile(temporary, this.binary, fs.constants.COPYFILE_EXCL);
      await fs.promises.chmod(this.binary, 0o755);
      this.verify();
    } finally {
      if (ownsTemporary) await fs.promises.unlink(temporary).catch(() => undefined);
      await lock.close();
      await fs.promises.unlink(lockFile);
    }
  }
}
