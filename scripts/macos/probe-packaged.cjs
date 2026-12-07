const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { execFile } = require("node:child_process"), { promisify } = require("node:util");
(async () => {
  assert.equal(process.platform, "darwin"); assert.ok(process.versions.electron);
  const [resources, temporary, sourceVersion] = process.argv.slice(2), modules = path.join(resources, "app.asar/dist-electron");
  const archive = path.join(resources, "app.asar");
  const allowedRoots = new Set(["dist", "dist-electron", "config", "node_modules", "package.json"]);
  for (const name of fs.readdirSync(archive)) assert.ok(allowedRoots.has(name), `Unexpected development payload in production ASAR: ${name}`);
  assert.equal(require(path.join(resources, "app.asar/package.json")).version, sourceVersion);
  const canvas = require(path.join(resources, "app.asar/node_modules/@napi-rs/canvas"));
  const documentSurface = canvas.createCanvas(8, 8), drawing = documentSurface.getContext("2d");
  drawing.fillStyle = "#ff0000"; drawing.fillRect(0, 0, 8, 8);
  const documentPng = documentSurface.toBuffer("image/png");
  assert.deepEqual([...documentPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const load = name => require(path.join(modules, name));
  const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
  const { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
  const { AiApiBridge } = load("main/ai/api-bridge.js"), { AI_MODEL } = load("shared/ai-contracts.js");
  const { AiDarwinPythonRuntime } = load("main/ai/darwin-python-runtime.js");
  const { DARWIN_PYTHON_RECIPE } = load("main/ai/darwin-python-archive.js");
  const database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
  store.configure("https://fixture.invalid/v1", "synthetic-not-a-real-api-key");
  let providerCalls = 0;
  const provider = async () => {
    providerCalls++;
    const item = { id: "fixture-message", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "MAC_PACKAGED_NATIVE_ENGINE_OK", annotations: [] }] };
    const events = [
      { type: "response.created", response: { id: "fixture-response", object: "response", status: "in_progress", output: [] } },
      { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
      { type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: "MAC_PACKAGED_NATIVE_ENGINE_OK" },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id: "fixture-response", object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  };
  const service = new AiDirectorService(store, new AiRuntime(path.join(temporary, "private-ai")),
    (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe));
  const pythonState = path.join(temporary, "python-state"); fs.mkdirSync(pythonState, { mode: 0o700 });
  const python = new AiDarwinPythonRuntime(pythonState, { resourcesPath: resources, packaged: true });
  let pythonReport;
  try {
    const id = store.create().conversation.id;
    await service.send({ conversationId: id, text: "Isolated packaging test. Reply without tools.", skillName: null });
    const deadline = Date.now() + 60_000;
    while (store.get(id).messages.at(-1)?.status === "streaming" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    const finalMessage = store.get(id).messages.at(-1);
    assert.equal(finalMessage?.status, "completed", JSON.stringify({
      fixtureFailure: finalMessage?.text, providerCalls, activity: service.conversation(id).activity,
    }));
    assert.ok(store.get(id).messages.at(-1).text.includes("MAC_PACKAGED_NATIVE_ENGINE_OK"));
    assert.equal(providerCalls, 1);
    await python.prepare(new AbortController().signal);
    const selected = python.resolve(); assert.equal(selected.source, "managed-cache");
    const output = await promisify(execFile)(selected.executable, ["-I", "-S", "-c",
      'import json,platform,sys,ssl,sqlite3,zlib;print(json.dumps({"version":platform.python_version(),"machine":platform.machine(),"isolated":sys.flags.isolated,"sqlite":sqlite3.sqlite_version,"zlib":zlib.ZLIB_VERSION}))'],
      { cwd: temporary, timeout: 30_000, env: { PATH: "", PYTHONNOUSERSITE: "1" } });
    pythonReport = JSON.parse(output.stdout.trim());
    assert.equal(pythonReport.version, DARWIN_PYTHON_RECIPE.version);
    assert.equal(pythonReport.machine, process.arch === "arm64" ? "arm64" : "x86_64");
    assert.equal(pythonReport.isolated, 1);
  } finally { await service.shutdown(); await python.shutdown(); database.close(); }
  console.log(JSON.stringify({ ok: true, arch: process.arch, appVersion: sourceVersion, electron: process.versions.electron,
    actualPackagedExecutable: true, sqliteNativeLoaded: true, nativeDirectorEngineExecuted: true, nativeDocumentCanvasExecuted: true,
    fixtureProviderCalls: providerCalls, realModelCalls: 0, platformCalls: 0, productionProfileAccessed: false,
    python: pythonReport, endUserGatekeeperVerified: false, notarizationVerified: false }));
})().catch(error => { console.error(error); process.exitCode = 1; });
