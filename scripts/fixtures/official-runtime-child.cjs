// Synthetic process only. No SDK, authentication, platform or network access.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const [mode, temporary] = process.argv.slice(2);
assert.ok(path.isAbsolute(temporary));
assert.match(path.basename(temporary), /^xinying-official-runtime-process-/);
assert.equal(process.env.ELECTRON_RUN_AS_NODE, '1');
assert.equal(process.env.IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION, '1');
if (mode === 'success') {
  const bytes = Buffer.from('{"name":"合成🙂","material_id":42}', 'utf8');
  const split = bytes.indexOf(Buffer.from('🙂')) + 1;
  process.stdout.write(bytes.subarray(0, split));
  setTimeout(() => process.stdout.end(bytes.subarray(split)), 20);
} else if (mode === 'failure') {
  process.stderr.write('synthetic-private-stderr-must-not-escape');
  process.exitCode = 7;
} else if (mode === 'explicit-exit') {
  process.stdout.write('explicit completion', () => process.exit(0));
} else if (mode === 'held-parent') {
  const child = spawn(process.execPath, [__filename, 'held-descendant', temporary], { windowsHide: true, shell: false, stdio: 'inherit', env: process.env });
  child.once('error', () => { process.exitCode = 1; });
  // Loaded inside Pro's host, this matches launcher -> native topology without
  // signal forwarding; host ownership must stop and wait for the child itself.
  child.once('exit', () => { process.exitCode = 0; });
} else if (mode === 'held-descendant') {
  fs.writeFileSync(path.join(temporary, 'descendant-started.json'), JSON.stringify({ pid: process.pid }), { flag: 'wx' });
  const interval = setInterval(() => {
    if (!fs.existsSync(path.join(temporary, 'release-descendant'))) return;
    clearInterval(interval);
    process.stdout.end('{"material_id":42}');
  }, 10);
} else throw Error('Unexpected synthetic child mode');
