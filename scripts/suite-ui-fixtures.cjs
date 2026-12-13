"use strict";

// QA-only data helper. Not imported by production and never seeds on require.
// New offline Electron host must explicitly opt in with --suite-fixtures.
// No existing-DB mode, OAuth/context forgery, upload or generation invocation.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const repository = path.resolve(__dirname, "..");
const area = path.join(repository, "artifacts/suite-ui-20261213");
const ownerName = ".suite-ui-offline-fixture-owner.json";
const issued = new WeakMap();
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLocaleLowerCase("en-US") === path.resolve(b).toLocaleLowerCase("en-US")
  : path.resolve(a) === path.resolve(b);
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const within = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
};
function directory(file) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isDirectory() || !samePath(fs.realpathSync(file), file)) throw Error("Suite QA root is not an ordinary independent directory");
}
function media(file, extension) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || !samePath(fs.realpathSync(file), file)
    || path.extname(file).toLowerCase() !== extension || stat.size < 1 || stat.size > 100 * 1024 * 1024) {
    throw Error("Expected an existing, ordinary, bounded local Suite QA media file");
  }
  return { path: path.relative(repository, file).split(path.sep).join("/"), bytes: stat.size, sha256: hash(file) };
}
function explicitOffline(options) {
  if (!process.argv.includes("--suite-fixtures") || options?.confirmOfflineOnly !== true) {
    throw Error("Suite fixtures require explicit --suite-fixtures and offline-only confirmation");
  }
  if (!process.versions.electron) throw Error("Suite fixture persistence must run in the new offline Electron host, not a plain Node process");
  const { app } = require("electron");
  if (app.isPackaged) throw Error("Suite QA fixture seeding is forbidden in packaged applications");
  return app;
}

/** Issues a non-serializable, one-process capability for a NEW root only.
 * Do not point this helper at a running, existing or user-selected profile. */
function createSuiteUiFixtureRoot(options) {
  explicitOffline(options);
  directory(repository); directory(path.join(repository, "artifacts")); directory(area);
  const sources = {
    image: path.join(repository, "src/renderer/assets/suite-landscape.jpg"),
    video: path.join(repository, "prototypes/opensource-suite-20261213/src/assets/preview.webm"),
  };
  const sourceMedia = { image: media(sources.image, ".jpg"), video: media(sources.video, ".webm") };
  const root = fs.mkdtempSync(path.join(area, "native-acceptance-"));
  directory(root);
  const ticket = Object.freeze({
    root,
    dataDir: path.join(root, "data"),
    appDataDir: path.join(root, "app-data"),
    profileDir: path.join(root, "profile"),
    sessionDir: path.join(root, "session"),
    logsDir: path.join(root, "logs"),
    codexHome: path.join(root, "codex-profile"),
    dshHome: path.join(root, "dsh-profile"),
    fixtureMaterialsDir: path.join(root, "fixture-materials"),
  });
  for (const [key, value] of Object.entries(ticket)) if (key !== "root" && key !== "dataDir") fs.mkdirSync(value, { mode: 0o700 });
  const owner = { schemaVersion: 1, kind: "suite-ui-offline-synthetic-qa", nonce: randomUUID(), root, createdAt: new Date().toISOString() };
  fs.writeFileSync(path.join(root, ownerName), JSON.stringify(owner, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  issued.set(ticket, { owner, sources, sourceMedia, consumed: false });
  return ticket;
}

/** Uses real core/service/AiStore persistence but ONLY in its freshly issued
 * root. Every job is inserted already-completed: never queue, submit, upload,
 * authorize, connect, synchronize an account, or call OfficialMcpService. */
function seedSuiteUiFixtures(ticket, options) {
  const app = explicitOffline(options);
  const capability = issued.get(ticket);
  if (!capability || capability.consumed) throw Error("Suite fixture root was not freshly issued by this process or was already consumed");
  if (options.rendererNetworkBlockedByHost !== true) throw Error("New QA host must install its renderer HTTP(S) denial before loading the real main process");
  directory(area); directory(ticket.root);
  if (!within(area, ticket.root) || path.dirname(ticket.root) !== area || !/^native-acceptance-[A-Za-z0-9]+$/.test(path.basename(ticket.root))) throw Error("Suite fixture root escapes its dedicated workspace area");
  const marker = path.join(ticket.root, ownerName);
  if (!fs.lstatSync(marker).isFile() || fs.lstatSync(marker).isSymbolicLink()
    || fs.readFileSync(marker, "utf8") !== JSON.stringify(capability.owner, null, 2) + "\n") throw Error("Suite fixture ownership changed");
  // Never open, migrate, read, or overwrite an existing database, even an empty
  // one. Failure evidence remains in this new root; create a new host to retry.
  if (fs.existsSync(ticket.dataDir)) throw Error("Suite fixture data directory already exists; existing DB mode is not supported");
  for (const [key, expected] of [["XINYING_DATA_DIR", ticket.dataDir], ["CODEX_HOME", ticket.codexHome], ["DSH_HOME", ticket.dshHome]]) {
    if (!process.env[key] || !samePath(process.env[key], expected)) throw Error(`New QA host has not isolated ${key}`);
  }
  if (process.platform === "win32" && (!process.env.APPDATA || !samePath(process.env.APPDATA, ticket.appDataDir))) throw Error("New QA host has not isolated child-process APPDATA");
  for (const [key, expected] of [["appData", ticket.appDataDir], ["userData", ticket.profileDir], ["sessionData", ticket.sessionDir]]) {
    if (!samePath(app.getPath(key), expected)) throw Error(`New QA host has not isolated Electron ${key}`);
  }
  if (process.env.XINYING_DISABLE_AUTO_UPDATE !== "1") throw Error("Auto-update must be disabled in Suite QA");
  capability.consumed = true;
  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "TYPESAFE_API_KEY", "XINYING_AI_SESSION_KEY", "VITE_DEV_SERVER_URL", "XINYING_APP_EXECUTABLE"]) delete process.env[key];
  globalThis.fetch = async () => { throw Error("HTTP(S) disabled in explicit offline Suite UI QA"); };

  const { createAppPaths } = require(path.join(repository, "dist-electron/core/paths.js"));
  const { XinyingDatabase } = require(path.join(repository, "dist-electron/core/database.js"));
  const { XinyingService } = require(path.join(repository, "dist-electron/core/service.js"));
  const { AiStore } = require(path.join(repository, "dist-electron/main/ai/store.js"));
  const { AiWorkspaceService } = require(path.join(repository, "dist-electron/main/ai/workspace.js"));
  const { AiGenerationPlanService } = require(path.join(repository, "dist-electron/main/ai/generation-plan.js"));
  const paths = createAppPaths(ticket.dataDir);
  if (!samePath(paths.databasePath, path.join(ticket.dataDir, "xinying.sqlite3"))) throw Error("Unexpected Suite QA database path");
  const database = new XinyingDatabase(paths.databasePath);
  try {
    const core = new XinyingService(database, paths);
    const store = new AiStore(database, { available: () => false, encrypt() { throw Error("No credentials in synthetic Suite QA"); }, decrypt() { throw Error("No credentials in synthetic Suite QA"); } });
    const fixtureWorkspace = new AiWorkspaceService(store, database);
    const fixturePlans = new AiGenerationPlanService(store, fixtureWorkspace, core);
    const imagePath = path.join(paths.outputsDir, "UI合成-山野参考.jpg");
    const videoPath = path.join(paths.outputsDir, "UI合成-本地预览.webm");
    fs.copyFileSync(capability.sources.image, imagePath, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(capability.sources.video, videoPath, fs.constants.COPYFILE_EXCL);
    if (hash(imagePath) !== capability.sourceMedia.image.sha256 || hash(videoPath) !== capability.sourceMedia.video.sha256) throw Error("Suite QA local media changed during copy");
    const workspaceId = "suite-ui-synthetic-workspace";
    const names = ["山野 · 形象短片", "香氛 · 光与气息", "JIN · Live Session", "运动饮料 · 水的力量", "新季视觉参考", "城市日光", "服装材质试验", "产品静物"];
    const timestamp = new Date().toISOString();
    const catalogProjects = names.map((name, index) => ({ id: `suite-ui-synthetic-catalog-${index + 1}`, workspaceId,
      name: `[UI合成] ${name}`, shortId: `QA-${index + 1}`, remoteId: `suite-ui-synthetic-remote-${index + 1}`,
      homeUrl: `https://blueaivideo.com/agentlab?tab=generation&projectId=suite-ui-synthetic-remote-${index + 1}&sessionId=suite-ui-synthetic-session-${index + 1}`,
      available: true, isCurrent: index === 0, sortOrder: index, lastSeenAt: timestamp }));
    let selectedProject, selectedConversation;
    database.transaction(() => {
      core.syncPlatformCatalog({ workspaces: [{ id: workspaceId, name: "UI离线合成验收空间", kind: "personal", description: "仅用于隔离原生UI验收，不是真实官方空间", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: timestamp }],
        projects: catalogProjects, currentWorkspaceId: workspaceId, currentProjectId: catalogProjects[0].id,
        customerOptions: [], creationTypeOptions: [], syncedAt: timestamp });
      const projects = catalogProjects.map((catalog, index) => core.createProject({ name: catalog.name,
        description: "离线合成UI数据；ID和媒体均为本地验收fixture，不代表官方账号、审核或生成记录。",
        prompt: `[UI合成测试，未提交] ${names[index]}：固定机位，保留场景关系。\n本段只检查排版、草稿和参数控件。`,
        modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "16:9", duration: 5,
        resolution: "1080p", audioEnabled: true, networkEnabled: false, platformWorkspaceId: workspaceId,
        platformProjectId: catalog.id, platformUrl: catalog.homeUrl }));
      selectedProject = projects[0];
      // Explicitly suppress the optional background video preauthorization.
      // WebM is a local result-preview fixture, not a supported upload reference.
      const references = core.addReferences(selectedProject.id, [imagePath], { preauthorize: false });
      selectedProject = core.selectGenerationProject(selectedProject.id);
      const insertCompleted = database.db.prepare(`INSERT INTO jobs
        (id, kind, project_id, portrait_id, status, platform_task_id, platform_execution_id, progress, progress_label,
         prompt_snapshot, parameters_json, references_json, output_path, output_url, automation_stage, recovery_state,
         created_at, submitted_at, completed_at, updated_at)
        VALUES (?, 'generation', ?, NULL, 'completed', NULL, NULL, 100, ?, ?, ?, ?, ?, NULL, 'completed', 'none', ?, NULL, ?, ?)`);
      for (let index = 0; index < 6; index++) {
        const image = index % 2 === 0;
        const id = randomUUID(), createdAt = new Date(Date.parse(timestamp) - index * 60000).toISOString();
        const refs = references.filter(reference => !image || reference.mimeType.startsWith("image/"));
        const prompt = `[UI合成${image ? "图片" : "视频"} ${index + 1}，未调用模型] 仅测试本地展示、选择和编辑入口；画质参数是合成快照，不代表预览文件真实画质。`;
        const parameters = { ...selectedProject, mode: image ? "image-generation" : "reference-to-video",
          modelName: image ? "Nanobanana 2.1 稳定版" : "Seedance 2.5 全能参考",
          resolution: image ? "2K" : index === 1 ? "480p" : index === 3 ? "1080p" : "4k", draftMode: !image && index === 1,
          networkEnabled: false, taskOrigin: ["workbench", "ai-director", "reuse-edit"][index % 3],
          materialOrder: refs.map(reference => `reference:${reference.id}`), portraitIds: [],
          uiFixture: { synthetic: true, realGeneration: false, officialReceipt: false, mediaQualityIsSyntheticMetadata: !image } };
        insertCompleted.run(id, selectedProject.id, "UI离线合成完成态 · 未提交生成", prompt,
          JSON.stringify(parameters), JSON.stringify(refs), image ? imagePath : videoPath, createdAt, createdAt, createdAt);
        core.addJobEvent(id, "info", "UI_SYNTHETIC_FIXTURE", "纯本地合成完成态，用于UI验收；没有上传、授权、官方任务号或模型调用", { synthetic: true });
      }
      const personal = core.listResults(selectedProject.id);
      core.syncPlatformResults(selectedProject.id, personal.map((result, index) => ({ ...result,
        id: `suite-ui-synthetic-team-${index + 1}`, source: "project", name: `[UI合成全员] ${index + 1}.${result.mediaKind === "image" ? "jpg" : "webm"}`,
        marked: index === 1, platformMarked: undefined, officialMaterial: undefined })), "project");
      for (const title of names.slice(1, 6)) store.update(store.create(selectedProject.id).conversation.id, { title: `[UI合成] ${title}` });
      selectedConversation = store.create(selectedProject.id).conversation.id;
      store.update(selectedConversation, { title: "[UI合成] 山野 · 春季形象短片", draft: "" });
      // Exercise the real plan serializer/UI with this NEW root's own image.
      // Read-only, no cloud/upload grant, no apply/authorize/submit operation.
      const fixtureImage = references.find(reference => reference.mimeType.startsWith("image/"));
      if (!fixtureImage) throw Error("UI合成方案缺少本次真实图片参考");
      const fixtureModels = store.ensureGenerationModels(selectedConversation);
      fixtureWorkspace.grant(selectedConversation, { root: path.dirname(fixtureImage.filePath), mode: "read-only", cloudAnalysis: false, platformUpload: false });
      fixturePlans.save(selectedConversation, {
        prompt: "[UI合成方案，未调用模型] @图1 仅作场景参考。清晨山野，一镜到底，光线自然；此方案仅供右侧真实参数布局验收。",
        count: 1,
        materials: [{ kind: "file", path: fixtureImage.filePath, role: "scene" }],
        settings: { modelName: fixtureModels.generationModels.videoModel, mode: "reference-to-video", aspectRatio: "16:9", duration: 12, resolution: "1080p", videoFormat: "mp4", audioEnabled: true, networkEnabled: false, autoPortraitAudit: true, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: {} },
      }, 0, false);
      store.saveMessage({ id: randomUUID(), conversationId: selectedConversation, role: "user", text: "[UI离线合成对话] 请检查一支12秒山野短片的创作布局。这不是实际AI请求。", status: "completed", createdAt: timestamp });
      store.saveMessage({ id: randomUUID(), conversationId: selectedConversation, role: "assistant", text: "这是明确标注的UI合成聊天内容，未调用AI、MCP或模型。\n\n```text\n[UI合成提示词]\n0—3秒：清晨的山野与衣料细节。\n3—8秒：镜头平稳拉开。\n8—12秒：人物停留，镜头停稳。\n```\n\n工作台、素材和结果卡来自本次新隔离目录内的真实持久化；官方历史保持未授权提示，没有伪造OAuth或官方回执。", status: "completed", createdAt: new Date(Date.parse(timestamp) + 1).toISOString() });
    });
    const results = core.listResults(selectedProject.id);
    const activeJobs = database.db.prepare("SELECT COUNT(*) AS count FROM jobs WHERE status <> 'completed'").get().count;
    if (activeJobs !== 0 || core.listProjects().length !== 8 || core.currentGenerationProject()?.id !== selectedProject.id
      || results.filter(result => result.source === "personal").length !== 6 || results.filter(result => result.source === "project").length !== 6) throw Error("Suite synthetic fixture postconditions failed");
    const report = { schemaVersion: 1, kind: "suite-ui-offline-synthetic-fixture", root: ticket.root,
      projects: 8, generationProjectId: selectedProject.id, catalogProjectId: selectedProject.platformProjectId,
      syntheticPlans: store.generationPlan(selectedConversation) ? 1 : 0,
      sessionId: "suite-ui-synthetic-session-1", directorConversationId: selectedConversation,
      personalResults: 6, projectResults: 6, completedSyntheticJobs: 6, activeJobs: 0,
      sourceMedia: capability.sourceMedia, localMedia: { image: imagePath, video: videoPath },
      oauthOrOfficialContextSeeded: false, officialHistoryProjected: false, credentialsReadOrCopied: false,
      uploads: 0, realGenerations: 0, existingDatabaseOpened: false,
      rendererNetworkDenialDeclaredByExplicitHost: true, mainFetchDenied: true,
      limitation: "Official conversation history still requires real authorization and is intentionally not forged; preview video quality badges describe synthetic UI parameters only." };
    fs.writeFileSync(path.join(ticket.root, "suite-fixtures-evidence.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
    return report;
  } finally { database.close(); }
}

module.exports = { createSuiteUiFixtureRoot, seedSuiteUiFixtures };
if (require.main === module) throw Error("Not a launcher. Review this QA-only helper, then call it only from a NEW explicit --suite-fixtures offline Electron host.");
