export type OfficialPhase = "generation-preflight" | "generation-materials" | "generation-submit"
  | "portrait-preflight" | "portrait-materials" | "portrait-register";
export interface OfficialPhaseTiming {
  phase: OfficialPhase;
  elapsedMs: number;
  outcome: "completed" | "interrupted";
}

/** Client elapsed time only. No prompts, paths, URLs, credentials or claimed
 * model-render/audit duration. A completed submit phase means receipt parsing,
 * NOT completed rendering or completed automatic portrait review. */
export function officialPhaseTimer(record: (timing: OfficialPhaseTiming) => void, clock = () => performance.now()) {
  let active: { phase: OfficialPhase; at: number } | undefined;
  function finish(outcome: OfficialPhaseTiming["outcome"] = "completed") {
    const prior = active;
    if (!prior) return;
    active = undefined;
    record({ phase: prior.phase, elapsedMs: Math.max(0, Math.round(clock() - prior.at)), outcome });
  }
  return {
    start(phase: OfficialPhase) { finish(); active = { phase, at: clock() }; },
    finish,
  };
}
