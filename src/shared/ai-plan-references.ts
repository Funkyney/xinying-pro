import type { AiGenerationPlan, AiGenerationPlanInput } from "./ai-contracts";
import type { DirectorMaterialInput, ReferenceMediaKind } from "./contracts";
import { assignMediaLabels, canonicalizePromptMaterialReferences } from "./media";
import { referenceMediaKindForPath } from "./reference-formats";

export interface AiPlanReferenceChange {
  from: string; to: string; material: string; occurrences: number;
}
export type AiPlanReferenceSync = { status: "ready"; prompt: string; changes: AiPlanReferenceChange[] }
  | { status: "blocked" | "unchanged"; reason: string };

// Exact saved paths/IDs only. Case folding, basename matching or path
// normalization here could falsely equate two different source materials.
const identity = (material: DirectorMaterialInput) => material.kind === "file" ? `file:${material.path}` : `portrait:${material.portraitId}`;
export function planReferenceBaseline(plan: AiGenerationPlan): AiGenerationPlan {
  const review = plan.referenceReview;
  return review ? { ...plan, manifest: { ...plan.manifest, prompt: review.prompt, materials: review.materials }, materialLabels: review.materialLabels } : plan;
}

export function pendingPlanReferenceReview(plan: AiGenerationPlan | null, input: AiGenerationPlanInput): AiGenerationPlan["referenceReview"] {
  if (!plan) return undefined;
  const baseline = planReferenceBaseline(plan);
  if (!planMaterialOrderChanged(baseline, input) || !/[@＠]/.test(baseline.manifest.prompt) || !/[@＠]/.test(input.prompt)) return undefined;
  // An exact, mechanically verified remap is self-evident. A save, an AI
  // claim of approval, or a changed filename alone is not human review.
  const sync = previewPlanReferenceSync(baseline, { ...input, prompt: baseline.manifest.prompt });
  if (sync.status === "ready" && input.prompt === sync.prompt) return undefined;
  // Removing an unused tail, or dropping its references while rewriting the
  // prose, need not change any surviving label's source. Validate the CURRENT
  // references against BOTH snapshots; "unchanged" proves each still names
  // the same exact identity. This exception only retains existing sources:
  // added/replaced materials are not made safe merely by omitting their tags.
  // Renumbering, duplicates, unknown kinds and ambiguous syntax stay blocked.
  // This is an identity proof, never an acknowledgement manufactured by AI.
  const previousSources = new Set(baseline.manifest.materials.map(identity));
  if (input.materials.every(material => previousSources.has(identity(material)))) {
    const preserved = previewPlanReferenceSync({ ...baseline, manifest: { ...baseline.manifest, prompt: input.prompt } }, input);
    if (preserved.status === "unchanged") return undefined;
  }
  return { prompt: baseline.manifest.prompt, materials: baseline.manifest.materials, materialLabels: baseline.materialLabels };
}
export const planMaterialOrderChanged = (plan: AiGenerationPlan, input: AiGenerationPlanInput): boolean =>
  JSON.stringify(plan.manifest.materials.map(identity)) !== JSON.stringify(input.materials.map(identity));

export function planMaterialKind(material: DirectorMaterialInput, plan: AiGenerationPlan): ReferenceMediaKind | "unknown" {
  if (material.kind === "file") return referenceMediaKindForPath(material.path) ?? "unknown";
  const index = plan.manifest.materials.findIndex(item => item.kind === "platform-portrait" && item.portraitId === material.portraitId);
  const label = plan.materialLabels[index] ?? "";
  return label.startsWith("@视频") ? "video" : label.startsWith("@音频") ? "audio" : label.startsWith("@图") ? "image" : "unknown";
}

/** A local preview, not a rewrite instruction or a backend mutation. Only a
 * prompt still matching the saved source can establish its old associations.
 * Applying once makes it ineligible until explicitly saved as a new baseline.
 * Replacement is single-pass, so swaps/cycles cannot cascade into one label. */
export function previewPlanReferenceSync(plan: AiGenerationPlan, input: AiGenerationPlanInput): AiPlanReferenceSync {
  const blocked = (reason: string): AiPlanReferenceSync => ({ status: "blocked", reason });
  if (input.prompt !== plan.manifest.prompt) return blocked("提示词与已保存版本不同，无法判断编号是否已同步。请核对并保存当前方案后，再调整顺序。");
  // Known exact aliases identify the same slot. This projection is ONLY for
  // validation; the explicit preview below preserves the creator's spelling.
  const aliases: Record<string, string> = { 图片: "图", image: "图", video: "视频", audio: "音频" };
  const aliasProjection = input.prompt.replace(/@(图片|Image|Video|Audio)([1-9]\d*)/gi,
    (_tag, kind: string, index: string) => `@${aliases[kind.toLowerCase()]}${index}`);
  if (canonicalizePromptMaterialReferences(input.prompt) !== aliasProjection) return blocked("提示词包含非标准素材编号。请先核对并保存为 @图1、@视频1、@音频1 形式，再调整顺序；不会自动规范化原文。");
  if (/@(图|视频|音频)\d+\s*(?:[-~～—–]|至|到)\s*(?:@?(?:图|视频|音频))?\d+/.test(aliasProjection)) return blocked("提示词包含引用范围，移动后不能只替换范围端点。请先展开为逐项标准引用并保存，再调整顺序。");
  const before = plan.manifest.materials, after = input.materials;
  if (before.length > 50 || after.length > 50) return blocked("素材数量超过方案上限，请先核对素材。");
  const oldKeys = before.map(identity), newKeys = after.map(identity);
  if (new Set(oldKeys).size !== oldKeys.length || new Set(newKeys).size !== newKeys.length) return blocked("同一文件或人像重复出现，无法唯一对应引用。请手动核对，不会按文件名猜测。");
  const oldKinds = before.map(item => planMaterialKind(item, plan)), newKinds = after.map(item => planMaterialKind(item, plan));
  if ([...oldKinds, ...newKinds].includes("unknown")) return blocked("有素材的媒体类型或格式尚未确认，请先保存并核对素材类型。");
  const oldLabels = assignMediaLabels(oldKinds), newLabels = assignMediaLabels(newKinds);
  if (JSON.stringify(oldLabels) !== JSON.stringify(plan.materialLabels)) return blocked("已保存的素材编号与媒体类型不一致，请重新核对方案；不会猜测旧编号。");
  const counts = new Map<string, number>();
  // Do not rewrite paths, filenames, escaped tags or identifiers such as
  // C:\\assets\\@图1.png, Image1 or take_@图1. Chinese prose after a tag is valid.
  const references = /(?<![A-Za-z0-9_@＠\\/])@(图片|图|视频|音频|Image|Video|Audio)\d+(?![0-9０-９A-Za-z_\\/]|\.[A-Za-z0-9])/gi;
  for (const match of input.prompt.matchAll(references)) counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  const replacements = new Map<string, string>(), changes: AiPlanReferenceChange[] = [];
  for (const [label, occurrences] of counts) {
    const previous = oldLabels.indexOf(canonicalizePromptMaterialReferences(label));
    if (previous < 0) return blocked(`提示词中的 ${label} 不在已保存素材中，请先手动核对。`);
    const next = newKeys.indexOf(oldKeys[previous]);
    if (next < 0) return blocked(`${label} 对应的素材已移除或替换，无法推断新引用，请先手动核对。`);
    const to = label.replace(/\d+$/, newLabels[next].match(/\d+$/)![0]);
    if (to === label) continue;
    const material = before[previous];
    replacements.set(label, to);
    changes.push({ from: label, to, material: material.kind === "file" ? material.path : `已授权人像 · ${material.portraitId}`, occurrences });
  }
  if (!changes.length) return { status: "unchanged", reason: "没有需要同步的标准引用编号。提示词保持原样；请继续核对素材内容。" };
  return { status: "ready", prompt: input.prompt.replace(references, label => replacements.get(label) ?? label), changes };
}
