import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { validatePackagedUploadReport } from './lib/packaged-upload-evidence.mjs';

// Same-package native file handoff. Never install or start production main.
assert.equal(process.argv.length, 3, 'Usage: verify-ai-packaged-upload.mjs <local-preview-output-directory>');
assert.equal(process.platform, 'win32');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = fs.realpathSync(path.resolve(process.argv[2]));
const names = fs.readdirSync(output).filter(name => /^Xinying-Pro-0\.5\.0-local\.ai-client\.\d+-win-x64\.exe$/.test(name));
assert.equal(names.length, 1, 'Require one explicit local AI preview installer, never a production release');
const executable = path.join(output, 'win-unpacked/心影Pro.exe'), asar = path.join(output, 'win-unpacked/resources/app.asar');
const hash = async file => { const digest = createHash('sha256'); for await (const bytes of fs.createReadStream(file)) digest.update(bytes); return digest.digest('hex'); };
const identity = async () => Object.fromEntries(await Promise.all(Object.entries({ installer: path.join(output, names[0]), executable, asar }).map(async ([name, file]) => {
  const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink()); return [name, { bytes: stat.size, sha256: await hash(file) }];
})));
const before = await identity();
const scripts = ['scripts/verify-ai-packaged-upload.mjs', 'scripts/fixtures/ai-packaged-upload.cjs', 'scripts/fixtures/ai-packaged-upload-main.cjs', 'scripts/lib/packaged-upload-evidence.mjs'];
const sourceHashes = Object.fromEntries(await Promise.all(scripts.map(async name => [name, await hash(path.join(root, name))])));
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'xinying-packaged-upload-'));
const evidence = path.join(output, 'upload-' + randomUUID()); fs.mkdirSync(evidence);
const record = (status, extra = {}) => fs.writeFileSync(path.join(evidence, 'attempt.json'), JSON.stringify({ status, temporary, identity: before, sourceHashes, ...extra }, null, 2));
const env = { ELECTRON_RUN_AS_NODE: '1', PATH: '' };
for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[name]) env[name] = process.env[name];
// Playwright's Windows launcher needs cmd.exe in its parent process. The
// disposable Chromium host below still receives a separate empty-PATH env.
assert.ok(env.SystemRoot && path.isAbsolute(env.SystemRoot));
env.PATH = path.join(env.SystemRoot, 'System32'); env.ComSpec = path.join(env.PATH, 'cmd.exe');
record('running');
try {
  const invocation = promisify(execFile)(executable, [path.join(root, 'scripts/fixtures/ai-packaged-upload.cjs'), root, asar, executable, temporary],
    { cwd: temporary, env, windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
  const closed = new Promise(resolve => invocation.child.once('close', (code, signal) => resolve({ code, signal })));
  const { stdout } = await invocation; const exit = await closed; assert.deepEqual(exit, { code: 0, signal: null });
  const result = JSON.parse(stdout.trim());
  validatePackagedUploadReport(result);
  for (const [name, expected] of Object.entries(result.moduleHashes)) assert.equal(await hash(path.join(root, name)), expected, 'Stale package module: ' + name);
  for (const [name, expected] of Object.entries(sourceHashes)) assert.equal(await hash(path.join(root, name)), expected, 'Changed verification input: ' + name);
  assert.deepEqual(await identity(), before, 'Package identity changed');
  const report = { ...result, verifiedAt: new Date().toISOString(), identity: before, sourceHashes, exit, temporary,
    scope: 'Actual local-preview EXE Node mode and original ASAR upload/adapter/core modules, byte-identical disposable Chromium host, real local-path CDP selection and synthetic DOM/receipt. Model selection, generation parameters, audit and checkpoint are fixture responses. Not actual media approval, website upload, official MCP, paid generation, production UI, installation or Mac acceptance.' };
  fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  record('passed', { reportSha256: await hash(path.join(evidence, 'report.json')) });
  console.log(JSON.stringify({ evidenceDirectory: evidence, ...report }, null, 2));
} catch (error) {
  record('failed', { error: String(error.stack ?? error), diagnostic: String(error.stderr ?? '').slice(-16_384) }); throw error;
}
// Keep each synthetic attempt and all prior package evidence; no deletion.
