import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve("app-builder-lib"));
const rebuildRequire = createRequire(require.resolve("@electron/rebuild"));
const nodeGypEntry = rebuildRequire.resolve("node-gyp");
const builderTar = builderRequire("tar") as typeof import("tar");
const temporaryParent = fs.realpathSync(os.tmpdir());
const roots: string[] = [];

function fixtureRoot() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(temporaryParent, "xinying-build-security-compat-")));
  roots.push(root);
  fs.mkdirSync(path.join(root, "tmp"));
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    expect(path.dirname(root)).toBe(temporaryParent);
    expect(path.basename(root)).toMatch(/^xinying-build-security-compat-[A-Za-z0-9]+$/);
    expect(fs.lstatSync(root).isSymbolicLink()).toBe(false);
    expect(fs.realpathSync(root)).toBe(root);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Run the real node-gyp API with no inherited npm, proxy, CA, auth or profile
// settings. Only an owned temp directory and the Windows system directory are
// supplied. No configure/build command or compiler subprocess is permitted.
const nodeGypProbe = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const input = JSON.parse(process.argv[1]);
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  childProcess[name] = () => { throw Error('Native/compiler subprocess forbidden in compatibility fixture'); };
}
const NodeGypRunner = require(input.nodeGypEntry);
const gyp = NodeGypRunner();
if (gyp.version !== '13.2.0') throw Error('Install the reviewed node-gyp 13.2.0 before this test');
const devDir = path.join(input.root, 'headers-cache');
function parse(distUrl, command) {
  gyp.parseArgv(['node', 'node-gyp', command, '--target=99.0.1', '--arch=x64',
    '--dist-url=' + distUrl, '--devdir=' + devDir, '--loglevel=silent']);
  gyp.devDir = devDir;
}
(async () => {
  if (input.mode === 'api') {
    parse('http://127.0.0.1:1', 'rebuild');
    console.log(JSON.stringify({ version: gyp.version, factory: typeof NodeGypRunner,
      parseArgv: typeof gyp.parseArgv, todo: gyp.todo, devDir: gyp.devDir,
      target: gyp.opts.target, arch: gyp.opts.arch,
      commands: Object.fromEntries(['install', 'remove', 'configure', 'build', 'rebuild'].map(name => [name, typeof gyp.commands[name]])),
      nativeCompilerInvocations: 0, filesCreated: fs.readdirSync(input.root) }));
    return;
  }
  const archive = fs.readFileSync(path.join(input.root, 'headers.tar.gz'));
  const library = Buffer.from('synthetic-node-lib-never-loaded-or-linked');
  const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const archiveName = 'node-v99.0.1-headers.tar.gz';
  const archiveHash = input.mode === 'bad-sha' ? '0'.repeat(64) : digest(archive);
  const shasums = archiveHash + '  ' + archiveName + '\n' + digest(library) + '  win-x64/node.lib\n';
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    if (request.method !== 'GET') { response.writeHead(405); response.end(); return; }
    const body = request.url === '/v99.0.1/' + archiveName ? archive
      : request.url === '/v99.0.1/SHASUMS256.txt' ? Buffer.from(shasums)
      : request.url === '/v99.0.1/win-x64/node.lib' ? library : undefined;
    if (!body) { response.writeHead(404); response.end('fixture route not allowed'); return; }
    response.writeHead(200, { 'Content-Length': body.length, 'Content-Type': 'application/octet-stream' });
    response.end(body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    // net.connect() passes Node's normalized [options, callback] tuple to
    // Socket.connect(), while a direct Socket call can pass options itself.
    const call = Array.isArray(args[0]) ? args[0] : args;
    const options = typeof call[0] === 'object' ? call[0] : { port: call[0], host: call[1] };
    if (options.host !== '127.0.0.1' || Number(options.port) !== port || options.path) {
      throw Error('Non-fixture network connection forbidden');
    }
    return connect.apply(this, args);
  };
  let error = null;
  try {
    parse('http://127.0.0.1:' + port, 'install');
    // The noretry flag prevents node-gyp's EACCES fallback from choosing any
    // directory other than this fixture's explicit devDir.
    await gyp.commands.install(['--node_gyp_internal_noretry']);
  } catch (failure) { error = failure.message; }
  finally {
    await new Promise((resolve, reject) => {
      server.close(failure => failure ? reject(failure) : resolve());
      server.closeAllConnections();
    });
    net.Socket.prototype.connect = connect;
  }
  const installed = path.join(devDir, '99.0.1');
  const header = path.join(installed, 'include/node/node.h');
  const gypi = path.join(installed, 'include/node/common.gypi');
  console.log(JSON.stringify({ version: gyp.version, error, requests,
    header: fs.existsSync(header) ? fs.readFileSync(header, 'utf8') : null,
    gypi: fs.existsSync(gypi) ? fs.readFileSync(gypi, 'utf8') : null,
    ignoredTextExists: fs.existsSync(path.join(installed, 'include/node/ignore.txt')),
    installMarker: fs.existsSync(path.join(installed, 'installVersion')),
    failedVersionRemoved: !fs.existsSync(installed),
    nativeCompilerInvocations: 0 }));
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
`;

function probe(root: string, mode: "api" | "good-sha" | "bad-sha") {
  const temporary = path.join(root, "tmp");
  const env: NodeJS.ProcessEnv = { TMPDIR: temporary, TMP: temporary, TEMP: temporary };
  if (process.platform === "win32" && process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const output = execFileSync(process.execPath, ["-e", nodeGypProbe, JSON.stringify({ nodeGypEntry, root, mode })], {
    cwd: root, env, windowsHide: true, encoding: "utf8", timeout: 12_000, maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output.trim().split(/\r?\n/).at(-1)!);
}

async function headersFixture() {
  const root = fixtureRoot(), source = path.join(root, "source"), include = path.join(source, "include/node");
  fs.mkdirSync(include, { recursive: true });
  fs.writeFileSync(path.join(include, "node.h"), "/* SYNTHETIC HEADER: never compiled */\n");
  fs.writeFileSync(path.join(include, "common.gypi"), "# synthetic gypi: never configured\n");
  fs.writeFileSync(path.join(include, "ignore.txt"), "not a header and must not be installed");
  await builderTar.create({ file: path.join(root, "headers.tar.gz"), cwd: source, portable: true, gzip: true, prefix: "node-v99.0.1" }, ["include"]);
  return root;
}

describe("reviewed build-security dependency API compatibility, not native compiler acceptance", () => {
  it("uses builder's actual tar 8 for portable/prefixed create and strip extraction", async () => {
    expect(builderRequire("tar/package.json").version).toBe("8.1.3");
    const root = fixtureRoot(), source = path.join(root, "source"), output = path.join(root, "output");
    fs.mkdirSync(path.join(source, "nested"), { recursive: true }); fs.mkdirSync(output);
    const content = Buffer.from("synthetic build archive roundtrip\n");
    fs.writeFileSync(path.join(source, "nested/header.h"), content);
    const archive = path.join(root, "fixture.tar");
    await builderTar.create({ file: archive, cwd: source, portable: true, prefix: "release-root" }, ["nested"]);
    const entries: string[] = [];
    for await (const entry of builderTar.entries(fs.readFileSync(archive))) {
      entries.push(entry.path);
      expect(entry.uid ?? 0).toBe(0); expect(entry.gid ?? 0).toBe(0);
      expect(entry.uname ?? "").toBe(""); expect(entry.gname ?? "").toBe("");
    }
    expect(entries).toContain("release-root/nested/header.h");
    await builderTar.extract({ file: archive, cwd: output, strip: 1 });
    expect(fs.readFileSync(path.join(output, "nested/header.h"))).toEqual(content);
    expect(fs.existsSync(path.join(output, "release-root"))).toBe(false);
  });

  it("retains the actual node-gyp factory and parseArgv/todo/devDir/commands interface used by rebuild", () => {
    const root = fixtureRoot(), result = probe(root, "api");
    expect(result).toMatchObject({ version: "13.2.0", factory: "function", parseArgv: "function",
      target: "99.0.1", arch: "x64", devDir: path.join(root, "headers-cache"),
      todo: [{ name: "rebuild", args: [] }], nativeCompilerInvocations: 0, filesCreated: ["tmp"] });
    expect(result.commands).toEqual({ install: "function", remove: "function", configure: "function", build: "function", rebuild: "function" });
    expect(fs.readdirSync(root)).toEqual(["tmp"]);
  });

  it.each(["good-sha", "bad-sha"] as const)("checks real node-gyp header download integrity against a loopback-only %s fixture", async mode => {
    const result = probe(await headersFixture(), mode);
    expect(result.version).toBe("13.2.0"); expect(result.nativeCompilerInvocations).toBe(0);
    expect([...result.requests].sort(), result.error ?? "loopback downloads must use only the synthetic routes").toEqual([
      "/v99.0.1/SHASUMS256.txt", "/v99.0.1/node-v99.0.1-headers.tar.gz",
      ...(process.platform === "win32" ? ["/v99.0.1/win-x64/node.lib"] : []),
    ].sort());
    expect(result.ignoredTextExists).toBe(false);
    if (mode === "good-sha") {
      expect(result.error).toBeNull(); expect(result.installMarker).toBe(true);
      expect(result.header).toBe("/* SYNTHETIC HEADER: never compiled */\n");
      expect(result.gypi).toBe("# synthetic gypi: never configured\n");
    } else {
      expect(result.error).toMatch(/local checksum .+ not match remote 0{64}/);
      expect(result.installMarker).toBe(false); expect(result.failedVersionRemoved).toBe(true);
      expect(result.header).toBeNull(); expect(result.gypi).toBeNull();
    }
  }, 20_000);
});
