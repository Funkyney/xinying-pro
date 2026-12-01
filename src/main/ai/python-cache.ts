import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { AiPythonCacheStatus } from "../../shared/ai-contracts";
import { throwIfAiAborted } from "./cancellation";

const stamp = (stat: fs.Stats) => [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeMs, stat.ctimeMs];
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const entryName = (name: string) => name && !/[\\/:\x00-\x1f\x7f]/.test(name) && name !== "." && name !== ".." && !/[. ]$/.test(name);

/** Maintenance of ONE Pro-owned, reproducible cache, not a general file tool.
 * Never reads payloads, follows links, deletes permanently, repairs in place,
 * accepts a renderer path, or treats usage metadata as runtime verification. */
export class AiPythonCache {
  private readonly directory: string;
  constructor(private readonly stateRoot: string) {
    if (!path.isAbsolute(stateRoot) || path.resolve(stateRoot) !== stateRoot || path.dirname(stateRoot) === stateRoot) throw Error("Python 缓存需要 Pro 私有绝对目录");
    this.directory = path.join(stateRoot, "python-runtime-cache");
  }
  private parent(): fs.Stats {
    const stat = fs.lstatSync(this.stateRoot);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(this.stateRoot) !== this.stateRoot
      || process.platform !== "win32" && (stat.mode & 0o077) !== 0) throw Error("Python 缓存父目录身份或私有权限异常，未清理");
    return stat;
  }
  async inspect(signal?: AbortSignal): Promise<AiPythonCacheStatus> {
    const active = () => { if (signal) throwIfAiAborted(signal); };
    active();
    let parent: fs.Stats;
    try { parent = this.parent(); }
    catch (error) {
      if (!missing(error)) throw error;
      return { supported: true, path: this.directory, exists: false, bytes: 0, files: 0, directories: 0, environments: 0, staging: 0, token: null };
    }
    let root: fs.Stats;
    try { root = await fs.promises.lstat(this.directory); }
    catch (error) {
      if (!missing(error)) throw error;
      active(); this.parent();
      return { supported: true, path: this.directory, exists: false, bytes: 0, files: 0, directories: 0, environments: 0, staging: 0, token: null };
    }
    if (!root.isDirectory() || root.isSymbolicLink()) throw Error("Python 缓存根不是普通目录或含链接，未清理");
    const hash = createHash("sha256").update(JSON.stringify([this.directory, stamp(parent)]));
    let bytes = 0, files = 0, directories = 0, environments = 0, staging = 0, entries = 0;
    const visit = async (file: string, relative: string, stat: fs.Stats): Promise<void> => {
      active();
      if (++entries > 30000 || relative.split("/").length > 40) throw Error("Python 缓存条目超出安全检查范围，请人工核对，未清理");
      if (stat.isSymbolicLink() || stat.dev !== parent.dev || fs.realpathSync(file) !== file) throw Error("Python 缓存包含链接、挂载或重定向，未清理");
      hash.update(JSON.stringify([relative, stamp(stat)]));
      if (stat.isDirectory()) {
        if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) throw Error("Python 缓存目录不是私有目录，未清理");
        directories++;
        const names = (await fs.promises.readdir(file)).sort();
        for (const name of names) {
          active();
          if (!entryName(name)) throw Error("Python 缓存包含不安全条目名称，未清理");
          const child = path.join(file, name), next = await fs.promises.lstat(child);
          if (!relative && (!/^\d{8}$/.test(name) || !next.isDirectory())) throw Error("Python 缓存包含未识别版本，未清理");
          if (/^\d{8}$/.test(relative)) {
            if (!next.isDirectory()) throw Error("Python 缓存版本内出现未识别文件，未清理");
            if (/^darwin-(?:arm64|x64)$/.test(name)) environments++;
            else if (/^\.darwin-(?:arm64|x64)-staging-[A-Za-z0-9]{6}$/.test(name)) staging++;
            else throw Error("Python 缓存版本内出现未识别环境，未清理");
          }
          await visit(child, relative ? `${relative}/${name}` : name, next);
        }
        if (JSON.stringify(stamp(await fs.promises.lstat(file))) !== JSON.stringify(stamp(stat))) throw Error("检查期间 Python 缓存发生变化，请刷新后重试");
      } else {
        if (!stat.isFile() || stat.nlink !== 1 || !Number.isSafeInteger(stat.size) || stat.size < 0) throw Error("Python 缓存包含硬链接或特殊文件，未清理");
        bytes += stat.size; files++;
        if (!Number.isSafeInteger(bytes) || bytes > 10 * 1024 ** 3) throw Error("Python 缓存大小超出安全检查范围，未清理");
      }
    };
    await visit(this.directory, "", root); active();
    if (JSON.stringify(stamp(this.parent())) !== JSON.stringify(stamp(parent))) throw Error("检查期间 Python 缓存父目录发生变化，未清理");
    return { supported: true, path: this.directory, exists: true, bytes, files, directories, environments, staging, token: hash.digest("hex") };
  }
  /** Caller must hold BOTH runtime and script lifecycle maintenance locks.
   * Native callback owns the human confirmation; model tools have no entry. */
  async recycle(expectedToken: string, signal: AbortSignal,
    confirm: (snapshot: AiPythonCacheStatus, signal: AbortSignal) => Promise<boolean>, trash: (directory: string) => Promise<void>): Promise<AiPythonCacheStatus> {
    if (!/^[a-f0-9]{64}$/.test(expectedToken)) throw Error("Python 缓存预览无效，请刷新");
    const before = await this.inspect(signal);
    if (!before.exists || before.token !== expectedToken) throw Error("Python 缓存已变化，请刷新并重新确认");
    const approved = await confirm(before, signal); throwIfAiAborted(signal);
    if (!approved) throw Error("已取消，Python 缓存保持不变");
    const rootIdentity = stamp(fs.lstatSync(this.directory)), parentIdentity = stamp(this.parent());
    const after = await this.inspect(signal);
    if (after.token !== before.token) throw Error("确认期间 Python 缓存已变化，未清理；请刷新后重试");
    // No asynchronous step between this last identity check and the one native
    // recycle request. Do not retry an unknown native outcome or fall back to rm.
    const current = fs.lstatSync(this.directory), currentParent = this.parent(); throwIfAiAborted(signal);
    if (!current.isDirectory() || current.isSymbolicLink() || fs.realpathSync(this.directory) !== this.directory
      || JSON.stringify(stamp(current)) !== JSON.stringify(rootIdentity) || JSON.stringify(stamp(currentParent)) !== JSON.stringify(parentIdentity)) throw Error("Python 缓存身份发生变化，未清理");
    try { await trash(this.directory); }
    catch { throw Error("系统回收未确认完成，请刷新核对；没有改用永久删除或自动重试。下次运行仍须校验原环境。"); }
    if (fs.existsSync(this.directory)) throw Error("系统回收没有确认缓存已移走，请刷新核对；未自动重试");
    return { ...after, exists: false, bytes: 0, files: 0, directories: 0, environments: 0, staging: 0, token: null };
  }
}
