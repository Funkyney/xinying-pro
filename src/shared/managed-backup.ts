export interface ManagedBackupState {
  phase: "idle" | "saving" | "scan" | "copy" | "verify" | "stopping" | "completed" | "failed";
  message: string;
  directory?: string;
  files?: number;
  bytes?: number;
  token?: string;
  paused?: boolean;
}
export const MANAGED_BACKUP_COVERAGE = {
  database: "应用数据库",
  media: "托管素材与结果",
  attachments: "对话附件副本",
  skills: "Skill 与版本副本",
  history: "部分引擎历史",
  workspace: "托管工作区与文件历史",
  recovery: "恢复门禁与选定界面草稿",
} as const;
export interface ManagedBackupInspectionReport {
  directory: string; backupId: string; createdAt: string; checkedAt: string; formatVersion: 1 | 2;
  files: number; directories: number; bytes: number; manifestSha256: string; unrecognizedCount: number;
  coverage: Array<{ kind: keyof typeof MANAGED_BACKUP_COVERAGE; present: boolean; files: number; directories: number; bytes: number }>;
  scope: "managed-state-not-complete-app"; activation: "review-required-no-replay"; permitsActivation: false; encrypted: false;
}
export interface ManagedBackupInspectionState {
  phase: "idle" | "selecting" | "checking" | "stopping" | "passed" | "cancelled" | "failed";
  message: string; directory?: string; entriesChecked?: number; bytes?: number;
  report?: ManagedBackupInspectionReport;
}
export interface ManagedBackupApi {
  state(): Promise<ManagedBackupState>;
  createAndQuit(): Promise<void>;
  cancel(): Promise<void>;
  exit(): Promise<void>;
  dismiss(): Promise<void>;
  onState(listener: (state: ManagedBackupState) => void): () => void;
  inspectionState(): Promise<ManagedBackupInspectionState>;
  inspect(): Promise<void>;
  cancelInspection(): Promise<void>;
  onInspectionState(listener: (state: ManagedBackupInspectionState) => void): () => void;
}
