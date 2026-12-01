// Isolated Electron entry point. Never import the production main or user profile.
// Only the wrapper's newly generated, nonce-bound fixture paths may be recycled.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

function fixtureRoot(candidate, nonce) {
  assert.match(nonce, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.ok(path.isAbsolute(candidate), "Fixture root must be absolute");
  const root = path.resolve(candidate);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()), "Fixture must be an immediate child of the real temporary directory");
  assert.match(path.basename(root), /^xinying-native-files-[a-z0-9]+$/i);
  assert.ok(fs.lstatSync(root).isDirectory());
  assert.equal(fs.realpathSync(root), root, "Fixture root must not redirect elsewhere");
  const marker = path.join(root, "fixture-identity.json"), stat = fs.lstatSync(marker);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024);
  assert.deepEqual(JSON.parse(fs.readFileSync(marker, "utf8")), { kind: "xinying-native-files", version: 1, nonce });
  return root;
}

function fixtureSnapshot(candidate, expected) {
  // Exact inventory, type and bytes, not just a string-prefix path check.
  const entries = new Map();
  function walk(file, relative) {
    const stat = fs.lstatSync(file);
    assert.ok(!stat.isSymbolicLink(), "Fixture must never follow links");
    if (stat.isDirectory()) {
      entries.set(relative, null);
      for (const name of fs.readdirSync(file)) walk(path.join(file, name), relative ? `${relative}/${name}` : name);
    } else {
      assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 1024, "Only small, unlinked, ordinary fixture files are allowed");
      entries.set(relative, fs.readFileSync(file));
    }
  }
  walk(candidate, "");
  assert.equal(entries.size, expected.size, "Unexpected fixture inventory");
  for (const [relative, bytes] of expected) {
    assert.ok(entries.has(relative), `Missing fixture entry: ${relative}`);
    assert.deepEqual(entries.get(relative), bytes, "Fixture bytes or type changed");
  }
}

async function run(rootArgument, nonce) {
  assert.equal(process.platform, "win32", "This probe proves Windows only, not Mac");
  const root = fixtureRoot(rootArgument, nonce);
  const trace = message => fs.appendFileSync(path.join(root, "progress.log"), `${message}\n`);
  trace("isolated-entry-started");
  const { app, shell, session } = require("electron");
  assert.ok(process.versions.electron && app, "Run through isolated Electron main, not plain Node");
  const profile = path.join(root, "profile"); fs.mkdirSync(profile);
  app.setPath("userData", profile); app.setPath("sessionData", profile);
  for (const name of ["logs", "crashDumps"]) { const folder = path.join(root, name); fs.mkdirSync(folder); app.setPath(name, folder); }
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-background-networking");
  app.commandLine.appendSwitch("disable-component-update");
  await app.whenReady();
  trace("electron-ready");
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/i.test(details.url) }));

  const repo = path.resolve(__dirname, "../..");
  const { XinyingDatabase } = require(path.join(repo, "dist-electron/core/database.js"));
  const { AiStore } = require(path.join(repo, "dist-electron/main/ai/store.js"));
  const { AiWorkspaceService } = require(path.join(repo, "dist-electron/main/ai/workspace.js"));
  const content = path.join(root, "content"); fs.mkdirSync(content);
  const file = path.join(content, `心影Pro-回收测试-${nonce}.bin`);
  const folder = path.join(content, `心影Pro-目录回收测试-${nonce}`);
  const bytes = Buffer.from([0, 255, 12, 4]);
  fs.writeFileSync(file, bytes, { flag: "wx" }); fs.mkdirSync(folder);
  fs.mkdirSync(path.join(folder, "空目录")); fs.writeFileSync(path.join(folder, "测试.bin"), bytes, { flag: "wx" });
  const sentinel = path.join(content, "不应修改.txt"), sentinelBytes = Buffer.from("Only newly created fixtures may be recycled.");
  fs.writeFileSync(sentinel, sentinelBytes, { flag: "wx" });
  const expected = new Map([
    [file, new Map([["", bytes]])],
    [folder, new Map([["", null], ["空目录", null], ["测试.bin", bytes]])],
  ]);
  const databasePath = path.join(root, "fixture.sqlite3");
  let database, workspace;
  const adapter = { available: () => false, encrypt: text => text, decrypt: text => text };
  let confirmations = 0, approval = false, nativeCalls = 0;
  const nativeTargets = [];
  try {
    database = new XinyingDatabase(databasePath);
    let store = new AiStore(database, adapter);
    workspace = new AiWorkspaceService(store, database);
    const id = store.create().conversation.id;
    workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    workspace.setFileOperations({
      confirm: async input => {
        fixtureRoot(root, nonce); assert.ok(expected.has(input.path));
        assert.equal(input.action, "trash"); fixtureSnapshot(input.path, expected.get(input.path));
        confirmations++; return approval;
      },
      trash: async candidate => {
        fixtureRoot(root, nonce); assert.equal(path.dirname(candidate), content);
        assert.ok(expected.has(candidate) && !nativeTargets.includes(candidate), "Only one recycle call per exact fixture");
        fixtureSnapshot(candidate, expected.get(candidate));
        nativeCalls++; nativeTargets.push(candidate);
        // Real OS recycle; no rename/unlink/recursive-delete fallback.
        trace(`native-recycle-dispatched-${nativeCalls}`);
        await shell.trashItem(candidate);
        trace(`native-recycle-returned-${nativeCalls}`);
      },
    });
    const input = async (candidate, directory = false) => ({ requestId: randomUUID(), action: "trash", path: candidate,
      expectedVersion: directory ? (await workspace.folderInfo(id, candidate)).version : workspace.fileInfo(id, candidate).version,
      ...(directory ? { directory: true } : {}),
    });
    const cancelled = await workspace.organizeFile(id, await input(file));
    assert.equal(cancelled.status, "cancelled"); assert.equal(nativeCalls, 0); fixtureSnapshot(file, expected.get(file));
    approval = true;
    const requests = [await input(file), await input(folder, true)], receipts = [];
    for (const request of requests) {
      const receipt = await workspace.organizeFile(id, request);
      assert.equal(receipt.status, "completed", receipt.message);
      assert.equal(fs.existsSync(request.path), false);
      assert.deepEqual(await workspace.organizeFile(id, request), receipt, "Same request must not recycle twice");
      receipts.push(receipt);
    }
    assert.equal(nativeCalls, 2); assert.equal(confirmations, 3);
    assert.deepEqual(fs.readFileSync(sentinel), sentinelBytes);
    await workspace.drainPending(); database.close(); database = undefined;

    database = new XinyingDatabase(databasePath); store = new AiStore(database, adapter);
    workspace = new AiWorkspaceService(store, database);
    for (let index = 0; index < requests.length; index++) {
      assert.deepEqual(await workspace.organizeFile(id, requests[index]), receipts[index], "SQLite reopen must not replay native recycle");
    }
    assert.equal(nativeCalls, 2); assert.equal(confirmations, 3);
    assert.deepEqual(store.getConversation(id).workspace, { root: fs.realpathSync(content), mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    assert.equal(workspace.fileOperations(id).length, 3);
    assert.deepEqual(fs.readdirSync(content), [path.basename(sentinel)]);
    const result = { ok: true, platform: "win32", actualElectronShellTrashItem: true,
      ordinaryFileAndFolder: true, cancellationBeforeDispatch: true, persistentReceipts: true,
      noReplayAfterDatabaseReopen: true, cloudAndPlatformPermissionsRemainOff: true,
      confirmationsAreFixtureResponses: true, realNativeConfirmationUiVerified: false,
      nativeCalls, recycledFixtureNames: nativeTargets.map(file => path.basename(file)),
      recycleRestoreVerified: false, recycleBinEnumerated: false, originalProductionMainStarted: false,
      userDataAccessed: false, modelCalls: 0, platformCalls: 0, paidGeneration: false };
    process.stdout.write(JSON.stringify(result) + "\n");
    trace("verified");
  } finally {
    await workspace?.drainPending(); database?.close();
    app.quit();
  }
}

module.exports = { fixtureRoot, fixtureSnapshot };
// Electron's default-app loader does not consistently set require.main to the
// application module. Use its actual browser-process entry argument instead.
if (process.type === "browser" && process.argv[1] && path.resolve(process.argv[1]) === __filename) run(...process.argv.slice(2)).catch(error => {
  console.error(error); require("electron").app.exit(1);
});
