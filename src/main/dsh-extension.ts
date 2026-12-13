import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DshExtensionStatus } from "../shared/contracts";
import { installDshMobileExtension } from "./dsh-mobile-extension";
import { DSH_MCP_SERVER_NAME, planDshMcpPatch } from "./dsh-mcp-patch";
import { skillLauncherName, stageSkillBundle, type ExtensionRuntime } from "./extension-skill-bundle";

export const DSH_SKILL_NAME = "xinying-pro-dsh";
const MARKER_NAME = ".xinying-pro-managed.json";

interface DshExtensionRuntime extends ExtensionRuntime {
  dshHome?: string;
  externalChangesDisabled?: boolean;
}

interface Marker {
  managedBy: "xinying-pro";
  skillName: typeof DSH_SKILL_NAME;
  version: string;
  appExecutable: string;
  cliEntry: string;
  mcpEntry: string;
}

async function statIfPresent(file: string) {
  try { return await fs.lstat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export class DshExtensionManager {
  readonly dshHome: string;
  readonly skillPath: string;
  readonly configPath: string;
  readonly launcherPath: string;
  private installing = false;

  constructor(private readonly runtime: DshExtensionRuntime) {
    this.dshHome = path.resolve(runtime.dshHome?.trim() || process.env.DSH_HOME?.trim() || path.join(os.homedir(), ".dsh"));
    this.skillPath = path.join(this.dshHome, "skills", DSH_SKILL_NAME);
    this.configPath = path.join(this.dshHome, "cordis.patch.yml");
    this.launcherPath = path.join(this.skillPath, "scripts", skillLauncherName(runtime.platform ?? process.platform));
  }

  private async readConfig() {
    const stat = await statIfPresent(this.configPath);
    if (!stat) return { text: "", mode: null, conflict: null };
    if (!stat.isFile()) return { text: "", mode: null, conflict: "DeepSeek Harness 配置不是普通文件，心影Pro未改动它。" };
    return { text: await fs.readFile(this.configPath, "utf8"), mode: stat.mode & 0o777, conflict: null };
  }

  private async readMarker(): Promise<Marker | null> {
    const markerPath = path.join(this.skillPath, MARKER_NAME);
    if (!(await statIfPresent(markerPath))?.isFile()) return null;
    try {
      const marker = JSON.parse(await fs.readFile(markerPath, "utf8")) as Partial<Marker> | null;
      if (marker?.managedBy !== "xinying-pro" || marker.skillName !== DSH_SKILL_NAME
        || typeof marker.version !== "string" || typeof marker.appExecutable !== "string"
        || typeof marker.cliEntry !== "string" || typeof marker.mcpEntry !== "string") return null;
      return marker as Marker;
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  private async inspect() {
    const [source, target, config] = await Promise.all([
      statIfPresent(path.join(this.runtime.bundledSkillPath, "SKILL.md")), statIfPresent(this.skillPath), this.readConfig(),
    ]);
    const marker = target?.isDirectory() ? await this.readMarker() : null;
    const patch = planDshMcpPatch(config.text, this.runtime, marker);
    const complete = marker && Boolean((await statIfPresent(path.join(this.skillPath, "SKILL.md")))?.isFile()
      && (await statIfPresent(this.launcherPath))?.isFile());
    const current = complete && marker.version === this.runtime.appVersion && marker.cliEntry === this.runtime.cliEntry && patch.configured;
    const conflict = config.conflict ?? patch.conflict ?? (target && !marker
      ? "存在同名的非心影Pro托管 Skill，现有内容已保留。" : null);
    const state: DshExtensionStatus["state"] = !source?.isFile() ? "source-missing" : conflict ? "conflict"
      : current ? "installed" : marker ? "update-available" : "not-installed";
    const message = state === "installed" ? "Skill 和 MCP 配置已写入。重启 DeepSeek Harness 后加载 MCP。"
      : state === "update-available" ? `DeepSeek Harness 扩展可更新至 ${this.runtime.appVersion}`
        : state === "source-missing" ? "安装包缺少 Skill 资源"
          : conflict ?? "尚未安装到本机 DeepSeek Harness";
    const status: DshExtensionStatus = {
      state, message, available: Boolean(source?.isFile() && !conflict),
      currentVersion: this.runtime.appVersion, installedVersion: marker?.version ?? null,
      dshHome: this.dshHome, skillPath: this.skillPath, configPath: this.configPath,
      launcherPath: marker ? this.launcherPath : null, mcpConfigured: !conflict && patch.configured,
      mcpServerName: DSH_MCP_SERVER_NAME,
    };
    return { status, marker, config, patch };
  }

  async status(): Promise<DshExtensionStatus> {
    if (this.runtime.externalChangesDisabled) return {
      state: "disabled", message: "隔离预览不会读取或修改本机 DeepSeek Harness 配置", available: false,
      currentVersion: this.runtime.appVersion, installedVersion: null, dshHome: "", skillPath: "", configPath: "",
      launcherPath: null, mcpConfigured: false, mcpServerName: DSH_MCP_SERVER_NAME,
    };
    return (await this.inspect()).status;
  }

  async install(): Promise<DshExtensionStatus> {
    if (this.runtime.externalChangesDisabled) throw new Error("隔离预览禁止安装外部扩展");
    if (this.installing) throw new Error("DeepSeek Harness 扩展正在安装");
    this.installing = true;
    try { return await this.installManaged(); }
    finally { this.installing = false; }
  }

  async installMobile(): Promise<void> {
    if (this.runtime.externalChangesDisabled) throw new Error("隔离预览禁止安装外部扩展");
    if (this.installing) throw new Error("DeepSeek Harness 扩展正在安装");
    this.installing = true;
    try { await installDshMobileExtension(this.dshHome, this.runtime); }
    finally { this.installing = false; }
  }

  private async installManaged(): Promise<DshExtensionStatus> {
    const before = await this.inspect();
    if (!before.status.available) throw new Error(before.status.message);
    await fs.mkdir(path.dirname(this.skillPath), { recursive: true });
    const temp = await fs.mkdtemp(path.join(this.dshHome, ".xinying-pro-dsh-"));
    const staging = path.join(temp, "skill");
    const previous = path.join(temp, "previous");
    const stagedConfig = path.join(temp, "cordis.patch.yml");
    let movedPrevious = false;
    let movedSkill = false;
    let keepBackup = false;
    try {
      await stageSkillBundle(staging, this.runtime);
      const skillFile = path.join(staging, "SKILL.md");
      const source = await fs.readFile(skillFile, "utf8");
      const skill = source.replace(/^(---\r?\nname: )xinying-pro-generate(?=\r?\n)/, (_match, frontmatter: string) => frontmatter + DSH_SKILL_NAME);
      if (source === skill) throw new Error("内置 Skill 缺少有效名称");
      await fs.writeFile(skillFile, skill, "utf8");
      await fs.rm(path.join(staging, "agents"), { recursive: true, force: true });
      const marker: Marker = {
        managedBy: "xinying-pro", skillName: DSH_SKILL_NAME, version: this.runtime.appVersion,
        appExecutable: this.runtime.appExecutable, cliEntry: this.runtime.cliEntry, mcpEntry: this.runtime.mcpEntry,
      };
      await fs.writeFile(path.join(staging, MARKER_NAME), JSON.stringify(marker) + "\n", "utf8");
      const changeConfig = before.patch.next !== before.config.text;
      if (changeConfig) await fs.writeFile(stagedConfig, before.patch.next, { mode: before.config.mode ?? 0o600, flag: "wx" });

      const existing = await statIfPresent(this.skillPath);
      if (existing) {
        const marker = existing.isDirectory() ? await this.readMarker() : null;
        if (!before.marker || !marker || JSON.stringify(marker) !== JSON.stringify(before.marker)) throw new Error("Skill 在安装期间发生变化，请刷新后重试");
        await fs.rename(this.skillPath, previous);
        movedPrevious = true;
      } else if (before.marker) {
        throw new Error("Skill 在安装期间被移走，请刷新后重试");
      }
      await fs.rename(staging, this.skillPath);
      movedSkill = true;
      const currentConfig = await this.readConfig();
      if (currentConfig.conflict || currentConfig.mode !== before.config.mode || currentConfig.text !== before.config.text) {
        throw new Error("DeepSeek Harness 配置在安装期间发生变化，请刷新后重试");
      }
      if (changeConfig) {
        if (before.config.mode === null) await fs.link(stagedConfig, this.configPath);
        else await fs.rename(stagedConfig, this.configPath);
      }
    } catch (error) {
      try {
        if (movedSkill) await fs.rename(this.skillPath, staging);
        if (movedPrevious) await fs.rename(previous, this.skillPath);
      } catch {
        keepBackup = true;
        throw new Error(`扩展安装失败，无法恢复 Skill。安装前的文件保留于 ${temp}`, { cause: error });
      }
      throw error;
    } finally {
      if (!keepBackup) await fs.rm(temp, { recursive: true, force: true }).catch(() => undefined);
    }
    return this.status();
  }
}

