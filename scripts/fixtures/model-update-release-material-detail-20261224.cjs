const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const childProcess = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");

(async () => {
  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");
  assert(process.versions.electron, "Execute with the selected release package's actual Electron in Node mode");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(process.env.PATH, "");
  const [archive, documentFile, temporary, expectedVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 4);
  for (const value of [archive, documentFile, temporary]) assert(path.isAbsolute(value));
  assert.equal(path.basename(archive), "app.asar");
  assert.equal(path.basename(documentFile), "official-material-detail-20261217.json");
  assert.equal(expectedVersion, "1.0.15");
  assert.equal(fs.realpathSync(process.cwd()), fs.realpathSync(temporary));
  assert(path.basename(temporary).startsWith("xinying-material-detail-release-"));
  const calls = { network: 0, subprocesses: 0, workers: 0 };
  const denyNetwork = () => { calls.network++; throw Error("Release package acceptance forbids network"); };
  global.fetch = denyNetwork;
  for (const name of ["connect", "createConnection"]) net[name] = denyNetwork;
  net.Socket.prototype.connect = denyNetwork;
  for (const module of [http, https]) for (const name of ["request", "get"]) module[name] = denyNetwork;
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Release package acceptance forbids subprocesses"); };
  require("node:worker_threads").Worker = class { constructor() { calls.workers++; throw Error("Release package acceptance forbids workers"); } };

  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.version, expectedVersion);
  assert.equal(metadata.name, "xinying-director");
  assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  const load = file => require(path.join(archive, "dist-electron/main/official-mcp", file));
  const { officialMaterialDetailContractFailure: failure, resolveOfficialMaterialDetail: resolve,
    resolveOfficialUploadedMaterial: project } = load("uploaded-material.js");
  const { preflightOfficialMaterialDetailRequest: preflight, validateOfficialRequest, officialSchemaPropertiesAt } = load("request-contract.js");
  const { fromOfficialMaterialDetailPayloadMetadata: flat, metadataFailure } = load("native-material-constraints.js");
  for (const fn of [failure, resolve, project, preflight, flat, officialSchemaPropertiesAt]) assert.equal(typeof fn, "function");
  const declarationBytes = fs.readFileSync(documentFile);
  assert.equal(createHash("sha256").update(declarationBytes).digest("hex"), "572f8bc89951541046ac23246dfa8fc00cbaa030d64cc4e622f209a2c45df6ff");
  const current = JSON.parse(fs.readFileSync(documentFile, "utf8"));
  const declarationBefore = JSON.stringify(current);
  assert.equal(current.api_code, "material_detail"); assert.equal(current.operation, "query");
  const clone = value => structuredClone(value);
  const payload = (kind = "image") => ({ material_id: 17, material_type: `ai_${kind}`, is_ai_generated: true,
    material_name: "synthetic local acceptance", cdn_url: "https://example.invalid/synthetic-only.png",
    ...(kind === "image" ? { width: 2944, height: 1648, format: "PNG_PIPE", duration: 0 }
      : kind === "video" ? { width: 1280, height: 720, format: "mp4", duration: 5 } : { format: "wav", duration: 5 }) });
  const wrap = data => ({ code: 0, status: "success", message: "synthetic-only", data });
  const checks = [];
  const check = (name, action) => { action(); checks.push(name); };
  check("current root declaration and exact single MCP success envelope", () => {
    for (const kind of ["image", "video", "audio"]) {
      const value = payload(kind), mime = `${kind}/${kind === "image" ? "png" : kind === "video" ? "mp4" : "wav"}`;
      assert.equal(failure(current, undefined, mime), null);
      assert.deepEqual(resolve(current, wrap(value), 17, mime), value);
      assert.deepEqual(project(current, wrap(value), 17, mime), { material_id: 17 });
      assert.deepEqual(resolve(current, value, 17, mime), value);
    }
  });
  check("legacy data declaration", () => {
    const old = clone(current);
    old.response_schema = { type: "object", required: ["data"], properties: { data: clone(current.response_schema) } };
    assert.equal(failure(old, 17, "image/png"), null);
    assert.deepEqual(project(old, { data: payload() }, 17, "image/png"), { material_id: 17 });
  });
  check("root local definitions remain rooted", () => {
    const referenced = clone(current);
    referenced.response_schema.$defs = { id: { type: "integer" }, kind: { type: "string" } };
    referenced.response_schema.properties.material_id = { $ref: "#/$defs/id" };
    referenced.response_schema.properties.material_type = { $ref: "#/$defs/kind" };
    assert.equal(failure(referenced, 17, "image/png"), null);
    assert.deepEqual(project(referenced, wrap(payload()), 17, "image/png"), { material_id: 17 });
    const legacy = clone(current);
    legacy.response_schema = { type: "object", required: ["data"], $defs: { row: clone(current.response_schema), id: { type: "integer" } },
      properties: { data: { $ref: "#/$defs/row" } } };
    legacy.response_schema.$defs.row.properties.material_id = { $ref: "#/$defs/id" };
    assert.deepEqual(project(legacy, { data: payload() }, 17, "image/png"), { material_id: 17 });
  });
  check("additional required parameters stop before an upload ID exists", () => {
    const changed = clone(current);
    changed.request_schema.properties.project_id = { type: "string", default: "never-adopted" };
    changed.request_schema.required.push("project_id");
    const before = JSON.stringify(changed);
    assert.notEqual(preflight(changed.request_schema), null);
    assert.notEqual(failure(changed, undefined, "image/png"), null);
    assert.equal(JSON.stringify(changed), before);
    assert.equal(preflight(current.request_schema), null);
    assert.notEqual(validateOfficialRequest(current.request_schema, { material_id: null }), null);
  });
  check("wrong, string, missing and conflicting material identity rejected", () => {
    for (const patch of [{ material_id: 18 }, { material_id: "17" }, { material_id: 0 }, { material_type: "video" }, { material_type: "unknown" }])
      assert.throws(() => resolve(current, wrap({ ...payload(), ...patch }), 17, "image/png"), { code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
    for (const key of ["material_id", "material_type"]) {
      const missing = payload(); delete missing[key];
      assert.throws(() => resolve(current, wrap(missing), 17, "image/png"), { code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
    }
    assert.throws(() => resolve(current, { ...payload(), data: payload() }, 17, "image/png"), { code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
    const ambiguous = clone(current); ambiguous.response_schema.properties.data = clone(current.response_schema);
    assert.notEqual(failure(ambiguous, undefined, "image/png"), null);
  });
  check("failure and recursive envelopes never become an accepted original", () => {
    for (const response of [{ code: 500, data: payload() }, { code: 0, success: false, data: payload() },
      { code: 0, data: { status: "FAILED", ...payload() } }, { code: 0, data: wrap(payload()) },
      { result: { data: payload() } }, { data: payload() }])
      assert.throws(() => resolve(current, response, 17, "image/png"), { code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
  });
  check("flat metadata and PNG_PIPE are real declared properties, never invented originals", () => {
    const row = resolve(current, wrap(payload()), 17, "image/png"), result = flat(row, "image", current);
    assert.deepEqual(result, { kind: "image", width: 2944, height: 1648, format: "png" });
    for (const key of ["fileSize", "frameRate", "pages", "name"]) assert(!Object.hasOwn(result, key));
    assert.match(metadataFailure(result, { formats: ["png"], maxSize: 30 }, "image"), /文件大小/);
    const video = flat(resolve(current, wrap(payload("video")), 17, "video/mp4"), "video", current);
    assert.equal(video.durationSeconds, 5);
    assert.match(metadataFailure({ ...video, fileSize: 1024 }, { formats: ["mp4"], maxSize: 30, minFrame: 24 }, "video"), /帧率/);
    assert.throws(() => flat({ ...row, width: 0 }, "image", current), { code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
  });
  assert.equal(JSON.stringify(current), declarationBefore);

  // Native ABI and migrations are exercised only on this probe's new empty DB.
  // Do not import core/service, production main, profile paths or credentials.
  const databaseFile = path.join(temporary, "synthetic-release-material.sqlite3");
  assert.equal(fs.existsSync(databaseFile), false);
  const { XinyingDatabase } = require(path.join(archive, "dist-electron/core/database.js"));
  for (let iteration = 0; iteration < 2; iteration++) {
    const database = new XinyingDatabase(databaseFile);
    try {
      assert.equal(database.db.pragma("quick_check", { simple: true }), "ok");
      assert.equal(database.db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'projects'").get().count, 1);
      assert.equal(database.db.prepare("SELECT count(*) AS count FROM projects").get().count, 0);
    } finally { database.close(); }
  }
  const databaseInfo = fs.lstatSync(databaseFile);
  assert(databaseInfo.isFile() && !databaseInfo.isSymbolicLink());
  assert.equal(fs.realpathSync(databaseFile), path.join(fs.realpathSync(temporary), path.basename(databaseFile)));

  // Resolve from the REAL updater package, not from this external fixture or
  // the build host's node_modules. The scoped security patch must reach the
  // runtime graph, without rewriting legitimate semver 5.x/6.x consumers.
  const rootRequire = createRequire(path.join(archive, "package.json"));
  const updaterManifest = rootRequire.resolve("electron-updater/package.json");
  assert.equal(path.normalize(updaterManifest), path.join(archive, "node_modules/electron-updater/package.json"));
  const updaterRequire = createRequire(updaterManifest);
  const rootSemverEntry = rootRequire.resolve("semver"), updaterSemverEntry = updaterRequire.resolve("semver");
  assert.equal(updaterSemverEntry, rootSemverEntry, "Packaged updater must resolve the same patched semver module as the app root");
  assert.equal(rootRequire("semver/package.json").version, "7.8.6");
  assert.equal(updaterRequire("semver/package.json").version, "7.8.6");
  assert.equal(updaterRequire("semver").valid(expectedVersion), expectedVersion);
  assert.equal(fs.existsSync(path.join(archive, "node_modules/electron-updater/node_modules/semver")), false,
    "Removed vulnerable updater semver lock node must not survive in the actual package");
  assert.deepEqual(calls, { network: 0, subprocesses: 0, workers: 0 });
  assert(!Object.keys(require.cache).some(file => /[/\\]dist-electron[/\\]main[/\\](?:main|ipc-handlers)\.js$/.test(file)));
  console.log(JSON.stringify({ ok: true, kind: "material-detail-release-packaged-module-acceptance", packagedVersion: metadata.version,
    electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch, actualPackagedAsarModules: true, checks,
    syntheticBusinessData: true, syntheticSQLite: true, sqliteOpenedAndReopened: true,
    patchedUpdaterSemverVerified: true, updaterSemverVersion: "7.8.6", updaterSemverSharesRoot: true, removedUpdaterNestedSemverAbsent: true,
    originalProductionMainStarted: false, productionProfileAccessed: false,
    networkRequests: calls.network, subprocesses: calls.subprocesses, workers: calls.workers,
    uploads: 0, realGenerations: 0, portraitRegistrations: 0, deletedUserFiles: 0 }));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
