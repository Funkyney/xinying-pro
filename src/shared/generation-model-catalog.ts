import type { XinyingModelProfile } from "./model-profiles";
import type { ProjectMode } from "./contracts";

export type GenerationModelCatalogState = "discovered" | "compatible" | "needs-adaptation" | "unavailable";
export interface GenerationModelCatalogTarget { projectId: string; sessionId: string }
export interface GenerationModelCatalogEntry {
  name: string;
  outputKind: "image" | "video" | "unknown";
  modes: ProjectMode[];
  status: GenerationModelCatalogState;
  reason?: string;
  profile?: XinyingModelProfile;
  /** Schema/read-only compatibility is never an actual generation trial. */
  verifiedGeneration: false;
}
export interface GenerationModelCatalogSnapshot {
  source: "official-mcp";
  scopeKey: string | null;
  target: GenerationModelCatalogTarget | null;
  autoCheck: boolean;
  checkedAt: string | null;
  checking: boolean;
  stale: boolean;
  error?: string;
  items: GenerationModelCatalogEntry[];
}
export interface GenerationModelCatalogApi {
  status(): Promise<GenerationModelCatalogSnapshot>;
  refresh(input?: { automatic?: boolean }): Promise<GenerationModelCatalogSnapshot>;
  configure(input: { autoCheck: boolean }): Promise<GenerationModelCatalogSnapshot>;
}
