const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const [root, temporary] = process.argv.slice(2);
assert.ok(process.versions.electron);
assert.match(path.basename(temporary), /^xinying-official-runtime-process-/);
const source = path.join(root, 'scripts/fixtures/official-runtime-child.cjs');
const host = path.join(root, 'dist-electron/main/official-mcp/runtime-host.js');
const originalSpawn = childProcess.spawn, children = [];
globalThis.fetch = async () => { throw Error('NO NETWORK'); };
childProcess.spawn = (command, args, options) => {
  assert.equal(command, process.execPath); assert.equal(args[0], host); assert.equal(args[1], source);
  assert.ok(['success', 'failure', 'explicit-exit', 'held-parent'].includes(args[2])); assert.equal(args[3], temporary);
  assert.equal(options.cwd, temporary); assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
  assert.equal(options.env.IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION, '1');
  assert.deepEqual(options.stdio, ['pipe', 'pipe', 'pipe', 'ipc']);
  const record = { mode: args[2], exit: false, close: false, proof: null };
  const child = originalSpawn(command, args, options); children.push(record);
  child.once('exit', () => { record.exit = true; }); child.once('close', () => { record.close = true; });
  child.on('message', message => { assert.equal(record.proof, null); record.proof = message; });
  return child;
};
const { runOfficialRuntimeProcess } = require(path.join(root, 'dist-electron/main/official-mcp/runtime-process.js'));
const { AppQuitCoordinator } = require(path.join(root, 'dist-electron/main/app-quit.js'));
async function until(condition, label) {
  const deadline = Date.now() + 10_000;
  while (!condition()) { if (Date.now() > deadline) throw Error('Synthetic process did not reach: ' + label); await delay(10); }
}
async function main() {
  const success = await runOfficialRuntimeProcess(source, ['success', temporary], '', 5000, temporary);
  assert.equal(success, '{"name":"合成🙂","material_id":42}'); assert.equal(children[0].close, true);
  assert.deepEqual(children[0].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
  let failed;
  try { await runOfficialRuntimeProcess(source, ['failure', temporary], '', 5000, temporary); }
  catch (error) { failed = error; }
  assert.equal(failed.code, 'OFFICIAL_RUNTIME_FAILED'); assert.equal(children[1].close, true);
  assert.ok(!String(failed).includes('synthetic-private-stderr'));
  assert.deepEqual(children[1].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
  assert.equal(await runOfficialRuntimeProcess(source, ['explicit-exit', temporary], '', 5000, temporary), 'explicit completion');
  assert.deepEqual(children[2].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
  let settled = false;
  const outcome = runOfficialRuntimeProcess(source, ['held-parent', temporary], '', 2000, temporary)
    .then(() => { throw Error('A late material ID must not turn a timeout into success'); }, error => { settled = true; return error; });
  const events = [];
  const coordinator = new AppQuitCoordinator({ prepare: () => { events.push('prepare'); }, drain: async () => { await outcome; events.push('drained'); },
    finalize: () => { assert.equal(children[3].close, true); events.push('finalize'); }, quit: () => { events.push('quit'); }, failed: () => { throw Error('Unexpected quit failure'); } });
  coordinator.beforeQuit({ preventDefault() { events.push('prevented'); } });
  try {
    await until(() => fs.existsSync(path.join(temporary, 'descendant-started.json')), 'known descendant live');
    const pid = JSON.parse(fs.readFileSync(path.join(temporary, 'descendant-started.json'), 'utf8')).pid;
    assert.ok(Number.isSafeInteger(pid) && pid > 0); process.kill(pid, 0);
    assert.equal(children[3].close, false); assert.equal(settled, false); assert.equal(coordinator.canClose, false);
    assert.deepEqual(events, ['prevented', 'prepare']);
    assert.equal((await outcome).code, 'OFFICIAL_RUNTIME_TIMEOUT');
    assert.deepEqual(children[3].proof, { type: 'runtime-closed', started: 1, closed: 1, stopped: true });
    await until(() => events.at(-1) === 'quit', 'quit after actual close');
    assert.deepEqual(events, ['prevented', 'prepare', 'drained', 'finalize', 'quit']);
    assert.equal(children.length, 4); assert.ok(children.every(child => child.close));
    await until(() => { try { process.kill(pid, 0); return false; } catch (error) { assert.equal(error.code, 'ESRCH'); return true; } }, 'descendant truly exited');
    const modules = ['src/main/official-mcp/runtime-host.ts', 'src/main/official-mcp/runtime-process.ts', 'src/main/official-mcp/runtime.ts',
      'src/main/official-mcp/service.ts', 'src/main/main.ts', 'tests/official-runtime-process.test.ts',
      'scripts/fixtures/official-runtime-child.cjs', 'scripts/fixtures/official-runtime-process.cjs', 'scripts/verify-official-runtime-process.mjs',
      'dist-electron/main/official-mcp/runtime-host.js', 'dist-electron/main/official-mcp/runtime-process.js',
      'dist-electron/main/official-mcp/runtime.js', 'dist-electron/main/official-mcp/service.js', 'dist-electron/main/main.js', 'dist-electron/main/app-quit.js'];
    const sourceHashes = Object.fromEntries(modules.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
    return { ok: true, verifiedAt: new Date().toISOString(), electron: process.versions.electron, platform: process.platform,
      sourceHashes, hostCloseAndChildProofObserved: true, officialLauncherTopologySimulated: true, descendantGone: true,
      appQuitWaitedForClose: true, utf8SplitPreserved: true, rawStderrSuppressed: true, timeoutNeverBecameSuccess: true,
      explicitExitProofObserved: true, releaseUsedBeforeOutcome: fs.existsSync(path.join(temporary, 'release-descendant')),
      spawns: children.length, automaticReplays: 0, productionMainStarted: false, installedProfileRead: false,
      officialRuntimeExecuted: false, realServiceCalls: 0, macDeviceVerified: false };
  } finally {
    // Release only this attempt's known synthetic child; do not kill any user
    // process or remove profile directories, even if an assertion failed.
    if (!fs.existsSync(path.join(temporary, 'release-descendant'))) fs.writeFileSync(path.join(temporary, 'release-descendant'), 'failed attempt release', { flag: 'wx' });
    await outcome.catch(() => undefined);
  }
}
main().then(result => { childProcess.spawn = originalSpawn; console.log(JSON.stringify(result)); }, error => {
  childProcess.spawn = originalSpawn; console.error(error); process.exitCode = 1;
});
