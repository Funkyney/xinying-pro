// Lifecycle fixture only: no interpreter, network, platform or user profiles.
const fs = require('node:fs');
const path = require('node:path');
const { workerData: input, parentPort } = require('node:worker_threads');
const mode = fs.readFileSync(path.join(input.stateRoot, 'fixture-mode.txt'), 'utf8');
fs.appendFileSync(path.join(input.stateRoot, 'fixture-starts.jsonl'), JSON.stringify({ env: process.env, argv: process.execArgv }) + '\n');
if (mode === 'wait-cancel') {
  const poll = setInterval(() => {
    if (!Atomics.load(new Int32Array(input.cancellation), 0)) return;
    clearInterval(poll);
    fs.writeFileSync(path.join(input.stateRoot, 'fixture-cancel-observed'), 'true');
    setTimeout(() => {
      fs.writeFileSync(path.join(input.stateRoot, 'fixture-exit'), 'true');
      parentPort.postMessage({ ok: false, error: 'fixture cooperatively stopped' });
    }, 160);
  }, 5);
} else if (mode === 'success-linger') {
  parentPort.postMessage({ ok: true });
  fs.writeFileSync(path.join(input.stateRoot, 'fixture-message'), 'true');
  setTimeout(() => fs.writeFileSync(path.join(input.stateRoot, 'fixture-exit'), 'true'), 160);
} else if (mode === 'bad-exit') {
  parentPort.postMessage({ ok: true }); process.exitCode = 7;
} else if (mode === 'double') {
  parentPort.postMessage({ ok: true }); parentPort.postMessage({ ok: true });
} else if (mode === 'error') {
  throw Error('fixture worker failure');
} else if (mode === 'rejected') {
  parentPort.postMessage({ ok: false, error: 'fixture archive rejected' });
} else if (mode !== 'no-message') throw Error('unknown fixture mode');
