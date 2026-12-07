import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planOfficialJob } from "../dist-electron/main/official-mcp/plan.js";
import { projectOfficialRequestProperties } from "../dist-electron/main/official-mcp/request-contract.js";
import { officialCreateIds, verifyOfficialCreateReceipt } from "../dist-electron/main/official-mcp/create-receipt.js";

// Offline replay only. A formal receipt without the requested option's echo is
// NOT evidence that the option took effect. Never submit or poll from here.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = name => JSON.parse(fs.readFileSync(path.join(repo, "test-results", name), "utf8"));
const intent = read("pure-mcp-smart-balance-intent-20261202.json");
const created = read("pure-mcp-smart-balance-create-20261202.json").structuredContent;
const detail = read("pure-mcp-smart-balance-detail-20261202.json").structuredContent;
const document = read("pure-mcp-advanced-create-doc-20261202.json");
const models = read("pure-mcp-advanced-models-20261202.json");
const body = intent.body, context = { context_ref: "offline-evidence-only", project_id: body.project_id, avp_session_id: body.avp_session_id };
const model = models.find(item => item.model_variant === body.model_variant);
assert.equal(model.function_list[0].outputConfig.enhance_video_hd.supported, true);
assert.equal(model.function_list[0].outputConfig.enhance_video_hd.default, true);
assert.equal(body.enhance_video_hd, false); assert.equal(body.is_draft, false);
assert.equal(intent.state, "accepted-option-unconfirmed");
const ids = officialCreateIds(created); assert.equal(ids.taskId, intent.officialTaskId);
assert.equal(verifyOfficialCreateReceipt(created, context, ids, () => {}, body).targetVerification, "create-response");
assert.equal(detail.data.length, 1); assert.equal(detail.data[0].task_id, ids.taskId);
for (const input of [created.data.data.task_data.input_params, detail.data[0].input_params]) {
  assert.equal(Object.hasOwn(input, "enhance_video_hd"), false);
  assert.equal(input.auto_portrait_audit, true);
  assert.deepEqual(input.image_items_ordered, body.image.map(item => ({ type: "normal", material_id: item.material_id })));
}
const projection = projectOfficialRequestProperties(document.request_schema); assert.equal(projection.status, "resolved");
const job = { id: "offline-only", kind: "generation", promptSnapshot: body.prompt,
  references: [{ id: "fixture-reference", name: "fixture.png", mimeType: "image/png", fileSize: 1024, sha256: "fixture-only", role: "reference", position: 0 }],
  parameters: { modelName: model.model_name, mode: "reference-to-video", aspectRatio: body.aspect, resolution: body.resolution,
    duration: body.duration, audioEnabled: body.generateAudio, videoFormat: "mp4", draftMode: false, smartBalance: false,
    networkEnabled: false, promptOptimizer: false, autoPortraitAudit: true,
    platformUrl: `https://blueaivideo.com/avpAgent?projectId=${body.project_id}&sessionId=${body.avp_session_id}` } };
const before = structuredClone(job), plan = planOfficialJob(job, context, models, projection.properties);
assert.equal(plan.supported, true, plan.reason); assert.equal(plan.body.enhance_video_hd, false); assert.deepEqual(job, before);
const report = { ok: true, offlineReplay: true, evidenceTaskId: ids.taskId, formalReceiptConfirmed: true,
  smartBalanceEchoConfirmed: false, olderProbeAloneStillNotProof: true,
  newerPaired1080pEvidenceSupportsExplicitChoice: true, actualProductionPlannerPreservesOption: true,
  orderedImageAndAuditEchoConfirmed: true, liveCreatesThisRun: 0, resultPolls: 0, installedProfileRead: false, productionMainStarted: false };
fs.writeFileSync(path.join(repo, "test-results/pure-mcp-smart-balance-evidence-replay.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
