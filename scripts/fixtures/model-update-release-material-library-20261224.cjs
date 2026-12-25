const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");

(async () => {
  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");
  assert(process.versions.electron, "Must execute the selected package's actual Electron");
  const [archive, materialFile, sessionFile, temporary, expectedVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 5);
  assert.equal(expectedVersion, "1.0.15");
  for (const file of [archive, materialFile, sessionFile, temporary]) assert(path.isAbsolute(file));
  assert.equal(path.basename(archive), "app.asar");
  assert.equal(path.basename(materialFile), "official-material-list-20261216.json");
  assert.equal(path.basename(sessionFile), "official-session-material-membership-20261216.json");
  assert.equal(fs.realpathSync(process.cwd()), fs.realpathSync(temporary));
  assert(path.basename(temporary).startsWith("xinying-packaged-material-library-"));
  let networkRequests = 0, subprocesses = 0;
  global.fetch = async () => { networkRequests++; throw Error("Packaged library probe forbids network access"); };
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
    childProcess[name] = () => { subprocesses++; throw Error("Packaged library probe forbids runtime/worker processes"); };
  }
  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.version, expectedVersion, "Packaged metadata must exactly match the approved current release");
  assert.equal(metadata.main, "dist-electron/main/main.js");
  const load = name => require(path.join(archive, "dist-electron/main/official-mcp", name));
  const { readOfficialMaterialLibrary } = load("material-library.js");
  const { readOfficialSessionMaterialMembership } = load("session-material-membership.js");
  const { findOfficialProjectMaterial } = load("project-material-membership.js");
  const { validateOfficialRequest } = load("request-contract.js");
  const materialDocument = JSON.parse(fs.readFileSync(materialFile, "utf8"));
  const sessionDocument = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
  const declarationsBefore = JSON.stringify([materialDocument, sessionDocument]);
  const context = { context_ref: "synthetic-packaged-library", project_id: "synthetic-project", avp_session_id: "synthetic-session", mode: "capability" };
  const project = { id: "synthetic-local-project", platformProjectId: "synthetic-catalog" };
  const material = (id, kind) => ({ material_id: id, material_type: kind, project_id: context.project_id,
    material_name: `Synthetic ${id}`, cdn_url: `https://blueai-video-global.bluemediacdn.com/synthetic/${id}.${kind === "image" ? "png" : "mp4"}?signature=exact%2Fkeep` });
  const videos = Array.from({ length: 26 }, (_, index) => material(1100 + index, "video"));
  const images = [2100, 2101, 2199, 2999].map(id => material(id, "image"));
  const materialQueries = [];
  const query = async body => {
    materialQueries.push(structuredClone(body));
    assert.equal(validateOfficialRequest(materialDocument.request_schema, body), null);
    assert.equal(body.project_id, context.project_id);
    assert.deepEqual(Object.keys(body).sort(), ["project_id", "material_type", "page", "page_size"].sort());
    assert(["video", "image"].includes(body.material_type));
    const all = body.material_type === "video" ? videos : images, offset = (body.page - 1) * body.page_size;
    return { code: 0, status: "success", data: { total: all.length, page: body.page, page_size: body.page_size,
      has_more: offset + body.page_size < all.length, items: structuredClone(all.slice(offset, offset + body.page_size)) } };
  };
  let scopeChecks = 0;
  const assertCurrent = () => { scopeChecks++; };
  const base = { project, context, document: materialDocument, previous: [], query, assertCurrent, syncedAt: "2026-12-16T00:00:00.000Z" };
  const team = await readOfficialMaterialLibrary({ ...base, source: "project" });
  assert.equal(team.length, 30);
  assert.deepEqual(materialQueries.map(body => [body.material_type, body.page, body.page_size]), [["video", 1, 25], ["video", 2, 25], ["image", 1, 25]]);
  assert(team.every(row => row.source === "project" && row.jobId === null && row.projectId === project.id));
  assert.equal(team[0].outputUrl, videos[0].cdn_url);

  const record = (event, ids, kind) => ({ event_id: event, task_status: "SUCCESS", badcase_feedback_status: { is_feedback: false },
    task_create_parmas: { project_id: context.project_id, avp_session_id: context.avp_session_id },
    [kind === "image" ? "txt2img_result" : "img2video_result"]: { base_task_id: event + 100, base_task_status: "SUCCESS", material_ids: ids,
      create_time: "2026-12-16T00:30:00Z", prompt: `Synthetic event ${event}`, result: {
        [kind === "image" ? "images" : "videos"]: [{ material_id: 999999 }], attachments: [{ material_id: 2999, material_type: "image" }] } } });
  const historyPages = [[record(10, [2100, 2101], "image"), record(11, [1100], "video")], [record(1, [1101], "video")]];
  const historyQueries = [];
  const sessionMaterials = await readOfficialSessionMaterialMembership({ document: sessionDocument, context, assertCurrent, query: async body => {
    assert.equal(validateOfficialRequest(sessionDocument.request_schema, body), null);
    assert.equal(body.project_id, context.project_id); assert.equal(body.avp_session_id, context.avp_session_id); assert.equal(body.only_show_success, true);
    historyQueries.push(structuredClone(body));
    const index = historyQueries.length - 1;
    assert.equal(body.event_id, index ? 10 : undefined);
    assert(index < historyPages.length, "Unexpected history page or automatic retry");
    return { code: 0, status: "success", data: { project_id: context.project_id, avp_session_id: context.avp_session_id,
      grouped_records: historyPages[index], has_more_before: index === 0, has_more: index === 0 } };
  } });
  assert.deepEqual([...sessionMaterials.keys()].sort((a, b) => a - b), [1100, 1101, 2100, 2101]);
  assert.equal(sessionMaterials.has(2999), false); assert.equal(sessionMaterials.has(999999), false);
  materialQueries.length = 0;
  const personal = await readOfficialMaterialLibrary({ ...base, source: "personal", sessionMaterials });
  assert.deepEqual(personal.map(row => row.officialMaterial.materialId).sort((a, b) => a - b), [1100, 1101, 2100, 2101]);
  assert(personal.every(row => row.source === "personal" && row.officialMaterial.sessionId === context.avp_session_id && row.jobId === null));
  const callsBefore = materialQueries.length;
  await assert.rejects(readOfficialMaterialLibrary({ ...base, source: "personal" }), { code: "OFFICIAL_LIBRARY_SESSION_REQUIRED" });
  assert.equal(materialQueries.length, callsBefore);

  materialQueries.length = 0;
  const located = await findOfficialProjectMaterial({ document: materialDocument, projectId: context.project_id, materialId: 1125,
    mediaKind: "video", query, assertCurrent });
  assert.equal(located.material_id, 1125);
  assert.deepEqual(materialQueries.map(body => body.page), [1, 2]);
  await assert.rejects(readOfficialSessionMaterialMembership({ document: sessionDocument, context, assertCurrent,
    query: async () => ({ code: 0, status: "success", data: null }) }), { code: "OFFICIAL_SESSION_MATERIAL_INVALID" });
  assert.equal(JSON.stringify([materialDocument, sessionDocument]), declarationsBefore);
  assert.equal(networkRequests, 0); assert.equal(subprocesses, 0);
  assert(!Object.keys(require.cache).some(file => file.replaceAll("\\", "/").endsWith("/dist-electron/main/main.js")));
  console.log(JSON.stringify({ ok: true, packagedVersion: metadata.version, electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch,
    actualPackagedAsarModules: true, numberedProjectPagination: true, exactSessionMaterialIds: true,
    allSessionOutputsIncluded: true, attachmentsAndOtherSessionAssetsExcluded: true, projectMembershipLocatedOnSecondPage: true,
    incompleteHistoryRejected: true, immutableOfficialDeclarations: true, syntheticProjectResults: team.length, syntheticPersonalResults: personal.length,
    scopeChecks, originalProductionMainStarted: false, productionProfileAccessed: false, workerStarted: false,
    uploads: 0, realGenerations: 0, networkRequests, subprocesses }));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
