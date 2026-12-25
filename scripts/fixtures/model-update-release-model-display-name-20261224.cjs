const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const childProcess = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");

(async () => {
  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");
  assert(process.versions.electron, "Execute the selected release package's actual Electron");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1"); assert.equal(process.env.PATH, "");
  for (const name of ["OPENAI_API_KEY", "XINYING_DATA_DIR", "XINYING_USER_DATA_DIR", "NODE_OPTIONS"]) assert.equal(process.env[name], undefined);
  const [archive, fixtureRoot, temporary, expectedVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 4); assert.equal(expectedVersion, "1.0.15");
  for (const file of [archive, fixtureRoot, temporary]) assert(path.isAbsolute(file));
  // Remove native-bootstrap profile hints without reading the directories.
  for (const name of ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"]) delete process.env[name];
  const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  assert.equal(realpath(process.cwd()), realpath(temporary));
  assert(path.basename(realpath(temporary)).startsWith("xinying-model-display-name-release-"));
  assert.equal(path.basename(archive), "app.asar"); assert.equal(path.basename(fixtureRoot), "fixtures");
  const calls = { network: 0, subprocesses: 0, workers: 0 };
  const denyNetwork = () => { calls.network++; throw Error("Model display-name release probe forbids network"); };
  global.fetch = denyNetwork;
  for (const name of ["connect", "createConnection"]) net[name] = denyNetwork;
  net.Socket.prototype.connect = denyNetwork;
  for (const module of [http, https]) for (const name of ["request", "get"]) module[name] = denyNetwork;
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Release probe forbids subprocesses"); };
  require("node:worker_threads").Worker = class { constructor() { calls.workers++; throw Error("Release probe forbids workers"); } };
  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.version, expectedVersion); assert.equal(metadata.name, "xinying-director"); assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  const fixtureHashes = {
    "official-model-display-name-20261219.json": "3c335cb2e7cf08239549c315cb1069b660c052dfad8cf4988f37962a7191a176",
    "official-generation-create-20261219.json": "bf57c10724c34d8e17a6c2239454dcb7703a21545b3e5024fa918a426ec3ce8b",
  };
  const read = name => {
    assert(Object.hasOwn(fixtureHashes, name)); const file = path.join(fixtureRoot, name), info = fs.lstatSync(file);
    assert(info.isFile() && !info.isSymbolicLink()); const bytes = fs.readFileSync(file);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), fixtureHashes[name]); return JSON.parse(bytes);
  };
  const load = name => require(path.join(archive, "dist-electron", name));
  const { inspectGenerationModelCatalog } = load("main/official-mcp/generation-model-adapter.js");
  const { officialModelAdaptationFailure } = load("main/official-mcp/model-adaptation-contract.js");
  const { GenerationModelCatalog } = load("main/official-mcp/generation-model-catalog.js");
  const { modelProfile, replaceDynamicModelProfiles } = load("shared/model-profiles.js");
  const { assertAiGenerationModel, validateAiGenerationModels, DEFAULT_AI_GENERATION_MODELS } = load("shared/ai-generation-models.js");
  const live = read("official-model-display-name-20261219.json"), document = read("official-generation-create-20261219.json");
  const before = JSON.stringify({ live, document }), checks = [];
  assert.equal(live.models.length, 49);
  assert(live.models.every(model => typeof model.model_display_name === "string"));
  const entries = inspectGenerationModelCatalog(live.models, document);
  assert.equal(entries.length, 49); assert.deepEqual(entries.filter(entry => entry.status !== "compatible"), []);
  assert(entries.every(entry => entry.verifiedGeneration === false));
  checks.push("49 exact display-name declarations pass packaged read-only compatibility checks, not paid generation");
  const invalid = structuredClone(live.models[0]); invalid.model_display_name = { required: true };
  assert.match(officialModelAdaptationFailure(invalid, true), /显示名称/);
  invalid.model_display_name = "Valid display label"; invalid.face_authorization = true;
  assert.match(officialModelAdaptationFailure(invalid, true), /face_authorization/);
  assert.equal(inspectGenerationModelCatalog([invalid], document)[0].status, "needs-adaptation");
  checks.push("typed display metadata is recognized without admitting unknown authorization rules");
  const savedSettings = new Map();
  let now = Date.parse("2026-12-19T00:00:00Z"), scanned = entries;
  let scope = { key: "a".repeat(64), target: { projectId: "offline-project", sessionId: "offline-session" } };
  const catalog = () => new GenerationModelCatalog({ scope: () => scope, busy: () => false, now: () => now,
    read: key => structuredClone(savedSettings.get(key)), write: (key, value) => savedSettings.set(key, structuredClone(value)),
    scan: async () => structuredClone(scanned) });
  const directory = catalog(), first = await directory.refresh(); assert.equal(first.stale, false);
  const happywan = entries.find(entry => entry.name === "HappyWan 全能参考"); assert(happywan);
  now += 1000;
  scanned = entries.map(({ profile, ...entry }) => ({ ...entry, status: "needs-adaptation", reason: "Unknown mandatory field: offline test" }));
  const pending = await directory.refresh();
  assert.equal(pending.checkedAt, first.checkedAt); assert(pending.stale); assert.match(pending.error, /49/);
  assert(pending.items.every(entry => entry.status === "needs-adaptation" && entry.profile));
  assert.equal(modelProfile(happywan.name).name, happywan.name);
  assert.deepEqual(catalog().status(), pending);
  const persisted = [...savedSettings.values()].find(value => value.adapterRevision);
  assert.equal(persisted.adapterRevision, 6);
  checks.push("same-scope draft profiles survive a failed scan and restart without promoting compatibility");
  now += 1000; scanned = entries;
  const recovered = await directory.refresh(); assert.equal(recovered.stale, false); assert.equal(recovered.error, undefined);
  checks.push("a subsequent valid scan clears the retained directory failure");
  now += 1000; scanned = entries.filter(entry => entry.name !== happywan.name);
  const removed = await directory.refresh();
  assert.equal(removed.items.find(entry => entry.name === happywan.name).status, "unavailable");
  assert.equal(modelProfile(happywan.name), undefined);
  checks.push("a current unavailable declaration cannot keep a stale dynamic execution profile");
  scope = { key: "b".repeat(64), target: { projectId: "another-project", sessionId: "another-session" } };
  assert.deepEqual(directory.status().items, []); assert.equal(modelProfile(happywan.name), undefined);
  checks.push("retained model metadata cannot leak into a different project/session scope");
  replaceDynamicModelProfiles(null, []);
  const preference = { ...DEFAULT_AI_GENERATION_MODELS, videoModel: "Missing unused video model" };
  assert.doesNotThrow(() => assertAiGenerationModel(preference, "image-generation", preference.imageModel));
  assert.throws(() => assertAiGenerationModel(preference, "text-to-video", preference.videoModel));
  assert.throws(() => assertAiGenerationModel(preference, "image-generation", "Seedream 5.5"));
  assert.throws(() => validateAiGenerationModels(preference));
  checks.push("an unused model cannot block a valid plan while current-model and exact-choice locks remain enforced");
  assert.equal(JSON.stringify({ live, document }), before);
  assert.deepEqual(calls, { network: 0, subprocesses: 0, workers: 0 });
  assert(!Object.keys(require.cache).some(file => /[/\\]dist-electron[/\\](?:main[/\\](?:main|ipc-handlers|official-mcp[/\\](?:service|oauth|credential-store))|core[/\\]service)\.js$/.test(file)));
  assert.equal(fs.readdirSync(temporary).length, 0, "No profile or files may be created by this probe");
  console.log(JSON.stringify({ ok: true, kind: "model-display-name-release-packaged-module-acceptance", packagedVersion: metadata.version,
    electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch, actualPackagedAsarModules: true, checks, declaredModelCount: entries.length, compatibleModelCount: entries.length,
    adapterRevision: persisted.adapterRevision, immutableFixtures: true, invalidDisplayMetadataRejected: true, unknownAuditRejected: true,
    lastGoodDraftProfilesRetained: true, latestPendingStateNotPromoted: true, failureSurvivesRestart: true, recoveryVerified: true,
    unavailableProfileRemoved: true, scopeIsolationVerified: true, unrelatedModelDoesNotBlockCurrentPlan: true, invalidCurrentModelRejected: true,
    realOnlineGenerationTested: false, originalProductionMainStarted: false, productionProfileAccessed: false,
    networkRequests: calls.network, subprocesses: calls.subprocesses, workers: calls.workers, uploads: 0, realGenerations: 0, portraitRegistrations: 0, deletedUserFiles: 0 }));
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
