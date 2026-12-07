import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { officialCreateIds, verifyOfficialCreateReceipt } from "../dist-electron/main/official-mcp/create-receipt.js";
import { officialOrderedMaterialReadbackFailure } from "../dist-electron/main/official-mcp/portrait-generation.js";

// Replay existing, explicitly identified paid evidence OFFLINE. Never load any
// profile/OAuth/Runtime/transport module or re-submit accepted/uncertain tasks.
// A successful replay is compatibility evidence, not a new live acceptance.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = name => JSON.parse(fs.readFileSync(path.join(repo, "test-results", name), "utf8"));
const cases = [
  ["domestic-automatic-audit", "pure-mcp-portrait-intent-20261202.json", "pure-mcp-portrait-receipt-20261202.json", 2253120],
  ["overseas-automatic-audit-mov", "pure-mcp-portrait-overseas-intent-20261202.json", "pure-mcp-portrait-overseas-receipt-20261202.json", 2253280],
  ["draft", "pure-mcp-draft-intent-20261202.json", "pure-mcp-draft-create-20261202.json", 2256175],
  ["unconfirmed-smart-balance-is-not-promoted", "pure-mcp-smart-balance-intent-20261202.json", "pure-mcp-smart-balance-create-20261202.json", 2256651],
];
const observations = [];
for (const [label, intentFile, receiptFile, taskId] of cases) {
  const body = read(intentFile).body, captured = read(receiptFile);
  const response = captured.structuredContent ?? captured;
  const before = JSON.stringify({ body, response });
  const context = { context_ref: "offline-evidence-only", project_id: body.project_id, avp_session_id: body.avp_session_id };
  const ids = officialCreateIds(response); assert.equal(ids.taskId, taskId);
  assert.equal(verifyOfficialCreateReceipt(response, context, ids, () => {}, body).targetVerification, "create-response");
  assert.equal(officialOrderedMaterialReadbackFailure(body, response, "create"), null);
  const input = response.data.data.task_data.input_params;
  assert.deepEqual(input.image_items_ordered, body.image.map(value => ({ type: "normal", material_id: value.material_id })));
  const changed = structuredClone(response); changed.data.data.task_data.input_params.image_items_ordered[0].material_id += 1;
  assert.equal(officialOrderedMaterialReadbackFailure(body, changed, "create"), "contradictory");
  changed.data.data.task_data.input_params.prompt = "synthetic contradictory readback; not submitted";
  assert.throws(() => verifyOfficialCreateReceipt(changed, context, ids, () => {}, body), error => error.code === "OFFICIAL_SUBMISSION_UNKNOWN");
  assert.equal(JSON.stringify({ body, response }), before);
  observations.push({ label, taskId, originalCapturedReceiptAccepted: true, observedOrdinaryImageOrderMatches: true,
    changedMaterialIdentityRejected: true, changedPromptRejected: true, sourceEvidenceUnchanged: true });
}
const report = { ok: true, offlineReplay: true, actualCompiledProductionParsers: true, observations,
  advancedMappingsExpanded: false, liveUploads: 0, liveCreates: 0, resultPolls: 0, profileOrCredentialReads: 0,
  appRestarted: false, realCurrentAppGuiVerified: false, macVerified: false };
const output = path.join(repo, "test-results", `pure-mcp-generation-readback-evidence-${Date.now()}.json`);
fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: "wx" });
console.log(JSON.stringify({ ...report, output }));
