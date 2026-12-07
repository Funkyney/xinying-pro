const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.argv.length, 4);
const archive = fs.realpathSync(process.argv[2]), temporary = fs.realpathSync(process.argv[3]);
assert.equal(path.basename(archive), "app.asar");
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-preview-startup-/);
assert.equal(JSON.parse(fs.readFileSync(path.join(archive, "package.json"), "utf8")).xinyingLocalPreview, "pure-mcp-local-v1");
const { dataDir } = require("./pure-mcp-isolation-paths.cjs").previewFixturePaths(temporary);
assert.equal(fs.realpathSync(dataDir), dataDir); assert.equal(fs.existsSync(path.join(dataDir, "xinying.sqlite3")), true);
// Fixture-only seeding, after the native owner exited. No OAuth, network,
// official service calls, installed profile, UI modification or accepted-task
// replay. The actual packaged production main must perform the later recovery.
const { createAppPaths } = require(path.join(archive, "dist-electron/core/paths.js"));
const { XinyingDatabase } = require(path.join(archive, "dist-electron/core/database.js"));
const { XinyingService } = require(path.join(archive, "dist-electron/core/service.js"));
const paths = createAppPaths(dataDir), database = new XinyingDatabase(paths.databasePath);
try {
  const service = new XinyingService(database, paths);
  const project = service.createProject({ name: "合成已受理重启夹具", prompt: "Fixture only; never submit this task.", mode: "text-to-video",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-recovery-project&sessionId=fixture-recovery-context" });
  const jobs = ["accepted-pending", "previously-paused", "unknown-send", "cancelled"].map((scenario, index) => {
    const job = service.submitGeneration(project.id), body = { model_variant: "fixture-only", prompt: job.promptSnapshot };
    const requestDigest = crypto.createHash("sha256").update(JSON.stringify({ project: "fixture-recovery-project", session: "fixture-recovery-context", body })).digest("hex");
    const ids = { taskId: 99001 + index, eventId: 98001 + index }, accepted = scenario !== "unknown-send";
    service.recordJobExecutionState(job.id, { executionEngine: "official-mcp",
      ...(accepted ? { officialReceipt: { ...ids, projectId: "fixture-recovery-project", contextSessionId: "fixture-recovery-context", conversationScope: "pro-local", targetVerification: "create-response" } } : {}),
      officialAttempt: { state: accepted ? "accepted" : "sending", requestDigest, body, projectId: "fixture-recovery-project", sessionId: "fixture-recovery-context",
        contextRef: "fixture-context-ref", actor: crypto.createHash("sha256").update("fixture-not-an-account").digest("hex"), returnedIds: ids, returnedIdEvidence: ids } },
    { status: scenario === "previously-paused" ? "needs-human" : scenario === "cancelled" ? "cancelled" : "submitting", platformTaskId: `official-pending:${job.id}`,
      ...(scenario === "previously-paused" ? { errorCode: "APP_RESTART_DURING_SUBMIT", lastRecoveryCode: "APP_RESTART_DURING_SUBMIT", recoveryState: "manual" } : {}) });
    return { scenario, taskId: ids.taskId, before: service.getJob(job.id) };
  });
  console.log(JSON.stringify({ fixtureOnly: true, officialNetworkOrCreate: 0, project, jobs }));
} finally { database.close(); }
