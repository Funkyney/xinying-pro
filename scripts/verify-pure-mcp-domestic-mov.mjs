import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planOfficialJob } from "../dist-electron/main/official-mcp/plan.js";
import { officialCreatePlanningContract } from "../dist-electron/main/official-mcp/documented-history.js";
import { preflightOfficialRequest } from "../dist-electron/main/official-mcp/request-contract.js";
import { requiredVerifiedOptionReadback, verifiedOptionReadbackFailure } from "../dist-electron/main/official-mcp/verified-generation-options.js";

// Offline replay of one separately authorized real MCP request/detail. Never
// reads an installed profile, polls, uploads, changes context or creates a task.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../test-results/mcp-domestic-mov-20261203");
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
const intent = read("intent.json"), models = read("catalog.json"), document = read("create-contract.json"), detail = read("detail-checkpoint.json");
const contract = officialCreatePlanningContract(document); assert.ok(contract);
const body = intent.body, model = models.find(m => m.model_variant === body.model_variant); assert.ok(model);
assert.equal(detail.data.length, 1); assert.equal(detail.data[0].task_id, 2274931);
const context = { context_ref: intent.context_ref, project_id: body.project_id, avp_session_id: body.avp_session_id };
const job = { id: "offline-domestic-mov", kind: "generation", promptSnapshot: body.prompt, references: [],
  parameters: { mode: "reference-to-video", modelName: model.model_name, aspectRatio: body.aspect, duration: body.duration,
    resolution: body.resolution, videoFormat: body.output_format, audioEnabled: body.generateAudio, networkEnabled: body.tools.length > 0,
    smartBalance: body.enhance_video_hd, autoPortraitAudit: body.auto_portrait_audit, draftMode: body.is_draft, promptOptimizer: false,
    platformUrl: `https://blueaivideo.com/agentlab?projectId=${body.project_id}&sessionId=${body.avp_session_id}` } };
const original = structuredClone(job), plan = planOfficialJob(job, context, models, contract.properties);
assert.equal(plan.supported, true, plan.reason); assert.deepEqual(job, original);
assert.equal(preflightOfficialRequest(document.request_schema, plan.body, plan.materials), null);
for (const name of ["prompt", "resolution", "output_format", "duration", "generateAudio", "tools", "enhance_video_hd", "is_draft"]) assert.deepEqual(plan.body[name], body[name]);
const required = requiredVerifiedOptionReadback(plan.body, contract.properties); assert.equal(required.output_format, "mov");
assert.equal(verifiedOptionReadbackFailure(required, detail, "task-detail"), null);
const report = { ok: true, offlineOnly: true, taskId: 2274931, requestedFormat: "mov", requestedResolution: "4k",
  officialInputFormat: detail.data[0].input_params.output_format, originalSchemaPreserved: true, productionPlannerPassed: true,
  officialOptionReadbackPassed: true, observedTaskStatus: detail.data[0].status, finalArtifactVerified: false,
  uploads: 0, generationsThisRun: 0, webOperations: 0, installedProfileReads: 0 };
fs.writeFileSync(path.join(root, "compiled-evidence-replay.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
