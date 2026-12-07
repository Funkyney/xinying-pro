const assert = require("node:assert/strict");
const vm = require("node:vm");

// Runs the actual compiled updater with fail-closed native dependencies. The
// preview must return before touching network, logging, relaunch or timers.
module.exports = function verifyPreviewUpdater(source, version, IPC, options = {}) {
  const handlers = new Map(), blockedCalls = [];
  const forbidden = name => () => { blockedCalls.push(name); throw Error(`Unexpected preview updater action: ${name}`); };
  const automatic = new Proxy({}, { get: (_target, name) => { throw Error(`Unexpected updater access: ${String(name)}`); } });
  const exports = {};
  vm.runInNewContext(source, { exports, process: { platform: "win32", env: {} },
    setTimeout: forbidden("timer"), clearTimeout: forbidden("clear timer"),
    require(name) {
      if (name === "electron") return { app: { getVersion: () => version }, autoUpdater: automatic,
        ipcMain: { removeHandler(channel) { handlers.delete(channel); }, handle(channel, callback) { assert.ok(!handlers.has(channel)); handlers.set(channel, callback); } },
        shell: { openExternal: forbidden("browser") } };
      if (name === "electron-updater") return { autoUpdater: automatic };
      if (name === "../shared/ipc") return { IPC };
      if (name === "node:path") return require(name);
      if (name === "node:fs") return { mkdirSync: forbidden("mkdir"), existsSync: forbidden("exists"), appendFileSync: forbidden("log") };
      if (name === "node:child_process") return { spawn: forbidden("spawn"), spawnSync: forbidden("spawnSync") };
      throw Error(`Unexpected preview updater module: ${name}`);
    },
  }, { filename: "actual-compiled-preview-updater.js", timeout: 3000 });
  assert.equal(options.localPreview === true || exports.isLocalAiPreviewVersion(version), true);
  exports.registerAppUpdater(forbidden("window"), undefined, options);
  exports.registerAppUpdater(forbidden("second registration"));
  assert.equal(handlers.size, 4);
  for (const channel of [IPC.updateState, IPC.updateCheck, IPC.updateDownload, IPC.updateInstall]) {
    const result = handlers.get(channel)();
    assert.equal(result.status, "unsupported"); assert.equal(result.currentVersion, version);
    assert.equal(result.installMode, "manual"); assert.equal(result.releaseUrl, undefined);
    assert.match(result.message, /本地体验版/);
    // A renderer cannot mutate the process-global gate by editing its reply.
    result.status = "downloaded"; assert.equal(handlers.get(channel)().status, "unsupported");
  }
  assert.deepEqual(blockedCalls, []);
  return { verified: true, automaticAndExplicitUpdatesBlocked: true, productionUpdaterOperations: 0 };
};
