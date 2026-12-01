import { z } from "zod";

// The model may identify a saved revision, never supply approval, a target,
// credentials, a different conversation or replacement generation parameters.
export const aiGenerationRequestSchema = z.object({
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
}).strict();
