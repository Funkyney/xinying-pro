import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planOfficialJob } from "../dist-electron/main/official-mcp/plan.js";
import { officialCreatePlanningContract } from "../dist-electron/main/official-mcp/documented-history.js";
import { preflightOfficialRequest } from "../dist-electron/main/official-mcp/request-contract.js";
import { requiredVerifiedOptionReadback, verifiedOptionReadbackFailure } from "../dist-electron/main/official-mcp/verified-generation-options.js";
import { officialCreateIds, verifyOfficialCreateReceipt } from "../dist-electron/main/official-mcp/create-receipt.js";

// OFFLINE ONLY. Replays real receipts through compiled production planning,
// schema validation and receipt/option readers; never logs into an account,
// reads installed profiles, creates tasks, uploads or polls the network.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.join(repo, "test-results/mcp-toggle-matrix-20261203");
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
const models = read("catalog.json"), document = read("create-contract.json"), contract = officialCreatePlanningContract(document);
assert.ok(contract);
const terminal = read("final-results.json"); assert.equal(terminal.allSucceeded, true); assert.equal(terminal.cases.length, 7);
const report = [];
for (const item of terminal.cases) {
  const intent = read(`${item.caseKey}-intent.json`), captured = read(`${item.caseKey}-receipt.json`);
  const body = intent.body, model = models.find(value => value.model_variant === body.model_variant); assert.ok(model);
  const context = { context_ref: intent.context_ref, project_id: "eca5efb3719144159a1ac9baef612913", avp_session_id: "4dcfc8dd-015c-400f-8adc-65e85eef312a" };
  // A synthetic reference descriptor is intentional: uploads are not replayed.
  const job = { id: "offline-toggle-evidence", kind: "generation", promptSnapshot: body.prompt,
    references: [{ id: "source", name: "fixture.png", mimeType: "image/png", fileSize: 1024, sha256: "offline", role: "reference", position: 0 }],
    parameters: { mode: "reference-to-video", modelName: model.model_name, aspectRatio: body.aspect, duration: body.duration,
      resolution: body.resolution, videoFormat: "mp4", audioEnabled: body.generateAudio, networkEnabled: body.tools.length > 0,
      autoPortraitAudit: body.auto_portrait_audit, smartBalance: body.enhance_video_hd, draftMode: body.is_draft, promptOptimizer: false,
      platformUrl: `https://blueaivideo.com/agentlab?projectId=${context.project_id}&sessionId=${context.avp_session_id}` } };
  const before = structuredClone(job);
  const plan = planOfficialJob(job, context, models, contract.properties, new Set(body.auto_portrait_audit ? [] : ["offline"]));
  assert.equal(plan.supported, true, plan.reason); assert.deepEqual(job, before);
  assert.equal(preflightOfficialRequest(document.request_schema, plan.body, plan.materials), null);
  for (const name of ["prompt", "resolution", "duration", "generateAudio", "is_draft", "auto_portrait_audit", "tools"]) assert.deepEqual(plan.body[name], body[name]);
  if (!body.is_draft) assert.equal(plan.body.enhance_video_hd, body.enhance_video_hd);
  const required = requiredVerifiedOptionReadback(plan.body, contract.properties);
  assert.equal(verifiedOptionReadbackFailure(required, captured.officialResponse, "create"), null, item.caseKey);
  const ids = officialCreateIds(captured.officialResponse); assert.equal(ids.taskId, item.taskId);
  assert.equal(verifyOfficialCreateReceipt(captured.officialResponse, context, ids, () => {}, body).targetVerification, "create-response");
  assert.equal(item.status, "SUCCESS"); assert.ok(item.final.artifacts.every(artifact => artifact.state === "ready"));
  assert.equal(item.final.vendorAudio, body.generateAudio); assert.equal(item.final.draft, body.is_draft);
  if (body.generateAudio) assert.ok(item.final.audioStream.SampleRate > 0); else assert.equal(item.final.audioStream.SampleRate, 0);
  if (body.is_draft) { assert.equal(item.final.isDraft, true); assert.equal(item.final.currentDraftValid, true); }
  if (body.resolution === "1080p") {
    assert.ok(item.final.artifacts.every(artifact => artifact.width === 1920 && artifact.height === 1080));
    assert.equal(Boolean(item.final.enhance_hd), body.enhance_video_hd);
  }
  report.push({ case: item.caseKey, taskId: ids.taskId, plannerPassed: true, originalSchemaPassed: true, liveReceiptReadbackPassed: true, finalArtifactPassed: true });
}
const result = { ok: true, offlineOnly: true, liveCreatesThisRun: 0, uploads: 0, webCalls: 0, installedProfileReads: 0, cases: report };
fs.writeFileSync(path.join(root, "compiled-evidence-replay.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
