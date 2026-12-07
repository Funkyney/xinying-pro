import type { ManualGenerationRequest } from "../shared/contracts";
import { MANUAL_REQUEST_UUID, validGenerationCount, validManualRequest } from "../shared/manual-generation";

export interface ManualSubmissionIntent { version: 1; projectId: string; count: number; request: ManualGenerationRequest }
const key = (projectId: string) => `xinying:manual-submission:v1:${projectId}`;
const failure = () => new Error("本机提交恢复记录无法安全读写，已停止新增任务；请保留窗口并查看任务队列");
export function readManualIntent(projectId: string): ManualSubmissionIntent | null {
  try {
    const text = localStorage.getItem(key(projectId));
    if (text === null) return null;
    const value = JSON.parse(text) as ManualSubmissionIntent;
    if (!value || value.version !== 1 || value.projectId !== projectId || !MANUAL_REQUEST_UUID.test(value.projectId)
      || !validGenerationCount(value.count) || !validManualRequest(value.request)) throw failure();
    return value;
  } catch { throw failure(); }
}
export function persistManualIntent(intent: ManualSubmissionIntent): void {
  const existing = readManualIntent(intent.projectId);
  if (existing && JSON.stringify(existing) !== JSON.stringify(intent)) throw failure();
  try {
    localStorage.setItem(key(intent.projectId), JSON.stringify(intent));
    if (JSON.stringify(readManualIntent(intent.projectId)) !== JSON.stringify(intent)) throw failure();
  } catch { throw failure(); }
}
export function forgetManualIntent(intent: ManualSubmissionIntent): void {
  const existing = readManualIntent(intent.projectId);
  if (!existing || JSON.stringify(existing) !== JSON.stringify(intent)) throw failure();
  try {
    localStorage.removeItem(key(intent.projectId));
    if (readManualIntent(intent.projectId) !== null) throw failure();
  } catch { throw failure(); }
}
