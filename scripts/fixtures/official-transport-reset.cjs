// Compiled transport + real Electron fetch, confined to our loopback server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const [root, compiledRoot = root] = process.argv.slice(2);
assert.ok(process.versions.electron); assert.ok(path.isAbsolute(root)); assert.ok(path.isAbsolute(compiledRoot));
const compiledModule = path.join(compiledRoot, 'dist-electron/main/official-mcp/transport.js');
const { OfficialMcpTransport, OFFICIAL_MCP_URL } = require(compiledModule);
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }
async function verify(contentType) {
  const started = deferred(), socketClosed = deferred(), calls = [];
  let held, initializations = 0, releaseUsed = false;
  const server = http.createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, 'Bearer synthetic-local-only');
      const chunks = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      calls.push({ method: body.method, name: body.params?.name });
      if (body.method === 'initialize') {
        response.setHeader('mcp-session-id', `synthetic-session-${++initializations}`);
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ id: body.id, result: { protocolVersion: '2025-03-26' } }));
      } else if (body.method === 'notifications/initialized') response.writeHead(202).end();
      else if (body.params.name === 'synthetic-held-read') {
        held = response; response.setHeader('Content-Type', contentType); response.flushHeaders();
        response.write(contentType === 'application/json' ? '{"id":' : 'event: message\ndata: {"id":');
        response.once('close', () => socketClosed.resolve()); started.resolve();
      } else {
        assert.equal(body.params.name, 'synthetic-fresh-read');
        assert.equal(request.headers['mcp-session-id'], 'synthetic-session-2');
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ id: body.id, result: { structuredContent: { fresh: true } } }));
      }
    } catch { response.writeHead(500).end(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const local = `http://127.0.0.1:${server.address().port}/mcp`;
  const transport = new OfficialMcpTransport(async () => 'synthetic-local-only', (url, init) => { assert.equal(url, OFFICIAL_MCP_URL); return fetch(local, init); });
  let release;
  try {
    const previous = transport.callTool('synthetic-held-read').then(() => { throw Error('Old result accepted'); }, error => error);
    await started.promise; transport.reset(); const fresh = transport.callTool('synthetic-fresh-read'); void fresh.catch(() => undefined);
    release = setTimeout(() => { releaseUsed = true; held?.end(); }, 2000);
    assert.equal((await previous).code, 'OFFICIAL_MCP_CONNECTION_CHANGED');
    assert.deepEqual(await fresh, { fresh: true }); await socketClosed.promise;
    assert.equal(initializations, 2); assert.equal(releaseUsed, false);
    assert.equal(calls.filter(call => call.name === 'synthetic-held-read').length, 1);
    assert.equal(calls.filter(call => call.name === 'synthetic-fresh-read').length, 1);
    return { contentType, oldSocketClosed: true, newSessionConfirmed: true, oldReadCalls: 1, freshReadCalls: 1, emergencyReleaseUsed: false };
  } finally {
    clearTimeout(release); transport.reset(); held?.destroy(); server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}
async function main() {
  const cases = []; for (const type of ['application/json', 'text/event-stream']) cases.push(await verify(type));
  const names = ['src/main/official-mcp/transport.ts', 'dist-electron/main/official-mcp/transport.js', 'tests/official-mcp-reset.test.ts',
    'scripts/fixtures/official-transport-reset.cjs', 'scripts/verify-official-transport-reset.mjs'];
  return { ok: true, verifiedAt: new Date().toISOString(), electron: process.versions.electron, node: process.versions.node, platform: process.platform, cases,
    sourceHashes: Object.fromEntries(names.map(name => [name, createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')])),
    executable: process.execPath, compiledModule, compiledModuleSha256: createHash('sha256').update(fs.readFileSync(compiledModule)).digest('hex'),
    realLoopbackHttp: true, compiledProductionTransport: true, automaticReplays: 0, productionMainStarted: false, credentialsRead: false,
    officialServiceRequests: 0, modelCalls: 0, paidCalls: 0, installedProfileRead: false, macDeviceVerified: false };
}
main().then(result => console.log(JSON.stringify(result)), error => { console.error(error); process.exitCode = 1; });
