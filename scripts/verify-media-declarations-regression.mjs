// Current source-only acceptance; preserve historical prompt/history gates.
// No production main/profile, live MCP, packaging, installation or paid calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { fileHashes, assertFileHashes, sha256 } from './lib/verifier-evidence.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidence = path.join(repo, 'test-results/media-declarations-regression-' + randomUUID());
fs.mkdirSync(evidence);
const walk = relative => {
  const stat = fs.lstatSync(path.join(repo, relative));
  assert.equal(stat.isSymbolicLink(), false, relative);
  if (stat.isFile()) return [relative];
  assert.ok(stat.isDirectory());
  return fs.readdirSync(path.join(repo, relative)).sort().flatMap(name => walk(path.join(relative, name)));
};
const inputs = [...['src', 'tests', 'scripts', 'config', 'build', 'codex-skills'].flatMap(walk),
  ...['package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.main.json', 'tsconfig.mcp.json', 'vite.config.mts', 'vitest.config.mts']];
const hash = file => sha256(fs.readFileSync(file));
const installedHashes = Object.fromEntries([
  'C:/Users/liam/AppData/Local/Programs/xinying-director/resources/app.asar',
  'C:/Users/liam/AppData/Local/Programs/xinying-director/心影Pro.exe',
].map(file => [file, hash(file)]));
const sourceHashes = fileHashes(repo, inputs), reportFile = path.join(evidence, 'report.json');
const report = { status: 'running', startedAt: new Date().toISOString(), sourceHashes, installedHashes, steps: [],
  scope: 'Source regression and compiled renderer/preload/IPC/service/worker/SQLite. All remote contracts, OAuth, runtime uploads and receipts are synthetic. Diagnostics do not establish live material mapping, original-session fidelity, installed build, Mac or full-goal acceptance.',
  packaged: false, installed: false, published: false, productionMainStarted: false };
const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
save();
const freeC = () => {
  const stat = fs.statfsSync('C:/', { bigint: true }), free = stat.bavail * stat.bsize;
  assert.ok(free >= 4n * 1024n ** 3n, 'C: must retain at least 4 GiB');
  return String(free);
};
const check = () => {
  assertFileHashes(repo, sourceHashes);
  for (const [file, expected] of Object.entries(installedHashes)) assert.equal(hash(file), expected);
  freeC();
};
const env = { XINYING_DISABLE_AUTO_UPDATE: '1' };
for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH', 'ComSpec', 'PATHEXT']) if (process.env[key]) env[key] = process.env[key];
async function run(name, args) {
  check();
  const startedAt = new Date().toISOString(), log = path.join(evidence, name + '.log'), fd = fs.openSync(log, 'wx');
  console.log('Starting ' + name);
  let exit;
  try {
    const child = spawn(process.execPath, args, { cwd: repo, env, windowsHide: true, stdio: ['ignore', fd, fd] });
    exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
  } finally { fs.closeSync(fd); }
  report.steps.push({ name, startedAt, finishedAt: new Date().toISOString(), exit, log, sha256: hash(log) });
  save();
  assert.deepEqual(exit, { code: 0, signal: null }, name + ' failed; retained log: ' + log);
  check();
  console.log('Passed ' + name);
}
try {
  report.freeCBefore = freeC(); save();
  const tsc = path.join(repo, 'node_modules/typescript/bin/tsc');
  for (const [name, project] of [['renderer', 'tsconfig.json'], ['main', 'tsconfig.main.json'], ['mcp', 'tsconfig.mcp.json']]) {
    await run('typecheck-' + name, [tsc, '-p', project, '--noEmit']);
  }
  await run('compile-main', [tsc, '-p', 'tsconfig.main.json']);
  await run('compile-mcp', [tsc, '-p', 'tsconfig.mcp.json']);
  await run('compile-renderer', [path.join(repo, 'node_modules/vite/bin/vite.js'), 'build']);
  report.compiledHashes = fileHashes(repo, ['dist', 'dist-electron'].flatMap(walk)); save();
  const full = path.join(evidence, 'full-regression.json');
  await run('full-regression', [path.join(repo, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=json', '--outputFile=' + full]);
  const results = JSON.parse(fs.readFileSync(full, 'utf8'));
  assert.equal(results.success, true);
  assert.equal(results.testResults.length, 268);
  assert.equal(results.numTotalTests, 5087);
  assert.equal(results.numPassedTests, 5087);
  for (const name of ['numFailedTests', 'numPendingTests', 'numTodoTests']) assert.equal(results[name], 0);
  report.fullRegression = { file: full, sha256: hash(full), files: results.testResults.length, tests: results.numTotalTests }; save();
  for (const [name, script] of [
    ['official-ui', 'verify-official-mcp.mjs'],
    ['prompt-history', 'verify-official-prompt-history.mjs'],
    ['request-contract', 'verify-official-request-contract.mjs'],
    ['create-receipt', 'verify-official-create-receipt.mjs'],
    ['upload-content', 'verify-official-upload-content.mjs'],
  ]) {
    await run(name, [path.join(repo, 'scripts', script)]);
    assertFileHashes(repo, report.compiledHashes);
  }
  check(); assertFileHashes(repo, report.compiledHashes);
  report.status = 'passed'; report.finishedAt = new Date().toISOString(); report.freeCAfter = freeC(); save();
  console.log(JSON.stringify({ report: reportFile, sha256: hash(reportFile), tests: report.fullRegression.tests,
    frozenSources: inputs.length, compiledFiles: Object.keys(report.compiledHashes).length }));
} catch (error) {
  report.status = 'failed'; report.finishedAt = new Date().toISOString(); report.error = String(error.stack ?? error); save();
  throw error;
}
