"use strict";

// Source-only read-side UI fixture. Never imports Electron or a product service,
// seeds official receipts, or provides a generation/authorization operation.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const channel = "platform-projects:local-history";
const origin = "https://xinying-ui-fixture.invalid/history/";
const reason = "[UI合成] 仅检查历史卡片排版；不是官方记录，不可提交生成";
const installed = new WeakSet();
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b);
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

function assertHistoryCardsOptIn(argv, isPackaged) {
  if (isPackaged || !["--floating-fidelity-qa", "--suite-fixtures", "--history-cards-fixture"].every(flag => argv.includes(flag))) {
    throw Error("History-card fixture requires all three explicit source-only offline QA flags");
  }
}

function ordinary(file, type) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !samePath(fs.realpathSync(file), file) || !(type === "directory" ? stat.isDirectory() : stat.isFile())) {
    throw Error("History-card fixture requires ordinary isolated local files");
  }
  return stat;
}

function createHistoryCardsFixture({ argv, isPackaged, ticket, seeded, entryPath, networkDenied }) {
  assertHistoryCardsOptIn(argv, isPackaged);
  if (networkDenied !== true || seeded?.kind !== "suite-ui-offline-synthetic-fixture"
    || seeded.root !== ticket?.root || seeded.oauthOrOfficialContextSeeded !== false
    || seeded.officialHistoryProjected !== false || seeded.existingDatabaseOpened !== false
    || seeded.credentialsReadOrCopied !== false || seeded.uploads !== 0 || seeded.realGenerations !== 0
    || seeded.rendererNetworkDenialDeclaredByExplicitHost !== true || seeded.mainFetchDenied !== true) {
    throw Error("History-card fixture requires the completed offline isolated seed report");
  }
  const repo = path.resolve(__dirname, ".."), area = path.join(repo, "artifacts/suite-ui-20261213");
  if (!samePath(path.dirname(ticket.root), area) || !/^native-acceptance-[A-Za-z0-9]+$/.test(path.basename(ticket.root))
    || !samePath(ticket.dataDir, path.join(ticket.root, "data")) || !samePath(entryPath, path.join(repo, "dist/index.html"))) {
    throw Error("History-card fixture escaped the new dedicated QA root or product entry");
  }
  ordinary(area, "directory"); ordinary(ticket.root, "directory"); ordinary(ticket.dataDir, "directory");
  const markerPath = path.join(ticket.root, ".suite-ui-offline-fixture-owner.json");
  ordinary(markerPath, "file");
  const owner = JSON.parse(fs.readFileSync(markerPath, "utf8"));
  if (owner.kind !== "suite-ui-offline-synthetic-qa" || owner.root !== ticket.root || !/^[a-f0-9-]{36}$/.test(owner.nonce)) {
    throw Error("History-card fixture ownership marker is invalid");
  }
  const evidencePath = path.join(ticket.root, "suite-fixtures-evidence.json");
  ordinary(evidencePath, "file");
  if (JSON.stringify(JSON.parse(fs.readFileSync(evidencePath, "utf8"))) !== JSON.stringify(seeded)) {
    throw Error("History-card fixture seed evidence changed");
  }
  if (!/^[a-f0-9-]{36}$/.test(seeded.generationProjectId) || seeded.sessionId !== "suite-ui-synthetic-session-1") {
    throw Error("History-card fixture target is not the original synthetic project/session");
  }
  const outputs = path.join(ticket.dataDir, "outputs");
  ordinary(outputs, "directory");
  const redirects = Object.create(null);
  for (const [kind, extension, leaf] of [["image", ".jpg", "image.jpg"], ["video", ".webm", "video.webm"]]) {
    const media = seeded.localMedia?.[kind];
    if (typeof media !== "string" || !inside(outputs, media) || path.extname(media).toLowerCase() !== extension) {
      throw Error("History-card fixture media escaped the new outputs directory");
    }
    const stat = ordinary(media, "file");
    if (stat.size < 1 || stat.size > 100 * 1024 * 1024) throw Error("History-card fixture media must be bounded");
    redirects[`${origin}${leaf}`] = `xinying-media://asset?path=${encodeURIComponent(media)}`;
  }
  Object.freeze(redirects);
  const image = `${origin}image.jpg`, video = `${origin}video.webm`;
  const cases = [
    ["图片封面 · 原生卡片", "image", image, image, "completed"],
    ["视频封面 · 图片海报", "video", video, image, "completed"],
    ["视频封面 · 无海报静止帧", "video", video, null, "completed"],
    ["超长提示词与参数 ".repeat(28), "image", image, image, "completed"],
    ["失败记录 · 无结果回退", "video", null, null, "failed"],
    ["第六张卡片 · 横向滚动", "image", image, image, "completed"],
  ];
  const selectedCases = argv.includes("--history-cards-single") ? cases.slice(0, 1) : cases;
  const entries = selectedCases.map(([label, mediaKind, outputUrl, previewUrl, status], index) => {
    const eventId = `ui-synthetic-history-${index + 1}`, prompt = `[UI合成] ${label}`;
    return { eventId, mediaKind, prompt, outputUrl, previewUrl, status,
      createdAt: new Date(Date.UTC(2026, 11, 13, 4, 0, -index)).toISOString(),
      settings: { mode: mediaKind === "image" ? "image-generation" : "reference-to-video", modelName: "[UI合成] 排版模型占位", aspectRatio: "16:9", resolution: "1080p", duration: 5 },
      source: { remoteProjectId: "suite-ui-synthetic-remote-1", sessionId: seeded.sessionId, eventId, prompt, materials: [], needsTargetSelection: true },
      editUnavailableReason: reason };
  });
  const page = { sessionId: seeded.sessionId, entries, beforeEventId: null, hasMore: false };
  const entryUrl = pathToFileURL(entryPath).href;
  function response(event, projectId, sessionId, contents) {
    if (!contents || event?.sender !== contents || event.senderFrame !== contents.mainFrame
      || event.senderFrame?.url?.split("#")[0] !== entryUrl || projectId !== seeded.generationProjectId || sessionId !== seeded.sessionId) {
      throw Error("[UI合成] 历史卡片验收仅允许本次隔离窗口的原项目与会话");
    }
    // Return detached data, never an object that can be mutated into a receipt.
    return JSON.parse(JSON.stringify(page));
  }
  return { redirects, response, acceptsWindow: contents => contents?.getURL?.().split("#")[0] === entryUrl,
    report: Object.freeze({ kind: "read-only-synthetic-history-cards", entries: entries.length,
    projectId: seeded.generationProjectId, sessionId: seeded.sessionId, officialHistoryProjected: false,
    officialReceiptsCreated: false, credentialAccess: false, networkRequests: false,
    cases: argv.includes("--history-cards-single") ? ["image"] : ["image", "video-poster", "video-idle-frame", "long-prompt", "failed-no-cover", "horizontal-scroll"],
    limitation: reason }) };
}

function installHistoryCardsFixture(ipcMain, window, fixture) {
  // Install after real main has registered its handlers, before the user opens
  // workbench. Do not retain/fallback to a real history or mutation handler.
  window.webContents.once("did-finish-load", () => {
    if (installed.has(fixture) || !fixture.acceptsWindow(window.webContents)) return;
    installed.add(fixture);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, projectId, sessionId) => fixture.response(event, projectId, sessionId, window.webContents));
  });
}

module.exports = { assertHistoryCardsOptIn, createHistoryCardsFixture, installHistoryCardsFixture, channel, origin };
