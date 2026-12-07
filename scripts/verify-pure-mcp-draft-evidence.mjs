import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planOfficialJob } from "../dist-electron/main/official-mcp/plan.js";
import { projectOfficialRequestProperties, validateOfficialRequest, validateOfficialResponse } from "../dist-electron/main/official-mcp/request-contract.js";
import { officialCreateIds, verifyOfficialCreateReceipt } from "../dist-electron/main/official-mcp/create-receipt.js";
import { requiredVerifiedOptionReadback, verifiedOptionReadbackFailure } from "../dist-electron/main/official-mcp/verified-generation-options.js";

// Offline replay of captured real MCP declarations and the single paid receipt.
// The local reference descriptor is synthetic: this does NOT run an uploader,
// OAuth, production main, installed profile, CREATE or a result/status poll.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = name => JSON.parse(fs.readFileSync(path.join(repo, "test-results", name), "utf8"));
const document = read("pure-mcp-advanced-create-doc-20261202.json");
const models = read("pure-mcp-advanced-models-20261202.json");
const intent = read("pure-mcp-draft-intent-20261202.json");
const captured = read("pure-mcp-draft-create-20261202.json").structuredContent;
assert.equal(intent.state, "accepted"); assert.equal(document.api_code, "t2v_session_task_create");
const body = intent.body, model = models.find(item => item.model_variant === body.model_variant);
assert.ok(model);
const context = { context_ref: "offline-evidence-only", project_id: body.project_id, avp_session_id: body.avp_session_id };
const projection = projectOfficialRequestProperties(document.request_schema);
assert.equal(projection.status, "resolved");
const job = { id: "offline-evidence", kind: "generation", promptSnapshot: body.prompt,
  references: [{ id: "fixture-reference", name: "fixture.png", mimeType: "image/png", fileSize: 1024, sha256: "fixture-only", role: "reference", position: 0 }],
  parameters: { modelName: model.model_name, mode: "reference-to-video", aspectRatio: body.aspect, resolution: body.resolution,
    duration: body.duration, audioEnabled: body.generateAudio, videoFormat: "mp4", draftMode: true, smartBalance: false,
    networkEnabled: false, promptOptimizer: false, autoPortraitAudit: true,
    platformUrl: `https://blueaivideo.com/avpAgent?projectId=${body.project_id}&sessionId=${body.avp_session_id}` } };
const before = structuredClone(job), plan = planOfficialJob(job, context, models, projection.properties);
assert.equal(plan.supported, true, plan.reason);
assert.equal(plan.materials.length, 1); assert.equal(plan.materials[0].slot, "image");
assert.deepEqual({ ...plan.body, image: body.image }, { ...body, tools: [] });
assert.deepEqual(job, before);
assert.equal(validateOfficialRequest(document.request_schema, body), null);
// The live CREATE documentation currently supplies example/hint annotations,
// not a response JSON Schema. Do not weaken validation or count that as a
// validated schema; the exact production receipt parser is the acceptance gate.
assert.deepEqual(Object.keys(document.response_schema).sort(), ["example", "hint"]);
assert.notEqual(validateOfficialResponse(document.response_schema, captured), null);
const ids = officialCreateIds(captured);
assert.equal(ids.taskId, intent.officialTaskId);
assert.equal(verifyOfficialCreateReceipt(captured, context, ids, () => {}, body).targetVerification, "create-response");
const required = requiredVerifiedOptionReadback(body, projection.properties);
assert.deepEqual(required, { auto_portrait_audit: true });
assert.equal(verifiedOptionReadbackFailure(required, captured, "create"), null);
const normalized = captured.data.data.task_data.input_params;
assert.equal(normalized.is_draft, true); assert.equal(normalized.resolution, "480p");
assert.equal(normalized.output_format, "mp4"); assert.equal(normalized.generate_audio, false);
assert.equal(normalized.auto_portrait_audit, true); assert.equal(normalized.aspect, body.aspect);
assert.deepEqual(normalized.image_items_ordered, body.image.map(item => ({ type: "normal", material_id: item.material_id })));

// New Dec 3 paired tasks establish both tools and enhancement mappings. The
// older captured draft receipt itself remains only draft/audit evidence.
for (const variant of models) {
  const base = structuredClone(job); base.parameters.modelName = variant.model_name;
  base.parameters.draftMode = false; base.parameters.smartBalance = true;
  assert.equal(planOfficialJob(base, context, models, projection.properties).supported, true);
  base.parameters.networkEnabled = true;
  const network = planOfficialJob(base, context, models, projection.properties);
  assert.equal(network.supported, true, network.reason); assert.deepEqual(network.body.tools, [{ type: "web_search" }]);
  base.parameters.networkEnabled = false; base.parameters.smartBalance = false;
  const balance = planOfficialJob(base, context, models, projection.properties);
  assert.equal(balance.supported, true, balance.reason); assert.equal(balance.body.enhance_video_hd, false);
  assert.equal(base.parameters.smartBalance, false);
}
const report = { ok: true, evidenceTaskId: ids.taskId, actualProductionPlannerAndReceiptParser: true,
  realCapturedSchemaAndModelCatalog: true, realCapturedCreateReceipt: true, requestAndOrderedImageMatch: true,
  responseSchemaValidated: false, exampleOnlyResponseDocumentation: true,
  draftAndAutomaticAuditEchoConfirmed: true, newerVerifiedMappingsPreserveBothChoices: true,
  offlineReplay: true, syntheticLocalReferenceDescriptor: true, liveCreatesThisRun: 0, resultPolls: 0,
  installedProfileRead: false, productionMainStarted: false, appOwnOAuthVerified: false };
fs.writeFileSync(path.join(repo, "test-results/pure-mcp-draft-evidence-replay.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
