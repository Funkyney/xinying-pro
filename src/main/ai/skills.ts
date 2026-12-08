import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import * as yauzl from "yauzl";
import type { AiSkill, AiSkillBackupEntry, AiSkillBackupInspection, AiSkillBackupPage, AiSkillRuntimeDependency, AiSkillUpdatePreview } from "../../shared/ai-contracts";
import { resolveAiPythonRuntime, type AiPythonRuntime } from "./python-runtime";
import { inspectSkillResources } from "./skill-resources";
import { inspectSkillManifests, isSkillDependencyManifest } from "./skill-manifests";
import type { AiSkillDependencyResolutionTarget } from "./skill-dependency-resolution";

interface SkillMetadata { name: string; description: string; version: string; license: string }
interface InstallRecord { source: string; enabled: boolean; installedAt: string }
interface SkillTree { files: Array<{ relative: string; size: number }>; directories: string[] }
interface SkillStage { directory: string; identity: fs.Stats; name: string }
export interface AiSkillInvocation { name: string; path: string; owner: AiSkill }
export interface AiSkillEvaluationTarget { name: string; root: string; token: string; version: string }
/** Recovery errors preserve all remaining directories for explicit inspection. */
class SkillRecoveryError extends Error {}
const MAX_FILES = 5000;
const MAX_BYTES = 200 * 1024 * 1024;
const slug = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const versionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function validateVersion(versionId: string): string {
  if (!versionPattern.test(versionId)) throw new Error("无效的 Skill 备份编号");
  return versionId;
}

function validateName(name: string): string {
  if (!slug.test(name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name)) throw new Error("Skill 名称必须是安全的英文标识，不能包含路径");
  return name;
}
function optionalStat(file: string): fs.Stats | undefined {
  try { return fs.lstatSync(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
function directoryStat(directory: string): fs.Stats {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Skill 目录必须是实际文件夹，不接受链接或特殊文件");
  return stat;
}
function sameDirectory(directory: string, expected: fs.Stats): boolean {
  const stat = optionalStat(directory);
  return Boolean(stat?.isDirectory() && !stat.isSymbolicLink() && stat.dev === expected.dev && stat.ino === expected.ino);
}
function listTree(root: string, includeInternal = false): SkillTree {
  directoryStat(root);
  const result: SkillTree = { files: [], directories: [] }; let total = 0;
  const visit = (directory: string, depth = 0) => {
    if (depth > 24) throw new Error("Skill 目录层级过深");
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!includeInternal && [".git", ".DS_Store", ".xinying-skill.json"].includes(entry.name)) continue;
      const full = path.join(directory, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error("Skill 不允许包含符号链接或目录联接");
      if (result.files.length + result.directories.length >= MAX_FILES + (includeInternal ? 1 : 0)) throw new Error("Skill 超过 5000 文件／目录条目的导入限制");
      if (stat.isDirectory()) { result.directories.push(path.relative(root, full)); visit(full, depth + 1); }
      else if (stat.isFile()) {
        total += stat.size;
        if (total > MAX_BYTES + (includeInternal ? 64 * 1024 : 0)) throw new Error("Skill 超过 200 MB 的导入限制");
        result.files.push({ relative: path.relative(root, full), size: stat.size });
      } else throw new Error("Skill 包含不支持的特殊文件");
    }
  };
  visit(root); return result;
}
function metadata(root: string): SkillMetadata {
  const file = path.join(root, "SKILL.md");
  const stat = optionalStat(file);
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw new Error("Skill 根目录需要有效的 SKILL.md（普通文件，不超过 1 MB）");
  const text = fs.readFileSync(file, "utf8");
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (!header) throw new Error("SKILL.md 缺少 YAML 元信息");
  const yaml = require("js-yaml") as { load(text: string, options?: unknown): unknown; JSON_SCHEMA: unknown };
  const value = yaml.load(header, { schema: yaml.JSON_SCHEMA }) as any;
  if (!value || typeof value.name !== "string" || typeof value.description !== "string") throw new Error("Skill 需要 name 和 description");
  return { name: validateName(value.name), description: value.description.slice(0, 6000), version: String(value.metadata?.version ?? value.version ?? "未标注"), license: typeof value.license === "string" ? value.license : "未标注（请核对原许可证）" };
}

/** Copies full skill trees without installing scripts, executing hooks, or modifying the source. */
export class AiSkillManager {
  readonly skillRoot: string;
  private readonly versionsRoot: string;
  private update: { stage: SkillStage; preview: AiSkillUpdatePreview; currentHash: string; candidateHash: string } | null = null;
  constructor(private readonly stateRoot: string, private readonly python: () => AiPythonRuntime = resolveAiPythonRuntime) {
    fs.mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
    this.stateRoot = fs.realpathSync(stateRoot);
    this.skillRoot = path.join(this.stateRoot, "engine", "skills");
    this.versionsRoot = path.join(this.stateRoot, "skill-versions");
    fs.mkdirSync(this.skillRoot, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.versionsRoot, { recursive: true, mode: 0o700 });
    this.assertRoots();
  }
  list(): AiSkill[] {
    this.assertRoots();
    return fs.readdirSync(this.skillRoot, { withFileTypes: true }).filter(entry => entry.isDirectory() && slug.test(entry.name)).map(entry => {
      const directory = path.join(this.skillRoot, entry.name);
      try { return this.inspect(directory, entry.name); }
      catch (error) {
        // A broken package must not prevent listing/using unrelated Skills.
        // Do not parse its payload a second time to render a diagnostic entry.
        return { name: entry.name, description: "技能文件不可用，未加载或执行。可重新导入完整技能，或回退到有效备份。", version: "不可用", enabled: false,
          path: path.join(directory, "SKILL.md"), source: this.record(directory).source, license: "未核验", fileCount: 0, totalBytes: 0,
          missingReferences: [], previousVersions: this.previousVersions(entry.name), hasScripts: false,
          loadError: error instanceof Error ? error.message.slice(0, 600) : "技能校验失败" };
      }
    });
  }
  get(name: string): AiSkill {
    this.assertRoots();
    const directory = path.join(this.skillRoot, validateName(name));
    if (!optionalStat(directory)) throw new Error("Skill 尚未安装");
    return this.inspect(directory, name);
  }
  /** Private-engine gates need paths even for malformed metadata. Inventory
   * names only, never parse/execute package content or follow links. This does
   * not mark a broken package usable. Excessive/unreadable trees fail closed. */
  engineSkillPaths(): string[] {
    this.assertRoots(); const paths: string[] = [];
    for (const entry of fs.readdirSync(this.skillRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !slug.test(entry.name)) continue;
      let count = 0;
      const visit = (directory: string, depth: number) => {
        directoryStat(directory);
        if (depth > 24) throw Error("技能路径清单层级超限，未开始AI请求");
        for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
          if ([".git", ".DS_Store", ".xinying-skill.json"].includes(item.name)) continue;
          if (++count > MAX_FILES) throw Error("技能路径清单超限，未开始AI请求");
          const file = path.join(directory, item.name), stat = fs.lstatSync(file);
          if (item.name.toLowerCase() === "skill.md" && !stat.isDirectory()) paths.push(file);
          if (!stat.isSymbolicLink() && stat.isDirectory()) visit(file, depth + 1);
        }
      };
      visit(path.join(this.skillRoot, entry.name), 0);
    }
    return paths.sort();
  }
  /** Resolve explicit names only inside validated Pro-owned packages. A root
   * package wins an exact root name; duplicate nested names are not guessed.
   * Keep the owner separate: a child can refer to its parent's resources. */
  invocationTargets(names: string[]): AiSkillInvocation[] {
    this.assertRoots();
    if (names.length > 8) throw Error("每轮最多明确调用8个技能");
    const results = new Map<string, AiSkillInvocation>();
    for (const name of names) {
      validateName(name);
      if (optionalStat(path.join(this.skillRoot, name))) {
        const owner = this.get(name); results.set(name, { name, path: owner.path, owner });
      }
    }
    const nested = new Set(names.filter(name => !results.has(name)));
    if (nested.size) {
      for (const owner of this.list()) {
        if (owner.loadError) continue;
        const root = path.dirname(owner.path);
        for (const file of listTree(root).files) {
          if (file.relative === "SKILL.md" || path.basename(file.relative) !== "SKILL.md") continue;
          const target = path.join(root, file.relative), name = metadata(path.dirname(target)).name;
          if (!nested.has(name)) continue;
          if (results.has(name)) throw Error(`子技能 ${name} 在多个已安装包中重名，请先调整技能安装，不会自动选择`);
          results.set(name, { name, path: target, owner });
        }
      }
    }
    return names.map(name => {
      const target = results.get(name);
      if (!target) throw Error(`技能 ${name} 未安装或所在完整包不可用，请先导入或修复；未改用默认技能`);
      return target;
    });
  }
  /** Named references are read-only package resources, not new native Skill
   * activation, workspace authority, editable snapshots or script approval. */
  readReference(names: string[], reference: string, sourceVersion?: string) {
    this.assertRoots();
    const parsed = /^\[(ref|skill):([a-zA-Z0-9_./-]+)\]$/.exec(reference);
    if (!parsed || reference.length > 512 || parsed[2].split("/").some(part => !part || part === "." || part === "..")
      || parsed[1] === "skill" && !slug.test(parsed[2])) throw Error("无效技能引用，请使用完整的 [ref:名称] 或 [skill:名称]，不接受外部路径");
    if (names.length > 8) throw Error("每轮最多明确调用8个技能包");
    const candidates = new Map<string, string>();
    for (const name of new Set(names)) {
      const owner = this.get(name);
      if (!owner.enabled) throw Error("当前 Skill 已停用");
      const root = path.dirname(owner.path), tree = listTree(root);
      if (parsed[1] === "ref") {
        const base = `references/${parsed[2]}`;
        const choices = new Set((path.posix.extname(base) ? [base] : [base, `${base}.md`, `${base}.json`, `${base}.txt`]));
        for (const file of tree.files) if (choices.has(file.relative.replace(/\\/g, "/"))) candidates.set(path.join(root, file.relative), name);
      } else {
        if (owner.name === parsed[2]) candidates.set(owner.path, name);
        else for (const file of tree.files) {
          if (path.basename(file.relative) === "SKILL.md" && metadata(path.dirname(path.join(root, file.relative))).name === parsed[2]) candidates.set(path.join(root, file.relative), name);
        }
      }
    }
    if (!candidates.size) throw Error("本轮所选完整技能包中没有此引用；未查询其他技能或工作区，也未联网");
    if (candidates.size !== 1) throw Error("本轮技能引用重名，请核对所需包并使用资源的绝对路径，不会自动选择");
    const [file, ownerName] = [...candidates][0];
    const stamp = (stat: fs.Stats) => JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
    const before = fs.lstatSync(file);
    if (before.isSymbolicLink() || !before.isFile() || before.size > 1024 * 1024 || fs.realpathSync(file) !== file) throw Error("技能引用不是1MB以内的普通文本文件");
    const descriptor = fs.openSync(file, "r"); let bytes: Buffer;
    try {
      const held = fs.fstatSync(descriptor);
      if (!held.isFile() || held.dev !== before.dev || held.ino !== before.ino || held.size !== before.size || held.mtimeMs !== before.mtimeMs) throw Error("技能引用读取期间已变化，请重新读取");
      bytes = Buffer.alloc(before.size); let offset = 0;
      while (offset < bytes.length) { const read = fs.readSync(descriptor, bytes, offset, bytes.length - offset, offset); if (!read) throw Error("技能引用读取不完整"); offset += read; }
      if (stamp(fs.fstatSync(descriptor)) !== stamp(held) || stamp(fs.lstatSync(file)) !== stamp(before) || fs.realpathSync(file) !== file) throw Error("技能引用读取期间已变化，请重新读取");
    } finally { fs.closeSync(descriptor); }
    const version = createHash("sha256").update(`${ownerName}\0${reference}\0${file}\0`).update(bytes).digest("hex");
    if (sourceVersion !== undefined && sourceVersion !== version) throw Error("技能引用版本已变化，请从头重新读取，不拼接旧内容");
    if (bytes.includes(0)) throw Error("技能引用不是UTF-8文本，请使用对应专用工具");
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw Error("技能引用不是有效UTF-8文本"); }
    return { path: file, ownerName, reference, text, source: "selected-skill" as const, sourceVersion: version, readyForEdit: false as const };
  }
  dependencyResolutionTarget(name: string, script: string): AiSkillDependencyResolutionTarget {
    this.assertRoots();
    const root = path.join(this.skillRoot, validateName(name));
    if (!script || script.length > 2048 || /[\\:\u0000-\u001f\u007f]/.test(script) || script.startsWith("/") || script.split("/").some(part => !part || part === "." || part === "..")) throw Error("请选择包内的具体脚本，不接受外部路径");
    const token = this.fingerprint(root), skill = this.get(name);
    if (!skill.scriptFiles?.includes(script)) throw Error("请选择列出的 Node／Python 脚本；其他文件未检查或不支持");
    const runtime = /\.py$/i.test(script) ? "python" : "node";
    const inspection = skill.dependencyInspection!;
    const packages = inspection.packages.filter(item => item.ecosystem === (runtime === "node" ? "npm" : "python"));
    const result: AiSkillDependencyResolutionTarget = { name, root, script, token, runtime, packages,
      packageCount: packages.length, truncated: inspection.truncated || inspection.uncheckedManifests > 0,
      warnings: [...inspection.warnings] };
    this.assertDependencyResolutionTarget(result); return result;
  }
  assertDependencyResolutionTarget(target: AiSkillDependencyResolutionTarget): void {
    this.assertRoots(); const root = path.join(this.skillRoot, validateName(target.name));
    if (target.root !== root || this.fingerprint(root) !== target.token) throw Error("检查期间技能或依赖发生变化，请重新选择脚本检查；未采纳旧结果");
  }
  evaluationTarget(name: string): AiSkillEvaluationTarget {
    this.assertRoots(); const skill = this.get(name), root = path.dirname(skill.path);
    if (!skill.enabled) throw Error("请先启用所选技能，再明确运行评测");
    return { name, root, version: skill.version, token: this.fingerprint(root) };
  }
  assertEvaluationTarget(target: AiSkillEvaluationTarget): void {
    this.assertRoots(); const root = path.join(this.skillRoot, validateName(target.name));
    if (target.root !== root || this.fingerprint(root) !== target.token) throw Error("评测期间完整技能版本已变化，请重新预览；未继续发送或采纳旧结果");
  }
  importDirectory(source: string): AiSkill {
    return this.installDirectory(source);
  }
  /** Once per profile/name. Preserve existing, disabled, edited and broken
   * packages; a deliberate later removal must not trigger reinstallation.
   * The normal transactional importer retains its backup/rollback behavior. */
  initializeBundled(name: string, install: () => void): void {
    this.assertRoots(); validateName(name);
    const receipt = path.join(this.stateRoot, "bundled-skills-v1.json");
    const stat = optionalStat(receipt);
    let initialized: string[] = [];
    if (stat) {
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 64 * 1024) throw Error("内置技能初始化记录无法核验");
      const record = JSON.parse(fs.readFileSync(receipt, "utf8"));
      if (record.schema !== 1 || !Array.isArray(record.initialized) || record.initialized.length > 100
        || record.initialized.some((item: unknown) => typeof item !== "string" || !slug.test(item))) throw Error("内置技能初始化记录无效");
      initialized = record.initialized;
    }
    if (initialized.includes(name)) return;
    if (!optionalStat(path.join(this.skillRoot, name))) install();
    // An interrupted publication leaves a complete installed package. A
    // restart preserves it and retries only this small local receipt.
    const temporary = path.join(this.stateRoot, `bundled-skills-${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ schema: 1, initialized: [...initialized, name] }), { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, receipt);
    } finally { if (optionalStat(temporary)) fs.unlinkSync(temporary); }
  }
  private installDirectory(source: string, provenance?: string): AiSkill {
    const stage = this.stageDirectory(source, provenance);
    try { return this.activate(stage.directory, stage.name); }
    catch (error) { if (!(error instanceof SkillRecoveryError)) this.removeStaging(stage.directory, stage.identity); throw error; }
  }
  private stageDirectory(source: string, provenance?: string): SkillStage {
    this.assertRoots();
    const resolved = fs.realpathSync(source);
    if (fs.lstatSync(source).isSymbolicLink() || !fs.statSync(resolved).isDirectory()) throw new Error("请选择实际的 Skill 文件夹，不接受符号链接");
    if (resolved === this.stateRoot || resolved.startsWith(this.stateRoot + path.sep)) throw new Error("不能从 Pro 内部目录递归导入，请选择原始 Skill");
    const info = metadata(resolved); const tree = listTree(resolved);
    const staging = path.join(this.stateRoot, `skill-import-${randomUUID()}`);
    fs.mkdirSync(staging, { mode: 0o700 }); const stagingIdentity = directoryStat(staging);
    try {
      for (const relative of tree.directories) fs.mkdirSync(path.join(staging, relative), { mode: 0o700 });
      for (const file of tree.files) {
        const output = path.join(staging, file.relative); fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.copyFileSync(path.join(resolved, file.relative), output, fs.constants.COPYFILE_EXCL);
      }
      const current = path.join(this.skillRoot, info.name);
      const record: InstallRecord = { source: provenance ?? resolved, enabled: optionalStat(current) ? this.record(current).enabled : true, installedAt: new Date().toISOString() };
      fs.writeFileSync(path.join(staging, ".xinying-skill.json"), JSON.stringify(record), { mode: 0o600 });
      this.inspect(staging, info.name);
      return { directory: staging, identity: stagingIdentity, name: info.name };
    } catch (error) { if (!(error instanceof SkillRecoveryError)) this.removeStaging(staging, stagingIdentity); throw error; }
  }
  async importZip(file: string): Promise<AiSkill> {
    return this.withZipRoot(file, root => this.installDirectory(root, path.resolve(file)));
  }
  private async withZipRoot<T>(file: string, action: (root: string) => T): Promise<T> {
    const input = fs.lstatSync(file);
    if (!input.isFile() || input.isSymbolicLink() || input.nlink !== 1) throw Error("Skill 压缩包必须是独立普通文件");
    if (fs.statSync(file).size > 50 * 1024 * 1024) throw new Error("Skill 压缩包不能超过 50 MB");
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-skill-unzip-"));
    try {
      await this.extract(file, staging);
      let root = staging;
      if (!fs.existsSync(path.join(root, "SKILL.md"))) {
        const entries = fs.readdirSync(root, { withFileTypes: true }).filter(entry => !["__MACOSX", ".DS_Store"].includes(entry.name));
        if (entries.length !== 1 || !entries[0].isDirectory()) throw new Error("压缩包应包含一个 Skill 根目录");
        root = path.join(root, entries[0].name);
      }
      // Provenance is part of the staged package, never a write after publish.
      return action(root);
    } finally {
      // A fresh, exactly known task-owned temporary directory, never a source folder.
      if (path.dirname(staging) === os.tmpdir() && path.basename(staging).startsWith("xinying-skill-unzip-")) fs.rmSync(staging, { recursive: true, force: true });
    }
  }
  /** Explicitly selected sources only: freeze a complete candidate, never poll the recorded provenance. */
  async prepareUpdate(name: string, source: string, kind: "folder" | "zip"): Promise<AiSkillUpdatePreview> {
    const current = this.get(name);
    this.discardUpdate();
    const before = new Map<string, string>(), currentHash = this.fingerprint(path.dirname(current.path), before);
    const stage = kind === "folder" ? this.stageDirectory(source) : await this.withZipRoot(source, root => this.stageDirectory(root, path.resolve(source)));
    try {
      if (stage.name !== name) throw Error("新版 Skill 名称与当前技能名称不一致，请改用导入或选择正确来源");
      const after = new Map<string, string>(), candidateHash = this.fingerprint(stage.directory, after);
      if (this.fingerprint(path.dirname(current.path)) !== currentHash) throw Error("当前技能在准备预览时已变化，请重新选择来源");
      const candidate = this.inspect(stage.directory, name);
      const changes: AiSkillUpdatePreview["changes"] = { added: 0, modified: 0, removed: 0, unchanged: 0, truncated: false, items: [] };
      for (const file of [...new Set([...before.keys(), ...after.keys()])].sort()) {
        if (before.get(file) === after.get(file)) { changes.unchanged++; continue; }
        const kind = !before.has(file) ? "added" : !after.has(file) ? "removed" : "modified";
        changes[kind]++; if (changes.items.length < 100) changes.items.push({ path: file, kind }); else changes.truncated = true;
      }
      const preview: AiSkillUpdatePreview = { name, token: createHash("sha256").update(randomUUID()).digest("hex"), source: candidate.source,
        currentVersion: current.version, candidate, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), changes };
      this.update = { stage, preview, currentHash, candidateHash };
      return structuredClone(preview);
    } catch (error) { this.removeStaging(stage.directory, stage.identity); throw error; }
  }
  inspectUpdate(token: string): AiSkillUpdatePreview {
    const pending = this.update;
    if (!pending || !/^[a-f0-9]{64}$/.test(token) || token !== pending.preview.token) throw Error("Skill 更新预览已失效，请重新选择来源");
    if (Date.now() >= Date.parse(pending.preview.expiresAt)) throw Error("Skill 更新预览已过期，请重新选择来源");
    const current = path.join(this.skillRoot, pending.preview.name);
    if (!optionalStat(current) || this.fingerprint(current) !== pending.currentHash || this.fingerprint(pending.stage.directory) !== pending.candidateHash) throw Error("当前技能或更新副本已变化，请重新预览；尚未替换文件");
    return structuredClone(pending.preview);
  }
  applyUpdate(token: string): AiSkill {
    const preview = this.inspectUpdate(token), pending = this.update!;
    if (!preview.changes.added && !preview.changes.modified && !preview.changes.removed) throw Error("所选来源与当前技能没有文件变化，无须更新");
    // Consume once before publication. A partial/recovery failure is never automatically replayed.
    this.update = null;
    try { return this.activate(pending.stage.directory, preview.name); }
    catch (error) { if (!(error instanceof SkillRecoveryError)) this.removeStaging(pending.stage.directory, pending.stage.identity); throw error; }
  }
  discardUpdate(token?: string): void {
    if (!this.update) return;
    if (token !== undefined && token !== this.update.preview.token) throw Error("Skill 更新预览已失效，未清理其他候选");
    const stage = this.update.stage;
    this.assertRoots();
    if (path.dirname(stage.directory) !== this.stateRoot || !path.basename(stage.directory).startsWith("skill-import-") || !sameDirectory(stage.directory, stage.identity)) throw Error("Skill 更新副本目录已变化，已保留现场，未清理未知文件");
    this.removeStaging(stage.directory, stage.identity); this.update = null;
  }
  setEnabled(name: string, enabled: boolean): AiSkill[] {
    const directory = path.dirname(this.get(name).path); const record = this.record(directory);
    const file = path.join(directory, ".xinying-skill.json"), previous = optionalStat(file);
    if (previous && (!previous.isFile() || previous.isSymbolicLink() || previous.nlink !== 1)) throw new Error("技能安装记录不是独立普通文件，请重新导入完整技能");
    const temporary = path.join(directory, `.xinying-skill-${randomUUID()}.json`);
    record.enabled = enabled;
    let descriptor: number | undefined = fs.openSync(temporary, "wx", 0o600);
    const written = fs.fstatSync(descriptor);
    try {
      fs.writeFileSync(descriptor, JSON.stringify(record)); fs.closeSync(descriptor); descriptor = undefined;
      const current = optionalStat(file);
      if (Boolean(current) !== Boolean(previous) || current && previous && (current.dev !== previous.dev || current.ino !== previous.ino || current.size !== previous.size || current.mtimeMs !== previous.mtimeMs || current.ctimeMs !== previous.ctimeMs)) throw new Error("技能安装记录已变化，请刷新后重试");
      fs.renameSync(temporary, file);
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      const remaining = optionalStat(temporary);
      if (remaining?.isFile() && remaining.dev === written.dev && remaining.ino === written.ino) fs.unlinkSync(temporary);
    }
    return this.list();
  }
  remove(name: string): AiSkill[] {
    this.assertRoots();
    const directory = path.join(this.skillRoot, validateName(name));
    directoryStat(directory);
    this.snapshot(directory, name); return this.list();
  }
  rollback(name: string, versionId: string): AiSkill[] {
    validateName(name);
    validateVersion(versionId);
    this.assertRoots(); directoryStat(path.join(this.versionsRoot, name));
    const backup = path.join(this.versionsRoot, name, versionId);
    this.activate(backup, name); return this.list();
  }
  listBackups(cursor?: string): AiSkillBackupPage {
    this.assertRoots();
    if (cursor !== undefined) {
      const parts = cursor.split("/");
      if (parts.length !== 2) throw new Error("无效的 Skill 备份游标");
      validateName(parts[0]); if (parts[1]) validateVersion(parts[1]);
    }
    const entries: AiSkillBackupEntry[] = [];
    for (const parent of fs.readdirSync(this.versionsRoot, { withFileTypes: true })) {
      try { validateName(parent.name); } catch { continue; }
      const base = path.join(this.versionsRoot, parent.name), installed = Boolean(optionalStat(path.join(this.skillRoot, parent.name)));
      try {
        directoryStat(base);
        for (const version of fs.readdirSync(base, { withFileTypes: true })) {
          if (!versionPattern.test(version.name)) continue;
          const entry: AiSkillBackupEntry = { name: parent.name, versionId: version.name, installed };
          if (!version.isDirectory() || version.isSymbolicLink()) entry.loadError = "备份不是实际文件夹，不读取链接或特殊文件";
          entries.push(entry);
        }
      } catch {
        entries.push({ name: parent.name, versionId: null, installed, loadError: "备份目录不可用；未读取目录链接或外部内容" });
      }
    }
    const key = (item: AiSkillBackupEntry) => `${item.name}/${item.versionId ?? ""}`;
    const remaining = entries.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0).filter(item => cursor === undefined || key(item) > cursor);
    const items = remaining.slice(0, 20);
    return { items, nextCursor: remaining.length > items.length ? key(items[items.length - 1]) : null };
  }
  inspectBackup(name: string, versionId: string): AiSkillBackupInspection {
    validateName(name); validateVersion(versionId); this.assertRoots();
    const result: AiSkillBackupInspection = { name, versionId, skill: null, current: { installed: false, version: null, enabled: null }, token: null };
    try {
      directoryStat(path.join(this.versionsRoot, name));
      const backup = path.join(this.versionsRoot, name, versionId), backupHash = this.fingerprint(backup);
      const skill = this.inspect(backup, name), current = path.join(this.skillRoot, name);
      let currentHash = "uninstalled";
      if (optionalStat(current)) {
        currentHash = this.fingerprint(current); result.current.installed = true; result.current.enabled = this.record(current).enabled;
        try { result.current.version = metadata(current).version; } catch { /* Damaged current metadata may be repaired from a valid backup. */ }
      }
      result.skill = skill;
      result.token = createHash("sha256").update(JSON.stringify(["skill-backup-v1", name, versionId, backupHash, currentHash])).digest("hex");
    } catch (error) { result.error = error instanceof Error ? error.message.slice(0, 600) : "备份校验失败"; }
    return result;
  }
  restoreBackup(name: string, versionId: string, token: string): AiSkill[] {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("无效的 Skill 备份校验凭据");
    const inspected = this.inspectBackup(name, versionId);
    if (!inspected.token || inspected.token !== token) throw new Error("备份或当前技能已变化／不可用，请重新校验后再恢复；尚未替换文件");
    return this.rollback(name, versionId);
  }
  /** Read-on-demand only. Hash every byte, including install records and hidden files; never execute code. */
  private fingerprint(directory: string, manifest?: Map<string, string>): string {
    const signature = (stat: fs.Stats) => JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.mode, stat.nlink]);
    const initial = directoryStat(directory), tree = listTree(directory, true), hash = createHash("sha256"), buffer = Buffer.alloc(64 * 1024);
    const directories = ["", ...tree.directories].sort().map(relative => ({ relative, stat: directoryStat(path.join(directory, relative)) }));
    for (const item of directories) hash.update(JSON.stringify([item.relative, signature(item.stat)]));
    for (const item of directories) if (item.relative) manifest?.set(item.relative.split(path.sep).join("/") + "/", "directory");
    for (const file of tree.files.sort((a, b) => a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0)) {
      const full = path.join(directory, file.relative), before = fs.lstatSync(full);
      if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error("备份内容必须是独立普通文件，不接受链接或特殊文件");
      const descriptor = fs.openSync(full, "r"), contentHash = createHash("sha256");
      try {
        if (signature(fs.fstatSync(descriptor)) !== signature(before)) throw new Error("技能文件在校验时发生变化");
        hash.update(JSON.stringify([file.relative, signature(before)]));
        let read: number, total = 0;
        while ((read = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) {
          total += read; if (total > before.size) throw new Error("技能文件在校验时发生变化"); hash.update(buffer.subarray(0, read)); contentHash.update(buffer.subarray(0, read));
        }
        if (total !== before.size || signature(fs.fstatSync(descriptor)) !== signature(before) || signature(fs.lstatSync(full)) !== signature(before)) throw new Error("技能文件在校验时发生变化");
      } finally { fs.closeSync(descriptor); }
      if (file.relative !== ".xinying-skill.json") manifest?.set(file.relative.split(path.sep).join("/"), contentHash.digest("hex"));
    }
    if (signature(directoryStat(directory)) !== signature(initial) || directories.some(item => signature(directoryStat(path.join(directory, item.relative))) !== signature(item.stat))) throw new Error("技能目录在校验时发生变化");
    this.assertRoots(); return hash.digest("hex");
  }
  private activate(staging: string, name: string): AiSkill {
    this.assertRoots();
    // Inspect ALL nested metadata and identities before moving the current
    // version. The same gate is used for imports and explicit rollbacks.
    this.inspect(staging, name);
    const candidate = directoryStat(staging);
    const destination = path.join(this.skillRoot, validateName(name));
    const previous = optionalStat(destination);
    let backup: string | null = null;
    if (previous) backup = this.snapshot(destination, name);
    try {
      fs.renameSync(staging, destination);
      const result = this.get(name);
      if (!sameDirectory(destination, candidate)) throw new Error("Skill 发布后目录身份发生变化");
      return result;
    } catch (error) {
      try {
        // Move the candidate back, not delete it. Never overwrite a directory
        // that appeared/replaced either path while the transaction failed.
        if (optionalStat(destination)) {
          if (!sameDirectory(destination, candidate) || optionalStat(staging)) throw new Error("发布目录已改变");
          fs.renameSync(destination, staging);
        }
        if (!sameDirectory(staging, candidate)) throw new Error("待发布目录已改变");
        if (backup) {
          if (!previous || !sameDirectory(backup, previous) || optionalStat(destination)) throw new Error("旧版备份已改变");
          fs.renameSync(backup, destination);
        }
      } catch {
        throw new SkillRecoveryError("Skill 更新未能自动恢复，已保留现有目录、待发布版本和旧版备份；请勿反复重试，请检查 Pro 的 skill-import-* 与 skill-versions 目录。", { cause: error });
      }
      throw error;
    }
  }
  private snapshot(directory: string, name: string): string {
    directoryStat(directory);
    const parent = path.join(this.versionsRoot, validateName(name)); fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    directoryStat(parent);
    const backup = path.join(parent, randomUUID()); fs.renameSync(directory, backup); return backup;
  }
  private record(directory: string): InstallRecord {
    try {
      directoryStat(directory);
      const file = path.join(directory, ".xinying-skill.json"), stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 64 * 1024) throw new Error("无效安装记录");
      const record = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof record?.source !== "string" || typeof record.enabled !== "boolean" || typeof record.installedAt !== "string") throw new Error("无效安装记录");
      return { source: record.source, enabled: record.enabled, installedAt: record.installedAt };
    }
    catch { return { source: "未知来源", enabled: false, installedAt: "" }; }
  }
  private previousVersions(name: string): string[] {
    const parent = path.join(this.versionsRoot, name);
    // A damaged backup location must not break the active Skill catalog.
    try { if (!optionalStat(parent)) return []; directoryStat(parent); return fs.readdirSync(parent, { withFileTypes: true }).filter(entry => entry.isDirectory() && /^[0-9a-f-]{36}$/.test(entry.name)).map(entry => entry.name); }
    catch { return []; }
  }
  private assertRoots(): void {
    for (const directory of [this.stateRoot, path.join(this.stateRoot, "engine"), this.skillRoot, this.versionsRoot]) directoryStat(directory);
  }
  private inspect(directory: string, expectedName: string): AiSkill {
    const tree = listTree(directory), files = tree.files; const info = metadata(directory);
    if (info.name !== expectedName) throw new Error("Skill 根名称与目标名称不一致");
    const skillNames = new Set<string>();
    for (const file of files.filter(file => path.basename(file.relative) === "SKILL.md")) {
      const name = metadata(path.dirname(path.join(directory, file.relative))).name;
      if (skillNames.has(name)) throw new Error(`Skill 包含重名子技能：${name}`);
      skillNames.add(name);
    }
    const { resources: resourceInspection, missingReferences } = inspectSkillResources(tree, skillNames, relative => fs.readFileSync(path.join(directory, relative), "utf8"));
    const runtimeDependencies: AiSkillRuntimeDependency[] = [];
    const pythonFiles = files.filter(file => /\.py$/i.test(file.relative)).length;
    const nodeFiles = files.filter(file => /\.(?:js|mjs|cjs)$/i.test(file.relative)).length;
    if (nodeFiles) runtimeDependencies.push({ runtime: "node", files: nodeFiles,
      state: process.versions.electron ? "bundled" : "development", version: process.versions.node,
      detail: "使用 Pro 进程的 Node.js；不代表第三方 npm 包已安装，执行仍须独立确认。" });
    if (pythonFiles) {
      try {
        const runtime = this.python();
        runtimeDependencies.push({ runtime: "python", files: pythonFiles, state: runtime.source === "bundled" ? "bundled" : runtime.source === "managed-cache" ? "managed" : "development",
          version: runtime.version, detail: runtime.source === "managed-cache"
            ? "Pro 私有缓存曾完整核验；每次脚本原生确认后还会重新检查整个运行环境。此状态不代表 Mac 实机或第三方依赖已验收。"
            : runtime.source === "bundled"
            ? "Pro 自管发行文件完整性已校验；仅提供标准库，不代表每个脚本或第三方依赖已验证。"
            : "仅找到开发环境 PATH 解释器；版本须在执行时核对，不能当作同事电脑的随包依赖。" });
      } catch (error) {
        runtimeDependencies.push({ runtime: "python", files: pythonFiles, state: "missing", version: null,
          detail: error instanceof Error ? error.message : "Python 运行环境不可用；未自动安装或执行技能代码。" });
      }
    }
    const dependencyFiles = files.filter(file => isSkillDependencyManifest(file.relative)).map(file => file.relative);
    const dependencyInspection = inspectSkillManifests(tree, { node: { version: process.versions.node, state: process.versions.electron ? "bundled" : "development" }, ...Object.fromEntries(runtimeDependencies.map(runtime => [runtime.runtime, runtime])) }, relative => fs.readFileSync(path.join(directory, relative), "utf8"));
    const unsupportedScripts = files.filter(file => /\.(?:sh|bash|ps1|bat|cmd|rb|pl|r)$/i.test(file.relative)).map(file => file.relative);
    const scriptFiles = files.map(file => file.relative.split(path.sep).join("/")).filter(file => /\.(?:py|js|mjs|cjs)$/i.test(file) && !file.split("/").some(part => ["node_modules", ".venv", "venv", "site-packages", "__pycache__"].includes(part))).sort();
    return { ...info, ...this.record(directory), path: path.join(directory, "SKILL.md"), fileCount: files.length,
      totalBytes: files.reduce((total, file) => total + file.size, 0), missingReferences,
      previousVersions: this.previousVersions(info.name),
      hasScripts: Boolean(pythonFiles || nodeFiles || unsupportedScripts.length) || files.some(file => /(^|[\\/])scripts[\\/]/.test(file.relative)),
      runtimeDependencies, dependencyFiles, unsupportedScripts, resourceInspection, dependencyInspection,
      scriptFiles: scriptFiles.slice(0, 100), scriptFileCount: scriptFiles.length };
  }
  private removeStaging(directory: string, identity: fs.Stats): void {
    if (path.dirname(directory) === this.stateRoot && path.basename(directory).startsWith("skill-import-") && sameDirectory(directory, identity)) fs.rmSync(directory, { recursive: true, force: true });
  }
  private extract(file: string, destination: string): Promise<void> {
    return new Promise((resolve, reject) => {
      yauzl.open(file, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
        if (error || !zip) { reject(new Error("无法读取 Skill 压缩包")); return; }
        let total = 0; let count = 0; let finished = false;
        const names = new Set<string>();
        const fail = (cause: unknown) => { if (finished) return; finished = true; zip.close(); reject(cause instanceof Error ? cause : new Error("Skill 解压失败")); };
        zip.on("error", fail); zip.on("end", () => { if (!finished) { finished = true; resolve(); } });
        zip.on("entry", (entry: yauzl.Entry) => {
          if (finished) return;
          try {
          const name = entry.fileName.replace(/\\/g, "/");
          total += entry.uncompressedSize; count++;
          if (count > MAX_FILES || total > MAX_BYTES || entry.uncompressedSize > 50 * 1024 * 1024) { fail(new Error("Skill 解压大小超过限制")); return; }
          if (name.startsWith("/") || name.split("/").some(part => part === ".." || part.includes(":") || /[. ]$/.test(part)) || ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) { fail(new Error("Skill 压缩包包含不安全路径或链接")); return; }
          const normalized = name.toLocaleLowerCase();
          if (names.has(normalized)) { fail(new Error("Skill 压缩包包含重复路径")); return; } names.add(normalized);
          const output = path.join(destination, ...name.split("/"));
          if (name.endsWith("/")) { fs.mkdirSync(output, { recursive: true }); zip.readEntry(); return; }
          fs.mkdirSync(path.dirname(output), { recursive: true });
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) { fail(new Error("Skill 文件解压失败")); return; }
            const write = fs.createWriteStream(output, { flags: "wx", mode: 0o600 });
            stream.on("error", fail); write.on("error", fail); write.on("finish", () => { if (!finished) zip.readEntry(); }); stream.pipe(write);
          });
          } catch (cause) { fail(cause); }
        });
        zip.readEntry();
      });
    });
  }
}
