import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

assert.equal(process.platform, 'win32', 'This probe proves Windows volumes, not Mac');
assert.equal(process.argv.length, 4, 'Usage: node scripts/verify-ai-file-volumes.mjs --destination-root <existing-second-volume-folder>');
assert.equal(process.argv[2], '--destination-root');
const destinationRoot = fs.realpathSync(process.argv[3]);
assert.ok(fs.statSync(destinationRoot).isDirectory());
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url), electron = require('electron');
const nonce = randomUUID();
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'xinying-file-volumes-'));
const destination = fs.mkdtempSync(path.join(destinationRoot, 'file-volumes-'));
assert.notEqual(path.parse(root).root.toLowerCase(), path.parse(destination).root.toLowerCase());
const marker = JSON.stringify({ kind: 'xinying-file-volumes', nonce });
for (const directory of [root, destination]) fs.writeFileSync(path.join(directory, 'fixture-identity.json'), marker, { flag: 'wx' });
const resultDirectory = path.join(repo, 'test-results', `ai-file-volumes-${nonce}`); fs.mkdirSync(resultDirectory);
const inputs = [
  'src/main/ai/workspace-files.ts', 'src/main/ai/file-snapshot-publish.ts', 'src/main/ai/workspace.ts',
  'src/main/ai/workspace-folders.ts', 'src/main/ai/permissions.ts', 'src/main/ai/file-operation-schema.ts',
  'src/main/ai/cancellation.ts', 'src/main/ai/store.ts', 'src/core/database.ts',
  'src/shared/ai-contracts.ts', 'tests/ai-workspace-files.test.ts', 'tests/ai-workspace-folders.test.ts',
  'scripts/fixtures/ai-file-volumes.cjs', 'scripts/verify-ai-file-volumes.mjs',
  'dist-electron/main/ai/workspace-files.js', 'dist-electron/main/ai/file-snapshot-publish.js',
  'dist-electron/main/ai/workspace.js', 'dist-electron/main/ai/workspace-folders.js',
  'dist-electron/main/ai/permissions.js', 'dist-electron/main/ai/file-operation-schema.js',
  'dist-electron/main/ai/cancellation.js', 'dist-electron/main/ai/store.js', 'dist-electron/core/database.js',
];
const hashes = () => Object.fromEntries(inputs.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(repo, file))).digest('hex')]));
const inputHashes = hashes();
const startedAt = new Date().toISOString();
const env = { PATH: '', ELECTRON_RUN_AS_NODE: '1' };
for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[name]) env[name] = process.env[name];
const execution = spawn(electron, [path.join(repo, 'scripts/fixtures/ai-file-volumes.cjs'), root, destination, nonce], { cwd: repo, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '', stderr = '', timedOut = false;
const timer = setTimeout(() => { timedOut = true; execution.kill(); }, 55_000);
execution.stdout.on('data', chunk => { stdout += chunk; }); execution.stderr.on('data', chunk => { stderr += chunk; });
execution.on('error', error => { stderr += error.message; });
const exit = await new Promise(resolve => execution.once('close', (code, signal) => resolve({ code, signal })));
clearTimeout(timer);
fs.writeFileSync(path.join(resultDirectory, 'stdout.log'), stdout, { flag: 'wx' });
fs.writeFileSync(path.join(resultDirectory, 'stderr.log'), stderr, { flag: 'wx' });
let result = null;
try { result = JSON.parse(stdout.trim()); } catch { /* Retain failure output and roots for inspection. */ }
const afterHashes = hashes();
const unchanged = JSON.stringify(afterHashes) === JSON.stringify(inputHashes);
const report = { startedAt, verifiedAt: new Date().toISOString(), exit, timedOut, result, inputHashes, inputsUnchanged: unchanged,
  root, destination, syntheticArtifactsRetained: true, scope: 'Real local cross-volume file service/SQLite; synthetic-only grants and approvals. No user-profile/credentials/model/platform/native recycle.', fullGoalComplete: false };
fs.writeFileSync(path.join(resultDirectory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ report: path.join(resultDirectory, 'report.json'), exit, timedOut, result, inputsUnchanged: unchanged }, null, 2));
assert.equal(unchanged, true, 'Verifier inputs changed during execution');
assert.equal(timedOut, false, 'Cross-volume fixture timed out; artifacts retained');
assert.equal(result?.ok, true, 'Cross-volume file operations incomplete; artifacts retained');
assert.equal(exit.code, 0);
