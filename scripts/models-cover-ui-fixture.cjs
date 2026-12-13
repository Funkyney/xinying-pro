"use strict";

// Explicit source-only read-side UI fixture. This module never imports Electron
// or product services, creates official context, or offers a generation action.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");

const channels = Object.freeze({ status: "generation-models:status", refresh: "generation-models:refresh", configure: "generation-models:configure" });
const flags = Object.freeze(["--floating-fidelity-qa", "--suite-fixtures", "--models-cover-fixture"]);
const reason = "[UI合成] 仅检查模型目录与选择器；不是官方声明，未验证真实生成";
const installed = new WeakSet();
const clone = value => JSON.parse(JSON.stringify(value));
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b);

function assertModelsCoverOptIn(argv, isPackaged) {
  if (isPackaged || !flags.every(flag => argv.includes(flag))) {
    throw Error("Models/cover fixture requires all three explicit source-only offline QA flags");
  }
}

function ordinary(file, type) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !samePath(fs.realpathSync(file), file) || !(type === "directory" ? stat.isDirectory() : stat.isFile())) {
    throw Error("Models/cover fixture requires ordinary isolated local files");
  }
}

function createModelsCoverFixture({ argv, isPackaged, ticket, seeded, entryPath, networkDenied }) {
  assertModelsCoverOptIn(argv, isPackaged);
  if (networkDenied !== true || seeded?.kind !== "suite-ui-offline-synthetic-fixture"
    || seeded.root !== ticket?.root || seeded.oauthOrOfficialContextSeeded !== false
    || seeded.officialHistoryProjected !== false || seeded.existingDatabaseOpened !== false
    || seeded.credentialsReadOrCopied !== false || seeded.uploads !== 0 || seeded.realGenerations !== 0
    || seeded.rendererNetworkDenialDeclaredByExplicitHost !== true || seeded.mainFetchDenied !== true) {
    throw Error("Models/cover fixture requires the completed offline isolated seed report");
  }
  const repo = path.resolve(__dirname, ".."), area = path.join(repo, "artifacts/suite-ui-20261213");
  if (!samePath(path.dirname(ticket.root), area) || !/^native-acceptance-[A-Za-z0-9]+$/.test(path.basename(ticket.root))
    || !samePath(ticket.dataDir, path.join(ticket.root, "data")) || !samePath(entryPath, path.join(repo, "dist/index.html"))) {
    throw Error("Models/cover fixture escaped the new dedicated QA root or product entry");
  }
  ordinary(area, "directory"); ordinary(ticket.root, "directory"); ordinary(ticket.dataDir, "directory"); ordinary(entryPath, "file");
  const markerPath = path.join(ticket.root, ".suite-ui-offline-fixture-owner.json");
  ordinary(markerPath, "file");
  const owner = JSON.parse(fs.readFileSync(markerPath, "utf8"));
  if (owner.kind !== "suite-ui-offline-synthetic-qa" || owner.root !== ticket.root || !/^[a-f0-9-]{36}$/.test(owner.nonce)) {
    throw Error("Models/cover fixture ownership marker is invalid");
  }
  const evidencePath = path.join(ticket.root, "suite-fixtures-evidence.json");
  ordinary(evidencePath, "file");
  if (JSON.stringify(JSON.parse(fs.readFileSync(evidencePath, "utf8"))) !== JSON.stringify(seeded)) {
    throw Error("Models/cover fixture seed evidence changed");
  }
  if (!/^[a-f0-9-]{36}$/.test(seeded.generationProjectId) || seeded.sessionId !== "suite-ui-synthetic-session-1") {
    throw Error("Models/cover fixture target is not the original synthetic project/session");
  }

  const imageProfile = (name, maxImages = 4) => ({
    name, outputKind: "image", shortName: name, description: `${reason}；最多 ${maxImages} 张参考图`,
    modes: ["image-generation"], aspectRatios: ["1:1", "16:9"], resolutions: ["2K", "4K"],
    minDuration: 4, maxDuration: 30, audioSupported: false, networkSearchSupported: false, videoFormats: ["mp4"],
    imageBackgrounds: ["opaque", "transparent"],
    materialLimits: { maxTotal: maxImages, image: maxImages, video: 0, audio: 0, maxVideoDurationSeconds: 0, maxAudioDurationSeconds: 0 },
  });
  const videoName = "[UI合成] 新视频模型 · 仅文生视频 · 5/10/20秒";
  const videoProfile = {
    name: videoName, outputKind: "video", shortName: "[UI合成] 稀疏时长视频", description: `${reason}；仅 5、10、20 秒`,
    modes: ["text-to-video"], aspectRatios: ["16:9", "9:16"], resolutions: ["720p", "1080p"],
    minDuration: 5, maxDuration: 20, durations: [5, 10, 20], adaptiveDuration: false,
    audioSupported: false, networkSearchSupported: false, videoFormats: ["mp4"],
    materialLimits: { maxTotal: 0, image: 0, video: 0, audio: 0, maxVideoDurationSeconds: 0, maxAudioDurationSeconds: 0 },
  };
  const imageName = "[UI合成] 新图片模型 · 最多4张参考图";
  const longName = `[UI合成] ${"超长型号名称用于检查换行与完整显示 · ".repeat(6)}图像模型`;
  const compatible = profile => ({ name: profile.name, outputKind: profile.outputKind, modes: profile.modes,
    status: "compatible", reason, profile, verifiedGeneration: false });
  const items = [compatible(imageProfile(imageName)), compatible(videoProfile),
    { name: "[UI合成] 新发现模型", outputKind: "unknown", modes: [], status: "discovered", reason: "[UI合成] 已发现，尚未完成声明解析", verifiedGeneration: false },
    { name: "[UI合成] 特殊流程模型", outputKind: "video", modes: ["text-to-video"], status: "needs-adaptation", reason: "[UI合成] 声明缺少完整参考素材限制，不能推测为可用", verifiedGeneration: false },
    { name: "[UI合成] 当前账号不可用模型", outputKind: "image", modes: ["image-generation"], status: "unavailable", reason: "[UI合成] 当前隔离账号不可用；历史参数保留", verifiedGeneration: false },
    compatible(imageProfile(longName, 10))];
  const snapshot = {
    source: "official-mcp", scopeKey: createHash("sha256").update(`source-only-ui-synthetic:${ticket.root}`).digest("hex"),
    target: { projectId: "suite-ui-synthetic-remote-1", sessionId: seeded.sessionId },
    autoCheck: true, checkedAt: new Date().toISOString(), checking: false, stale: false, items,
  };
  const entryUrl = pathToFileURL(entryPath).href;
  const acceptsWindow = contents => contents?.getURL?.().split("#")[0] === entryUrl;
  function assertSender(event, contents) {
    if (!contents || event?.sender !== contents || event.senderFrame !== contents.mainFrame
      || event.senderFrame?.url?.split("#")[0] !== entryUrl || !acceptsWindow(contents)) {
      throw Error("[UI合成] 模型验收仅允许本次隔离窗口的主框架");
    }
  }
  function response(operation, event, input, contents) {
    assertSender(event, contents);
    if (operation === "status") {
      if (input !== undefined) throw Error("[UI合成] 状态查询不接受参数");
    } else if (operation === "refresh") {
      if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input)
        || Object.keys(input).some(key => key !== "automatic") || (input.automatic !== undefined && typeof input.automatic !== "boolean"))) {
        throw Error("[UI合成] 刷新参数无效");
      }
      if (argv.includes("--models-cover-refresh-error") && input?.automatic !== true) {
        snapshot.stale = true;
        snapshot.error = "[UI合成] 模拟离线刷新失败，保留上次有效目录；未连接官方服务";
      } else if (!snapshot.error) snapshot.checkedAt = new Date().toISOString();
    } else if (operation === "configure") {
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, "autoCheck") || typeof input.autoCheck !== "boolean") {
        throw Error("[UI合成] 自动检查设置无效");
      }
      // Fixture-only volatile state; never call a product configure/persistence path.
      snapshot.autoCheck = input.autoCheck;
    } else throw Error("[UI合成] 未授权的验收操作");
    return clone(snapshot);
  }
  return { acceptsWindow, response, report: Object.freeze({
    kind: "read-only-synthetic-model-directory", entries: items.length,
    target: Object.freeze({ ...snapshot.target }), syntheticScopeKey: snapshot.scopeKey,
    cases: Object.freeze(["image-compatible", "video-compatible-sparse-durations", "discovered", "needs-adaptation", "unavailable", "long-name"]),
    refreshErrorSimulation: argv.includes("--models-cover-refresh-error"),
    realHomeCoverService: true, productModelSettingsWritten: false, officialContextCreated: false,
    credentialAccess: false, networkRequests: false, uploads: 0, realGenerations: 0, verifiedGeneration: false,
    limitation: reason,
  }) };
}

function installModelsCoverFixture(ipcMain, window, fixture) {
  // Real handlers are registered by main first. Replace only these read-side
  // model-directory channels, once, when the exact current product entry loads.
  window.webContents.once("did-finish-load", () => {
    if (installed.has(fixture) || !fixture.acceptsWindow(window.webContents)) return;
    installed.add(fixture);
    for (const [operation, channel] of Object.entries(channels)) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (event, input) => fixture.response(operation, event, input, window.webContents));
    }
  });
}

module.exports = { assertModelsCoverOptIn, createModelsCoverFixture, installModelsCoverFixture, channels, reason };
