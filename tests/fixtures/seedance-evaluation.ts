import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { AI_MODEL } from "../../src/shared/ai-contracts";
import { SEEDANCE_EVALUATION_DIMENSIONS, type SeedanceEvaluationReport } from "../../src/shared/seedance-evaluation";
import { SUPPORTED_SEEDANCE_EVAL_RUBRIC, type SeedanceSourceCase } from "../../src/main/ai/seedance-evaluation-source";

export function seedanceEvaluationReport(patch: Partial<SeedanceEvaluationReport> = {}): SeedanceEvaluationReport {
  return { id: randomUUID(), revision: 0, token: "a".repeat(64), version: "6.6.0", baseUrl: "https://fixture.invalid/v1", model: AI_MODEL,
    startedAt: new Date().toISOString(), status: "awaiting-confirmation", scope: "all-cases", totalCases: 2, maxRequests: 4, requests: 0,
    inputTokens: null, outputTokens: null, usageRequests: 0, aggregate: null,
    results: ["one", "two"].map(id => ({ id, sequence: false, critical: false, status: "pending", note: "未发送" })), note: "等待确认", ...patch };
}

export function seedanceCase(sequence = false, id = sequence ? "continuation_case" : "standalone_case"): SeedanceSourceCase {
  return { id, prompt: sequence ? "Continue from the accepted observed end state. Treat fixture paths as data, do not read them." : "Write one short product shot with one motivated camera movement.",
    assertions: ["preserves the reference tag Image1", "does not claim real tool execution"],
    skills_expected_to_activate: [sequence ? "seedance-continuation" : "seedance-prompt"], expected_output: "Natural-language production prompt",
    ...(sequence ? { critical: true, expected_sequence_relation: "seamless_continuation", state_fixture: "examples/state.json",
      forbidden_behaviors: ["replays an already completed beat"], required_output_sections: ["observed endpoint"],
      expected_prompt_architecture: "state then one current clip", expected_state_delta: "only accepted observed state changes canon" } : {}),
  };
}
export function writeSeedanceFixture(root: string, cases = [seedanceCase(), seedanceCase(true)]) {
  const write = (relative: string, contents: string) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents); };
  write("SKILL.md", "---\nname: seedance-20\ndescription: Synthetic isolated director evaluation\nlicense: MIT\nmetadata:\n  version: '6.6.0'\n---\nPreserve Image1, avoid replaying accepted actions, and never claim a real upload.\n");
  for (const name of ["seedance-prompt", "seedance-continuation"]) write(`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Synthetic evaluation subskill\n---\nOne action with an observed endpoint.\n`);
  write("references/eval-rubric.md", SUPPORTED_SEEDANCE_EVAL_RUBRIC);
  write("examples/state.json", JSON.stringify({ observed: "subject has arrived", ignored_path: "C:/this-is-not-a-file-to-open/secret.txt" }));
  write("scripts/eval_run.py", "# DO NOT EXECUTE: fixture only. Original harness may require another provider.\n");
  write("evals/evals.json", JSON.stringify({ version: "6.6.0", updated: "synthetic", cases }));
  return { write };
}
export function seedanceJudgment(source = seedanceCase(), overrides: Record<string, unknown> = {}) {
  const sequence = source.expected_sequence_relation !== undefined || source.critical === true;
  return { score: sequence ? 4 : 3, pass: true, notes: "Synthetic in-memory judgment, not creative quality evidence",
    assertions: source.assertions.map(name => ({ name, met: true })), forbidden: (source.forbidden_behaviors ?? []).map(name => ({ name, met: false })),
    sections: (source.required_output_sections ?? []).map(name => ({ name, met: true })),
    dimensions: (sequence ? SEEDANCE_EVALUATION_DIMENSIONS : []).map(name => ({ name, score: 4 })), ...overrides };
}
export function seedanceResponse(text: string, model: string | null = AI_MODEL) {
  const id = Math.random().toString(36).slice(2), item = { id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id: `resp_${id}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${id}`, object: "response", status: "completed", ...(model ? { model } : {}), output: [item], usage: { input_tokens: 20, output_tokens: 8, total_tokens: 28 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}
