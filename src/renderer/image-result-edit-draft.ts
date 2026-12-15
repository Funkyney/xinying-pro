import type { PlatformResult, ResultReuseInput } from "../shared/contracts";
import { validImageBackground } from "../shared/image-background";
import { validImageOutputFormat } from "../shared/image-output-format";

export interface ImageEditDraft {
  version: 1;
  resultId: string;
  sourceJobId: string;
  sourceTaskId: string;
  input: ResultReuseInput & { requestId: string; referenceIds: string[] };
  attempted: boolean;
}
export const imageEditDraftKey = (resultId: string) => `xinying:result-image-edit:v1:${resultId}`;
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadImageEditDraft(storage: DraftStorage, result: PlatformResult, initial: ResultReuseInput): ImageEditDraft {
  const raw = storage.getItem(imageEditDraftKey(result.id));
  if (raw === null) {
    const draft: ImageEditDraft = { version: 1, resultId: result.id, sourceJobId: result.jobId!, sourceTaskId: result.platformTaskId,
      input: { ...initial, ...(result.mediaKind === "image" ? { draftMode: false, smartBalance: false } : {}), requestId: crypto.randomUUID(), referenceIds: (result.parameters!.materialOrder as string[]).map(key => key.slice("reference:".length)) }, attempted: false };
    saveImageEditDraft(storage, draft); return draft;
  }
  let draft: ImageEditDraft;
  try { draft = JSON.parse(raw); } catch { throw Error("图片编辑草稿损坏，原记录已保留，未覆盖或提交"); }
  const input = draft?.input;
  if (draft?.version !== 1 || draft.resultId !== result.id || draft.sourceJobId !== result.jobId || draft.sourceTaskId !== result.platformTaskId
    || typeof draft.attempted !== "boolean" || !input || typeof input.requestId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.requestId)
    || !Array.isArray(input.referenceIds) || input.referenceIds.length > 256 || input.referenceIds.some(id => typeof id !== "string") || new Set(input.referenceIds).size !== input.referenceIds.length
    || ["prompt", "modelName", "aspectRatio", "resolution", "videoFormat"].some(key => typeof input[key as keyof ResultReuseInput] !== "string")
    || (result.mediaKind === "image" ? input.mode !== "image-generation" : !["text-to-video", "reference-to-video", "image-to-video", "first-last-frame"].includes(input.mode))
    || (input.imageBackground !== undefined && !validImageBackground(input.imageBackground))
    || (input.imageOutputFormat !== undefined && !validImageOutputFormat(input.imageOutputFormat)) || !["duration", "count"].every(key => typeof input[key as keyof ResultReuseInput] === "number")
    || ["referenceReview", "targetProjectId", "targetPlatformUrl"].some(key => input[key as keyof ResultReuseInput] !== undefined && typeof input[key as keyof ResultReuseInput] !== "string")
    || ["audioEnabled", "networkEnabled", "autoPortraitAudit", "promptOptimizer", "draftMode", "smartBalance"].some(key => typeof input[key as keyof ResultReuseInput] !== "boolean")) {
    throw Error("图片编辑草稿身份或内容异常，原记录已保留，未创建另一请求");
  }
  // This is a new editable projection, not the source snapshot or a replayed
  // paid request. Do not rewrite an attempted request's identity/fingerprint.
  if (!draft.attempted && result.mediaKind === "image") return { ...draft, input: { ...draft.input, draftMode: false, smartBalance: false } };
  return draft;
}
export function saveImageEditDraft(storage: DraftStorage, draft: ImageEditDraft) {
  storage.setItem(imageEditDraftKey(draft.resultId), JSON.stringify(draft));
}
export function clearImageEditDraft(storage: DraftStorage, draft: ImageEditDraft) {
  const raw = storage.getItem(imageEditDraftKey(draft.resultId));
  if (raw !== null) {
    const current = JSON.parse(raw) as ImageEditDraft;
    if (current.input?.requestId !== draft.input.requestId) throw Error("另一编辑请求已更新缓存，未清理其草稿");
    storage.removeItem(imageEditDraftKey(draft.resultId));
  }
}
