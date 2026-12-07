import type { HumanCheckpoint, PlatformPortrait } from "../shared/contracts";

/** Execution results have no dependency on a browser adapter. */
export type ExecutionOutcome =
  | { status: "running"; platformTaskId?: string; platformExecutionId?: string; generationUrl?: string; progress?: number; progressLabel?: string; message: string }
  | { status: "completed"; platformTaskId?: string; platformExecutionId?: string; outputUrl?: string; outputPath?: string; platformPortrait?: PlatformPortrait; progress?: number; progressLabel?: string; message: string }
  | { status: "failed"; platformTaskId?: string; platformExecutionId?: string; code: string; progress?: number; progressLabel?: string; message: string }
  | { status: "needs-human"; platformTaskId?: string; checkpoint: HumanCheckpoint }
  | { status: "needs-login"; message: string };
