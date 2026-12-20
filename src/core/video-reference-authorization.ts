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
import { generationRequestIdentity } from "../shared/generation-receipt-target";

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
  /** A distinct local workspace ID is not proof of a distinct owner: old
   * directory aliases can name the same real team. Only exact official
   * project anchors and same-account owner identities can
   * separate a new application from another owner's uncertain old request.
   * This never grants approval, replays that request or authorizes an upload. */
  private differentVerifiedOwner(project: Project, job: Job): boolean {
    if (project.platformWorkspaceId === job.parameters.platformWorkspaceId) return false;
    const catalog = this.core.getPlatformCatalog();
    const identityText = (value: unknown): value is string => typeof value === "string" && value.length > 0
      && value.length <= 512 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
    const owner = (workspaceId: unknown, projectId: unknown, platformUrl: unknown) => {
      if (!identityText(workspaceId) || !identityText(projectId)) return;
      const target = generationRequestIdentity(platformUrl);
      if (!target) return;
      const workspaces = catalog.workspaces.filter(item => item && typeof item === "object" && !Array.isArray(item) && item.id === workspaceId);
      const projects = catalog.projects.filter(item => item && typeof item === "object" && !Array.isArray(item) && item.id === projectId);
      if (workspaces.length !== 1 || projects.length !== 1) return;
      const workspace = workspaces[0], anchor = projects[0], identity = workspace.officialIdentity;
      const anchorTarget = generationRequestIdentity(anchor.homeUrl);
      // Legacy directory entries may omit one locator. One exact official
      // locator is enough only when the other is absent, never contradictory.
      const exactProject = (anchor.remoteId === target.projectId || anchorTarget?.projectId === target.projectId)
        && (!anchor.remoteId || anchor.remoteId === target.projectId) && (!anchor.homeUrl || anchorTarget?.projectId === target.projectId);
      if (workspace.available !== true || anchor.available !== true || anchor.workspaceId !== workspaceId
        || !exactProject
        || !identity || !identityText(identity.groupId) || typeof identity.accountScope !== "string" || !/^[a-f0-9]{64}$/.test(identity.accountScope)
        || anchor.remoteGroupId !== identity.groupId || anchor.remoteTeamId !== identity.teamId
        || !(workspace.kind === "personal" && identity.teamId === "" || workspace.kind === "team" && identityText(identity.teamId))) return;
      return { kind: workspace.kind, teamId: identity.teamId, accountScope: identity.accountScope };
    };
    const current = owner(project.platformWorkspaceId, project.platformProjectId, project.platformUrl);
    const previous = owner(job.parameters.platformWorkspaceId, job.parameters.platformProjectId, job.parameters.platformUrl);
    if (!current || !previous || current.accountScope !== previous.accountScope) return false;
    return current.kind !== previous.kind || current.kind === "team" && previous.kind === "team" && current.teamId !== previous.teamId;
  }
  private protectedJob(projectId: string, sha256: string, excludeJobId?: string): Job | undefined {
    const project = this.core.getProject(projectId), workspace = project.platformWorkspaceId;
    return this.core.listJobsByKind("portrait-review").find(job => {
      if (job.id === excludeJobId || job.references[0]?.sha256 !== sha256 || !job.references[0].mimeType.startsWith("video/")) return false;
      if (this.differentVerifiedOwner(project, job)) return false;
      const recovery = portraitReviewRecovery(job);
      return recovery === "upload-unconfirmed" || recovery === "registration-unconfirmed"
        || this.hasWriteCheckpoint(job)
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
      if (review.status === "approved") return job.parameters.platformWorkspaceId !== workspace
        ? { status: "needs-human", label: "其他空间授权待核实", message: "此视频存在其他空间的历史授权；尚未核实其与当前空间的归属关系，原任务和回执保留，未重复申请", jobId: job.id }
        : { status: "needs-human", message: "原授权不适用于当前素材或空间，请核对人像库", jobId: job.id };
      return { status: ["queued", "reviewing"].includes(review.status) ? "authorizing"
        : review.status === "needs-human" ? "needs-human" : "failed",
      label: review.label, message: review.message || review.label, jobId: job.id };
    }
    // Only a persisted exact-SHA no-person assessment permits ordinary upload.
    if (source.hit && source.containsPerson === false) return { status: "not-required", message: "已确认无人，无需人像授权", jobId: null };
    const failure = this.core.database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(`video_reference_failure:${this.scope(projectId, modelName)}:${source.sha256}`) as { value_json: string } | undefined;
    if (failure) return { status: "failed", message: JSON.parse(failure.value_json), jobId: null };
    return { status: "idle", message: "视频尚未授权；加入生成参考后自动申请", jobId: null };
  }
  /** Truthiness is not proof of an absent write. A false/null/malformed old
   * checkpoint must not turn an uncertain request into a new upload. */
  private hasWriteCheckpoint(job: Job): boolean {
    return job.platformTaskId !== null || job.platformExecutionId !== null || job.outputPath !== null || job.outputUrl !== null
      || Object.keys(job.parameters).some(key => key.startsWith("official") && job.parameters[key] !== undefined)
      || ["webCompatibilitySession", "webResultMonitor"].some(key => job.parameters[key] !== undefined)
      || job.parameters.executionEngine !== undefined && job.parameters.executionEngine !== "official-mcp";
  }
  /** A frozen manual review can acquire NEW reference-use provenance, never
   * inherit upload authority from a prior process or an old consent alone. */
  private validMetadataSnapshot(job: Job, projectId: string, modelName: string, hasPriorProvenance: boolean): boolean {
    const ref = job.references[0], value = job.parameters.portraitReviewSnapshot;
    if (!job.portraitId || !value || typeof value !== "object" || Array.isArray(value)) return false;
    const snapshot = value as Record<string, unknown>, portrait = this.core.getPortrait(job.portraitId);
    const requiredScope = modelSeedancePortraitScope(modelName);
    return ref.id === job.portraitId && ref.projectId === projectId && ref.role === "character"
      && snapshot.id === job.portraitId && snapshot.consentConfirmed === true && portrait.consentConfirmed === true
      && typeof snapshot.displayName === "string" && snapshot.displayName.trim().length >= 1 && snapshot.displayName.trim().length <= 50
      && ["男", "女", "其他"].includes(snapshot.gender as string)
      && ["儿童（0-12）", "少年（13-18）", "青年（19-35）", "中年（36-55）", "老年（55+）", "其他"].includes(snapshot.ageGroup as string)
      && ["东亚裔", "东南亚裔", "南亚裔", "中亚裔", "中东/北非", "白人/西欧", "白人/东欧", "黑人/非洲", "西语/拉丁裔", "太平洋岛民", "其他"].includes(snapshot.ethnicity as string)
      // A new single-model reference use cannot expand a legacy application
      // into two libraries. Never rewrite its frozen scope to make it fit.
      && (hasPriorProvenance && snapshot.applicationScope === "both" || snapshot.applicationScope === (requiredScope === "seedance_overseas" ? "overseas" : "domestic"))
      && portrait.applicationScope === snapshot.applicationScope && portrait.mimeType.startsWith("video/")
      && ["local", "queued", "needs-human"].includes(portrait.platformStatus) && portrait.platformAssetId === null
      && !this.core.database.db.prepare("SELECT key FROM settings WHERE key=?").get(`portrait_approved_content_v1:${portrait.id}`);
  }
  /** Only a fresh start action can resume these exact known unsent failures.
   * The queued transition deduplicates that action; persisted recovery markers
   * are history, not a permanent ban on a later fresh, live-permitted action. */
  private resumeMetadataPreflight(job: Job, projectId: string, sha256: string, modelName: string, assertSelected: () => void, _explicitMetadataRetry: boolean): boolean {
    let proof = this.intent(job);
    const project = this.core.getProject(projectId), policyKey = modelReferencePolicyKey(modelName);
    if (job.kind !== "portrait-review" || !job.portraitId || job.references.length !== 1 || !job.references[0].mimeType.startsWith("video/")
      || !["needs-human", "failed"].includes(job.status)
      || !["OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED", "OFFICIAL_DIRECTORY_INVALID"].includes(job.errorCode ?? "")
      || portraitReviewRecovery(job) !== "not-sent" || job.projectId !== projectId
      || this.hasWriteCheckpoint(job) || !modelSeedancePortraitScope(modelName)
      || !project.platformWorkspaceId || !project.platformProjectId || !generationRequestIdentity(project.platformUrl)
      || job.parameters.platformWorkspaceId !== project.platformWorkspaceId || job.parameters.platformProjectId !== project.platformProjectId
      || job.parameters.platformUrl !== project.platformUrl || typeof job.parameters.modelName !== "string"
      || modelReferencePolicyKey(job.parameters.modelName) !== policyKey || job.references[0].sha256 !== sha256
      || !this.validMetadataSnapshot(job, projectId, modelName, Boolean(proof)) || this.protectedJob(projectId, sha256, job.id)
      || this.core.listJobsByKind("portrait-review").some(other => other.id !== job.id && other.portraitId === job.portraitId
        && (!["failed", "cancelled"].includes(other.status) || portraitReviewRecovery(other) !== "not-sent" || this.hasWriteCheckpoint(other)
          || other.errorCode === "OFFICIAL_PORTRAIT_REVIEW_REJECTED"))) return false;
    if (proof && (!proof.modelName || !modelSeedancePortraitScope(proof.modelName)
      || proof.policyKey !== policyKey || modelReferencePolicyKey(proof.modelName) !== proof.policyKey
      || proof.scope !== this.scope(projectId, modelName) || proof.sha256 !== sha256)) return false;
    const key = `video_reference_metadata_recovery:v1:${job.id}`;
    assertSelected();
    if (!fs.existsSync(job.references[0].filePath) || this.core.mediaAnalysisCache([job.references[0].filePath])[0].sha256 !== sha256) {
      throw new AppError("VIDEO_AUTHORIZATION_SOURCE_CHANGED", "原视频授权快照已变化，未恢复上传或注册");
    }
    assertSelected();
    if (!proof) {
      proof = { id: randomUUID(), scope: this.scope(projectId, modelName), sha256, modelName, policyKey };
      this.core.database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?")
        .run(JSON.stringify({ ...job.parameters, videoReferenceAuthorization: proof }), job.id);
      this.core.addJobEvent(job.id, "info", "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED", "本次新的参考使用为原未发送任务建立了新的实时上传授权来源；未继承旧权限、修改原审核快照或新增任务");
    }
    this.core.database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
      .run(key, JSON.stringify({ errorCode: job.errorCode }), new Date().toISOString());
    this.core.resumeJob(job.id);
    this.core.updateJob(job.id, { progressLabel: "正在重新核验原项目资料；尚未上传或注册", lastRecoveryCode: null, completedAt: null });
    this.core.updatePortraitReviewState(job.portraitId, "queued", "已在本次参考使用下恢复原项目资料预检，尚未上传或注册");
    this.core.addJobEvent(job.id, "info", "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED", "本次参考使用恢复了原任务的项目资料预检；复用原素材快照，未新增授权任务或重放已有回执");
    const proofId = proof.id;
    this.core.database.afterCommit(() => this.owners.set(proofId, [...(this.owners.get(proofId) ?? []), assertSelected]));
    return true;
  }
  /** Caller supplies a live source/grant/selection guard. Failed moderation,
   * cancelled or unknown writes are never implicitly retried. */
  start(projectId: string, filePath: string, assertSelected: () => void, modelName = this.core.getProject(projectId).modelName, explicitMetadataRetry = false): VideoReferenceAuthorization {
    if (!this.enabled) return this.state(projectId, filePath, modelName);
    assertSelected();
    return this.core.database.transaction(() => {
      this.core.database.db.prepare("UPDATE settings SET updated_at=updated_at WHERE 0").run();
      const source = this.core.mediaAnalysisCache([filePath])[0];
      const current = this.state(projectId, filePath, modelName);
      if (current.status === "authorized" || current.status === "not-required") return current;
      const existing = this.jobs(projectId, source.sha256, modelName)[0];
      if (existing || current.status !== "idle") {
        if (existing && this.resumeMetadataPreflight(existing, projectId, source.sha256, modelName, assertSelected, explicitMetadataRetry)) {
          return this.state(projectId, filePath, modelName);
        }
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
    // Owner separation can change while a queued application awaits its turn.
    // Recheck at every write boundary, independently of the OR-ed live owners;
    // adding another entrance cannot revive stale separation evidence.
    if (this.protectedJob(job.projectId, proof.sha256, job.id)) throw new AppError("VIDEO_AUTHORIZATION_SELECTION_CHANGED", "当前空间归属或旧任务回执需重新核实；已停止后续上传或注册，原记录保留");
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
