import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createBuildEnvironment, verifyLicenseSources } from './ui-opensource-windows.mjs';
import { auditBusinessSources, auditDependencyChanges, auditLiquiRegistry } from '../qa/opensource-ui-audit.mjs';

const require = createRequire(import.meta.url);
const asar = require('@electron/asar');
const root = fileURLToPath(new URL('../../', import.meta.url));
const base = require('../../package.json');
const fixes = process.argv.includes('--fixes');
const homeQuick = process.argv.includes('--home-quick');
const manualOverlap = process.argv.includes('--manual-overlap');
const historyCards = process.argv.includes('--history-cards');
assert([fixes, homeQuick, manualOverlap, historyCards].filter(Boolean).length <= 1, 'Choose one explicit candidate');
const configFile = historyCards ? 'scripts/packaging/local-floating-history-cards.cjs' : manualOverlap ? 'scripts/packaging/local-floating-manual-overlap.cjs' : homeQuick ? 'scripts/packaging/local-floating-home-quick.cjs' : fixes ? 'scripts/packaging/local-floating-fixes.cjs' : 'scripts/packaging/local-floating-replacement.cjs';
const config = require(path.join(root, configFile));
const output = path.join(root, config.directories.output);
const evidence = path.join(root, historyCards ? 'artifacts/local-history-cards-replacement-20261214' : manualOverlap ? 'artifacts/local-manual-overlap-replacement-20261213' : homeQuick ? 'artifacts/local-home-quick-replacement-20261213' : fixes ? 'artifacts/floating-ui-fixes-20261213' : 'artifacts/local-ui-replacement-20261213');
const cache = path.join(root, 'artifacts/ui-liquid-dsh-preflight-2PJy67');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sha = file => digest(fs.readFileSync(file));
const rel = file => path.relative(root, file).replaceAll('\\', '/');
function ordinary(file, directory = false) {
  const st = fs.lstatSync(file);
  assert(!st.isSymbolicLink() && (directory ? st.isDirectory() : st.isFile()), `Unexpected filesystem target: ${file}`);
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase());
}
function walk(dir) {
  ordinary(dir, true);
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    assert(!e.isSymbolicLink());
    const file = path.join(dir, e.name);
    return e.isDirectory() ? walk(file) : [file];
  });
}
function identity() {
  assert.equal(process.platform, 'win32'); assert.equal(process.arch, 'x64');
  assert.equal(config.appId, base.build.appId);
  assert.equal(config.productName, base.build.productName);
  assert.equal(base.main, 'dist-electron/main/main.js');
  assert.equal(config.extraMetadata.main, base.main);
  assert(!config.extraMetadata.xinyingLocalPreview);
  assert.equal(config.publish, null);
  assert.equal(config.beforePack, base.build.beforePack); assert.equal(config.afterPack, base.build.afterPack);
  assert.deepEqual(config.files, base.build.files);
  assert.deepEqual(config.asarUnpack, base.build.asarUnpack);
  assert.deepEqual(config.extraResources, base.build.extraResources);
  assert.deepEqual(config.win.extraResources, base.build.win.extraResources);
  assert(output.startsWith(path.join(root, 'test-results') + path.sep));
  return { appId: config.appId, productName: config.productName, version: base.version, main: base.main,
    previewBootstrap: false, normalUserDataProfile: true, published: false, installedByBuilder: false };
}
function audit() {
  return { business: auditBusinessSources(), dependencies: auditDependencyChanges(), liqui: auditLiquiRegistry() };
}
async function build() {
  const id = identity(); assert(!fs.existsSync(output), 'Existing output retained; choose an explicit new output instead');
  ordinary(evidence, true); ordinary(cache, true);
  const audits = audit(), licenses = verifyLicenseSources();
  const files = [...['dist', 'dist-electron', 'config'].flatMap(d => walk(path.join(root, d))),
    ...['package.json', 'package-lock.json', configFile, 'scripts/packaging/before-pack.cjs', 'scripts/packaging/after-pack.cjs'].map(f => path.join(root, f))];
  const inputs = files.map(f => ({ path: rel(f), sha256: sha(f) }));
  const run = fs.mkdtempSync(path.join(evidence, 'normal-build-'));
  const npm = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'); ordinary(npm);
  const args = [npm, 'exec', '--offline', '--', 'electron-builder', '--win', '--x64', '--dir', '--config', configFile, '--publish', 'never'];
  const report = { ...id, startedAt: new Date().toISOString(), inputs, audits, licenses, exitCode: null,
    profileReadOrCopied: false, executableLaunched: false };
  const save = () => fs.writeFileSync(path.join(run, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  save(); const log = fs.createWriteStream(path.join(run, 'builder.log'), { flags: 'wx' });
  try {
    report.exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, args, { cwd: root, env: createBuildEnvironment(process.env, cache, run), windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'] });
      for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { log.write(bytes); process.stdout.write(bytes); });
      child.once('error', reject); child.once('close', resolve);
    });
  } finally {
    await new Promise(resolve => log.end(resolve));
    report.finishedAt = new Date().toISOString();
    report.inputsUnchanged = inputs.every(i => sha(path.join(root, i.path)) === i.sha256); save();
  }
  assert.equal(report.exitCode, 0); assert(report.inputsUnchanged, 'Compiled inputs changed during build');
  console.log(JSON.stringify({ built: true, output: rel(output), evidence: rel(run), installed: false, published: false }));
}
async function verify() {
  const id = identity(), folder = path.join(output, 'win-unpacked'); ordinary(folder, true);
  const exe = path.join(folder, `${config.productName}.exe`); ordinary(exe);
  const archive = path.join(folder, 'resources/app.asar'); ordinary(archive);
  const meta = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'));
  assert.equal(meta.name, base.name); assert.equal(meta.version, base.version); assert.equal(meta.main, base.main);
  assert(!meta.xinyingLocalPreview, 'Preview metadata cannot be installed');
  const entries = new Set(asar.listPackage(archive).map(s => s.replace(/^[/\\]+/, '').replaceAll('\\', '/')));
  assert(!entries.has('scripts/packaging/ui-liquid-bootstrap.cjs'));
  const compiled = ['dist', 'dist-electron', 'config'].flatMap(d => walk(path.join(root, d))).map(file => {
    const name = rel(file), hash = sha(file); assert(entries.has(name));
    assert.equal(digest(asar.extractFile(archive, path.normalize(name))), hash, `Compiled mismatch: ${name}`);
    return { path: name, sha256: hash };
  });
  for (const license of verifyLicenseSources()) assert.equal(digest(asar.extractFile(archive, path.normalize(license.packaged))), license.sha256);
  for (const item of [...base.build.extraResources, ...base.build.win.extraResources]) ordinary(path.join(folder, 'resources', item.to), true);
  const media = require(path.join(root, 'dist-electron/main/ai/media-binaries.js'));
  const python = require(path.join(root, 'dist-electron/main/ai/python-runtime.js'));
  await media.verifyAiMediaBundle(path.join(folder, 'resources/media-tools'), 'win32-x64');
  python.verifyAiPythonBundle(path.join(folder, 'resources/python-runtime'), 'win32-x64');
  const report = { ...id, verifiedAt: new Date().toISOString(), staticChecksPassed: true, compiled, compiledCount: compiled.length,
    asarSha256: sha(archive), exeSha256: sha(exe), audits: audit(), executableLaunched: false,
    runtimeOrVisualAcceptance: false, macTested: false, profileReadOrCopied: false };
  fs.writeFileSync(path.join(output, 'normal-package-manifest.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ staticChecksPassed: true, normalStartup: true, compiledCount: compiled.length, output: rel(output), installed: false }));
}
if (process.argv[2] === '--build') await build();
else if (process.argv[2] === '--verify') await verify();
else throw new Error('Use --build or --verify explicitly. This script never installs or launches.');
