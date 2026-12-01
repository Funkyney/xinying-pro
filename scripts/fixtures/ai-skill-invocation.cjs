const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const Module = require("node:module"), childProcess = require("node:child_process");
assert.equal(process.argv.length, 4);
const repo = fs.realpathSync(process.argv[2]), temporary = fs.realpathSync(process.argv[3]);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (typeof request === "string" && Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("NO PRODUCTION MAIN");
  return originalLoad.call(this, request, parent, isMain);
};
let unexpectedFetches = 0;
globalThis.fetch = async () => { unexpectedFetches++; throw Error("NO EXTERNAL FETCH"); };
const load = name => require(path.join(repo, "dist-electron", name));
const { XinyingDatabase } = load("core/database.js"), { AiStore } = load("main/ai/store.js");
const { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js"), { AiApiBridge } = load("main/ai/api-bridge.js");
const { AI_MODEL } = load("shared/ai-contracts.js"), { bundledCodexBinary } = load("main/ai/security.js");
const engine = fs.realpathSync(bundledCodexBinary()), engineHash = crypto.createHash("sha256").update(fs.readFileSync(engine)).digest("hex");
let processStarts = 0, engineExitCount = 0, explicitShutdown = false;
const engineCloses = [], engineStops = [];
const originalSpawn = childProcess.spawn;
childProcess.spawn = function (executable, args, options) {
  assert.equal(fs.realpathSync(executable), engine, "Only the bundled private Codex engine may start");
  assert.ok(args.includes("app-server")); assert.equal(options.shell, false); assert.equal(options.env.PATH ?? options.env.Path ?? "", "");
  assert.equal(options.env.OPENAI_API_KEY, undefined); assert.equal(options.env.NODE_OPTIONS, undefined);
  assert.equal(options.env.CODEX_HOME, path.join(temporary, "private/engine"));
  processStarts++;
  const child = originalSpawn.call(this, executable, args, options);
  const kill = child.kill.bind(child);
  child.kill = signal => { const accepted = kill(signal); engineStops.push({ signal: signal ?? "SIGTERM", explicitShutdown, accepted }); return accepted; };
  engineCloses.push(new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => { engineExitCount++; resolve({ code, signal, explicitShutdown }); }); }));
  return child;
};
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const inventory = root => {
  const files = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert.equal(entry.isSymbolicLink(), false);
      if (entry.isDirectory()) walk(file);
      else { assert.equal(entry.isFile(), true); files.push([path.relative(root, file), sha256(file)]); }
    }
  };
  walk(root); return files.sort((a, b) => a[0].localeCompare(b[0]));
};
const response = (item, text, sequence) => {
  const id = `fixture_response_${sequence}`;
  const events = [
    { type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: text ? { ...item, status: "in_progress", content: [] } : item },
    ...(text ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
};
let database, service;
(async () => {
  database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
  const store = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
  store.configure("https://fixture.invalid/v1", "synthetic-provider-not-a-real-key");
  let phase = 0, step = 0; const bodies = [], phaseBodies = [[], [], [], [], [], []], toolReplies = [], namedVersions = {};
  let otherReference, seedanceReference, unrelatedReference, mutableReference;
  const mutableOriginal = "MUTABLE_ORIGINAL_REFERENCE";
  const calls = () => phase === 0
    ? ["../../references/shared.md", "references/local.md", unrelatedReference]
    : phase === 1 ? [otherReference, "../../references/shared.md"] : phase === 3 ? [
      { path: "[skill:seedance-story-helper]" },
      { path: "[ref:shared]", maxCharacters: 5 },
      { path: "[ref:shared]", offset: 5, sourceVersion: namedVersions.shared },
      { path: "[skill:unrelated-child]" },
      { path: "[ref:mutable]", maxCharacters: 4 },
      { path: "[ref:mutable]", offset: 4, sourceVersion: namedVersions.mutable },
      { path: "[ref:shared]", offset: 5, sourceVersion: namedVersions.mutable },
      { path: "[ref:shared]", offset: 5 },
      { path: "[ref:absent]" },
    ] : [];
  const provider = async (url, options) => {
    assert.equal(url, "https://fixture.invalid/v1/responses");
    const body = JSON.parse(String(options.body)); assert.equal(body.model, AI_MODEL);
    bodies.push(body); phaseBodies[phase].push(body);
    const next = calls()[step++], sequence = bodies.length;
    if (phase === 3 && step === 6) fs.writeFileSync(mutableReference, "MUTATED_REFERENCE_NEVER_RETURN");
    if (next) return response({ id: `fixture_tool_${sequence}`, type: "function_call", namespace: "mcp__xinying_pro", name: "read_file", call_id: `fixture_call_${sequence}`, arguments: JSON.stringify(typeof next === "string" ? { path: next } : next), status: "completed" }, null, sequence);
    const text = `隔离阶段${phase}完成`;
    return response({ id: `fixture_message_${sequence}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }, text, sequence);
  };
  const runtime = new AiRuntime(path.join(temporary, "private")), launch = runtime.launch.bind(runtime), nativeEvents = [];
  runtime.launch = connection => {
    const rpc = launch(connection), request = rpc.request.bind(rpc);
    rpc.request = (method, params, timeout) => { nativeEvents.push({ method, threadId: params?.threadId, path: params?.path, enabled: params?.enabled,
      ...(["thread/start", "thread/resume"].includes(method) ? { namedReferenceInstructions: params.developerInstructions.includes("Skill内的[ref:名称]、[skill:名称]") } : {}),
      ...(method === "turn/start" ? { skillInputs: params.input.filter(item => item.type === "skill").map(item => item.name) } : {}) }); return request(method, params, timeout); };
    rpc.on("notification", event => { if (event.method === "thread/closed") nativeEvents.push({ method: event.method, threadId: event.params.threadId }); });
    return rpc;
  };
  service = new AiDirectorService(store, runtime, (url, key, tools, observe) => {
    const handle = tools.handle.bind(tools);
    tools.handle = async request => {
      const input = await request.clone().json(), response = await handle(request);
      if (input.method === "tools/call" && input.params.name === "read_file") {
        const result = (await response.clone().json()).result, args = input.params.arguments;
        toolReplies.push({ ...args, result });
        if (!result.isError && !args.offset) {
          const value = JSON.parse(result.content[0].text);
          if (args.path === "[ref:shared]") namedVersions.shared = value.sourceVersion;
          if (args.path === "[ref:mutable]") namedVersions.mutable = value.sourceVersion;
        }
      }
      return response;
    };
    return new AiApiBridge(url, key, provider, tools, observe);
  });
  const sourceRoot = path.join(temporary, "sources"); fs.mkdirSync(sourceRoot);
  const create = (name, child, marker) => {
    const source = path.join(sourceRoot, name); fs.mkdirSync(path.join(source, "references"), { recursive: true });
    const text = (skill, value) => `---\nname: ${skill}\ndescription: Isolated synthetic skill ${skill}\n---\n${value}\nUse only controlled Pro file tools. Never run scripts.\n`;
    fs.writeFileSync(path.join(source, "SKILL.md"), text(name, `${marker}_ROOT`));
    fs.writeFileSync(path.join(source, "references/shared.md"), `REFERENCE_${marker}`);
    if (child) {
      fs.mkdirSync(path.join(source, "skills/camera/references"), { recursive: true }); fs.writeFileSync(path.join(source, "skills/camera/SKILL.md"), text(child, `${marker}_CHILD`));
      fs.writeFileSync(path.join(source, "skills/camera/references/local.md"), `LOCAL_REFERENCE_${marker}`);
    }
    if (name === "seedance-20") {
      fs.mkdirSync(path.join(source, "skills/story"), { recursive: true });
      fs.writeFileSync(path.join(source, "skills/story/SKILL.md"), text("seedance-story-helper", "ON_DEMAND_CHILD_FIXTURE_8725"));
      fs.writeFileSync(path.join(source, "references/mutable.md"), mutableOriginal);
      fs.appendFileSync(path.join(source, "SKILL.md"), "\nLoad [skill:seedance-story-helper], [ref:shared] and [ref:mutable] only when needed.\n");
    }
    return service.skillManager.importDirectory(source);
  };
  const seedance = create("seedance-20", "seedance-camera", "DEFAULT_FIXTURE_7351"), other = create("other-director", "other-camera", "EXPLICIT_FIXTURE_9462"), unrelated = create("unrelated-fixture", "unrelated-child", "UNSELECTED_FIXTURE_2684");
  otherReference = path.join(path.dirname(other.path), "references/shared.md"); seedanceReference = path.join(path.dirname(seedance.path), "references/shared.md"); unrelatedReference = path.join(path.dirname(unrelated.path), "references/shared.md");
  mutableReference = path.join(path.dirname(seedance.path), "references/mutable.md");
  const sourceBefore = inventory(sourceRoot), installedBefore = inventory(service.skillManager.skillRoot);
  const id = store.create().conversation.id; store.update(id, { skillName: "seedance-20", draft: "保留未发送草稿" });
  const run = async (text, skillName) => {
    await service.send({ conversationId: id, text, ...(skillName !== undefined ? { skillName } : {}) });
    const until = Date.now() + 40_000;
    while (store.get(id).messages.at(-1)?.status === "streaming" && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 50));
    const last = store.get(id).messages.at(-1); assert.equal(last?.status, "completed", last?.text); return last;
  };
  const firstText = "$other-camera $other-director $other-camera\n读取本轮技能参考，不生成。";
  const first = await run(firstText);
  const threadId = store.getConversation(id).engineThreadId; assert.ok(threadId);
  assert.equal(phaseBodies[0].length, 4);
  const firstInput = JSON.stringify(phaseBodies[0][0].input);
  assert.ok(firstInput.includes("EXPLICIT_FIXTURE_9462_CHILD")); assert.ok(firstInput.includes("EXPLICIT_FIXTURE_9462_ROOT"));
  assert.ok(!firstInput.includes("DEFAULT_FIXTURE_7351_ROOT")); assert.ok(!firstInput.includes("UNSELECTED_FIXTURE_2684_ROOT"));
  assert.ok(JSON.stringify(phaseBodies[0][1].input).includes("REFERENCE_EXPLICIT_FIXTURE_9462"));
  assert.equal(JSON.parse(toolReplies[1].result.content[0].text).text, "LOCAL_REFERENCE_EXPLICIT_FIXTURE_9462");
  assert.equal(toolReplies.length, 3); assert.equal(toolReplies[2].path, unrelatedReference);
  assert.equal(toolReplies[2].result.isError, true); assert.match(toolReplies[2].result.content[0].text, /未|授权/);
  assert.ok(!JSON.stringify(phaseBodies[0]).includes("REFERENCE_UNSELECTED_FIXTURE_2684"));
  const beforeRejected = bodies.length, messageCount = store.get(id).messages.length;
  await assert.rejects(service.send({ conversationId: id, text: "$missing-fixture 请创作" }), /未安装/);
  assert.equal(bodies.length, beforeRejected); assert.equal(store.get(id).messages.length, messageCount);
  phase = 1; step = 0;
  const secondText = "$seedance-camera 仅读取当前运镜技能的资料，不生成。", second = await run(secondText);
  assert.equal(phaseBodies[1].length, 3); assert.ok(JSON.stringify(phaseBodies[1][0].input).includes("DEFAULT_FIXTURE_7351_CHILD"));
  const secondInput = JSON.stringify(phaseBodies[1][0].input);
  assert.ok(!secondInput.includes("DEFAULT_FIXTURE_7351_ROOT"));
  assert.ok(secondInput.includes(JSON.stringify(firstText).slice(1, -1))); assert.ok(secondInput.includes(first.text));
  assert.equal(store.getConversation(id).engineThreadId, threadId);
  assert.ok(JSON.stringify(phaseBodies[1][2].input).includes("REFERENCE_DEFAULT_FIXTURE_7351"));
  assert.equal(toolReplies.length, 5); assert.equal(toolReplies[3].path, otherReference); assert.equal(toolReplies[3].result.isError, true);
  assert.equal(toolReplies[4].path, "../../references/shared.md"); assert.notEqual(toolReplies[4].result.isError, true);
  assert.equal(JSON.parse(toolReplies[4].result.content[0].text).text, "REFERENCE_DEFAULT_FIXTURE_7351");
  phase = 2; step = 0;
  const thirdText = "`$unrelated-fixture` 和 `$unrelated-child` 只是语法示例，不调用任何技能。", third = await run(thirdText, null);
  const thirdInput = JSON.stringify(phaseBodies[2][0].input);
  assert.equal(phaseBodies[2].length, 1); assert.ok(!thirdInput.includes("UNSELECTED_FIXTURE_2684_ROOT")); assert.ok(!thirdInput.includes("UNSELECTED_FIXTURE_2684_CHILD"));
  assert.ok(thirdInput.includes(JSON.stringify(firstText).slice(1, -1))); assert.ok(thirdInput.includes(first.text)); assert.ok(thirdInput.includes(secondText)); assert.ok(thirdInput.includes(second.text));
  assert.equal(store.getConversation(id).engineThreadId, threadId);
  phase = 3; step = 0;
  const fourthText = "$seedance-20 按需读取本轮完整包中的子技能和资料，不生成。", fourth = await run(fourthText);
  assert.equal(phaseBodies[3].length, 10);
  const namedInput = JSON.stringify(phaseBodies[3][0].input);
  assert.ok(namedInput.includes("DEFAULT_FIXTURE_7351_ROOT")); assert.ok(!namedInput.includes("ON_DEMAND_CHILD_FIXTURE_8725"));
  assert.ok(JSON.stringify(phaseBodies[3][1].input).includes("ON_DEMAND_CHILD_FIXTURE_8725"));
  const named = toolReplies.slice(5), value = index => JSON.parse(named[index].result.content[0].text);
  assert.equal(named.length, 9); assert.ok(value(0).text.includes("ON_DEMAND_CHILD_FIXTURE_8725"));
  assert.equal(value(0).readyForEdit, false); assert.equal(value(0).version, undefined);
  assert.equal(value(1).text + value(2).text, "REFERENCE_DEFAULT_FIXTURE_7351");
  assert.equal(value(1).sourceVersion, value(2).sourceVersion); assert.equal(value(1).nextOffset, 5); assert.equal(value(2).nextOffset, null);
  for (const index of [3, 5, 6, 7, 8]) assert.equal(named[index].result.isError, true);
  assert.match(named[5].result.content[0].text, /版本已变化/); assert.match(named[6].result.content[0].text, /版本已变化/);
  assert.match(named[7].result.content[0].text, /sourceVersion/);
  assert.ok(!JSON.stringify(phaseBodies).includes("MUTATED_REFERENCE_NEVER_RETURN"));
  assert.ok(!JSON.stringify(phaseBodies).includes("REFERENCE_UNSELECTED_FIXTURE_2684"));
  assert.equal(nativeEvents.some(event => event.method === "skills/config/write" && event.path?.endsWith(path.join("story", "SKILL.md")) && event.enabled), false);
  assert.deepEqual(nativeEvents.filter(event => event.method === "turn/start").at(-1).skillInputs, ["seedance-20"]);
  fs.writeFileSync(mutableReference, mutableOriginal);
  const reusedTexts = ["继续同一完整技能，只调整蒸汽，保留原先构图。", "仍使用当前技能，保留两轮决定，不重复读取资料。"], reusedMessages = [];
  const rootOccurrences = [namedInput.split("DEFAULT_FIXTURE_7351_ROOT").length - 1];
  for (const [index, text] of reusedTexts.entries()) {
    phase = 4 + index; step = 0; reusedMessages.push(await run(text));
    assert.equal(phaseBodies[phase].length, 1);
    const input = JSON.stringify(phaseBodies[phase][0].input);
    rootOccurrences.push(input.split("DEFAULT_FIXTURE_7351_ROOT").length - 1);
    assert.ok(input.includes(JSON.stringify(firstText).slice(1, -1))); assert.ok(input.includes(first.text));
    assert.ok(input.includes(fourthText)); assert.ok(input.includes(fourth.text));
    assert.ok(input.includes("本轮继续使用本对话已完整加载的 Skill：seedance-20"));
    assert.deepEqual(nativeEvents.filter(event => event.method === "turn/start").at(-1).skillInputs, []);
  }
  assert.deepEqual(rootOccurrences, [1, 1, 1]);
  const threadEvents = nativeEvents.filter(event => ["thread/start", "thread/unsubscribe", "thread/closed", "thread/resume", "turn/start"].includes(event.method));
  assert.deepEqual(threadEvents.map(event => event.method), ["thread/start", "turn/start", "thread/unsubscribe", "thread/closed", "thread/resume", "turn/start", "thread/unsubscribe", "thread/closed", "thread/resume", "turn/start", "thread/unsubscribe", "thread/closed", "thread/resume", "turn/start", "turn/start", "turn/start"]);
  assert.ok(threadEvents.filter(event => event.method !== "thread/start").every(event => event.threadId === threadId));
  assert.ok(threadEvents.filter(event => ["thread/start", "thread/resume"].includes(event.method)).every(event => event.namedReferenceInstructions));
  assert.equal(store.getConversation(id).skillName, "seedance-20"); assert.equal(store.getConversation(id).workspace, null);
  assert.equal(store.getConversation(id).draft, "保留未发送草稿");
  assert.deepEqual(store.get(id).messages.filter(message => message.role === "user").map(message => message.text), [firstText, secondText, thirdText, fourthText, ...reusedTexts]);
  for (const message of [first, second, third, fourth, ...reusedMessages]) {
    const execution = store.get(id).executions.find(item => item.id === message.id);
    assert.equal(execution.status, "completed"); assert.equal(execution.modelRequests.pending, 0);
  }
  assert.deepEqual(inventory(sourceRoot), sourceBefore); assert.deepEqual(inventory(service.skillManager.skillRoot), installedBefore);
  const serialized = JSON.stringify(bodies); assert.ok(!serialized.includes("synthetic-provider-not-a-real-key"));
  assert.equal(engineExitCount, 0); assert.deepEqual(engineStops, []);
  explicitShutdown = true;
  await service.shutdown(); service = undefined; database.close(); database = undefined;
  const privateEngineExits = await Promise.all(engineCloses);
  // CodexRpc.close ends stdin and deliberately calls kill(); SIGTERM here is
  // the requested shutdown, not a successful self-exit or an earlier crash.
  assert.equal(privateEngineExits.length, 1); assert.equal(engineExitCount, 1);
  assert.equal(privateEngineExits[0].explicitShutdown, true);
  assert.ok(privateEngineExits[0].code === 0 && privateEngineExits[0].signal === null || privateEngineExits[0].code === null && privateEngineExits[0].signal === "SIGTERM");
  assert.equal(engineStops.length, 1); assert.equal(engineStops[0].explicitShutdown, true); assert.equal(engineStops[0].signal, "SIGTERM");
  database = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
  const reopened = new AiStore(database, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
  assert.deepEqual(reopened.get(id).messages.filter(message => message.role === "user").map(message => message.text), [firstText, secondText, thirdText, fourthText, ...reusedTexts]);
  assert.equal(reopened.getConversation(id).skillName, "seedance-20"); assert.equal(reopened.getConversation(id).workspace, null);
  assert.equal(reopened.getConversation(id).engineThreadId, threadId);
  assert.equal(unexpectedFetches, 0); assert.equal(processStarts, 1);
  process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node }, engineHash, processStarts,
    schemaVersion: 3, actualPrivateEngine: true, privateEngineExits, engineStops, engineExitCount, fixtureModelRequests: bodies.length, fixtureToolCalls: toolReplies.length, nestedAndRootInstructionsLoaded: true,
    automaticBodyOccurrences: rootOccurrences, automaticBodyReused: true,
    childLocalAndParentRelativeResources: true,
    quotedSkillDoesNotLoadInstructions: true,
    sameNativeThreadAndHistoryPreserved: true, actualThreadUnloads: 3, unloadBeforeResumeAndDispatch: true,
    namedReferencesLoadedOnDemand: true, namedChildNotNativelyEnabled: true, namedReferencePagingVersionPreserved: true,
    changedAndCrossResourceVersionsDenied: true, syntheticInstalledResourceChangedAndRestored: true, missingVersionAndUnselectedNamesDenied: true,
    explicitOverridesSavedDefault: true, unselectedResourcesDenied: true, previousTurnResourceScopeReplaced: true,
    rawMessagesPersistedAfterReopen: true, originalsUnchanged: true, unexpectedFetches, liveApiVerified: false, livePlatformVerified: false,
    productionMainStarted: false, scriptsExecuted: false }));
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; }).finally(async () => {
  await service?.shutdown(); database?.close();
});
