import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { DirectorManifest } from "../shared/contracts";
import { AppError } from "./errors";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue } from "../shared/promptless-image-processing";
import { referenceMediaKindForPath } from "../shared/reference-formats";

const referenceRoleSchema = z.enum([
  "first-frame",
  "last-frame",
  "character",
  "scene",
  "product",
  "style",
  "motion",
  "other",
]);

const projectModeSchema = z.enum([
  "text-to-video",
  "image-to-video",
  "reference-to-video",
  "first-last-frame",
  "image-generation",
]);

const fileMaterialSchema = z.object({
  kind: z.literal("file"),
  path: z.string().trim().min(1),
  role: referenceRoleSchema.optional(),
  containsPerson: z.boolean().optional(),
  authorizeAsPortrait: z.boolean().optional().default(false),
  characterType: z.enum(["original-animation", "real-person", "unknown"]).optional(),
  personCheck: z.object({
    verdict: z.enum(["person", "no-person", "uncertain"]),
    confidence: z.number().min(0).max(1).optional(),
    summary: z.string().trim().min(1).max(2_000),
    inspectedFrames: z.number().int().min(0).max(100_000).optional(),
    inspectionComplete: z.boolean().optional(),
  }).strict().optional(),
}).strict();

const platformPortraitMaterialSchema = z.object({
  kind: z.literal("platform-portrait"),
  portraitId: z.string().trim().min(1),
}).strict();

// Unrefined shape for explicitly derived input schemas. Actual manifest
// parsing always uses the refined directorManifestSchema below.
export const directorManifestShapeSchema = z.object({
  version: z.literal(1),
  projectId: z.string().trim().min(1),
  prompt: z.string(),
  count: z.number().int().min(1).max(20).optional().default(1),
  replaceMaterials: z.boolean().optional().default(true),
  execution: z.object({ conversationScope: z.literal("pro-local"), webCompatibility: z.literal("new-owned-session") }).strict().optional(),
  settings: z.object({
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    modelName: z.string().trim().min(1).optional(),
    mode: projectModeSchema.optional(),
    aspectRatio: z.string().trim().min(1).optional(),
    duration: z.number().int().optional(),
    resolution: z.string().trim().min(1).optional(),
    audioEnabled: z.boolean().optional(),
    videoFormat: z.enum(["mp4", "mov"]).optional(),
    networkEnabled: z.boolean().optional(),
    imageBackground: z.enum(["default", "auto", "opaque", "transparent"]).optional(),
    imageOutputFormat: z.enum(["default", "png", "gif"]).optional(),
    autoPortraitAudit: z.boolean().optional(),
    promptOptimizer: z.boolean().optional(),
    draftMode: z.boolean().optional(),
    smartBalance: z.boolean().optional(),
    inspiration: z.record(z.string().trim().min(1).max(100), z.string().trim().min(1).max(200)).optional(),
  }).strict().optional(),
  materials: z.array(z.discriminatedUnion("kind", [fileMaterialSchema, platformPortraitMaterialSchema])).max(50),
}).strict();

export const directorManifestSchema = directorManifestShapeSchema.superRefine((value, context) => {
  const processingIssue = imageProcessingPromptIssue(value.settings, value.prompt);
  if (processingIssue) context.addIssue({ code: "custom", path: ["prompt"], message: processingIssue });
  if (!value.prompt.trim() && !allowsPromptlessImageProcessing(value.settings,
    value.materials.map(material => material.kind === "file" ? referenceMediaKindForPath(material.path) : null))) {
    context.addIssue({ code: "custom", path: ["prompt"], message: "提示词不能为空；仅已适配图片高清可凭 1–14 张图片直接处理" });
  }
});

export function parseDirectorManifest(value: unknown, baseDir = process.cwd()): DirectorManifest {
  const parsed = directorManifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError("INVALID_DIRECTOR_MANIFEST", "导演任务清单格式无效", parsed.error.issues);
  }
  return {
    ...parsed.data,
    materials: parsed.data.materials.map((material) => material.kind === "file"
      ? { ...material, path: path.resolve(baseDir, material.path) }
      : material),
  };
}

export function loadDirectorManifest(filePath: string): DirectorManifest {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new AppError("DIRECTOR_MANIFEST_NOT_FOUND", `找不到导演任务清单：${resolved}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(resolved, "utf8"));
  } catch (error) {
    throw new AppError("INVALID_DIRECTOR_MANIFEST_JSON", "导演任务清单不是有效 JSON", error);
  }
  return parseDirectorManifest(raw, path.dirname(resolved));
}
