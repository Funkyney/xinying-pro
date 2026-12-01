import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const verifyConversationGeneration = require("./fixtures/ai-conversation-assertions.cjs");
const verifyCreativeWorkflow = require("./fixtures/ai-creative-workflow-assertions.cjs");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-ai-conversation-"));
const content = path.join(temporary, "content"); fs.mkdirSync(content);
const evidence = path.join(root, "test-results"); fs.mkdirSync(evidence, { recursive: true });
const reportPath = path.join(evidence, "ai-conversation-generation.json"), attemptPath = path.join(evidence, "ai-conversation-generation-attempt.json");
const attemptId = randomUUID(), startedAt = new Date().toISOString(), hash = bytes => createHash("sha256").update(bytes).digest("hex");
const attemptDirectory = path.join(evidence, `ai-conversation-generation-${attemptId}`); fs.mkdirSync(attemptDirectory);
const writeAttempt = (status, extra = {}) => {
  const bytes = JSON.stringify({ attemptId, startedAt, status, temporary, ...extra }, null, 2);
  fs.writeFileSync(path.join(attemptDirectory, "attempt.json"), bytes); fs.writeFileSync(attemptPath, bytes);
};
writeAttempt("running");
const files = ["scripts/verify-ai-conversation-generation.mjs", "scripts/fixtures/ai-conversation-generation.cjs", "scripts/fixtures/ai-conversation-assertions.cjs", "scripts/fixtures/ai-creative-workflow-assertions.cjs",
  "src/main/ai/project-media.ts", "src/main/ai/project-media-tools.ts", "src/main/ai/project-media-schema.ts", "src/main/ai/text-approval.ts", "src/main/ai/result-original.ts",
  "tests/ai-project-media-tools.test.ts", "tests/ai-project-media-ipc.test.ts", "tests/ai-text-approval.test.ts", "tests/ai-tool-server.test.ts",
  ...["project-media", "project-media-tools", "project-media-schema", "result-original"].map(name => `dist-electron/main/ai/${name}.js`),
  "src/main/ai/service.ts", "src/main/ai/generation-plan.ts", "src/main/ai/tool-server.ts", "src/main/ai/generation-submission.ts", "src/main/ai/runtime.ts", "src/main/ai/api-bridge.ts", "src/main/ai/ipc.ts", "src/main/job-worker.ts", "src/core/service.ts", "src/shared/project-draft.ts",
  "src/main/ai/request-payload.ts", "src/main/ai/execution.ts", "src/shared/ai-contracts.ts", "tests/ai-request-payload.test.ts", "tests/ai-execution.test.ts", "dist-electron/main/ai/request-payload.js", "dist-electron/main/ai/execution.js",
  "src/main/ai/workspace.ts", "src/main/ai/skills.ts", "src/main/ai/skill-invocation.ts", "src/main/ai/skill-resources.ts", "src/main/ai/permissions.ts", "src/main/ai/security.ts", "src/main/ai/store.ts", "src/main/ai/media.ts",
  "tests/ai-generation-plan.test.ts", "tests/ai-engine.integration.test.ts", "tests/ai-conversation-probe.test.ts", "tests/ai-creative-workflow-probe.test.ts",
  "package.json", "package-lock.json",
  ...["service", "generation-plan", "generation-submission", "tool-server", "ipc", "runtime", "api-bridge", "text-approval", "generation-request-schema"].map(name => `dist-electron/main/ai/${name}.js`),
  ...["workspace", "skills", "skill-invocation", "skill-resources", "permissions", "security", "store", "media"].map(name => `dist-electron/main/ai/${name}.js`),
  "dist-electron/main/job-worker.js", "dist-electron/core/service.js", "dist-electron/shared/project-draft.js", "dist-electron/shared/ai-contracts.js"];
const buildHashes = Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const name of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
let app, child, closed, childExit, failure, output = "", shutdown = false;
try {
  const originalHashes = {};
  for (const [name, width, height, background] of [["second.png", 60, 90, "#427c91"], ["first.png", 90, 60, "#b48e67"]]) {
    await sharp({ create: { width, height, channels: 3, background } }).png().toFile(path.join(content, name));
    originalHashes[name] = hash(fs.readFileSync(path.join(content, name)));
  }
  app = await electron.launch({ args: [path.join(root, "scripts/fixtures/ai-conversation-generation.cjs"), root, temporary], cwd: temporary, env });
  child = app.process();
  const record = chunk => { output = (output + String(chunk)).slice(-32_768); };
  child.stdout?.on("data", record); child.stderr?.on("data", record);
  closed = new Promise((resolve, reject) => child.once("close", (code, signal) => {
    childExit = { code, signal };
    signal || code !== 0 ? reject(Error(`Isolated Electron closed ${code}/${signal}\n${output}`)) : resolve(childExit);
  }));
  void closed.catch(() => undefined);
  await app.firstWindow();
  const run = (mode, replay = false) => app.evaluate(async (_electron, input) => {
    if (!globalThis.fixture) throw Error("Isolated fixture is not ready");
    return globalThis.fixture.run(input.mode, input.replay);
  }, { mode, replay });
  // firstWindow may precede main's async loadURL and registration.
  await (await app.firstWindow()).waitForLoadState("load");
  await app.evaluate(async () => { for (let i = 0; !globalThis.fixture && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20)); if (!globalThis.fixture) throw Error("Fixture initialization failed"); });
  const { outcomes, totals } = await verifyConversationGeneration(run);
  const context = await app.evaluate(async () => globalThis.fixture.inspectContext());
  assert.equal(context.requests, 2); assert.equal(context.duplicatePlanSnapshotRemoved, true);
  assert.equal(context.canonicalProposalUnchanged, true); assert.equal(context.workbenchUnchanged, true);
  assert.equal(context.newJobs, 0); assert.equal(context.newDialogs, 0); assert.equal(context.newDispatches, 0);
  assert.ok(context.modelBytes < context.fullLocalBytes);
  assert.equal(context.workbenchDraftExcluded, true); assert.ok(context.modelBytes < context.defaultModelBytes); assert.equal(context.savedContextBytes, context.defaultModelBytes - context.modelBytes);
  const creativeWorkflow = verifyCreativeWorkflow(await app.evaluate(async () => globalThis.fixture.creativeWorkflow()));
  const projectMediaWorkflow = await app.evaluate(async () => globalThis.fixture.projectMediaWorkflow());
  assert.deepEqual([projectMediaWorkflow.modelRequests, projectMediaWorkflow.nativeConfirmations, projectMediaWorkflow.generationConfirmations,
    projectMediaWorkflow.dispatches, projectMediaWorkflow.originalDownloads, projectMediaWorkflow.copies, projectMediaWorkflow.downloaded, projectMediaWorkflow.actualImagesReturned], [11, 2, 0, 0, 1, 2, 1, 2]);
  assert.deepEqual(projectMediaWorkflow.connectorApprovals, ["request_project_media", "request_project_media", "request_project_media"]);
  for (const key of ["sameNativeThread", "sourceAndWorkbenchUnchanged", "nextDraftAndPermissionsUnchanged", "replayCreatedNoFiles"]) assert.equal(projectMediaWorkflow[key], true, key);
  assert.equal(projectMediaWorkflow.liveDownloadVerified, false);
  assert.ok(projectMediaWorkflow.receipts.every(receipt => receipt.status === "completed"));
  for (const [name, value] of Object.entries(originalHashes)) assert.equal(hash(fs.readFileSync(path.join(content, name))), value);
  const resources = await app.evaluate(async () => globalThis.fixture.shutdown()); shutdown = true;
  assert.equal(resources.engineLaunches, resources.engineCloses); assert.ok(resources.engineLaunches > 0);
  assert.equal(resources.creativeWorkflowReopened, true);
  assert.equal(resources.projectMediaWorkflowReopened, true);
  assert.deepEqual(resources.observed, { modelRequests: 49, nativeConfirmations: 8, dispatches: 7, receiptInspections: 0 });
  await app.close(); const exit = await closed; assert.equal(exit.code, 0); assert.equal(child.exitCode, 0);
  for (const [file, value] of Object.entries(buildHashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), value, `Source/build changed while verifying ${file}`);
  const report = { attemptId, startedAt, verified: ["compiled production private engine → controlled MCP → production native confirmation callback → shared executor/worker", "native cancellation and changed workbench", "AI interruption rejects late approval", "exact prompt/material order/count", "confirmed receipt boundary, partial batch and no duplicate replay", "no model result polling or unrequested download during generation", "actual native model context preserves complete proposal without duplicate local snapshots", "automatic synthetic Seedance20 → brief/subskill/reference → actual image pixels → exact saved prompt → held plan → confirmed three-task batch → replay", "same native thread and exact overseas/MOV/audit settings", "AI project metadata → independent native original-copy/download confirmation → actual image blocks → durable no-duplicate receipts; no composer or generation mutation", "SQLite close/reopen retains the combined workflow, media requests, plan, jobs and receipts", "private engine and Electron child close observed before reporting success"], outcomes, totals, context, creativeWorkflow, projectMediaWorkflow, resources, buildHashes,
    verifiedAt: new Date().toISOString(), temporary, exitCode: exit.code, childExit, originalFilesUnchanged: true,
    nativeChoiceIsFixture: true, providerIsFixture: true, platformIsFixture: true, liveApiVerified: false, liveGenerationVerified: false, productionMainStarted: false };
  const reportBytes = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(attemptDirectory, "report.json"), reportBytes); fs.writeFileSync(reportPath, reportBytes);
  writeAttempt("passed", { finishedAt: new Date().toISOString(), reportSha256: hash(fs.readFileSync(reportPath)), childExit });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  failure = error;
  writeAttempt("failed", { error: String(error.stack ?? error), output, childExit });
  throw error;
} finally {
  if (app) {
    if (!shutdown) await app.evaluate(async () => { await globalThis.fixture?.shutdown(); }).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  if (failure) writeAttempt("failed", { finishedAt: new Date().toISOString(), error: String(failure.stack ?? failure), output, childExit });
  // Retain the isolated synthetic profile and failure evidence. Never delete
  // diagnostic directories or inherit an installed profile/credential env.
}
