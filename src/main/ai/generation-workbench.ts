import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { XinyingService } from "../../core/service";
import type { AiGenerationPlanBackup, AiWorkbenchBackupPage, AiWorkbenchBackupPreview, AiWorkbenchBackupSummary, AiWorkbenchRestoration } from "../../shared/ai-contracts";
import type { ReferenceAsset } from "../../shared/contracts";
import { projectDraft } from "../../shared/project-draft";
import { projectGenerationTarget, sameGenerationTarget } from "./generation-target";
import { AiStore } from "./store";
import { REFERENCE_FILE_EXTENSIONS, referenceMediaKindForPath } from "../../shared/reference-formats";

const uuid = z.string().uuid();
const backupMediaFilePattern = new RegExp(`^[a-f0-9-]{36}\\.(?:${REFERENCE_FILE_EXTENSIONS.join("|")})$`, "i");
const equalPath = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
type StoredBackup = ReturnType<AiStore["generationWorkbenchBackup"]>;

/** Local human-only undo. No model, cloud, upload, navigation or job methods. */
export class AiGenerationWorkbenchService {
  private readonly root: string;
  private closing = false;
  constructor(private readonly store: AiStore, private readonly core: XinyingService, private readonly version: (projectId: string) => string, private readonly assertIdle: () => void = () => undefined) {
    this.root = path.join(core.paths.dataDir, "ai-workbench-backups");
  }
  private summary(row: StoredBackup): AiWorkbenchBackupSummary {
    return { id: row.id, createdAt: row.createdAt, projectId: row.value.project.id, projectName: row.value.project.name,
      promptPreview: row.value.project.prompt.slice(0, 160), referenceCount: row.value.references.length,
      portraitCount: row.value.project.portraitIds.length, reason: row.value.reason ?? "before-plan" };
  }
  list(conversationId: string, cursor?: string): AiWorkbenchBackupPage {
    if (this.closing) throw new Error("APP 正在退出，未读取工作台备份");
    const page = this.store.generationWorkbenchBackups(conversationId, cursor);
    return { items: page.items.map(row => this.summary(row)), nextCursor: page.nextCursor };
  }
  /** Reject symlink/junction traversal, including a replaced parent directory. */
  private owned(file: string, root: string): string {
    const absolute = path.resolve(file); const base = path.resolve(root);
    const relative = path.relative(base, absolute);
    if (!relative || relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) throw new Error("备份素材路径超出 Pro 私有目录");
    let current = base;
    for (const part of ["", ...relative.split(path.sep)]) {
      if (part) current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink() || !equalPath(fs.realpathSync(current), path.resolve(current))) throw new Error("备份素材路径包含链接，未读取或恢复");
    }
    return absolute;
  }
  private verify(file: string, reference: ReferenceAsset, root: string): void {
    const safe = this.owned(file, root); const before = fs.lstatSync(safe);
    if (!before.isFile() || before.size !== reference.fileSize || !/^[a-f0-9]{64}$/.test(reference.sha256)) throw new Error(`素材副本缺失或已变化：${reference.name}`);
    const fd = fs.openSync(safe, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const hash = createHash("sha256"); const buffer = Buffer.allocUnsafe(1024 * 1024);
    try { let length: number; while ((length = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, length)); }
    finally { fs.closeSync(fd); }
    const after = fs.lstatSync(this.owned(safe, root));
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || hash.digest("hex") !== reference.sha256) throw new Error(`素材副本校验失败：${reference.name}`);
  }
  private mediaPath(row: StoredBackup, reference: ReferenceAsset): { file: string; root: string } {
    if (reference.projectId !== row.value.project.id) throw new Error("备份素材不属于原项目");
    uuid.parse(reference.id); uuid.parse(reference.projectId);
    const copy = row.value.mediaCopies?.find(item => item.referenceId === reference.id);
    if (row.value.mediaCopies) {
      if (!copy || !new RegExp(`^${reference.id}\\.(?:${REFERENCE_FILE_EXTENSIONS.join("|")})$`, "i").test(copy.fileName)) throw new Error("备份素材清单不完整或无效");
      return { file: path.join(this.root, uuid.parse(row.id), copy.fileName), root: this.core.paths.dataDir };
    }
    // Legacy backups only work if their retained original copy still matches.
    return { file: reference.filePath, root: path.join(this.core.paths.assetsDir, reference.projectId) };
  }
  capture(conversationId: string, reason: NonNullable<AiGenerationPlanBackup["reason"]>): string {
    if (this.closing) throw new Error("APP 正在退出，未修改工作台");
    const conversation = this.store.getConversation(conversationId);
    if (!conversation.projectId) throw new Error("此对话没有工作台项目");
    const project = this.core.getProject(conversation.projectId); const references = this.core.listReferences(project.id);
    const id = randomUUID(); const directory = path.join(this.root, id);
    fs.mkdirSync(this.root, { recursive: true }); this.owned(this.root, this.core.paths.dataDir);
    fs.mkdirSync(directory); this.owned(directory, this.core.paths.dataDir);
    const created: string[] = [];
    try {
      const mediaCopies = references.map(reference => {
        uuid.parse(reference.id);
        const extension = path.extname(reference.filePath).toLowerCase();
        if (!referenceMediaKindForPath(reference.filePath)) throw new Error("备份素材格式无效");
        this.verify(reference.filePath, reference, path.join(this.core.paths.assetsDir, project.id));
        const fileName = `${reference.id}${extension}`; const destination = path.join(directory, fileName);
        fs.copyFileSync(reference.filePath, destination, fs.constants.COPYFILE_EXCL); created.push(destination);
        this.verify(destination, reference, this.core.paths.dataDir);
        return { referenceId: reference.id, fileName };
      });
      return this.store.backupGenerationWorkbench(conversationId, { project, references, mediaCopies, reason }, id);
    } catch (error) {
      // Only unlink exact files this invocation exclusively created.
      for (const file of created) fs.unlinkSync(file);
      fs.rmdirSync(directory); throw error;
    }
  }
  /** SQLite and filesystem have different rollback semantics. Retain all
   * committed history, but remove only this failed transaction's private copy.
   */
  withBackup<T>(conversationId: string, reason: NonNullable<AiGenerationPlanBackup["reason"]>, operation: (backupId: string) => T): T {
    let backupId: string | undefined;
    try {
      return this.store.database.transaction(() => { backupId = this.capture(conversationId, reason); return operation(backupId); });
    } catch (error) {
      if (backupId && !this.store.database.db.prepare("SELECT id FROM ai_generation_plan_backups WHERE id = ?").get(backupId)) {
        const directory = path.join(this.root, uuid.parse(backupId));
        try {
          this.owned(directory, this.core.paths.dataDir);
          for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isFile() || !backupMediaFilePattern.test(entry.name)) continue;
            fs.unlinkSync(this.owned(path.join(directory, entry.name), this.core.paths.dataDir));
          }
          if (!fs.readdirSync(directory).length) fs.rmdirSync(directory);
        } catch { /* Preserve unexpected files; never turn cleanup into data loss. */ }
      }
      throw error;
    }
  }
  preview(conversationId: string, backupId: string): AiWorkbenchBackupPreview {
    if (this.closing) throw new Error("APP 正在退出，未恢复工作台");
    const row = this.store.generationWorkbenchBackup(conversationId, uuid.parse(backupId));
    const conversation = this.store.getConversation(conversationId); const project = this.core.getProject(row.value.project.id);
    const plan = this.store.generationPlan(conversationId); const issues: string[] = []; const warnings: string[] = [];
    try {
      this.assertIdle();
      if (!plan) throw new Error("生成方案不存在，无法确认工作台版本");
      if (conversation.projectId !== project.id || !sameGenerationTarget(conversation.generationTarget ?? null, projectGenerationTarget(project)) || !sameGenerationTarget(projectGenerationTarget(row.value.project), projectGenerationTarget(project))) throw new Error("项目或心影会话已变化，请先明确选回备份所属目标；恢复不会切换会话");
      if (this.store.pendingSubmissions(project.id).length || this.store.database.db.prepare("SELECT id FROM jobs WHERE project_id = ? AND status IN ('queued','submitting','needs-login','needs-human') LIMIT 1").get(project.id)) throw new Error("项目有待处理或回执待核对任务，请先处理原任务再恢复草稿");
      if (this.store.database.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_generation_target_requests'").get() && this.store.database.db.prepare("SELECT request_id FROM ai_generation_target_requests WHERE project_id = ? AND status IN ('running','unknown') LIMIT 1").get(project.id)) throw new Error("项目有待核对的新会话，请先确认生成目标");
      for (const reference of row.value.references) {
        const media = this.mediaPath(row, reference); this.verify(media.file, reference, media.root);
        if (reference.sourceSharedMediaId && !this.store.database.rows.sharedMediaAsset(reference.sourceSharedMediaId)) warnings.push(`「${reference.name}」的共享库条目已删除，只恢复本地参考副本，不重新添加共享库。`);
        const existing = this.store.database.rows.reference(reference.id);
        if (existing && existing.project_id !== project.id) throw new Error("素材身份已被其他项目占用");
      }
    } catch (cause) { issues.push(cause instanceof Error ? cause.message : "备份完整性校验失败"); }
    if (row.value.project.portraitIds.length || row.value.project.historySource) warnings.push("只恢复原人像或历史素材引用，不重新授权；远端素材是否仍可用会在下次生成前校验。");
    const token = createHash("sha256").update(JSON.stringify({ row, project: projectDraft(project), version: this.version(project.id), planRevision: plan?.revision, conversationProjectId: conversation.projectId, target: conversation.generationTarget, targetRevision: conversation.targetRevision ?? 0, warnings })).digest("hex");
    return { backup: this.summary(row), project: row.value.project, references: row.value.references.map(({ id, name, mimeType, role, position }) => ({ id, name, mimeType, role, position })), token, issues, warnings };
  }
  restore(conversationId: string, backupId: string, token: string, confirm: true): AiWorkbenchRestoration {
    if (confirm !== true) throw new Error("请先确认恢复工作台");
    const preview = this.preview(conversationId, backupId);
    if (preview.token !== token) throw new Error("工作台、方案或生成目标已变化，请重新预览后恢复，未覆盖新内容");
    if (preview.issues.length) throw new Error(preview.issues.join("；"));
    const row = this.store.generationWorkbenchBackup(conversationId, backupId);
    const plan = this.store.generationPlan(conversationId)!; const created: string[] = [];
    try {
      return this.withBackup(conversationId, "before-restore", currentBackupId => {
        const references = row.value.references.map(reference => {
          const media = this.mediaPath(row, reference); this.verify(media.file, reference, media.root);
          // Never overwrite an existing reference file, even when its old ID is
          // being restored. A fresh private copy also protects immutable backups.
          const directory = path.join(this.core.paths.assetsDir, row.value.project.id);
          fs.mkdirSync(directory, { recursive: true }); this.owned(directory, this.core.paths.dataDir);
          const destination = path.join(directory, `${randomUUID()}${path.extname(media.file)}`);
          fs.copyFileSync(media.file, destination, fs.constants.COPYFILE_EXCL); created.push(destination);
          this.verify(destination, reference, directory);
          return { ...reference, filePath: destination, sourceSharedMediaId: reference.sourceSharedMediaId && this.store.database.rows.sharedMediaAsset(reference.sourceSharedMediaId) ? reference.sourceSharedMediaId : null };
        });
        const restored = this.core.restoreWorkbenchDraft(row.value.project, references);
        const project = this.core.recordStudioHandoff(restored.id, { id: currentBackupId, kind: "restore", backupId: currentBackupId, restoredBackupId: backupId });
        const next = { ...plan, revision: plan.revision + 1, updatedAt: new Date().toISOString(), appliedAt: null, workbenchRestoredAt: new Date().toISOString(), workbenchVersion: this.version(project.id) };
        this.store.saveGenerationPlan(next, plan.revision);
        return { project, plan: next, backupId: currentBackupId, restoredBackupId: backupId, submitted: false as const };
      });
    } catch (error) { for (const file of created) fs.unlinkSync(file); throw error; }
  }
  close(): void { this.closing = true; }
}
