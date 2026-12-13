import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Read-only audit of program/package files. The only generated output is this
// audit's JSON report; no installation, profile, log or database is modified.
const root = fileURLToPath(new URL('../../', import.meta.url));
assert(process.argv.slice(2).every(argument => argument === '--history-cards'), 'Unknown runtime audit candidate');
const historyCards = process.argv.includes('--history-cards');
const sourceRoot = path.resolve(root, historyCards ? 'test-results/local-floating-history-cards-20261214/win-unpacked' : 'test-results/local-floating-manual-overlap-20261213/win-unpacked');
const installRoot = 'C:\\Users\\liam\\AppData\\Local\\Programs\\xinying-director';
const reportPath = path.join(root, historyCards ? 'artifacts/local-history-cards-replacement-20261214/independent-runtime-comparison.json' : 'artifacts/local-manual-overlap-replacement-20261213/independent-runtime-comparison.json');
const manifestPath = path.join(root, historyCards ? 'test-results/local-floating-history-cards-20261214/normal-package-manifest.json' : 'test-results/local-floating-manual-overlap-20261213/normal-package-manifest.json');
const require = createRequire(path.join(root, 'package.json'));
const asar = require('@electron/asar');
const protectedNames = new Set(['cookies', 'local state', 'login data', 'web data', 'history', 'user-data', 'userdata', '.xinying', 'xinying-pro-pure-mcp-local-preview']);
const deniedRead = /(?:^|[/\\])debug\.log$|\.(?:db|sqlite|sqlite3)$/i;
const ignoredPaths = ['心影Pro.exe', 'resources/app.asar', 'version', 'resources/default_app.asar'];
const ignore = new Set(ignoredPaths);

function ordinary(file, directory) {
  const st = fs.lstatSync(file);
  assert(!st.isSymbolicLink() && (directory ? st.isDirectory() : st.isFile()), `Linked/unexpected program path: ${file}`);
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), `Unexpected real path: ${file}`);
  return st;
}
function walk(dir, base) {
  ordinary(dir, true);
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    assert(!entry.isSymbolicLink(), 'Linked program entry rejected');
    assert(!protectedNames.has(entry.name.toLowerCase()), 'Profile-like program entry rejected without reading');
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full, base) : [{ full, relative: path.relative(base, full).replaceAll('\\', '/') }];
  });
}
async function hash(file) {
  assert(!deniedRead.test(file), 'Log or database read rejected');
  ordinary(file, false);
  const h = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
ordinary(sourceRoot, true); ordinary(installRoot, true); ordinary(manifestPath, false);
assert(!fs.existsSync(reportPath), 'Existing independent report retained');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert(manifest.staticChecksPassed && manifest.normalUserDataProfile && !manifest.previewBootstrap);
assert.equal(manifest.appId, 'com.liambao.xinyingdirector');
const sourceFiles = walk(sourceRoot, sourceRoot), installedFiles = walk(installRoot, installRoot);
const byInstalled = new Map(installedFiles.map(f => [f.relative, f.full]));
const sourceExeSha256 = await hash(path.join(sourceRoot, '心影Pro.exe'));
const sourceAsarSha256 = await hash(path.join(sourceRoot, 'resources/app.asar'));
assert.equal(sourceExeSha256, manifest.exeSha256); assert.equal(sourceAsarSha256, manifest.asarSha256);
const unexpectedDifferences = [], deploymentDifferences = [];
let comparedRuntimeFiles = 0;
for (const source of sourceFiles) {
  if (ignore.has(source.relative)) continue;
  assert(!deniedRead.test(source.relative), 'Candidate log/database entry rejected');
  const installed = byInstalled.get(source.relative);
  if (!installed) { unexpectedDifferences.push({ path: source.relative, reason: 'candidate runtime file missing from installation' }); continue; }
  const [candidateSha256, installedSha256] = await Promise.all([hash(source.full), hash(installed)]);
  comparedRuntimeFiles++;
  if (candidateSha256 !== installedSha256) unexpectedDifferences.push({ path: source.relative, reason: 'runtime hash differs', candidateSha256, installedSha256 });
}
for (const [relative, sourceHash] of [['心影Pro.exe', sourceExeSha256], ['resources/app.asar', sourceAsarSha256]]) {
  const installedHash = await hash(path.join(installRoot, relative));
  if (sourceHash !== installedHash) deploymentDifferences.push({ path: relative, sourceSha256: sourceHash, installedSha256: installedHash });
}
const archive = path.join(sourceRoot, 'resources/app.asar');
const metadata = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'));
assert.equal(metadata.name, 'xinying-director'); assert.equal(metadata.main, 'dist-electron/main/main.js');
assert.equal(metadata.version, manifest.version); assert(!metadata.xinyingLocalPreview);
const archiveEntries = asar.listPackage(archive).map(s => s.replace(/^[/\\]+/, '').replaceAll('\\', '/'));
assert(!archiveEntries.includes('scripts/packaging/ui-liquid-bootstrap.cjs'));
let unpackedFilesVerified = 0;
for (const entry of archiveEntries) {
  // Inspect package entries themselves; do not follow pnpm-style virtual links.
  const entryInfo = asar.statFile(archive, path.normalize(entry), false);
  if (entryInfo.files || !entryInfo.unpacked) continue;
  const outside = path.resolve(archive + '.unpacked', entry);
  assert(outside.startsWith(archive + '.unpacked' + path.sep));
  ordinary(outside, false); unpackedFilesVerified++;
}
const protectedInstallationFiles = [];
for (const relative of ['Uninstall 心影Pro.exe', 'resources/app-update.yml', 'resources/elevate.exe']) {
  const full = path.join(installRoot, relative);
  protectedInstallationFiles.push({ path: relative, present: fs.existsSync(full), sha256: fs.existsSync(full) ? await hash(full) : null });
}
const candidatePaths = new Set(sourceFiles.map(f => f.relative));
const installationOnlyPaths = installedFiles.filter(f => !candidatePaths.has(f.relative)).map(f => f.relative);
const preservedOnly = new Set(['Uninstall 心影Pro.exe', 'resources/app-update.yml', 'resources/elevate.exe', 'debug.log']);
for (const relative of installationOnlyPaths) if (!preservedOnly.has(relative)) unexpectedDifferences.push({ path: relative, reason: 'unreviewed installation-only program file; contents not read' });
const report = {
  schemaVersion: 1, sourceRoot, installRoot, checkedAt: new Date().toISOString(),
  allOtherRuntimeFilesIdentical: unexpectedDifferences.length === 0, unexpectedDifferences,
  sourceExeSha256, sourceAsarSha256, deploymentDifferences,
  comparedRuntimeFiles, totalSourceFiles: sourceFiles.length, ignoredPaths,
  sourceHashesMatchManifest: true,
  ignoredPathReasons: { '心影Pro.exe': 'Explicit two-file deployment allowlist', 'resources/app.asar': 'Explicit two-file deployment allowlist', version: 'Electron distribution marker, not deployed', 'resources/default_app.asar': 'Electron default application, not deployed' },
  normalMetadata: { name: metadata.name, version: metadata.version, main: metadata.main, previewMarkerPresent: Boolean(metadata.xinyingLocalPreview) },
  unpackedFilesVerified, protectedInstallationFiles, installationOnlyPaths,
  profileReadOrCopied: false, debugLogRead: false, databaseRead: false,
  scope: 'Independent read-only SHA-256 comparison of program/package files only; no deployment, launch, termination, credentials, original profile or database access.'
};
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ reportPath, allOtherRuntimeFilesIdentical: report.allOtherRuntimeFilesIdentical, unexpectedDifferences, comparedRuntimeFiles, totalSourceFiles: sourceFiles.length, deploymentDifferences, unpackedFilesVerified, protectedInstallationFiles }, null, 2));
assert.equal(unexpectedDifferences.length, 0, 'Stop: unreviewed runtime difference');
