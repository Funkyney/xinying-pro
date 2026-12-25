/* Offline acceptance of the selected installed Electron/ASAR, not an official
 * moderation test. Synthetic .mp4 bytes exercise queue identity only. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const childProcess = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");
const calls = { networkRequests: 0, subprocesses: 0, workers: 0 };
const checks = [];
let openedDatabase = null;

(async () => {
  assert.equal(process.versions.electron, "43.9.2", "Exact formal release Electron runtime required");
  assert(process.versions.electron, "Use the candidate package's actual Electron executable");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(process.env.PATH, "");
  for (const name of ["OPENAI_API_KEY", "XINYING_DATA_DIR", "XINYING_USER_DATA_DIR", "NODE_OPTIONS"])
    assert.equal(process.env[name], undefined, `${name} must not be inherited`);
  // Do not inspect any inherited profile directory, credentials or settings.
  for (const name of ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"]) delete process.env[name];
  const [archive, temporary, expectedVersion] = process.argv.slice(2);
  assert.equal(process.argv.slice(2).length, 3);
  assert.equal(expectedVersion, "1.0.15");
  for (const item of [archive, temporary]) assert(path.isAbsolute(item));
  const realpath = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  const temporaryInfo = fs.lstatSync(temporary);
  assert(temporaryInfo.isDirectory() && !temporaryInfo.isSymbolicLink());
  const isolatedRoot = realpath(temporary);
  assert.equal(realpath(process.cwd()), isolatedRoot);
  assert(path.basename(isolatedRoot).startsWith("xinying-video-legacy-local-"));
  assert.equal(fs.readdirSync(isolatedRoot).length, 0, "Use a new empty isolated directory");
  assert.equal(path.basename(archive), "app.asar");
  // Electron's patched fs presents an ASAR as a directory. Check the actual
  // archive file with Electron's original filesystem, not that virtual view.
  assert(require("original-fs").lstatSync(archive).isFile());

  // Install the denial boundaries BEFORE loading any application modules.
  const denyNetwork = () => { calls.networkRequests++; throw Error("Offline video preflight probe forbids network"); };
  global.fetch = denyNetwork;
  for (const name of ["connect", "createConnection"]) net[name] = denyNetwork;
  net.Socket.prototype.connect = denyNetwork;
  for (const module of [http, https]) for (const name of ["request", "get"]) module[name] = denyNetwork;
  require("node:tls").connect = denyNetwork;
  require("node:dgram").createSocket = denyNetwork;
  require("node:http2").connect = denyNetwork;
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
    childProcess[name] = () => { calls.subprocesses++; throw Error("Offline video preflight probe forbids subprocesses"); };
  require("node:worker_threads").Worker = class {
    constructor() { calls.workers++; throw Error("Offline video preflight probe forbids workers"); }
  };
  require("node:os").homedir = () => { throw Error("Offline video preflight probe forbids profile discovery"); };

  const metadata = require(path.join(archive, "package.json"));
  assert.equal(metadata.version, expectedVersion);
  assert.equal(metadata.name, "xinying-director");
  assert.equal(metadata.main, "dist-electron/main/main.js");
  assert(!Object.keys(metadata).some(key => /preview|synthetic|fixture|validation/i.test(key)));
  const loaded = [];
  const inside = (file, root) => { const relative = path.relative(root, file); return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
  const load = name => {
    const resolved = require.resolve(path.join(archive, "dist-electron", name));
    assert(inside(resolved, path.join(archive, "dist-electron")), "Application code must come from the selected ASAR");
    loaded.push(name); return require(resolved);
  };
  const { exactOfficialProjectTeam, exactOfficialProjectMetadata, exactOfficialPortraitOwner, exactOfficialPortraitDirectoryOwner } = load("main/official-mcp/project-directory.js");
  const { XinyingDatabase } = load("core/database.js");
  const { XinyingService } = load("core/service.js");
  const { createAppPaths } = load("core/paths.js");
  const { portraitReviewStatus } = load("shared/portrait-review-status.js");
  const { portraitReviewRecovery } = load("shared/portrait-review-recovery.js");
  const { officialPortraitRegistration, parseOfficialPortraitQuery, officialPortraitReviewOwner } = load("main/official-mcp/portrait-review.js");

  const projectIdentity = "offline-video-project", teamIdentity = "offline-video-team";
  const response = { code: 0, data: [
    { project_id: "unrelated-project", team_id: "unrelated-team" },
    { project_id: projectIdentity, team_id: teamIdentity, project_name: " \t\r\n ", app_domain: null, group_id: null, future_display_metadata: { title: "synthetic" } },
  ] };
  const originalResponse = JSON.stringify(response);
  assert.equal(exactOfficialProjectTeam(response, projectIdentity), teamIdentity);
  assert.equal(exactOfficialProjectTeam({ ...response, code: "0" }, projectIdentity), teamIdentity);
  assert.equal(JSON.stringify(response), originalResponse);
  for (const code of [undefined, null, false, "", 1, "success"])
    assert.throws(() => exactOfficialProjectTeam({ ...response, code }, projectIdentity), error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID");
  for (const invalidTeam of [undefined, null, 123, "", " ", " leading", "trailing ", "line\nbreak", "x".repeat(513)])
    assert.throws(() => exactOfficialProjectTeam({ code: 0, data: [{ project_id: projectIdentity, team_id: invalidTeam }] }, projectIdentity), error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID");
  for (const invalidResponse of [
    { code: 0, data: [{ project_id: "other", team_id: teamIdentity }] },
    { code: 0, data: [{ project_id: projectIdentity, team_id: teamIdentity }, { project_id: projectIdentity, team_id: "other" }] },
    { code: 0, data: { project_id: projectIdentity, team_id: teamIdentity } },
    { ...response, success: false }, { ...response, status: "error" }, { ...response, status: "fail" },
  ]) assert.throws(() => exactOfficialProjectTeam(invalidResponse, projectIdentity), error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID");
  for (const invalidId of ["", " offline-video-project", "offline-video-project\n", 1])
    assert.throws(() => exactOfficialProjectTeam(response, invalidId), error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID");
  assert.equal(exactOfficialProjectMetadata({ code: "0", data: [{ project_id: projectIdentity, team_id: teamIdentity,
    project_name: "  项目\t名称\n ", app_domain: "synthetic", group_id: "offline-group" }] }, projectIdentity).project_name, "项目 名称");
  checks.push("packaged project/team parser ignores unconsumed display/template metadata, retains exact unique identities and explicit success codes");

  const paths = createAppPaths(path.join(isolatedRoot, "data"));
  for (const value of Object.values(paths)) assert(inside(value, isolatedRoot), "All application storage must stay isolated");
  let database = new XinyingDatabase(paths.databasePath); openedDatabase = database;
  let core = new XinyingService(database, paths);
  const projectId = core.createProject({ name: "Synthetic video preflight", prompt: "@视频1 synthetic camera motion",
    modelName: "Seedance 2.5 全能参考", platformWorkspaceId: "offline-workspace", platformProjectId: "offline-catalog",
    platformUrl: `https://blueaivideo.com/agentlab?projectId=${projectIdentity}&sessionId=offline-session` }).id;
  const video = path.join(isolatedRoot, "synthetic-video.mp4");
  fs.writeFileSync(video, Buffer.from("Synthetic video identity fixture, not decodable or sent for real moderation.\n"));
  core.videoAuthorizations.enable();
  const [reference] = core.addReferences(projectId, [video]);
  const reviews = () => core.listJobsByKind("portrait-review");
  assert.equal(reviews().length, 1);
  const initial = reviews()[0];
  assert.equal(initial.status, "queued");
  assert.equal(initial.references[0].sha256, reference.sha256);
  assert.equal(core.videoAuthorizations.assertAllowed(initial), true);
  assert.equal(core.listReferences(projectId)[0].videoAuthorization.status, "authorizing");
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("packaged core creates one local early-authorization job for exact synthetic video bytes, not a generation or official review");

  core.updateJob(initial.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID", errorMessage: "synthetic old metadata rejection" });
  const failed = core.getJob(initial.id);
  assert.equal(portraitReviewRecovery(failed), "not-sent");
  const status = portraitReviewStatus(core.getPortrait(initial.portraitId), [failed]);
  assert.equal(status.label, "送审前检查未完成");
  assert(status.message.includes("尚未上传或提交官方审核"));
  assert(!status.message.includes("目录同步未完成"));
  assert.equal(core.listReferences(projectId)[0].videoAuthorization.label, status.label);
  checks.push("legacy metadata preflight failures are presented as unsent preflight, not official moderation rejection");

  const beforeRestart = JSON.stringify(core.getJob(initial.id));
  database.close(); openedDatabase = null;
  database = new XinyingDatabase(paths.databasePath); openedDatabase = database;
  core = new XinyingService(database, paths); core.videoAuthorizations.enable();
  core.recoverInterruptedJobs(); core.listReferences(projectId);
  assert.equal(JSON.stringify(core.getJob(initial.id)), beforeRestart, "Restart/status reads must not resume writes");
  assert.throws(() => core.videoAuthorizations.assertAllowed(core.getJob(initial.id)));
  core.addReferences(projectId, [video]);
  const resumed = core.getJob(initial.id);
  assert.equal(resumed.id, initial.id); assert.equal(resumed.status, "queued"); assert.equal(resumed.retryCount, initial.retryCount + 1);
  assert.deepEqual(resumed.parameters, initial.parameters); assert.deepEqual(resumed.references, initial.references);
  assert.equal(reviews().length, 1); assert.equal(core.listPortraits().length, 1);
  assert.equal(core.videoAuthorizations.assertAllowed(resumed), true);
  assert(core.listJobEvents(initial.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED"));
  assert(database.db.prepare("SELECT key FROM settings WHERE key=?").get(`video_reference_metadata_recovery:v1:${initial.id}`));
  core.updateJob(initial.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED", errorMessage: "synthetic still unavailable" });
  core.addReferences(projectId, [video]);
  const retriedMetadata = core.getJob(initial.id);
  assert.equal(retriedMetadata.retryCount, resumed.retryCount + 1, "A later fresh reference action is not permanently blocked by the historical v1 marker");
  assert.equal(retriedMetadata.status, "queued");
  core.addReferences(projectId, [video]);
  assert.equal(core.getJob(initial.id).retryCount, retriedMetadata.retryCount, "Repeating a fresh choice while queued must not increment or duplicate it");
  assert.equal(reviews().length, 1);
  checks.push("actual packaged SQLite closes and reopens; reads retain failure; fresh reference actions restore the same unsent job without a permanent retry ban");

  for (const kind of ["upload", "attempt", "receipt", "task", "execution", "cancelled", "rejected"]) {
    const protectedVideo = path.join(isolatedRoot, `synthetic-protected-${kind}.mp4`);
    fs.writeFileSync(protectedVideo, Buffer.from(`Synthetic unique reference ${kind}; never uploaded.\n`));
    // addReferences returns the complete board, not just the newly added row.
    // Locate this exact synthetic source instead of accidentally reusing row 1.
    const protectedSha = createHash("sha256").update(fs.readFileSync(protectedVideo)).digest("hex");
    const protectedReference = core.addReferences(projectId, [protectedVideo]).find(item => item.sha256 === protectedSha);
    assert(protectedReference);
    const protectedJob = reviews().find(job => job.references[0].sha256 === protectedReference.sha256);
    assert(protectedJob);
    core.recordJobExecutionState(protectedJob.id, {
      ...(kind === "upload" ? { officialUploadPending: {} } : {}),
      ...(kind === "attempt" ? { officialPortraitAttempt: {} } : {}),
      ...(kind === "receipt" ? { officialPortraitReceipt: {} } : {}),
    }, { status: kind === "cancelled" ? "cancelled" : "needs-human",
      errorCode: kind === "rejected" ? "OFFICIAL_PORTRAIT_REVIEW_REJECTED" : "OFFICIAL_DIRECTORY_INVALID",
      errorMessage: "Synthetic protected checkpoint; not a real server response",
      ...(kind === "task" ? { platformTaskId: "official-portrait-pending:synthetic" } : {}),
      ...(kind === "execution" ? { platformExecutionId: "123" } : {}),
    });
    const checkpoint = core.getJob(protectedJob.id), count = reviews().length;
    core.addReferences(projectId, [protectedVideo]);
    assert.deepEqual(core.getJob(protectedJob.id), checkpoint);
    assert.equal(reviews().length, count);
    assert(!core.listJobEvents(protectedJob.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED"));
    if (!["cancelled", "rejected"].includes(kind)) {
      assert.notEqual(portraitReviewRecovery(checkpoint), "not-sent");
      assert.notEqual(portraitReviewStatus(core.getPortrait(protectedJob.portraitId), [checkpoint]).label, "送审前检查未完成");
    }
  }
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("unknown upload/registration, declared receipt, remote task IDs, cancellation and actual rejection never gain automatic retry permission");


  // Personal ownership is not inferred from an absent team or a display name.
  // These exact owner/project anchors are synthetic local directory evidence.
  const personalRemote = "offline-personal-project", personalWorkspace = "offline-personal-workspace";
  const personalProject = core.createProject({ name: "Synthetic personal target", prompt: "@视频1 synthetic personal target",
    modelName: "Seedance 2.5 全能参考", platformWorkspaceId: personalWorkspace, platformProjectId: "offline-personal-catalog",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=" + personalRemote + "&sessionId=offline-personal-session" });
  const accountScope = "a".repeat(64), groupIdentity = "offline-group", checkedAt = "2026-12-20T00:00:00Z";
  const workspaceRow = (id, kind, teamId, order) => ({ id, name: "Synthetic workspace " + order, kind, description: "",
    available: true, isCurrent: false, sortOrder: order, lastSeenAt: checkedAt,
    officialIdentity: { teamId, groupId: groupIdentity, accountScope } });
  const projectRow = (id, workspaceId, remoteId, teamId, order) => ({ id, workspaceId, remoteId, name: "Synthetic project " + order,
    shortId: "synthetic-" + order, remoteTeamId: teamId, remoteGroupId: groupIdentity,
    homeUrl: "https://blueaivideo.com/home?projectId=" + remoteId, available: true, isCurrent: false, sortOrder: order, lastSeenAt: checkedAt });
  const catalog = { workspaces: [workspaceRow("offline-workspace", "team", teamIdentity, 0), workspaceRow(personalWorkspace, "personal", "", 1)],
    projects: [projectRow("offline-catalog", "offline-workspace", projectIdentity, teamIdentity, 0),
      projectRow("offline-personal-catalog", personalWorkspace, personalRemote, "", 1)],
    currentWorkspaceId: personalWorkspace, currentProjectId: "offline-personal-catalog",
    customerOptions: [], creationTypeOptions: [], syncedAt: checkedAt };
  const selection = { project: personalProject, catalog, accountScope };
  const personalRead = team => ({ code: 0, data: [{ project_id: personalRemote, team_id: team, group_id: groupIdentity }] });
  for (const team of ["", null]) assert.deepEqual(exactOfficialPortraitOwner(personalRead(team), personalRemote, selection), { ownerType: "user" });
  for (const badRead of [
    personalRead(undefined), personalRead(" "), personalRead(teamIdentity),
    { code: 0, data: [{ project_id: personalRemote, team_id: "", group_id: "foreign-group" }] },
    { code: 0, data: [] }, { code: 0, data: [personalRead("").data[0], personalRead("").data[0]] },
  ]) assert.throws(() => exactOfficialPortraitOwner(badRead, personalRemote, selection), error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID");
  for (const mutate of [
    value => { value.accountScope = "b".repeat(64); },
    value => { value.catalog.workspaces[1].officialIdentity.accountScope = "b".repeat(64); },
    value => { delete value.catalog.workspaces[1].officialIdentity; },
    value => { value.catalog.workspaces[1].kind = "team"; },
    value => { value.catalog.projects[1].remoteId = "foreign-project"; },
    value => { value.catalog.projects[1].remoteTeamId = "foreign-team"; },
    value => { value.catalog.projects[1].remoteGroupId = "foreign-group"; },
  ]) {
    const invalidSelection = structuredClone(selection); mutate(invalidSelection);
    assert.throws(() => exactOfficialPortraitOwner(personalRead(""), personalRemote, invalidSelection),
      error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID");
  }
  checks.push("packaged personal owner resolution requires explicit empty/null team and exact same-account project/group/workspace evidence");

  // Model the reported legacy team case without contacting a server or
  // claiming this synthetic approval is an actual official review.
  const crossVideo = path.join(isolatedRoot, "synthetic-cross-owner.mp4");
  fs.writeFileSync(crossVideo, Buffer.from("Synthetic cross-owner bytes; no official moderation or upload.\n"));
  const crossSha = createHash("sha256").update(fs.readFileSync(crossVideo)).digest("hex");
  core.addReferences(projectId, [crossVideo]);
  const legacy = reviews().find(job => job.references[0].sha256 === crossSha);
  assert(legacy);
  core.approvePortraitFromPlatform(legacy.portraitId, { id: "offline-legacy-team-row", officialPortraitId: "portrait-offline-legacy-team",
    displayName: "Synthetic historical approval", platformAssetId: "asset-offline-legacy-team", previewUrl: "https://media.bluemediacdn.com/offline-legacy-team.png",
    workspaceId: "offline-workspace", ownerType: "team", mediaKind: "video", sortOrder: 0, deleteSortOrder: 0,
    canDelete: true, available: true, lastSeenAt: checkedAt }, "Synthetic offline approval projection only", crossSha);
  core.recordJobExecutionState(legacy.id, {}, { status: "needs-human", platformTaskId: "portrait:offline-legacy-team-request",
    errorCode: "AI_SUBMISSION_PERMISSION_CHANGED", errorMessage: "Synthetic historical registration checkpoint" });
  const legacyBefore = core.getJob(legacy.id), legacyEventsBefore = core.listJobEvents(legacy.id);
  assert.equal(portraitReviewRecovery(legacyBefore), "registration-unconfirmed");
  assert.equal(core.getPortrait(legacy.portraitId).platformStatus, "approved");
  core.syncPlatformCatalog(catalog);
  const beforeIndependent = reviews().length;
  assert.deepEqual(core.videoAuthorizations.state(personalProject.id, crossVideo), {
    status: "idle", message: "视频尚未授权；加入生成参考后自动申请", jobId: null });
  assert.equal(reviews().length, beforeIndependent, "A state read must never start a new owner application");

  // Different local IDs do not separate aliases of one real team, nor does
  // an unverified owner authorize a new application.
  const aliasRemote = "offline-team-alias-project", aliasWorkspace = "offline-team-alias-workspace";
  const aliasProject = core.createProject({ name: "Synthetic same-team alias", platformWorkspaceId: aliasWorkspace,
    platformProjectId: "offline-team-alias-catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=" + aliasRemote + "&sessionId=offline-alias-session" });
  catalog.workspaces.push(workspaceRow(aliasWorkspace, "team", teamIdentity, 2));
  catalog.projects.push(projectRow("offline-team-alias-catalog", aliasWorkspace, aliasRemote, teamIdentity, 2));
  const unknownRemote = "offline-unverified-owner-project", unknownWorkspace = "offline-unverified-owner-workspace";
  const unknownProject = core.createProject({ name: "Synthetic unverified owner", platformWorkspaceId: unknownWorkspace,
    platformProjectId: "offline-unverified-owner-catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=" + unknownRemote + "&sessionId=offline-unverified-session" });
  const unknownWorkspaceRow = workspaceRow(unknownWorkspace, "personal", "", 3); delete unknownWorkspaceRow.officialIdentity;
  catalog.workspaces.push(unknownWorkspaceRow);
  catalog.projects.push(projectRow("offline-unverified-owner-catalog", unknownWorkspace, unknownRemote, "", 3));
  core.syncPlatformCatalog(catalog);
  for (const blockedProject of [aliasProject, unknownProject]) {
    assert.equal(core.videoAuthorizations.state(blockedProject.id, crossVideo).status, "needs-human");
    core.addReferences(blockedProject.id, [crossVideo]);
    assert.equal(reviews().length, beforeIndependent);
    assert.deepEqual(core.getJob(legacy.id), legacyBefore);
  }
  checks.push("packaged same-team aliases and missing owner evidence preserve the historical uncertain-write fence");

  core.addReferences(personalProject.id, [crossVideo]);
  const personalJob = reviews().find(job => job.projectId === personalProject.id && job.references[0].sha256 === crossSha);
  assert(personalJob); assert.notEqual(personalJob.id, legacy.id); assert.notEqual(personalJob.portraitId, legacy.portraitId);
  assert.equal(personalJob.status, "queued");
  assert.equal(core.videoAuthorizations.assertAllowed(personalJob), true);
  assert.equal(core.videoAuthorizations.state(personalProject.id, crossVideo).status, "authorizing");
  assert.equal(core.approvedPortraitForFile(crossVideo, personalWorkspace), null, "The old team approval is not approval in the personal workspace");
  assert.equal(reviews().length, beforeIndependent + 1);
  assert.deepEqual(core.getJob(legacy.id), legacyBefore); assert.deepEqual(core.listJobEvents(legacy.id), legacyEventsBefore);
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("a fresh personal reference queues exactly one independent application without borrowing or changing the old team approval");

  const personalOwner = exactOfficialPortraitOwner(personalRead(""), personalRemote, selection);
  const registration = officialPortraitRegistration(personalJob, 901, personalOwner); registration.project_id = personalRemote;
  assert.equal(registration.owner_type, "user"); assert.equal(Object.hasOwn(registration, "team_id"), false);
  assert.equal(registration.agreement_confirmed, true);
  assert.equal(registration.items.length, 1); assert.equal(registration.items[0].material_id, 901);
  assert.deepEqual(registration.application_scope_list, ["seedance"]);
  const ownershipJob = { ...personalJob, parameters: { ...personalJob.parameters, officialPortraitReceipt: { ownerType: "user" },
    officialPortraitAttempt: { body: registration } } };
  assert.equal(officialPortraitReviewOwner(ownershipJob), "user");
  const invalidOwnershipJob = structuredClone(ownershipJob); invalidOwnershipJob.parameters.officialPortraitAttempt.body.team_id = teamIdentity;
  assert.throws(() => officialPortraitReviewOwner(invalidOwnershipJob), error => error.code === "OFFICIAL_PORTRAIT_RECEIPT_INVALID");
  const expected = [{ portraitId: "portrait-offline-personal", taskId: 801, scope: "seedance" }];
  const query = owner => ({ code: 0, status: "success", data: { tasks: [{
    task_id: 801, material_id: 901, status: "SUCCESS", fail_reason: null,
    portrait: { portrait_id: "portrait-offline-personal", display_name: "Synthetic personal portrait",
      thumbnail_url: "https://media.bluemediacdn.com/offline-personal.png", source_asset_id: "asset-offline-personal",
      owner_type: owner, asset_type: "Video", material_type: "video", application_scope: "seedance",
      liveness_status: "active", source: "virtual", __disableInfo: { disabled: false, reason: [] } },
  }] } });
  const parsedPersonal = parseOfficialPortraitQuery(query("user"), expected, 901, "video", "user");
  assert.equal(parsedPersonal.state, "completed"); assert.equal(parsedPersonal.records[0].owner, "personal");
  assert.throws(() => parseOfficialPortraitQuery(query("team"), expected, 901, "video", "user"), error => error.code === "OFFICIAL_PORTRAIT_RECEIPT_INVALID");
  assert.throws(() => parseOfficialPortraitQuery(query("user"), expected, 901, "video", "team"), error => error.code === "OFFICIAL_PORTRAIT_RECEIPT_INVALID");
  assert.equal(core.getPortrait(personalJob.portraitId).platformStatus, "queued", "A pure synthetic parser result is never applied as real approval");
  checks.push("personal registration uses owner=user without team_id; personal query accepts only matching personal ownership and rejects a team receipt");

  const queuedPersonalBeforeReopen = core.getJob(personalJob.id), legacyBeforeReopen = core.getJob(legacy.id), countBeforeReopen = reviews().length;
  database.close(); openedDatabase = null;
  database = new XinyingDatabase(paths.databasePath); openedDatabase = database;
  core = new XinyingService(database, paths); core.videoAuthorizations.enable();
  core.recoverInterruptedJobs();
  assert.deepEqual(core.getJob(personalJob.id), queuedPersonalBeforeReopen);
  assert.deepEqual(core.getJob(legacy.id), legacyBeforeReopen);
  assert.equal(reviews().length, countBeforeReopen);
  assert.equal(core.videoAuthorizations.state(personalProject.id, crossVideo).status, "authorizing");
  assert.throws(() => core.videoAuthorizations.assertAllowed(core.getJob(personalJob.id)), "Restart must not revive the former live upload owner");
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("actual packaged SQLite reopens with personal and legacy jobs intact, without replaying or reviving write authority");

  // The deprecated project list may omit a real personal project. A fresh
  // native directory is separate exact identity evidence, not permission to
  // use a cached owner, change context or submit a real review.
  const directoryRow = (privateOwner = true) => ({
    context_ref: privateOwner ? "opaque-directory-personal" : "opaque-directory-team",
    project_id: privateOwner ? personalRemote : projectIdentity,
    project_name: "Synthetic directory project",
    group_id: groupIdentity, team_id: privateOwner ? null : teamIdentity,
    space_type: privateOwner ? "PRIVATE" : "TEAM",
  });
  const directoryPage = (items, page = 1, size = 200, total = items.length, hasMore = false) => ({
    result: { items, page, page_size: size, total, has_more: hasMore }, page, requestedPageSize: size,
  });
  const directorySelection = (privateOwner = true) => ({
    project: { platformWorkspaceId: privateOwner ? personalWorkspace : "offline-workspace",
      platformProjectId: privateOwner ? "offline-personal-catalog" : "offline-catalog" },
    catalog, accountScope,
  });
  const directoryResolve = (pages, privateOwner = true, selected = directorySelection(privateOwner)) =>
    exactOfficialPortraitDirectoryOwner(pages, privateOwner ? personalRemote : projectIdentity, selected);
  const directoryJobsBefore = JSON.stringify(reviews()), directoryCatalogBefore = JSON.stringify(core.getPlatformCatalog());
  const directoryInputsBefore = JSON.stringify(catalog);
  assert.throws(() => exactOfficialPortraitOwner({ code: 0, data: [{
    project_id: projectIdentity, team_id: teamIdentity, group_id: groupIdentity,
  }] }, personalRemote, directorySelection()), error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID" && error.details?.reason === "PROJECT_MISSING");
  for (const team of [null, ""]) {
    assert.deepEqual(directoryResolve([directoryPage([{ ...directoryRow(), team_id: team }])]), { ownerType: "user" });
  }
  assert.deepEqual(directoryResolve([directoryPage([directoryRow(false)])], false), { ownerType: "team", teamId: teamIdentity });
  checks.push("packaged fresh exact PRIVATE directory resolves a personal owner omitted by the deprecated team-only list, while the matching TEAM path remains exact");

  for (const scenario of ["missing-space", "lowercase-space", "unknown-space", "missing-team", "private-team",
    "missing-group", "null-group", "empty-group", "team-empty", "team-null", "team-whitespace"]) {
    const privateOwner = !scenario.startsWith("team-"), raw = directoryRow(privateOwner);
    if (scenario === "missing-space") delete raw.space_type;
    if (scenario === "lowercase-space") raw.space_type = "private";
    if (scenario === "unknown-space") raw.space_type = "PERSONAL";
    if (scenario === "missing-team") delete raw.team_id;
    if (scenario === "private-team") raw.team_id = teamIdentity;
    if (scenario === "missing-group") delete raw.group_id;
    if (scenario === "null-group") raw.group_id = null;
    if (scenario === "empty-group") raw.group_id = "";
    if (scenario === "team-empty") raw.team_id = "";
    if (scenario === "team-null") raw.team_id = null;
    if (scenario === "team-whitespace") raw.team_id = " team ";
    assert.throws(() => directoryResolve([directoryPage([raw])], privateOwner));
  }
  checks.push("packaged directory ownership requires raw PRIVATE or TEAM, explicit valid team identity and a nonempty group instead of inferring normalized missing fields");

  const directoryOther = () => ({ ...directoryRow(), project_id: "offline-directory-other", context_ref: "opaque-directory-other" });
  const firstDirectoryPage = () => {
    const first = directoryPage([directoryOther()], 1, 1, 2, true); first.requestedPageSize = 200; return first;
  };
  assert.deepEqual(directoryResolve([firstDirectoryPage(), directoryPage([directoryRow()], 2, 1, 2)]), { ownerType: "user" });
  for (const scenario of ["empty", "unfinished", "page-gap", "response-page", "wrong-count", "changed-total", "changed-size", "early-terminal", "too-many-pages"]) {
    const first = firstDirectoryPage(), last = directoryPage([directoryRow()], 2, 1, 2);
    let pages = [first, last];
    if (scenario === "empty") pages = [];
    if (scenario === "unfinished") pages = [first];
    if (scenario === "page-gap") last.page = 3;
    if (scenario === "response-page") last.result.page = 3;
    if (scenario === "wrong-count") pages = [directoryPage([directoryRow()], 1, 200, 2)];
    if (scenario === "changed-total") last.result.total = 3;
    if (scenario === "changed-size") { last.requestedPageSize = 2; last.result.page_size = 2; last.result.total = 3; }
    if (scenario === "early-terminal") first.result.has_more = false;
    if (scenario === "too-many-pages") pages = Array.from({ length: 501 }, () => first);
    assert.throws(() => directoryResolve(pages));
  }
  checks.push("packaged directory proof consumes complete contiguous pages with a server-clamped size and rejects partial, changed or excessive pagination");

  assert.throws(() => directoryResolve([directoryPage([directoryRow(), { ...directoryRow(), team_id: teamIdentity }])]));
  for (const duplicate of ["project", "context"]) {
    const first = firstDirectoryPage(), last = directoryPage([directoryRow()], 2, 1, 2);
    if (duplicate === "project") first.result.items = [{ ...directoryRow(), context_ref: "opaque-directory-duplicate" }];
    if (duplicate === "context") first.result.items[0].context_ref = directoryRow().context_ref;
    assert.throws(() => directoryResolve([first, last]));
  }
  assert.throws(() => directoryResolve([directoryPage([directoryOther()])]),
    error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID" && error.details?.reason === "PROJECT_MISSING");
  checks.push("packaged directory proof rejects duplicate project owners and context references within or across pages and never substitutes an unrelated project");

  for (const privateOwner of [true, false]) {
    const workspaceIndex = privateOwner ? 1 : 0, projectIndex = privateOwner ? 1 : 0;
    const mutations = [
      value => { value.accountScope = "b".repeat(64); },
      value => { value.catalog.workspaces[workspaceIndex].officialIdentity.accountScope = "b".repeat(64); },
      value => { delete value.catalog.workspaces[workspaceIndex].officialIdentity; },
      value => { value.catalog.workspaces[workspaceIndex].available = false; },
      value => { value.catalog.workspaces[workspaceIndex].kind = privateOwner ? "team" : "personal"; },
      value => { value.catalog.workspaces[workspaceIndex].officialIdentity.teamId = "foreign-team"; },
      value => { value.catalog.workspaces[workspaceIndex].officialIdentity.groupId = "foreign-group"; },
      value => { value.catalog.projects[projectIndex].available = false; },
      value => { value.catalog.projects[projectIndex].workspaceId = "foreign-workspace"; },
      value => { value.catalog.projects[projectIndex].remoteId = "foreign-project"; },
      value => { value.catalog.projects[projectIndex].remoteTeamId = "foreign-team"; },
      value => { value.catalog.projects[projectIndex].remoteGroupId = "foreign-group"; },
      value => { value.catalog.projects[projectIndex].homeUrl = "https://blueaivideo.com/home?projectId=foreign-project"; },
      value => { value.catalog.projects.push(structuredClone(value.catalog.projects[projectIndex])); },
      value => { value.catalog.workspaces.push(structuredClone(value.catalog.workspaces[workspaceIndex])); },
    ];
    for (const mutate of mutations) {
      const selected = structuredClone(directorySelection(privateOwner)); mutate(selected);
      assert.throws(() => directoryResolve([directoryPage([directoryRow(privateOwner)])], privateOwner, selected),
        error => error.code === "OFFICIAL_PROJECT_METADATA_INVALID" && error.details?.reason === "OWNER_CONFLICT");
    }
  }
  checks.push("packaged PRIVATE and TEAM directory owners both require unique available same-account cached project, workspace, group, team and canonical URL anchors");

  let boundedDirectoryError;
  try { directoryResolve([directoryPage([{ ...directoryRow(), group_id: "synthetic-private-foreign-group" }])]); }
  catch (error) { boundedDirectoryError = error; }
  assert(boundedDirectoryError);
  assert.equal(boundedDirectoryError.code, "OFFICIAL_PROJECT_METADATA_INVALID");
  assert.deepEqual(boundedDirectoryError.details, { stage: "project-ownership", reason: "OWNER_CONFLICT" });
  assert(!/synthetic-private-foreign-group|offline-personal-project|opaque-directory/.test(String(boundedDirectoryError.message) + JSON.stringify(boundedDirectoryError.details)));
  assert.equal(JSON.stringify(catalog), directoryInputsBefore);
  assert.equal(JSON.stringify(core.getPlatformCatalog()), directoryCatalogBefore);
  assert.equal(JSON.stringify(reviews()), directoryJobsBefore);
  assert.equal(core.getPortrait(personalJob.portraitId).platformStatus, "queued");
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("fresh directory helper failures expose bounded diagnostics and never mutate cached identities, legacy jobs, personal review state or generation authority");

  // A manual preflight from an older application has no persisted reference
  // provenance. Only a NEW exact local reference-use guard may adopt it.
  // Creating these synthetic jobs never loads the official execution service.
  const legacyFixture = label => {
    const sourceFile = path.join(isolatedRoot, "synthetic-legacy-" + label + ".mp4");
    fs.writeFileSync(sourceFile, Buffer.from("Synthetic unique legacy identity: " + label + "; never uploaded.\n"));
    const project = core.createProject({ name: "Synthetic legacy " + label, prompt: "@视频1 synthetic legacy",
      modelName: "Seedance 2.5 全能参考", platformWorkspaceId: personalWorkspace, platformProjectId: "offline-personal-catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=" + personalRemote + "&sessionId=legacy-" + label });
    const portrait = core.addPortraits([sourceFile], true)[0];
    core.updatePortraitMetadata(portrait.id, { displayName: "Synthetic legacy " + label, applicationScope: "domestic" });
    const job = core.submitPortraitReview(portrait.id, project.id);
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED",
      errorMessage: "Synthetic unsent project ownership preflight" });
    assert.equal(core.getJob(job.id).parameters.videoReferenceAuthorization, undefined);
    assert.equal(portraitReviewRecovery(core.getJob(job.id)), "not-sent");
    return { project, portrait: core.getPortrait(portrait.id), sourceFile, job: core.getJob(job.id) };
  };
  const legacyUses = ["original", "alias"].map(label => {
    const value = legacyFixture(label);
    const alias = path.join(isolatedRoot, "synthetic-legacy-new-selection-" + label + ".mp4");
    fs.copyFileSync(value.sourceFile, alias, fs.constants.COPYFILE_EXCL);
    database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
      .run("video_reference_metadata_recovery:v1:" + value.job.id,
        JSON.stringify({ errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" }), checkedAt);
    return { ...value, selectedFile: label === "alias" ? alias : value.sourceFile,
      snapshotBytes: fs.readFileSync(value.job.references[0].filePath), portraitBytes: fs.readFileSync(value.portrait.filePath) };
  });
  const beforeLegacyReopen = legacyUses.map(value => core.getJob(value.job.id)), legacyReviewCount = reviews().length;
  database.close(); openedDatabase = null;
  database = new XinyingDatabase(paths.databasePath); openedDatabase = database;
  core = new XinyingService(database, paths); core.videoAuthorizations.enable(); core.recoverInterruptedJobs();
  for (let index = 0; index < legacyUses.length; index++) {
    const value = legacyUses[index];
    assert.equal(core.listReferences(value.project.id).length, 0);
    core.videoAuthorizations.state(value.project.id, value.selectedFile);
    core.videoAuthorizations.state(value.project.id, value.selectedFile);
    assert.deepEqual(core.getJob(value.job.id), beforeLegacyReopen[index]);
    assert.equal(core.videoAuthorizations.assertAllowed(core.getJob(value.job.id)), false);
    assert(!core.listJobEvents(value.job.id).some(event => event.code === "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED"));
  }
  assert.equal(reviews().length, legacyReviewCount);
  checks.push("packaged legacy metadata jobs without reference provenance survive actual SQLite reopen and status reads unchanged with no upload owner");

  const adoptedLegacy = [];
  for (const value of legacyUses) {
    let live = true, guardReads = 0;
    const guard = () => { guardReads++; if (!live) throw Error("Synthetic reference permission revoked"); };
    const outcome = core.videoAuthorizations.start(value.project.id, value.selectedFile, guard);
    assert.equal(outcome.status, "authorizing"); assert.equal(outcome.jobId, value.job.id);
    const adopted = core.getJob(value.job.id);
    assert.equal(adopted.id, value.job.id); assert.equal(adopted.projectId, value.project.id); assert.equal(adopted.portraitId, value.portrait.id);
    assert.equal(adopted.status, "queued"); assert.equal(adopted.retryCount, value.job.retryCount + 1);
    assert(adopted.parameters.videoReferenceAuthorization);
    assert.equal(core.videoAuthorizations.assertAllowed(adopted), true);
    assert(guardReads > 0);
    assert.equal(core.listReferences(value.project.id).length, 0);
    assert(core.listJobEvents(value.job.id).some(event => event.code === "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED"));
    assert(core.listJobEvents(value.job.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED"));
    adoptedLegacy.push({ value, adopted, guard, revoke: () => { live = false; } });
  }
  assert.equal(reviews().length, legacyReviewCount);
  checks.push("fresh exact same-byte reference guards adopt and resume the same legacy job and portrait, including a different file path without workbench references");

  for (const { value, adopted, guard } of adoptedLegacy) {
    assert.deepEqual(adopted.references, value.job.references);
    assert.deepEqual(adopted.parameters.portraitReviewSnapshot, value.job.parameters.portraitReviewSnapshot);
    for (const [key, expected] of Object.entries(value.job.parameters)) assert.deepEqual(adopted.parameters[key], expected);
    assert.deepEqual(fs.readFileSync(adopted.references[0].filePath), value.snapshotBytes);
    assert.deepEqual(fs.readFileSync(value.portrait.filePath), value.portraitBytes);
    const portrait = core.getPortrait(value.portrait.id);
    for (const key of ["id", "name", "displayName", "filePath", "mimeType", "consentConfirmed", "gender", "ageGroup", "ethnicity", "applicationScope", "createdAt"])
      assert.deepEqual(portrait[key], value.portrait[key]);
    const repeated = core.videoAuthorizations.start(value.project.id, value.selectedFile, guard);
    assert.equal(repeated.status, "authorizing"); assert.equal(repeated.jobId, adopted.id);
    assert.equal(core.getJob(adopted.id).retryCount, adopted.retryCount);
    // An invalid new entrance must throw before granting or mutating anything.
    assert.throws(() => core.videoAuthorizations.start(value.project.id, value.selectedFile, () => { throw Error("Synthetic extra revoked entrance"); }));
    assert.deepEqual(core.getJob(adopted.id), adopted);
  }
  checks.push("adoption preserves all frozen snapshot parameters and bytes and deduplicates queued reference actions without replacing the portrait or manufacturing approval");

  for (const { value, adopted, revoke } of adoptedLegacy) {
    const before = core.getJob(adopted.id);
    revoke();
    assert.throws(() => core.videoAuthorizations.assertAllowed(core.getJob(adopted.id)),
      error => error.code === "VIDEO_AUTHORIZATION_SELECTION_CHANGED");
    assert.deepEqual(core.getJob(adopted.id), before);
    assert.equal(core.getPortrait(value.portrait.id).platformStatus, "queued");
  }
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("revoking the new live guard stops adopted legacy authorization without a generation, official registration or inherited upload authority");

  for (const scenario of ["upload", "registration", "remote-task", "rejected", "cancelled", "snapshot-consent", "portrait-consent", "target", "model"]) {
    const value = legacyFixture("blocked-" + scenario);
    if (scenario === "upload") core.recordJobExecutionState(value.job.id, { officialUploadPending: {} });
    if (scenario === "registration") core.recordJobExecutionState(value.job.id, { officialPortraitAttempt: {} });
    if (scenario === "remote-task") core.updateJob(value.job.id, { platformTaskId: "portrait:synthetic-unknown-remote" });
    if (scenario === "rejected") core.updateJob(value.job.id, { errorCode: "OFFICIAL_PORTRAIT_REVIEW_REJECTED", errorMessage: "Synthetic actual rejection" });
    if (scenario === "cancelled") core.updateJob(value.job.id, { status: "cancelled" });
    if (scenario === "portrait-consent") database.db.prepare("UPDATE portrait_assets SET consent_confirmed=0 WHERE id=?").run(value.portrait.id);
    if (scenario === "snapshot-consent") {
      // Corrupt only this isolated synthetic persisted fixture. Production's
      // immutable execution-state API correctly forbids changing a snapshot.
      const current = core.getJob(value.job.id);
      const parameters = { ...current.parameters, portraitReviewSnapshot: { ...current.parameters.portraitReviewSnapshot, consentConfirmed: false } };
      database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify(parameters), value.job.id);
    }
    if (scenario === "target") core.updateProject(value.project.id, {
      platformUrl: "https://blueaivideo.com/agentlab?projectId=" + personalRemote + "&sessionId=changed-blocked-target" });
    const before = core.getJob(value.job.id), count = reviews().length;
    const selectedModel = scenario === "model" ? "Seedance 2.5 全能参考(海外版)" : "Seedance 2.5 全能参考";
    core.videoAuthorizations.start(value.project.id, value.sourceFile, () => {}, selectedModel);
    assert.deepEqual(core.getJob(value.job.id), before);
    assert.equal(core.getJob(value.job.id).parameters.videoReferenceAuthorization, undefined);
    assert.equal(reviews().length, count);
    assert(!core.listJobEvents(value.job.id).some(event => event.code === "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED"));
  }
  assert.equal(core.listJobsByKind("generation").length, 0);
  checks.push("unknown writes, actual rejection, cancellation, missing consent and mismatched targets or model scopes cannot be adopted as fresh legacy reference authorization");

  const loadedFiles = Object.keys(require.cache);
  assert(!loadedFiles.some(file => /[/\\]dist-electron[/\\]main[/\\](?:main|ipc-handlers|official-mcp[/\\](?:service|oauth|credential-store|runtime))\.js$/.test(file)), "Production main and official execution modules must never start");
  assert(loadedFiles.every(file => file === __filename || inside(file, archive) || inside(file, `${archive}.unpacked`)), "No workspace source or outside application module may substitute for packaged modules");
  assert.deepEqual(calls, { networkRequests: 0, subprocesses: 0, workers: 0 });
  database.close(); openedDatabase = null;
  console.log(JSON.stringify({ ok: true, kind: "video-legacy-local-packaged-native-probe", version: metadata.version,
    electronVersion: process.versions.electron, nativePlatform: process.platform, nativeArch: process.arch, actualPackagedAsarModules: true, packagedModules: loaded,
    sqliteOpenedAndReopened: true, syntheticMediaOnly: true, checks, originalProductionMainStarted: false, productionProfileAccessed: false,
    networkRequests: calls.networkRequests, subprocesses: calls.subprocesses, workers: calls.workers,
    uploads: 0, portraitRegistrations: 0, realGenerations: 0, actualOfficialReviewApproved: false }));
})().catch(error => {
  try { if (openedDatabase) openedDatabase.close(); } catch { /* Preserve the original assertion failure. */ }
  console.error(JSON.stringify({ ok: false, kind: "video-legacy-local-packaged-native-probe", error: String(error?.stack || error),
    networkRequests: calls.networkRequests, subprocesses: calls.subprocesses, workers: calls.workers,
    uploads: 0, realGenerations: 0, actualOfficialReviewApproved: false, checks }));
  process.exitCode = 1;
});






