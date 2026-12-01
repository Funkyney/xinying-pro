// Isolated Chromium host only: no production main, profile, credentials or API.
const path = require('node:path');
const { app, BrowserWindow, net } = require('electron');
const [temporary] = process.argv.slice(2);
if (!temporary || !path.isAbsolute(temporary)) throw Error('An explicit isolated profile is required');
app.setPath('userData', path.join(temporary, 'profile'));
app.setPath('sessionData', path.join(temporary, 'profile'));
app.disableHardwareAcceleration();
const deny = () => { throw Error('No service, model, credential or subprocess access in composer fixture'); };
globalThis.fetch = deny; net.fetch = deny; net.request = deny;
for (const module of ['node:http', 'node:https']) { const api = require(module); api.request = api.get = deny; }
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) require('node:child_process')[name] = deny;
globalThis.verifySessionDenialRecovery = async () => {
  const assert = require('node:assert/strict');
  const compiled = file => require(path.resolve(__dirname, '../../dist-electron', file));
  const { createAppPaths } = compiled('core/paths.js'), { XinyingDatabase } = compiled('core/database.js');
  const { XinyingService } = compiled('core/service.js'), { AppError } = compiled('core/errors.js'), { JobWorker } = compiled('main/job-worker.js');
  const paths = createAppPaths(path.join(temporary, 'worker-data'));
  let database = new XinyingDatabase(paths.databasePath), calls = 0, advisorCalls = 0;
  const ids = [];
  try {
    const service = new XinyingService(database, paths);
    for (const { pending, code } of [
      { pending: false, code: 'GENERATION_SESSION_ACCESS_DENIED' }, { pending: true, code: 'GENERATION_SESSION_ACCESS_DENIED' },
      { pending: false, code: 'WEB_GENERATION_REJECTED' }, { pending: true, code: 'WEB_GENERATION_REJECTED' },
      { pending: false, code: 'GENERATION_TARGET_MISMATCH' }, { pending: true, code: 'GENERATION_TARGET_MISMATCH' },
    ]) {
      const project = service.createProject({ name: 'Synthetic denial', prompt: 'preserved exact prompt', mode: 'text-to-video',
        platformWorkspaceId: 'fixture-workspace', platformProjectId: 'fixture-catalog',
        platformUrl: 'https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=approved-session&tab=generation' });
      const batch = service.submitGenerationBatch(project.id, 3);
      const receipt = pending ? 'pending-chat:fixture-project:approved-session:0' : null;
      if (pending) service.updateJob(batch.jobs[0].id, { platformTaskId: receipt });
      const adapter = { submitGeneration: async () => { calls++; throw new AppError(code, 'Synthetic official refusal; page busy 429'); } };
      const advisor = { advise: async () => { advisorCalls++; throw Error('No model recovery allowed'); } };
      const worker = new JobWorker(service, adapter, undefined, undefined, advisor);
      await worker.processQueue(); await worker.processQueue(); await worker.processQueue(); worker.stop(); await worker.drain();
      const task = service.getJob(batch.jobs[0].id);
      assert.equal(task.status, 'needs-human'); assert.equal(task.errorCode, code);
      assert.equal(task.platformTaskId, receipt); assert.equal(task.retryCount, 0); assert.equal(task.nextRetryAt, null);
      assert.equal(task.promptSnapshot, project.prompt); assert.equal(service.getProject(project.id).platformUrl, project.platformUrl);
      assert.deepEqual(batch.jobs.slice(1).map(item => service.getJob(item.id).status), ['needs-human', 'needs-human']);
      ids.push({ id: task.id, projectId: project.id, receipt, code, platformUrl: project.platformUrl });
    }
    database.close(); database = new XinyingDatabase(paths.databasePath);
    const reopened = new XinyingService(database, paths);
    for (const saved of ids) {
      assert.equal(reopened.getJob(saved.id).errorCode, saved.code);
      assert.equal(reopened.getJob(saved.id).platformTaskId, saved.receipt);
      assert.equal(reopened.getProject(saved.projectId).platformUrl, saved.platformUrl);
    }
    assert.equal(calls, 6); assert.equal(advisorCalls, 0);
    return { compiledWorkerSQLiteVerified: true, closedAndReopened: true, cases: ids.length, syntheticAdapterCalls: calls, advisorCalls,
      noAutomaticRetry: true, pendingReceiptsPreserved: true, laterTakesStopped: true, originalTargetsPreserved: true };
  } finally { database.close(); }
};
globalThis.verifyWebSubmissionRecovery = async () => {
  const assert = require('node:assert/strict');
  const compiled = file => require(path.resolve(__dirname, '../../dist-electron', file));
  const { createAppPaths } = compiled('core/paths.js'), { XinyingDatabase } = compiled('core/database.js');
  const { XinyingService } = compiled('core/service.js'), { JobWorker } = compiled('main/job-worker.js');
  const { PlaywrightXinyingAdapter } = compiled('main/playwright-adapter.js');
  const { recordWebSubmissionCheckpoint } = compiled('main/web-submission-recovery.js');
  const paths = createAppPaths(path.join(temporary, 'pending-worker-data'));
  let database = new XinyingDatabase(paths.databasePath), service = new XinyingService(database, paths);
  let getCalls = 0, editorCalls = 0, pageCalls = 0, advisorCalls = 0;
  const cases = [];
  try {
    for (const scenario of ['known', 'unknown', 'same-text-old-task', 'network-once', 'completed-without-original', 'failed']) {
      const project = service.createProject({ name: `Synthetic pending ${scenario}`, prompt: 'identical prompt is not an identity', mode: 'text-to-video',
        platformWorkspaceId: 'fixture-workspace', platformProjectId: 'fixture-catalog',
        platformUrl: 'https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=approved-session&tab=generation' });
      const job = service.submitGeneration(project.id), pending = 'pending-chat:fixture-project:approved-session:0';
      recordWebSubmissionCheckpoint(service, job.id, pending);
      if (scenario !== 'unknown') recordWebSubmissionCheckpoint(service, job.id, pending, '101');
      database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
      assert.equal(service.getJob(job.id).platformTaskId, pending);
      assert.equal(service.getJob(job.id).platformExecutionId, scenario === 'unknown' ? null : '101');
      const original = JSON.stringify(service.getProject(project.id)), beforeJobs = service.listJobsByKind('generation').length;
      let attempts = 0;
      const forbidden = () => { editorCalls++; throw Error('No editor/history-bubble recovery is permitted'); };
      const page = { goto: forbidden, reload: forbidden, locator: forbidden, evaluate: forbidden };
      const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), {
        page: async () => { pageCalls++; return page; }, requireAuthenticatedPage() {},
        ensureGenerationPage: forbidden, userForTask: forbidden, responseForTask: forbidden, submitGenerationInSelectedComposer: forbidden,
        authenticatedGet: async (_page, query) => {
          getCalls++; attempts++;
          assert.equal(query, '/api/generation_history?project_id=fixture-project&avp_session_id=approved-session');
          if (scenario === 'network-once' && attempts === 1) throw Error('network EOF');
          return { code: 0, data: { project_id: 'fixture-project', avp_session_id: 'approved-session', has_more: false,
            grouped_records: [{ event_id: 900, base_task_id: scenario === 'same-text-old-task' ? 999 : 101,
              task_status: scenario === 'completed-without-original' ? 'SUCCESS' : scenario === 'failed' ? 'FAIL' : 'PROCESSING',
              task_create_params: { text: project.prompt, model_name: 'Seedance 2.5 全能参考', aspect: '4:3', duration: 6, resolution: '1080p' } }] } };
        },
      });
      const advisor = { advise: async () => { advisorCalls++; throw Error('No model advisor allowed'); } };
      const worker = new JobWorker(service, adapter, undefined, undefined, advisor);
      await worker.processQueue();
      if (scenario === 'network-once') {
        assert.equal(service.getJob(job.id).status, 'queued'); assert.equal(service.getJob(job.id).retryCount, 1);
        service.updateJob(job.id, { nextRetryAt: new Date(Date.now() - 1).toISOString() });
        await worker.processQueue();
      }
      worker.stop(); await worker.drain();
      const outcome = service.getJob(job.id), expected = ['unknown', 'same-text-old-task'].includes(scenario) ? 'needs-human' : scenario === 'failed' ? 'failed' : 'running';
      assert.equal(outcome.status, expected); assert.equal(editorCalls, 0); assert.equal(advisorCalls, 0);
      assert.equal(service.listJobsByKind('generation').length, beforeJobs); assert.equal(JSON.stringify(service.getProject(project.id)), original);
      if (expected === 'needs-human') {
        assert.equal(outcome.errorCode, 'WEB_SUBMISSION_RECEIPT_UNCONFIRMED'); assert.equal(outcome.platformTaskId, pending);
        assert.equal(outcome.retryCount, 0); assert.equal(outcome.nextRetryAt, null);
      } else assert.equal(outcome.platformExecutionId, '101');
      if (expected === 'running') assert.equal(outcome.platformTaskId, 'chat:fixture-project:approved-session:0');
      cases.push({ scenario, jobId: job.id, status: outcome.status, attempts, executionId: outcome.platformExecutionId, receipt: outcome.platformTaskId });
    }
    database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
    for (const item of cases) { const saved = service.getJob(item.jobId); assert.equal(saved.status, item.status); assert.equal(saved.platformTaskId, item.receipt); assert.equal(saved.platformExecutionId, item.executionId); }
    assert.equal(getCalls, 6); assert.equal(pageCalls, 6); assert.equal(editorCalls, 0); assert.equal(advisorCalls, 0);
    return { compiledAdapterWorkerSQLite: true, checkpointClosedAndReopened: true, finalClosedAndReopened: true, getCalls, pageCalls, editorCalls, advisorCalls,
      cases, realNetworkCalls: 0, realGenerationCalls: 0, noNewJobs: true, targetsAndDraftsPreserved: true };
  } finally { database.close(); }
};
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1120, height: 760, show: false, webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true } });
  await window.loadURL('about:blank');
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => app.quit());
