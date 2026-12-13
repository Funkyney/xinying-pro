import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { historyResultPlaybackUrl } from "../src/shared/conversation-history";

const require = createRequire(import.meta.url);
const helper = require("../scripts/history-cards-ui-fixture.cjs");
const host = require("../scripts/floating-fidelity-dev-host.cjs");
const repo = path.resolve(import.meta.dirname, ".."), area = path.join(repo, "artifacts/suite-ui-20261213");
const flags = ["--floating-fidelity-qa", "--suite-fixtures", "--history-cards-fixture"];
const entryPath = path.join(repo, "dist/index.html");
let root = "", ticket: any, seeded: any;
const options = () => ({ argv: flags, isPackaged: false, ticket, seeded, entryPath, networkDenied: true });
const evidence = () => fs.writeFileSync(path.join(root, "suite-fixtures-evidence.json"), JSON.stringify(seeded));

beforeEach(() => {
  // A clean checkout has no local QA evidence. Create only the fixed synthetic
  // parent chain, rejecting links before creating anything beneath them.
  for (const directory of [path.join(repo, "artifacts"), area]) {
    try { fs.mkdirSync(directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    const stat = fs.lstatSync(directory);
    expect(stat.isDirectory() && !stat.isSymbolicLink()).toBe(true);
    expect(fs.realpathSync(directory)).toBe(directory);
  }
  root = fs.mkdtempSync(path.join(area, "native-acceptance-"));
  ticket = { root, dataDir: path.join(root, "data") };
  const outputs = path.join(ticket.dataDir, "outputs"); fs.mkdirSync(outputs, { recursive: true });
  const image = path.join(outputs, "UI合成-图片.jpg"), video = path.join(outputs, "UI合成-视频.webm");
  fs.writeFileSync(image, "synthetic-image-not-rendered-in-unit-test"); fs.writeFileSync(video, "synthetic-video-not-rendered-in-unit-test");
  fs.writeFileSync(path.join(root, ".suite-ui-offline-fixture-owner.json"), JSON.stringify({ kind: "suite-ui-offline-synthetic-qa", root, nonce: randomUUID() }));
  seeded = { kind: "suite-ui-offline-synthetic-fixture", root, oauthOrOfficialContextSeeded: false,
    officialHistoryProjected: false, existingDatabaseOpened: false, credentialsReadOrCopied: false,
    uploads: 0, realGenerations: 0, rendererNetworkDenialDeclaredByExplicitHost: true, mainFetchDenied: true,
    generationProjectId: randomUUID(), sessionId: "suite-ui-synthetic-session-1", localMedia: { image, video } };
  evidence();
});
afterEach(() => {
  if (root && path.dirname(root) === area && /^native-acceptance-[A-Za-z0-9]+$/.test(path.basename(root))
    && fs.realpathSync(root) === root) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

describe("explicit read-only native history-card fixture", () => {
  it("is inert on import, cannot enter package allowlists, and requires all flags", () => {
    const source = fs.readFileSync(path.join(repo, "scripts/history-cards-ui-fixture.cjs"), "utf8");
    expect(source).not.toMatch(/require\(["']electron|dist-electron|INSERT INTO|\.submit\(|\.authorize\(|\.handle\(["'](?:jobs|projects|references)/);
    for (const omitted of flags) expect(() => helper.assertHistoryCardsOptIn(flags.filter(f => f !== omitted), false)).toThrow(/all three/);
    expect(() => helper.assertHistoryCardsOptIn(flags, true)).toThrow(/source-only/);
    for (const config of [require("../package.json").build, ...["liquid", "suite", "opensource", "floating", "floating-refined", "floating-final"].map(name => require(`../scripts/packaging/local-ui-${name}.cjs`))]) {
      for (const files of [config.files, config.mac?.files, config.win?.files].filter(Boolean)) {
        expect(files).not.toContain("scripts/history-cards-ui-fixture.cjs"); expect(files).not.toContain("scripts/**/*");
      }
    }
    expect(host.qaWindowPresentation([]).title).toBe(host.title);
    expect(host.qaWindowPresentation(["--history-cards-fixture"]).title).toBe("心影Pro · 历史卡片回归（UI合成数据）");
    expect(host.qaWindowPresentation(["--history-cards-fixture", "--compact-window"]).title).toMatch(/紧凑窗口$/);
  });

  it("requires unchanged owned fixture evidence, no official context and offline mode", () => {
    for (const changed of [{ networkDenied: false }, { isPackaged: true }, { entryPath: path.join(root, "index.html") }]) {
      expect(() => helper.createHistoryCardsFixture({ ...options(), ...changed })).toThrow();
    }
    for (const field of ["oauthOrOfficialContextSeeded", "officialHistoryProjected", "existingDatabaseOpened", "credentialsReadOrCopied"]) {
      expect(() => helper.createHistoryCardsFixture({ ...options(), seeded: { ...seeded, [field]: true } })).toThrow(/offline isolated/);
    }
    expect(() => helper.createHistoryCardsFixture({ ...options(), seeded: { ...seeded, sessionId: "other" } })).toThrow(/evidence changed/);
    fs.writeFileSync(path.join(root, ".suite-ui-offline-fixture-owner.json"), JSON.stringify({ kind: "not-owned", root, nonce: randomUUID() }));
    expect(() => helper.createHistoryCardsFixture(options())).toThrow(/ownership/);
  });

  it("rejects media outside the exact new outputs directory, links and oversized files", () => {
    const lstat = fs.lstatSync.bind(fs), localImage = seeded.localMedia.image;
    const symbolic = vi.spyOn(fs, "lstatSync").mockImplementation(((file: fs.PathLike, options?: any) => {
      const stat = lstat(file, options);
      if (String(file) === localImage) return Object.assign(Object.create(stat), { isSymbolicLink: () => true });
      return stat;
    }) as typeof fs.lstatSync);
    expect(() => helper.createHistoryCardsFixture(options())).toThrow(/ordinary isolated/); symbolic.mockRestore();
    seeded.localMedia.image = path.join(root, "elsewhere.jpg"); evidence();
    expect(() => helper.createHistoryCardsFixture(options())).toThrow(/outputs/);
    seeded.localMedia.image = path.join(ticket.dataDir, "outputs", "large.jpg"); fs.writeFileSync(seeded.localMedia.image, "x");
    fs.truncateSync(seeded.localMedia.image, 100 * 1024 * 1024 + 1); evidence();
    expect(() => helper.createHistoryCardsFixture(options())).toThrow(/bounded/);
  });

  it("returns six visibly synthetic read-only cases and validates exact main frame/project/session", () => {
    const fixture = helper.createHistoryCardsFixture(options());
    const mainFrame = { url: `${pathToFileURL(entryPath).href}#studio` }, contents = { mainFrame };
    const event = { sender: contents, senderFrame: mainFrame };
    const page = fixture.response(event, seeded.generationProjectId, seeded.sessionId, contents);
    expect(page.entries).toHaveLength(6); expect(page.hasMore).toBe(false);
    expect(page.entries.every((entry: any) => entry.prompt.startsWith("[UI合成]") && entry.editUnavailableReason.startsWith("[UI合成]"))).toBe(true);
    expect(page.entries.every((entry: any) => !entry.officialTaskId && !entry.source.localJobId && !entry.source.bindingId && !entry.source.resultMaterialId && entry.source.needsTargetSelection)).toBe(true);
    expect(page.entries[0].mediaKind).toBe("image"); expect(page.entries[1].previewUrl).toBeTruthy(); expect(page.entries[2].previewUrl).toBeNull();
    expect(page.entries[3].prompt.length).toBeGreaterThan(250); expect(page.entries[4]).toMatchObject({ status: "failed", outputUrl: null, previewUrl: null });
    expect(historyResultPlaybackUrl(page.entries[2])).toBe(`${helper.origin}video.webm`);
    for (const args of [[{ sender: {}, senderFrame: mainFrame }, seeded.generationProjectId, seeded.sessionId, contents],
      [{ sender: contents, senderFrame: { url: mainFrame.url } }, seeded.generationProjectId, seeded.sessionId, contents],
      [event, "different-project", seeded.sessionId, contents], [event, seeded.generationProjectId, "different-session", contents]]) {
      expect(() => fixture.response(...args)).toThrow(/原项目与会话/);
    }
    mainFrame.url = "https://example.invalid";
    expect(() => fixture.response(event, seeded.generationProjectId, seeded.sessionId, contents)).toThrow();
    mainFrame.url = pathToFileURL(entryPath).href; page.entries[0].prompt = "mutated";
    expect(fixture.response(event, seeded.generationProjectId, seeded.sessionId, contents).entries[0].prompt).toMatch(/^\[UI合成\]/);
  });

  it("redirects only two exact fixture HTTPS URLs directly to registered local media", () => {
    const fixture = helper.createHistoryCardsFixture(options()); let request: any;
    host.blockNetwork({ webRequest: { onBeforeRequest: (fn: any) => { request = fn; } }, setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() }, fixture.redirects);
    expect(Object.keys(fixture.redirects)).toEqual([`${helper.origin}image.jpg`, `${helper.origin}video.webm`]);
    for (const [url, media] of [[`${helper.origin}image.jpg`, seeded.localMedia.image], [`${helper.origin}video.webm`, seeded.localMedia.video]]) {
      const done = vi.fn(); request({ url }, done); expect(done).toHaveBeenCalledWith({ redirectURL: `xinying-media://asset?path=${encodeURIComponent(media)}` });
    }
    for (const url of [`${helper.origin}image.jpg?query`, `${helper.origin}other.jpg`, "https://xinying-ui-fixture.invalid.evil/history/image.jpg", "https://example.invalid", "http://127.0.0.1/", "wss://localhost/"]) {
      const done = vi.fn(); request({ url }, done); expect(done).toHaveBeenCalledWith({ cancel: true });
    }
  });

  it("supports an explicitly requested one-card native case without weakening the three opt-in flags", () => {
    const fixture = helper.createHistoryCardsFixture({ ...options(), argv: [...flags, "--history-cards-single"] });
    expect(fixture.report.entries).toBe(1); expect(fixture.report.cases).toEqual(["image"]);
    expect(() => helper.createHistoryCardsFixture({ ...options(), argv: ["--history-cards-single"] })).toThrow(/all three/);
  });

  it("reveals a source QA window after load as well as first paint without relying on a shell activation", () => {
    const windowEvents = new Map<string, (...args: any[]) => void>(), webEvents = new Map<string, (...args: any[]) => void>();
    const lifecycle = vi.fn(), window = { setSize: vi.fn(), setTitle: vi.fn(), isDestroyed: () => false, isMinimized: () => true,
      restore: vi.fn(), show: vi.fn(), on: (name: string, fn: any) => windowEvents.set(name, fn),
      webContents: { on: (name: string, fn: any) => webEvents.set(name, fn) } };
    host.applyWindowPresentation(window, host.qaWindowPresentation(flags), lifecycle);
    webEvents.get("did-finish-load")!(); expect(window.show).toHaveBeenCalledOnce(); expect(window.restore).toHaveBeenCalledOnce();
    windowEvents.get("ready-to-show")!(); expect(window.show).toHaveBeenCalledTimes(2);
    expect(lifecycle).toHaveBeenCalledWith("did-finish-load"); expect(lifecycle).toHaveBeenCalledWith("ready-to-show");
    webEvents.get("did-fail-load")!({}, -6, "not logged", "https://not-logged.invalid", true);
    expect(lifecycle).toHaveBeenLastCalledWith("did-fail-load", { code: -6, isMainFrame: true });
    window.isDestroyed = () => true; windowEvents.get("ready-to-show")!(); expect(window.show).toHaveBeenCalledTimes(2);
  });

  it("replaces only local read-side IPC, after exact main entry loads, once", () => {
    const fixture = helper.createHistoryCardsFixture(options()), listeners: any[] = [];
    const contents = { once: (_name: string, fn: any) => listeners.push(fn), getURL: () => "https://example.invalid" };
    const ipc = { removeHandler: vi.fn(), handle: vi.fn() };
    helper.installHistoryCardsFixture(ipc, { webContents: contents }, fixture); listeners[0](); expect(ipc.handle).not.toHaveBeenCalled();
    contents.getURL = () => pathToFileURL(entryPath).href;
    helper.installHistoryCardsFixture(ipc, { webContents: contents }, fixture); listeners[1]();
    expect(ipc.removeHandler).toHaveBeenCalledExactlyOnceWith("platform-projects:local-history");
    expect(ipc.handle).toHaveBeenCalledExactlyOnceWith("platform-projects:local-history", expect.any(Function));
    helper.installHistoryCardsFixture(ipc, { webContents: contents }, fixture); listeners[2](); expect(ipc.handle).toHaveBeenCalledTimes(1);
  });
});
