import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { XinyingService } from "./service";
import type { Job, Project, ReferenceAsset } from "../shared/contracts";
import type { VideoReferenceAuthorization } from "../shared/video-reference-authorization";
import { portraitReviewStatus } from "../shared/portrait-review-status";
import { AppError, asAppError } from "./errors";
import { portraitMaterialKey, referenceMaterialKey } from "../shared/material-order";
import { historyMaterialOrder } from "../shared/history-material-order";
import { portraitReviewRecovery } from "../shared/portrait-review-recovery";
import { modelReferencePolicyKey, modelSeedancePortraitScope, modelUsesNativeReferenceModeration } from "../shared/generation-reference-policy";

/** One product-wide queue. Only fresh reference-use actions can create work;
 * reads, mounting a panel, and application startup never grant upload authority. */
export class VideoReferenceAuthorizations {
  private enabled = false;
  private readonly owners = new Map<string, Array<() => void>>();
  private readonly referenceRevocations = new Map<string, Set<() => void>>();
  constructor(private readonly core: XinyingService) {}
  enable(): void { this.enabled = true; }
  get isEnabled(): boolean { return this.enabled; }
  private intent(job: Job): { id: string; scope: string; sha256: string; modelName?: string; policyKey?: string } | null {
    const value = job.parameters.videoReferenceAuthorization;
    if (value === undefined) return null;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new AppError("VIDEO_AUTHORIZATION_INVALID", "视频授权记录无法核对，未继续上传或注册");
    const v = value as Record<string, unknown>;
    if (typeof v.id !== "string" || typeof v.scope !== "string" || typeof v.sha256 !== "string") throw new AppError("VIDEO_AUTHORIZATION_INVALID", "视频授权记录无法核对，未继续上传或注册");
    return { id: v.id, scope: v.scope, sha256: v.sha256,
      ...(typeof v.modelName === "string" ? { modelName: v.modelName } : {}),
      ...(typeof v.policyKey === "string" ? { policyKey: v.policyKey } : {}) };
  }
  private scope(projectId: string, modelName = this.core.getProject(projectId).modelName): string {
    const p = this.core.getProject(projectId);
    return createHash("sha256").update(JSON.stringify([p.id, p.platformWorkspaceId, p.platformProjectId, p.platformUrl,
      modelReferencePolicyKey(modelName)])).digest("hex");
  }
  private jobs(projectId: string, sha256: string, modelName?: string): Job[] {
    const scope = this.scope(projectId, modelName);
    const project = this.core.getProject(projectId);
    return this.core.listJobsByKind("portrait-review").filter(job => job.projectId === projectId
      && job.references[0]?.sha256 === sha256 && job.references[0]?.mimeType.startsWith("video/")
      && (!job.parameters.videoReferenceAuthorization || this.intent(job)?.scope === scope)
      && job.parameters.platformWorkspaceId === project.platformWorkspaceId
      && job.parameters.platformProjectId === project.platformProjectId
      && job.parameters.platformUrl === project.platformUrl)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }
  private protectedJob(projectId: string, sha256: string): Job | undefined {
    const workspace = this.core.getProject(projectId).platformWorkspaceId;
    return this.core.listJobsByKind("portrait-review").find(job => {
      if (job.references[0]?.sha256 !== sha256 || !job.references[0].mimeType.startsWith("video/")) return false;
      const recovery = portraitReviewRecovery(job);
      return recovery === "upload-unconfirmed" || recovery === "registration-unconfirmed"
        || job.parameters.platformWorkspaceId === workspace && !["completed", "failed", "cancelled"].includes(job.status);
    });
  }
  existingJob(projectId: string, filePath: string): Job | undefined {
    const source = this.core.mediaAnalysisCache([filePath])[0];
    return this.jobs(projectId, source.sha256)[0] ?? this.protectedJob(projectId, source.sha256);
  }
  state(projectId: string, filePath: string, modelName = this.core.getProject(projectId).modelName): VideoReferenceAuthorization {
    const source = this.core.mediaAnalysisCache([filePath])[0];
    if (source.mediaKind !== "video") return { status: "not-required", message: "不是视频参考", jobId: null };
    if (modelUsesNativeReferenceModeration(modelName)) return { status: "not-required", message: "按所选模型官方规则提交参考视频，由平台审核；无需注册 Seedance 人像库", jobId: null };
    if (!modelSeedancePortraitScope(modelName)) return { status: "needs-human", message: "当前模型的视频人像审核方式尚未确认，未自动注册其他模型的人像库", jobId: null };
    const workspace = this.core.getProject(projectId).platformWorkspaceId;
    const approved = this.core.approvedPortraitForFile(filePath, workspace, modelSeedancePortraitScope(modelName));
    if (approved) return { status: "authorized", message: "视频已授权，可直接复用", jobId: null, portraitId: approved.id };
    if (this.core.approvedPortraitForFile(filePath, workspace)) return { status: "needs-human",
      message: "原视频授权未确认适用于当前模型人像库，请在对应的国内／海外库完成授权；原审核回执保留", jobId: null };
    const job = this.jobs(projectId, source.sha256, modelName)[0] ?? this.protectedJob(projectId, source.sha256);
    if (job?.portraitId) {
      const review = portraitReviewStatus(this.core.getPortrait(job.portraitId), [job]);
      if (review.status === "approved") return { status: "needs-human", message: "原授权不适用于当前素材或空间，请核对人像库", jobId: job.id };
      return { status: ["queued", "reviewing"].includes(review.status) ? "authorizing"
        : review.status === "needs-human" ? "needs-human" : "failed",
      message: review.message || review.label, jobId: job.id };
    }
    // Only a persisted exact-SHA no-person assessment permits ordinary upload.
    if (source.hit && source.containsPerson === false) return { status: "not-required", message: "已确认无人，无需人像授权", jobId: null };
    const failure = this.core.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(`video_reference_failure:${this.scope(projectId, modelName)}:${source.sha256}`) as { value_json: string } | undefined;
    if (failure) return { status: "failed", message: JSON.parse(failure.value_json), jobId: null };
    return { status: "idle", message: "视频尚未授权；加入生成参考后自动申请", jobId: null };
  }
  /** Caller supplies a live source/grant/selection guard. No implicit retry of
   * failed, unknown, cancelled, or historical requests, even on another entrance. */
  start(projectId: string, filePath: string, assertSelected: () => void, modelName = this.core.getProject(projectId).modelName): VideoReferenceAuthorization {
    if (!this.enabled) return this.state(projectId, filePath, modelName);
    assertSelected();
    return this.core.database.transaction(() => {
      this.core.database.db.prepare("UPDATE settings SET updated_at=updated_at WHERE 0").run();
      const source = this.core.mediaAnalysisCache([filePath])[0];
      const current = this.state(projectId, filePath, modelName);
      const existing = this.jobs(projectId, source.sha256, modelName)[0];
      if (existing || current.status !== "idle") {
        const id = existing && this.intent(existing)?.id;
        // An explicit new selection may share a LIVE owner, never revive one
        // whose process ended or whose write receipt is uncertain.
        if (id && this.owners.has(id) && existing?.status === "queued") this.owners.get(id)!.push(assertSelected);
        return current;
      }
      const project = this.core.getProject(projectId);
      if (!project.platformWorkspaceId || !project.platformProjectId || !project.platformUrl) return { status: "idle", message: "选择 MCP 项目与对话后，重新加入视频即可自动授权", jobId: null };
      const before = new Set(this.core.listPortraits().map(p => p.id));
      const portrait = this.core.addPortraits([filePath], true).find(p => !before.has(p.id));
      if (!portrait) throw new AppError("VIDEO_AUTHORIZATION_IMPORT_FAILED", "视频授权副本准备失败；原文件保留");
      const name = path.parse(filePath).name.trim().replace(/\s+/g, " ") || "视频角色";
      const applicationScope = modelSeedancePortraitScope(modelName);
      if (!applicationScope) throw new AppError("VIDEO_AUTHORIZATION_MODEL_UNVERIFIED", "当前模型的视频授权范围尚未确认，未注册人像");
      this.core.updatePortraitMetadata(portrait.id, { displayName: `${name.slice(0, 42)}-${portrait.id.slice(0, 6)}`,
        applicationScope: applicationScope === "seedance_overseas" ? "overseas" : "domestic" });
      const id = randomUUID(), scope = this.scope(projectId, modelName), policyKey = modelReferencePolicyKey(modelName);
      const job = this.core.submitPortraitReview(portrait.id, projectId);
      this.core.database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?")
        .run(JSON.stringify({ ...job.parameters, videoReferenceAuthorization: { id, scope, sha256: source.sha256, modelName, policyKey } }), job.id);
      this.core.addJobEvent(job.id, "info", "VIDEO_REFERENCE_AUTHORIZATION_STARTED", "视频已加入生成参考，提前在后台申请授权；未提交生成");
      this.core.database.afterCommit(() => this.owners.set(id, [assertSelected]));
      return { status: "authorizing", message: "正在准备上传并申请视频授权", jobId: job.id };
    });
  }
  /** Reference import/replace paths share this hook. Internal director imports
   * can opt out: their explicitly approved executor already owns authorization. */
  added(projectId: string, references: ReferenceAsset[]): void {
    if (!this.enabled) return;
    const scope = this.scope(projectId);
    this.core.database.afterCommit(() => {
      for (const ref of references.filter(r => r.mimeType.startsWith("video/"))) {
        let removed = false;
        const revoke = () => { removed = true; };
        const revocations = this.referenceRevocations.get(ref.id) ?? new Set<() => void>();
        revocations.add(revoke); this.referenceRevocations.set(ref.id, revocations);
        try {
          this.start(projectId, ref.filePath, () => {
            const row = this.core.database.rows.reference(ref.id);
            if (removed || this.scope(projectId) !== scope || !row || this.core.database.mapReference(row).sha256 !== ref.sha256
              || this.core.mediaAnalysisCache([row.file_path])[0].sha256 !== ref.sha256) {
              throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频已移除、替换或生成项目已切换；未继续上传或注册");
            }
          });
        } catch (error) {
          // Keep the successful local import. A preparation failure belongs to
          // this exact source and is displayed, not swallowed or auto-retried.
          const failure = asAppError(error);
          this.core.database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
            .run(`video_reference_failure:${scope}:${ref.sha256}`, JSON.stringify(failure.message), new Date().toISOString());
        }
      }
    });
  }
  referenceState(ref: ReferenceAsset): VideoReferenceAuthorization {
    try { return this.state(ref.projectId, ref.filePath); }
    catch (error) { return { status: "failed", message: asAppError(error).message, jobId: null }; }
  }
  selectionChanged(previous: Project, next: Project): void {
    if (modelReferencePolicyKey(previous.modelName) !== modelReferencePolicyKey(next.modelName)) {
      // Revocation is sticky for live workbench owners: switching away and
      // back cannot resurrect an earlier selection's upload authority.
      const ids = this.core.database.rows.references(next.id).map(row => row.id);
      this.core.database.afterCommit(() => {
        for (const id of ids) {
          for (const revoke of this.referenceRevocations.get(id) ?? []) revoke();
          this.referenceRevocations.delete(id);
        }
      });
    }
    if (!previous.historySource) return;
    const before = historyMaterialOrder(previous.historySource), after = new Set(next.historySource ? historyMaterialOrder(next.historySource) : next.materialOrder);
    this.core.database.afterCommit(() => {
      for (const key of before) if (key.startsWith("reference:") && !after.has(key)) {
        const id = key.slice("reference:".length);
        for (const revoke of this.referenceRevocations.get(id) ?? []) revoke();
        this.referenceRevocations.delete(id);
      }
    });
  }
  failed(projectId: string, filePath: string, error: unknown, modelName = this.core.getProject(projectId).modelName): VideoReferenceAuthorization {
    const failure = asAppError(error), message = failure.message;
    if (failure.code === "VIDEO_AUTHORIZATION_SELECTION_CHANGED") return { status: "idle", message, jobId: null };
    try {
      const source = this.core.mediaAnalysisCache([filePath])[0];
      this.core.database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
        .run(`video_reference_failure:${this.scope(projectId, modelName)}:${source.sha256}`, JSON.stringify(message), new Date().toISOString());
    } catch { /* Missing/unreadable sources still return an explicit failure. */ }
    return { status: "failed", message, jobId: null };
  }
  /** Submission-only projection: preserve the editable cards and positions,
   * but send the exact approved asset instead of uploading a raw video again. */
  resolve(project: Project, references: ReferenceAsset[]): { project: Project; references: ReferenceAsset[]; warnings: string[] } {
    if (!this.enabled || modelUsesNativeReferenceModeration(project.modelName)) return { project, references, warnings: [] };
    const replacements = new Map<string, string>(), warnings: string[] = [];
    const selected = project.historySource ? new Set(historyMaterialOrder(project.historySource)) : null;
    for (const ref of references) {
      if (!ref.mimeType.startsWith("video/") || selected && !selected.has(referenceMaterialKey(ref.id))) continue;
      const state = ref.videoAuthorization ?? this.referenceState(ref);
      if (state.status === "authorized" && state.portraitId) replacements.set(referenceMaterialKey(ref.id), portraitMaterialKey(state.portraitId));
      else if (state.status !== "not-required") warnings.push(`${ref.name}：${state.status === "authorizing" ? "视频正在授权，完成后可生成" : state.message}`);
    }
    if (!replacements.size) return { project, references, warnings };
    const map = (key: string) => replacements.get(key) ?? key;
    return { project: { ...project, materialOrder: project.materialOrder.map(map),
      portraitIds: [...new Set([...project.portraitIds, ...[...replacements.values()].map(key => key.slice("portrait:".length))])],
      ...(project.historySource ? { historySource: { ...project.historySource, materialOrder: historyMaterialOrder(project.historySource).map(map) } } : {}),
    }, references: references.filter(ref => !replacements.has(referenceMaterialKey(ref.id))), warnings };
  }
  /** Called before every upload/registration boundary, including the worker. */
  assertAllowed(job: Job): boolean {
    const proof = this.intent(job);
    if (!proof) return false;
    if (job.kind !== "portrait-review" || !job.projectId || job.references.length !== 1
      || !proof.modelName || !proof.policyKey || !modelSeedancePortraitScope(proof.modelName)
      || modelReferencePolicyKey(proof.modelName) !== proof.policyKey
      || this.scope(job.projectId, proof.modelName) !== proof.scope || job.references[0].sha256 !== proof.sha256) throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频授权目标、模型审核方式或素材已变化，未继续上传或注册；旧回执保留");
    const owners = this.owners.get(proof.id);
    let valid = false;
    for (const check of owners ?? []) { try { check(); valid = true; break; } catch { /* A second live entrance may still own these exact bytes. */ } }
    if (!valid) throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "视频已移除、权限或项目已变化，或 APP 已重启；提前授权已暂停，原回执保留");
    if (!fs.existsSync(job.references[0].filePath) || this.core.mediaAnalysisCache([job.references[0].filePath])[0].sha256 !== proof.sha256) {
      throw new AppError("VIDEO_AUTHORIZATION_SOURCE_CHANGED", "视频授权快照已变化，未继续上传或注册");
    }
    return true;
  }
}
