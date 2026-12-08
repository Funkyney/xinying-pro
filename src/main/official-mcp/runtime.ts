import path from "node:path";
import { AppError } from "../../core/errors";
import { OFFICIAL_ORIGIN, type JsonObject } from "./transport";
import { runOfficialRuntimeProcess } from "./runtime-process";
import { OfficialRuntimeInstallation, OFFICIAL_RUNTIME_VERSION, type RuntimeProgress } from "./runtime-installation";

export { OFFICIAL_RUNTIME_VERSION } from "./runtime-installation";

/** Use the pinned official Runtime in Pro's own profile, never external CLI
 * installation/credentials, a system Node/npm prerequisite, or a shell. */
export class OfficialRuntime {
  private readonly installation: OfficialRuntimeInstallation;
  private readonly entry = path.join(__dirname, "runtime-native.js");
  private ready = false;
  private readiness: Promise<boolean> | null = null;
  private installing: Promise<void> | null = null;
  private readonly pending = new Set<Promise<string>>();
  private ownershipUnknown = false;

  constructor(dataDirectory: string) { this.installation = new OfficialRuntimeInstallation(dataDirectory); }

  available(): Promise<boolean> {
    if (this.installing) return this.installing.then(() => this.ready, () => false);
    if (this.ready) return Promise.resolve(true);
    if (!this.readiness) this.readiness = this.checkAvailability().then(ready => this.ready = ready).finally(() => { this.readiness = null; });
    return this.readiness;
  }

  private async checkAvailability(): Promise<boolean> {
    try {
      const binary = this.installation.verify();
      await this.probe(binary);
      return true;
    } catch { return false; }
  }

  private async probe(binary: string): Promise<void> {
    const text = await this.run(this.entry, [binary, "version", "--json"], "", 15_000);
    let result: JsonObject;
    try { result = JSON.parse(text); }
    catch { throw new AppError("OFFICIAL_RUNTIME_INVALID", "官方上传组件版本回执无效，未继续执行"); }
    if (result?.version !== OFFICIAL_RUNTIME_VERSION || result.runtime !== "native-go" || result.auth_mode !== "oauth_or_runtime_lease" || result.build_channel !== "release") {
      throw new AppError("OFFICIAL_RUNTIME_INVALID", "官方上传组件版本或 Runtime Core 身份不符，未继续执行");
    }
    const help = await this.run(this.entry, [binary, "material", "upload", "--help"], "", 15_000);
    if (!help.includes("--runtime-lease-stdin") || !help.includes("--runtime-endpoint")) throw new AppError("OFFICIAL_RUNTIME_INVALID", "官方上传组件未声明所需的临时授权上传能力");
  }

  install(progress?: RuntimeProgress): Promise<void> {
    if (this.ownershipUnknown) return Promise.reject(new AppError("OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN", "此前官方上传进程的关闭状态无法确认，未继续安装"));
    if (!this.installing) {
      this.ready = false;
      this.installing = (async () => {
        // Finish a pre-existing probe before installing; both operations use
        // the same drain barrier, with no invisible background downloader.
        await this.readiness;
        this.ready = false;
        if (this.ownershipUnknown) throw new AppError("OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN", "此前官方上传进程的关闭状态无法确认，未继续安装");
        await this.installation.install(binary => this.probe(binary), progress);
        this.ready = true;
      })().catch(error => {
        this.ready = false;
        if (error instanceof AppError) throw error;
        throw new AppError("OFFICIAL_RUNTIME_INVALID", "官方上传组件安装或验证失败，未执行不明组件或覆盖外部安装");
      }).finally(() => { this.installing = null; });
    }
    return this.installing;
  }

  async upload(filePath: string, lease: JsonObject): Promise<number> {
    if (!path.isAbsolute(filePath)) throw new AppError("OFFICIAL_RUNTIME_FILE_INVALID", "官方上传需要已确认的本机绝对素材路径，未猜测工作目录");
    lease = lease.runtime_endpoint ? lease : lease.data ?? {};
    let endpoint: URL;
    try { endpoint = new URL(String(lease.runtime_endpoint)); }
    catch { throw new AppError("OFFICIAL_RUNTIME_LEASE_INVALID", "官方上传临时授权格式无效"); }
    if (endpoint.origin !== OFFICIAL_ORIGIN || endpoint.username || endpoint.password || endpoint.hash || typeof lease.runtime_lease !== "string" || !lease.runtime_lease || /[\r\n]/.test(lease.runtime_lease)) throw new AppError("OFFICIAL_RUNTIME_LEASE_INVALID", "官方上传临时授权格式无效");
    if (!await this.available()) throw new AppError("OFFICIAL_RUNTIME_REQUIRED", "请先在设置中安装官方上传组件");
    const output = await this.run(this.entry, [this.installation.binary, "material", "upload", filePath, "--runtime-endpoint", endpoint.toString(), "--runtime-lease-stdin", "--json"], `${lease.runtime_lease}\n`, 240_000);
    let value: JsonObject;
    try { value = JSON.parse(output); } catch { throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "官方上传未返回可识别回执，请先核对素材库，不会自动重复上传"); }
    if (!value || typeof value !== "object" || Array.isArray(value) || value.success === false || (value.code !== undefined && value.code !== 0 && value.code !== "0") || ["error", "fail", "failed"].includes(String(value.status).toLowerCase())) throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "官方上传未确认成功，请先核对素材库，不会自动重复上传");
    const materialId = value.material_id ?? value.data?.material_id ?? value.data?.data?.material_id;
    if (!Number.isSafeInteger(materialId) || materialId <= 0) throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "官方上传未确认素材入库，请先核对素材库，不会自动重复上传");
    return materialId;
  }

  private run(script: string, args: string[], stdin: string, timeout: number): Promise<string> {
    if (this.ownershipUnknown) return Promise.reject(new AppError("OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN", "此前官方上传进程的关闭状态无法确认，未启动另一项操作；请先核对后台进程"));
    const pending = runOfficialRuntimeProcess(script, args, stdin, timeout, this.installation.directory);
    this.pending.add(pending);
    void pending.then(() => this.pending.delete(pending), error => {
      this.pending.delete(pending);
      if (error instanceof AppError && error.code === "OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN") this.ownershipUnknown = true;
    });
    return pending;
  }

  async drain(): Promise<void> {
    if (this.installing) await this.installing.catch(() => undefined);
    if (this.readiness) await this.readiness.catch(() => undefined);
    while (this.pending.size) await Promise.allSettled([...this.pending]);
    if (this.ownershipUnknown) throw new AppError("OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN", "官方上传进程的关闭状态仍无法确认，未继续退出或安装交接");
  }
}
