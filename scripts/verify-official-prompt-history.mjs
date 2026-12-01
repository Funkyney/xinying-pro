import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { fileHashes, assertFileHashes } from './lib/verifier-evidence.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(repo, 'scripts/fixtures/official-prompt-history.cjs'), executable = createRequire(import.meta.url)('electron');
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'xinying-prompt-history-runtime-'));
const evidence = path.join(repo, 'test-results/official-prompt-history-' + randomUUID()); fs.mkdirSync(evidence);
const files = ['src/main/official-mcp/prompt-contract.ts', 'src/main/official-mcp/plan.ts', 'src/main/official-mcp/image-plan.ts', 'src/main/official-mcp/service.ts',
  'src/main/official-mcp/request-contract.ts', 'tests/official-prompt-history.test.ts',
  'dist-electron/main/official-mcp/prompt-contract.js', 'dist-electron/main/official-mcp/plan.js', 'dist-electron/main/official-mcp/image-plan.js', 'dist-electron/main/official-mcp/service.js',
  'dist-electron/main/official-mcp/request-contract.js', 'dist-electron/main/official-mcp/create-receipt.js', 'dist-electron/main/job-worker.js', 'dist-electron/core/database.js', 'dist-electron/core/service.js',
  'scripts/fixtures/official-prompt-history.cjs', 'scripts/verify-official-prompt-history.mjs'];
const before = fileHashes(repo, files), env = { ELECTRON_RUN_AS_NODE: '1', XINYING_DISABLE_AUTO_UPDATE: '1', PATH: '' };
for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[key]) env[key] = process.env[key];
let stdout = '', stderr = '', report = { status: 'running', startedAt: new Date().toISOString(), temporary, hashes: before };
const save = () => fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2)); save();
try {
  const child = spawn(executable, [fixture, repo, temporary], { cwd: temporary, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', bytes => { stdout += bytes; }); child.stderr.on('data', bytes => { stderr += bytes; });
  const exit = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal })); });
  fs.writeFileSync(path.join(evidence, 'stdout.log'), stdout, { flag: 'wx' }); fs.writeFileSync(path.join(evidence, 'stderr.log'), stderr, { flag: 'wx' });
  report.exit = exit; assert.deepEqual(exit, { code: 0, signal: null }, stderr.slice(-4000));
  const result = JSON.parse(stdout); assert.equal(result.ok, true); assert.equal(result.results.length, 8);
  assert.equal(result.results.filter(item => item.status === 'running').length, 2); assert.ok(result.results.every(item => item.reopenedWithoutReplay));
  for (const key of ['networkCalls', 'processStarts', 'webCalls', 'advisorCalls', 'liveModelCalls', 'livePlatformDispatches']) assert.equal(result[key], 0);
  assertFileHashes(repo, before); report = { ...report, status: 'passed', completedAt: new Date().toISOString(), result,
    productionMainStarted: false, installedProfileRead: false, scope: 'Compiled service/shared worker/SQLite, all remote contracts and uploads synthetic. Not actual live API/history or installation acceptance.' }; save();
  console.log(JSON.stringify({ file: path.join(evidence, 'report.json'), status: report.status, cases: 8 }));
} catch (error) { report = { ...report, status: 'failed', completedAt: new Date().toISOString(), error: String(error.stack ?? error), stdout, stderr }; save(); throw error; }
