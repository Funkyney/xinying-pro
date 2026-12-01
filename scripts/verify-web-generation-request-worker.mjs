// Actual compiled adapter -> native Chromium click -> shared worker -> SQLite.
// All browser responses are synthetic and offline. No production profile,
// main process, model, upload, OAuth or real generation is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { XinyingDatabase } from '../dist-electron/core/database.js';
import { XinyingService } from '../dist-electron/core/service.js';
import { createAppPaths } from '../dist-electron/core/paths.js';
import { PlaywrightXinyingAdapter } from '../dist-electron/main/playwright-adapter.js';
import { JobWorker } from '../dist-electron/main/job-worker.js';
import { recordWebSubmissionCheckpoint } from '../dist-electron/main/web-submission-recovery.js';
import { fileHashes, assertFileHashes } from './lib/verifier-evidence.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xinying-request-worker-'));
const evidence = path.join(root, 'test-results', `web-generation-request-worker-${randomUUID()}`); fs.mkdirSync(evidence);
const files = ['src/main/web-generation-request.ts', 'src/main/playwright-adapter.ts', 'tests/web-generation-request.test.ts',
  'src/main/web-submission-recovery.ts', 'src/main/job-worker.ts', 'src/main/web-generation-scope.ts', 'src/main/web-generation-url.ts',
  'dist-electron/main/web-generation-request.js', 'dist-electron/main/playwright-adapter.js', 'dist-electron/main/web-submission-recovery.js',
  'dist-electron/main/job-worker.js', 'dist-electron/main/recovery-engine.js', 'dist-electron/main/web-generation-scope.js', 'dist-electron/main/web-generation-url.js',
  'dist-electron/core/database.js', 'dist-electron/core/service.js', 'config/xinying-selectors.json',
  'scripts/fixtures/web-composer-presentation.cjs', 'scripts/verify-web-generation-request-worker.mjs'];
const hashes = fileHashes(root, files), url = 'https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=approved-session&tab=generation';
const paths = createAppPaths(path.join(temporary, 'data'));
let database = new XinyingDatabase(paths.databasePath), service = new XinyingService(database, paths);
let app, hostClose, hostClosed = false, worker, documentBody, scenario, activeJob, posts = 0, unexpected = 0, advisorCalls = 0;
const cases = [], savedJobs = [], checkpoints = [];
let report = { status: 'running', temporary, evidence, hashes, productionMainStarted: false, installedProfileRead: 0,
  realNetworkCalls: 0, realModelCalls: 0, realUploads: 0, realGenerationCalls: 0 };
const save = () => fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2)); save();
const html = (test) => `<!doctype html><meta charset="utf-8"><div class="ContentChatInput"><textarea></textarea><button id="send">Submit synthetic request</button></div><script>
  window.state={clicks:0,attempts:0}; const route={get query(){return Object.fromEntries(new URL(location.href).searchParams)}};
  const config={text:''};const container={type:{__name:'ContentChatContainer'},props:{quickEntry:false,sessionContextReady:true},proxy:{$route:route}};
  document.querySelector('.ContentChatInput').__vueParentComponent={type:{__name:'ContentChatInput'},props:{config},proxy:{$route:route},parent:container};
  document.querySelector('textarea').oninput=event=>config.text=event.target.value;
  document.querySelector('#send').onclick=()=>{state.clicks++;for(let index=0;index<${test === 'duplicate' ? 2 : 1};index++){
    state.attempts++;fetch('/api/generation_invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      project_id:route.query.projectId,avp_session_id:'${test === 'stale-session' ? 'foreign-session' : 'approved-session'}',text:config.text
    })}).catch(()=>{});
  }};
  </script>`;
try {
  const env = { PATH: '' }; for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[name]) env[name] = process.env[name];
  env.PATH = path.join(env.SystemRoot, 'System32'); env.ComSpec = path.join(env.PATH, 'cmd.exe');
  app = await electron.launch({ args: [path.join(root, 'scripts/fixtures/web-composer-presentation.cjs'), temporary, '--proxy-server=http://127.0.0.1:9'], cwd: temporary, env });
  hostClose = new Promise(resolve => app.process().once('close', (code, signal) => { hostClosed = true; resolve({ code, signal }); }));
  const page = await app.firstWindow(), context = page.context(); page.setDefaultTimeout(5000); await context.setOffline(true);
  await context.route('**/*', async route => {
    const request = route.request();
    if (request.isNavigationRequest() && request.url() === url) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: documentBody });
    if (request.url() === 'https://blueaivideo.com/api/generation_invoke' && request.method() === 'POST') {
      posts++;
      const durable = service.getJob(activeJob.id);
      assert.equal(durable.platformTaskId, 'pending-chat:fixture-project:approved-session:0', 'Intent must be durable before release');
      assert.equal(durable.platformExecutionId, null);
      assert.deepEqual(JSON.parse(request.postData()), { project_id: 'fixture-project', avp_session_id: 'approved-session', text: activeJob.promptSnapshot });
      await new Promise(resolve => setTimeout(resolve, 150));
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: scenario === 'unknown-receipt' ? {} : { base_task_id: 101 } }) });
    }
    unexpected++; return route.abort();
  });
  const selectors = JSON.parse(fs.readFileSync(path.join(root, 'config/xinying-selectors.json'), 'utf8'));
  selectors.generation.prompt = ['textarea']; selectors.generation.submitButtons = ['#send'];
  for (scenario of ['accepted', 'stale-session', 'duplicate', 'unknown-receipt', 'late-target-change']) {
    documentBody = html(scenario); await page.goto(url, { waitUntil: 'domcontentloaded' });
    const project = service.createProject({ name: `Isolated ${scenario}`, prompt: 'Preserve this exact approved prompt.', modelName: 'Seedance 2.5 全能参考', mode: 'text-to-video', autoPortraitAudit: false,
      platformWorkspaceId: 'fixture-workspace', platformProjectId: 'fixture-catalog', platformUrl: url });
    const needsHuman = ['stale-session', 'unknown-receipt', 'late-target-change'].includes(scenario);
    const batch = service.submitGenerationBatch(project.id, needsHuman ? 3 : 1); activeJob = batch.jobs[0];
    const originalParameters = JSON.stringify(activeJob.parameters), beforePosts = posts, beforeCheckpoints = checkpoints.length;
    const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), { selectors, page: async () => page,
      ensureGenerationPage: async () => page, checkpoint: async () => null, configureModel: async () => null, configureParameters: async () => null,
      persistPendingTaskRef: (id, taskId, executionId) => { recordWebSubmissionCheckpoint(service, id, taskId, executionId); checkpoints.push({ id, taskId, executionId: executionId ?? null }); },
    });
    const nativeWaitForURL = page.waitForURL.bind(page);
    if (scenario === 'late-target-change') page.waitForURL = async (...args) => {
      assert.equal(service.getJob(activeJob.id).platformExecutionId, '101');
      await page.evaluate(() => { const next = new URL(location.href); next.searchParams.set('sessionId', 'foreign-session'); history.replaceState(null, '', next); });
      return nativeWaitForURL(...args);
    };
    worker = new JobWorker(service, adapter, undefined, undefined, { advise: async () => { advisorCalls++; throw Error('No model advisor allowed'); } });
    try { for (let count = 0; count < 3; count++) await worker.processQueue(); }
    finally { worker.stop(); await worker.drain(); page.waitForURL = nativeWaitForURL; worker = null; }
    const result = service.getJob(activeJob.id), state = await page.evaluate(() => window.state);
    assert.equal(state.clicks, 1); assert.equal(state.attempts, scenario === 'duplicate' ? 2 : 1);
    assert.equal(posts - beforePosts, scenario === 'stale-session' ? 0 : 1);
    assert.equal(result.status, needsHuman ? 'needs-human' : 'running');
    assert.equal(result.platformExecutionId, ['stale-session', 'unknown-receipt'].includes(scenario) ? null : '101');
    assert.equal(result.platformTaskId, `${needsHuman ? 'pending-chat' : 'chat'}:fixture-project:approved-session:0`);
    assert.equal(result.retryCount, 0); assert.equal(result.nextRetryAt, null);
    if (needsHuman) assert.equal(result.errorCode, scenario === 'unknown-receipt' ? 'WEB_SUBMISSION_RECEIPT_UNCONFIRMED' : 'GENERATION_TARGET_MISMATCH');
    // job-worker.ts enables this one execution-only flag after a NEW exact
    // receipt. It is not an authored generation parameter; assert its precise
    // addition instead of ignoring arbitrary changes to the parameter object.
    assert.deepEqual(result.parameters, { ...JSON.parse(originalParameters), ...(!needsHuman ? { webResultMonitor: true } : {}) });
    assert.equal(result.promptSnapshot, project.prompt);
    assert.equal(service.getProject(project.id).platformUrl, url);
    for (const later of batch.jobs.slice(1)) assert.equal(service.getJob(later.id).status, 'needs-human');
    for (const task of batch.jobs) savedJobs.push(service.getJob(task.id));
    cases.push({ scenario, status: result.status, errorCode: result.errorCode, posts: posts - beforePosts, clicks: state.clicks, nativeAttempts: state.attempts,
      durableCheckpoints: checkpoints.length - beforeCheckpoints, executionId: result.platformExecutionId, laterTakesStopped: true, approvedParametersPreserved: true });
  }
  database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
  for (const saved of savedJobs) assert.deepEqual(service.getJob(saved.id), saved);
  const forbid = () => { throw Error('Restart must not enter browser or resend an unknown receipt'); };
  const restarted = new JobWorker(service, { submitGeneration: forbid }, undefined, undefined, { advise: forbid });
  try { await restarted.processQueue(); await restarted.processQueue(); } finally { restarted.stop(); await restarted.drain(); }
  for (const saved of savedJobs) assert.deepEqual(service.getJob(saved.id), saved);
  assert.equal(posts, 4); assert.equal(advisorCalls, 0); assert.equal(unexpected, 0);
  await app.close(); app = null; const close = await hostClose; assert.equal(hostClosed, true); assert.equal(close.code, 0); assert.equal(close.signal, null);
  assertFileHashes(root, hashes);
  report = { ...report, status: 'passed', completedAt: new Date().toISOString(), cases, syntheticPosts: posts, unexpectedNetwork: unexpected, advisorCalls,
    actualCompiledAdapterWorkerSQLite: true, actualChromiumNativeClick: true, intentDurableBeforeRequest: true, fullJobsPreservedAfterReopen: true,
    reopenedWorkerDidNotResubmit: true, hostClosed, hostExitCode: close.code,
    limitations: ['Synthetic selected native component and task responses; model/parameter configuration is stubbed. Not production installation, official permission recovery, live submission, server-side target semantics or Mac acceptance.'] }; save();
  console.log(JSON.stringify(report, null, 2));
} catch (error) { report = { ...report, status: 'failed', cases, error: String(error.stack ?? error) }; save(); throw error; }
finally {
  if (worker) { worker.stop(); await worker.drain(); }
  if (app) { await app.close(); if (hostClose) await hostClose; }
  database.close();
}
