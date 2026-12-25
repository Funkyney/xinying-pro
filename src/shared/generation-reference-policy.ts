import { modelProfile } from "./model-profiles";

/** Reviewed against the official full model declarations and CREATE contract
 * on 2026-12-18. These models accept ordinary references under their OWN
 * server-side moderation. Seedance's optional portrait-library registration
 * is not their authorization protocol. This is neither a no-person claim nor
 * a bypass of platform policy. Unknown models retain the conservative route;
 * every actual submit must still validate the fresh exact-model declaration.
 * OmniHuman is deliberately excluded: it has a dedicated asset workflow. */
const nativeReferenceVariants = new Set([
  "pixverseV7:reference2video", "pixverseV7:img2video",
  "MiniMax-H3:reference2video", "MiniMax-H3:img2video",
  "wan3.0-video:reference2video", "wan3.0-video:img2video",
  "happywan-prime:reference2video", "happywan-prime:img2video",
  "veo-3.1-generate-001:reference2video", "veo-3.1-generate-001:img2video",
  "kling-v4:reference2video", "kling-v4:img2video", "kling-v4:video-edit",
  "kling-v2-1:video-to-audio", "vlc_enhance_video_hd:img2video",
  "viduq4-preview:reference2video", "viduq4-preview:img2video",
  "viduq3:reference2video", "viduq3-pro:img2video",
  // Exact 2026-12-24 model_catalog_list + model_list declarations. These
  // providers consume ordinary references under their own server moderation,
  // never Seedance's private portrait registration or a no-person assertion.
  "magi-2:reference2video", "magi-2:img2video", "kling-v4-5-preview:img2video",
]);

export function officialNativeReferenceVariant(variant: unknown): boolean {
  return typeof variant === "string" && nativeReferenceVariants.has(variant);
}

/** Local routing hint only. Catalog profiles are scoped to the active target;
 * this helper cannot authorize an upload or a generation. */
export function modelUsesNativeReferenceModeration(modelName: string | undefined): boolean {
  return officialNativeReferenceVariant(modelProfile(modelName)?.officialModelVariant);
}

/** The two official portrait libraries are Seedance-only and not aliases for
 * another provider's moderation. Match complete variants, never a prefix. */
export function officialSeedancePortraitScope(variant: unknown): "seedance" | "seedance_overseas" | undefined {
  const scopes: Record<string, "seedance" | "seedance_overseas"> = {
    "doubao-seedance-2-6-261215:reference2video": "seedance",
    "doubao-seedance-2-6-261215:img2video": "seedance",
    "doubao-seedance-2-6-flash-261215:reference2video": "seedance",
    "doubao-seedance-2-6-flash-261215:img2video": "seedance",
    "dreamina-seedance-2-6-261215:reference2video": "seedance_overseas",
    "dreamina-seedance-2-6-261215:img2video": "seedance_overseas",
    "doubao-seedance-2-5-260628:reference2video": "seedance",
    "doubao-seedance-2-5-260628:img2video": "seedance",
    "doubao-seedance-2-5-flash-261115:reference2video": "seedance",
    "doubao-seedance-2-5-flash-261115:img2video": "seedance",
    "doubao-seedance-2-0-260128:reference2video": "seedance",
    "doubao-seedance-2-0-260128:img2video": "seedance",
    "dreamina-seedance-2-5-260628:reference2video": "seedance_overseas",
    "dreamina-seedance-2-5-260628:img2video": "seedance_overseas",
    "dreamina-seedance-2-0-260128:reference2video": "seedance_overseas",
    "dreamina-seedance-2-0-260128:img2video": "seedance_overseas",
  };
  return typeof variant === "string" && Object.hasOwn(scopes, variant) ? scopes[variant] : undefined;
}

export function modelSeedancePortraitScope(modelName: string | undefined): "seedance" | "seedance_overseas" | undefined {
  const profile = modelProfile(modelName);
  if (profile?.officialModelVariant !== undefined) return officialSeedancePortraitScope(profile.officialModelVariant);
  // These three bundled presets predate the scoped catalog. They identify
  // exact reviewed editions, not a name-pattern permission for new models.
  if (modelName === "Seedance 2.5 全能参考" || modelName === "Seedance 2.0 全能参考") return "seedance";
  if (modelName === "Seedance 2.5 全能参考(海外版)") return "seedance_overseas";
}

/** A live selection fence, not a durable approval. A catalog-policy change
 * revokes a queued owner's permission without rewriting its write receipts. */
export function modelReferencePolicyKey(modelName: string | undefined): string {
  return JSON.stringify([modelName ?? null, modelProfile(modelName)?.officialModelVariant ?? null,
    modelUsesNativeReferenceModeration(modelName) ? "native" : modelSeedancePortraitScope(modelName) ?? "unverified"]);
}
