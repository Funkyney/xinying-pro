import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// Read and execute selected package modules in Node mode, never production main.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(process.argv.length, 3, 'Usage: verify-ai-preview-content.mjs <local-preview-output-directory>');
assert.equal(process.platform, 'win32');
const output = fs.realpathSync(path.resolve(process.argv[2]));
const installers = fs.readdirSync(output).filter(name => /^Xinying-Pro-0\.5\.0-local\.ai-client\.\d+-win-x64\.exe$/.test(name));
assert.equal(installers.length, 1);
const version = installers[0].slice('Xinying-Pro-'.length, -'-win-x64.exe'.length);
const program = path.join(output, 'win-unpacked');
const executable = path.join(program, '心影Pro.exe'), asar = path.join(program, 'resources/app.asar');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hashFile = async file => {
  const digest = createHash('sha256'); for await (const bytes of fs.createReadStream(file)) digest.update(bytes); return digest.digest('hex');
};
const identity = async () => Object.fromEntries(await Promise.all(Object.entries({ installer: path.join(output, installers[0]), executable, asar })
  .map(async ([name, file]) => [name, { bytes: fs.statSync(file).size, sha256: await hashFile(file) }])));
const before = await identity();
const evidence = path.join(output, 'content-' + randomUUID()); fs.mkdirSync(evidence);
const record = value => fs.writeFileSync(path.join(evidence, 'attempt.json'), JSON.stringify(value, null, 2));
record({ status: 'running', version, identity: before });
const env = { ELECTRON_RUN_AS_NODE: '1', PATH: '' };
for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[name]) env[name] = process.env[name];
async function invoke(script, args) {
  const invocation = promisify(execFile)(executable, [script, ...args], { cwd: root, env, windowsHide: true, timeout: 30_000, maxBuffer: 256 * 1024 });
  const closed = new Promise(resolve => invocation.child.once('close', (code, signal) => resolve({ code, signal })));
  const { stdout } = await invocation; assert.deepEqual(await closed, { code: 0, signal: null }); return JSON.parse(stdout.trim());
}
try {
  const content = await invoke(path.join(root, 'scripts/fixtures/ai-preview-content.cjs'), [root, asar, version, executable]);
  assert.equal(content.ok, true); assert.equal(content.version, version); assert.equal(content.executable, executable);
  assert.equal(content.exactModel, 'gpt-6.1-sol'); assert.equal(content.packagedRuntimeDrainAndQuit, true);
  assert.equal(content.actualPackagedEditionContext, true);
  for (const key of ['actualPackagedService', 'mismatchPreservedBinding', 'exactIndependentReadback', 'oneUseConsent', 'workbenchPreserved', 'sqliteReopened']) assert.equal(content.contextRecovery[key], true, key);
  for (const key of ['localPreparationRequests', 'realServiceCalls', 'uploads', 'generations']) assert.equal(content.contextRecovery[key], 0, key);
  assert.equal(content.contextRecovery.syntheticToolCalls, 3); assert.equal(content.contextRecovery.nativeDialogVerified, false);
  for (const [relative, expected] of Object.entries(content.codeHashes)) assert.equal(sha(fs.readFileSync(path.join(root, relative))), expected);
  const transport = await invoke(path.join(root, 'scripts/fixtures/official-transport-reset.cjs'), [root, asar]);
  assert.equal(transport.ok, true); assert.equal(transport.executable, executable);
  assert.equal(transport.compiledModule, path.join(asar, 'dist-electron/main/official-mcp/transport.js'));
  assert.equal(transport.compiledModuleSha256, sha(fs.readFileSync(path.join(root, 'dist-electron/main/official-mcp/transport.js'))));
  assert.equal(transport.automaticReplays, 0); assert.equal(transport.cases.length, 2);
  for (const item of transport.cases) { assert.equal(item.oldSocketClosed, true); assert.equal(item.newSessionConfirmed, true); assert.equal(item.emergencyReleaseUsed, false); }
  assert.deepEqual(await identity(), before, 'Package identity changed during module verification');
  const result = { ok: true, verifiedAt: new Date().toISOString(), version, identity: before, content, transport,
    productionMainStarted: false, installedProfileRead: false, credentialsRead: false, modelCalls: 0, paidCalls: 0,
    scope: 'Actual package EXE/ASAR Node-mode module and real loopback transport probes; not production installation, real OAuth/API/generation or Mac acceptance.' };
  fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  record({ status: 'passed', version }); console.log(JSON.stringify({ evidenceDirectory: evidence, ...result }, null, 2));
} catch (error) { record({ status: 'failed', version, error: String(error.stack ?? error), output: String(error.stderr ?? '').slice(-8192) }); throw error; }
