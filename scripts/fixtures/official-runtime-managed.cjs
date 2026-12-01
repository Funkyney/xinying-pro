const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const childProcess = require('node:child_process');
const [root, temporary, productRoot = root] = process.argv.slice(2);
assert.ok(process.versions.electron);
assert.ok(Number(process.versions.node.split('.')[0]) >= 22);
assert.match(path.basename(temporary), /^xinying-official-managed-/);
assert.equal(process.env.PATH, '');
globalThis.fetch = async () => { throw Error('NO PLATFORM REQUESTS'); };
const native = path.join(productRoot, 'dist-electron/main/official-mcp/runtime-native.js');
const host = path.join(productRoot, 'dist-electron/main/official-mcp/runtime-host.js');
const originalGet = https.get, originalSpawn = childProcess.spawn;
const children = [], downloads = [];
https.get = function(url, options, callback) {
  assert.equal(url.origin, 'https://blueai-avp-agent-skills.tos-cn-beijing.volces.com');
  assert.match(url.pathname, /\/plugin-center\/ideaswork-cli\/native\/release\/2026\.1125\.151229\/ideaswork-windows-amd64\.exe$/);
  assert.equal(url.search, ''); assert.equal(url.username, ''); assert.equal(url.password, '');
  assert.deepEqual(options.headers, { 'User-Agent': 'XinyingPro-managed-runtime' });
  downloads.push({ origin: url.origin, pathname: url.pathname });
  return Reflect.apply(originalGet, this, [url, options, callback]);
};
childProcess.spawn = function(command, args, options) {
  assert.equal(command, process.execPath); assert.equal(args[0], host); assert.equal(args[1], native);
  assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
  assert.equal(options.env.IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION, '1');
  assert.equal(options.env.IDEASWORK_RUNTIME_LEASE, undefined); assert.equal(options.env.IDEASWORK_RUNTIME_ENDPOINT, undefined);
  assert.equal(options.env.PATH, '');
  assert.ok(args[2].startsWith(temporary + path.sep));
  assert.ok(['version --json', 'material upload --help', 'login'].includes(args.slice(3).join(' ')));
  const record = { command: args.slice(3).join(' '), close: false, proof: null };
  const child = Reflect.apply(originalSpawn, this, [command, args, options]); children.push(record);
  child.once('close', () => { record.close = true; });
  child.on('message', message => { assert.equal(record.proof, null); record.proof = message; });
  return child;
};
const { OfficialRuntime } = require(path.join(productRoot, 'dist-electron/main/official-mcp/runtime.js'));
const { OfficialRuntimeInstallation, verifyOfficialRuntimeBinary } = require(path.join(productRoot, 'dist-electron/main/official-mcp/runtime-installation.js'));
const { runOfficialRuntimeProcess } = require(path.join(productRoot, 'dist-electron/main/official-mcp/runtime-process.js'));
async function main() {
  const runtime = new OfficialRuntime(temporary), installation = new OfficialRuntimeInstallation(temporary);
  assert.equal(await runtime.available(), false); assert.equal(downloads.length, 0); assert.equal(children.length, 0);
  const first = runtime.install(), second = runtime.install(); assert.equal(first, second);
  await first; await runtime.drain(); assert.equal(await runtime.available(), true);
  assert.equal(downloads.length, 1); assert.equal(children.length, 2);
  const original = fs.readFileSync(installation.binary);
  verifyOfficialRuntimeBinary(installation.binary);
  const hash = crypto.createHash('sha256').update(original).digest('hex');
  assert.equal(hash, installation.artifact.sha256); assert.equal(original.length, installation.artifact.size);
  await runtime.install(); await runtime.drain(); assert.equal(downloads.length, 1); assert.equal(children.length, 4);
  assert.ok(children.every(child => child.close && child.proof?.started === 1 && child.proof.closed === 1 && !child.proof.stopped));
  // The wrapper must reject CLI authentication before even starting the real
  // binary. No login command is ever sent to the upstream executable.
  await assert.rejects(runOfficialRuntimeProcess(native, [installation.binary, 'login'], '', 15_000, installation.directory), { code: 'OFFICIAL_RUNTIME_FAILED' });
  assert.deepEqual(children[4].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
  const changed = Buffer.from(original); changed[0] ^= 1; fs.writeFileSync(installation.binary, changed);
  try {
    await assert.rejects(runtime.install(), { code: 'OFFICIAL_RUNTIME_INVALID' });
    assert.equal(downloads.length, 1); assert.equal(children.length, 5);
    await assert.rejects(runOfficialRuntimeProcess(native, [installation.binary, 'version', '--json'], '', 15_000, installation.directory), { code: 'OFFICIAL_RUNTIME_FAILED' });
    assert.deepEqual(children[5].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
    assert.equal(await runtime.available(), false);
    assert.equal(downloads.length, 1); assert.equal(children.length, 6);
  } finally { fs.writeFileSync(installation.binary, original); }
  verifyOfficialRuntimeBinary(installation.binary); await runtime.drain();
  assert.ok(children.every(child => child.close));
  return { ok: true, at: new Date().toISOString(), electron: process.versions.electron, node: process.versions.node,
    actualUpstreamRuntimeVersionAndLeaseHelp: true, officialArtifactBytes: original.length, officialArtifactSha256: hash,
    emptySystemPath: true, explicitProPrivateRoot: true, downloads: downloads.length, children,
    actualUpstreamExecutions: 4, credentiallessProbesOnly: true, cliLoginDeniedBeforeNativeSpawn: true,
    corruptRuntimeDeniedBeforeNativeSpawn: true, corruptedBinaryPreservedUntilFixtureRestoration: true,
    npmOrSystemNodeExecuted: false, productionMainStarted: false, productionDataRead: false, actualPackagedModules: productRoot !== root,
    runtimeLeases: 0, materialUploads: 0, modelRequests: 0, platformBusinessCalls: 0, macDeviceVerified: false };
}
main().then(result => { https.get = originalGet; childProcess.spawn = originalSpawn; console.log(JSON.stringify(result)); }, error => {
  https.get = originalGet; childProcess.spawn = originalSpawn; console.error(error); process.exitCode = 1;
});
