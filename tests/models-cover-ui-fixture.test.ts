import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validDynamicModelProfile } from "../src/shared/model-profiles";

const require = createRequire(import.meta.url);
const helper = require("../scripts/models-cover-ui-fixture.cjs");
const host = require("../scripts/floating-fidelity-dev-host.cjs");
const repo = path.resolve(import.meta.dirname, ".."), area = path.join(repo, "artifacts/suite-ui-20261213");
const flags = ["--floating-fidelity-qa", "--suite-fixtures", "--models-cover-fixture"];
const entryPath = path.join(repo, "dist/index.html");
let root = "", ticket: any, seeded: any;
const options = () => ({ argv: flags, isPackaged: false, ticket, seeded, entryPath, networkDenied: true });
const evidence = () => fs.writeFileSync(path.join(root, "suite-fixtures-evidence.json"), JSON.stringify(seeded));
const trusted = () => {
  const mainFrame = { url: `${pathToFileURL(entryPath).href}#settings` };
  const contents = { mainFrame, getURL: () => mainFrame.url };
  return { mainFrame, contents, event: { sender: contents, senderFrame: mainFrame } };
};
const read = (fixture: any, operation = "status", input?: unknown, context = trusted()) => fixture.response(operation, context.event, input, context.contents);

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
  ticket = { root, dataDir: path.join(root, "data") }; fs.mkdirSync(ticket.dataDir);
  fs.writeFileSync(path.join(root, ".suite-ui-offline-fixture-owner.json"), JSON.stringify({ kind: "suite-ui-offline-synthetic-qa", root, nonce: randomUUID() }));
  seeded = { kind: "suite-ui-offline-synthetic-fixture", root, oauthOrOfficialContextSeeded: false,
    officialHistoryProjected: false, existingDatabaseOpened: false, credentialsReadOrCopied: false,
    uploads: 0, realGenerations: 0, rendererNetworkDenialDeclaredByExplicitHost: true, mainFetchDenied: true,
    generationProjectId: randomUUID(), sessionId: "suite-ui-synthetic-session-1" };
  evidence();
});
afterEach(() => {
  vi.restoreAllMocks();
  if (root && path.dirname(root) === area && /^native-acceptance-[A-Za-z0-9]+$/.test(path.basename(root))
    && fs.realpathSync(root) === root) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

describe("explicit source-only models/cover native UI fixture", () => {
  it("is inert on import, gated by all three flags, and absent from package allowlists", () => {
    const source = fs.readFileSync(path.join(repo, "scripts/models-cover-ui-fixture.cjs"), "utf8");
    expect(source).not.toMatch(/require\(["']electron|dist-electron|INSERT INTO|\.submit\(|\.authorize\(|\.fetch\(|\.writeFile|\.appendFile|\.copyFile/);
    expect(source).not.toMatch(/playwright|connectOverCDP|executeJavaScript|capturePage|screenshot|\.evaluate\(/i);
    for (const omitted of flags) expect(() => helper.assertModelsCoverOptIn(flags.filter(flag => flag !== omitted), false)).toThrow(/all three/);
    expect(() => helper.assertModelsCoverOptIn(flags, true)).toThrow(/source-only/);
    expect(() => helper.assertModelsCoverOptIn(flags, false)).not.toThrow();
    for (const config of [require("../package.json").build, ...["liquid", "suite", "opensource", "floating", "floating-refined", "floating-final"].map(name => require(`../scripts/packaging/local-ui-${name}.cjs`))]) {
      for (const entries of [config.files, config.mac?.files, config.win?.files].filter(Boolean)) {
        expect(entries).not.toContain("scripts/models-cover-ui-fixture.cjs"); expect(entries).not.toContain("scripts/**/*");
      }
      expect(config.extraMetadata?.main).not.toBe("scripts/models-cover-ui-fixture.cjs");
    }
  });

  it("requires the exact new owned root, unchanged offline evidence and real product entry", () => {
    for (const changed of [{ networkDenied: false }, { isPackaged: true }, { entryPath: path.join(root, "index.html") },
      { ticket: { ...ticket, dataDir: path.join(root, "elsewhere") } }, { ticket: { ...ticket, root: area } }]) {
      expect(() => helper.createModelsCoverFixture({ ...options(), ...changed })).toThrow();
    }
    for (const field of ["oauthOrOfficialContextSeeded", "officialHistoryProjected", "existingDatabaseOpened", "credentialsReadOrCopied"]) {
      expect(() => helper.createModelsCoverFixture({ ...options(), seeded: { ...seeded, [field]: true } })).toThrow(/offline isolated/);
    }
    for (const field of ["uploads", "realGenerations"]) expect(() => helper.createModelsCoverFixture({ ...options(), seeded: { ...seeded, [field]: 1 } })).toThrow(/offline isolated/);
    expect(() => helper.createModelsCoverFixture({ ...options(), seeded: { ...seeded, sessionId: "other" } })).toThrow(/evidence changed/);
    seeded.sessionId = "other"; evidence();
    expect(() => helper.createModelsCoverFixture(options())).toThrow(/original synthetic/);
  });

  it("rejects unowned markers, links and an entry not backed by an ordinary local file", () => {
    const marker = path.join(root, ".suite-ui-offline-fixture-owner.json");
    fs.writeFileSync(marker, JSON.stringify({ kind: "not-owned", root, nonce: randomUUID() }));
    expect(() => helper.createModelsCoverFixture(options())).toThrow(/ownership/);
    fs.writeFileSync(marker, JSON.stringify({ kind: "suite-ui-offline-synthetic-qa", root, nonce: randomUUID() }));
    const lstat = fs.lstatSync.bind(fs);
    for (const target of [root, ticket.dataDir, marker, entryPath]) {
      const symbolic = vi.spyOn(fs, "lstatSync").mockImplementation(((file: fs.PathLike, opts?: any) => {
        const stat = lstat(file, opts);
        return String(file) === target ? Object.assign(Object.create(stat), { isSymbolicLink: () => true }) : stat;
      }) as typeof fs.lstatSync);
      expect(() => helper.createModelsCoverFixture(options())).toThrow(/ordinary isolated/); symbolic.mockRestore();
    }
  });

  it("returns visibly synthetic entries in all four states without generation verification", () => {
    const fixture = helper.createModelsCoverFixture(options()), snapshot = read(fixture);
    expect(snapshot).toMatchObject({ source: "official-mcp", target: { projectId: "suite-ui-synthetic-remote-1", sessionId: seeded.sessionId }, autoCheck: true, checking: false, stale: false });
    expect(snapshot.scopeKey).toMatch(/^[a-f0-9]{64}$/); expect(snapshot.items).toHaveLength(6);
    expect(new Set(snapshot.items.map((item: any) => item.status))).toEqual(new Set(["compatible", "discovered", "needs-adaptation", "unavailable"]));
    expect(snapshot.items.every((item: any) => item.name.startsWith("[UI合成]") && item.reason.startsWith("[UI合成]") && item.verifiedGeneration === false)).toBe(true);
    const profiles = snapshot.items.filter((item: any) => item.status === "compatible").map((item: any) => item.profile);
    expect(profiles).toHaveLength(3); expect(profiles.every(validDynamicModelProfile)).toBe(true);
    expect(profiles.find((profile: any) => profile.outputKind === "video")).toMatchObject({ modes: ["text-to-video"], minDuration: 5, maxDuration: 20, durations: [5, 10, 20], materialLimits: { maxTotal: 0 } });
    expect(snapshot.items.some((item: any) => item.name.length > 100)).toBe(true);
    expect(snapshot.items.filter((item: any) => item.status !== "compatible").every((item: any) => !item.profile)).toBe(true);
    expect(fixture.report).toMatchObject({ realHomeCoverService: true, productModelSettingsWritten: false, officialContextCreated: false, credentialAccess: false, networkRequests: false, uploads: 0, realGenerations: 0, verifiedGeneration: false });
    snapshot.items[0].profile.name = "mutated"; snapshot.target.projectId = "mutated";
    expect(read(fixture).items[0].name).toMatch(/^\[UI合成\]/); expect(read(fixture).target.projectId).toBe("suite-ui-synthetic-remote-1");
  });

  it("rejects other senders, subframes, changed URLs and arbitrary operations or inputs", () => {
    const fixture = helper.createModelsCoverFixture(options());
    for (const change of ["sender", "frame", "frame-url", "contents-url"]) {
      const context = trusted();
      if (change === "sender") (context.event as any).sender = {};
      if (change === "frame") (context.event as any).senderFrame = { ...context.mainFrame };
      if (change === "frame-url") context.mainFrame.url = "https://example.invalid";
      if (change === "contents-url") context.contents.getURL = () => "https://example.invalid";
      expect(() => read(fixture, "status", undefined, context)).toThrow(/主框架/);
    }
    expect(() => read(fixture, "submit")).toThrow(/未授权/);
    expect(() => read(fixture, "status", {})).toThrow(/不接受/);
    for (const input of [null, [], { automatic: "yes" }, { automatic: true, prompt: "no" }, "refresh"]) expect(() => read(fixture, "refresh", input)).toThrow(/参数无效/);
    for (const input of [undefined, null, [], {}, { autoCheck: "yes" }, { autoCheck: true, model: "no" }]) expect(() => read(fixture, "configure", input)).toThrow(/设置无效/);
  });

  it("configures only closure state and preserves the valid catalog on an explicit refresh error", () => {
    const fixture = helper.createModelsCoverFixture({ ...options(), argv: [...flags, "--models-cover-refresh-error"] });
    expect(read(fixture).error).toBeUndefined();
    const initial = read(fixture, "refresh", { automatic: true });
    expect(initial.error).toBeUndefined();
    expect(read(fixture, "configure", { autoCheck: false }).autoCheck).toBe(false);
    const failed = read(fixture, "refresh", { automatic: false });
    expect(failed).toMatchObject({ stale: true, autoCheck: false, error: expect.stringContaining("[UI合成] 模拟离线刷新失败") });
    expect(failed.items).toEqual(initial.items); expect(failed.checkedAt).toBe(initial.checkedAt);
    expect(read(fixture, "refresh", { automatic: true }).items).toEqual(initial.items);
    expect(read(fixture, "configure", { autoCheck: true }).autoCheck).toBe(true);
    expect(read(fixture, "status").error).toBe(failed.error);
    const fresh = read(helper.createModelsCoverFixture(options()));
    expect(fresh.autoCheck).toBe(true); expect(fresh.error).toBeUndefined(); expect(fresh.stale).toBe(false);
  });

  it("replaces exactly three model directory channels, only after the exact entry loads, once", () => {
    const fixture = helper.createModelsCoverFixture(options()), listeners: any[] = [], context = trusted();
    const contents = { ...context.contents, once: (_name: string, fn: any) => listeners.push(fn), getURL: () => "https://example.invalid" };
    const ipc = { removeHandler: vi.fn(), handle: vi.fn() };
    helper.installModelsCoverFixture(ipc, { webContents: contents }, fixture); listeners[0](); expect(ipc.handle).not.toHaveBeenCalled();
    contents.getURL = () => pathToFileURL(entryPath).href;
    helper.installModelsCoverFixture(ipc, { webContents: contents }, fixture); expect(ipc.handle).not.toHaveBeenCalled(); listeners[1]();
    expect(ipc.removeHandler.mock.calls.map(([channel]) => channel)).toEqual(Object.values(helper.channels));
    expect(ipc.handle.mock.calls.map(([channel]) => channel)).toEqual(Object.values(helper.channels));
    const event = { sender: contents, senderFrame: contents.mainFrame };
    expect(ipc.handle.mock.calls.find(([channel]) => channel === helper.channels.status)![1](event).items).toHaveLength(6);
    expect(ipc.handle.mock.calls.find(([channel]) => channel === helper.channels.configure)![1](event, { autoCheck: false }).autoCheck).toBe(false);
    helper.installModelsCoverFixture(ipc, { webContents: contents }, fixture); listeners[2](); expect(ipc.handle).toHaveBeenCalledTimes(3);
    expect(ipc.handle.mock.calls.every(([channel]) => !/home-cover|submit|authoriz|project|job/.test(channel))).toBe(true);
  });

  it("uses a unique native title and keeps default/history presentation unchanged", () => {
    expect(host.qaWindowPresentation(flags)).toEqual({ width: 1600, height: 1000, title: "心影Pro · 模型与封面离线验收（UI合成）" });
    expect(host.qaWindowPresentation([...flags, "--compact-window"])).toEqual({ width: 1120, height: 720, title: "心影Pro · 模型与封面离线验收（UI合成） · 紧凑窗口" });
    expect(host.qaWindowPresentation([]).title).toBe(host.title);
    expect(host.qaWindowPresentation(["--history-cards-fixture"]).title).toBe("心影Pro · 历史卡片回归（UI合成数据）");
  });

  it("forces reduced motion only with the explicit source-only fixture flags before ready", () => {
    const app = { isReady: () => false, commandLine: { appendSwitch: vi.fn() } };
    expect(host.applyModelsCoverMotionPreference(app, flags, false)).toBeNull(); expect(app.commandLine.appendSwitch).not.toHaveBeenCalled();
    for (const argv of [["--models-cover-reduced-motion"], ["--floating-fidelity-qa", "--suite-fixtures", "--models-cover-reduced-motion"]]) {
      expect(() => host.applyModelsCoverMotionPreference(app, argv, false)).toThrow(/all three/);
    }
    const argv = [...flags, "--models-cover-reduced-motion"];
    expect(() => host.applyModelsCoverMotionPreference(app, argv, true)).toThrow(/source-only/);
    expect(() => host.applyModelsCoverMotionPreference({ ...app, isReady: () => true }, argv, false)).toThrow(/before Electron ready/);
    expect(host.applyModelsCoverMotionPreference(app, argv, false)).toEqual({ kind: "isolated-chromium-forced-prefers-reduced-motion", sourceOnly: true, nativeOsPreferenceTested: false, physicalMacTested: false });
    expect(app.commandLine.appendSwitch).toHaveBeenCalledExactlyOnceWith("force-prefers-reduced-motion");
    const source = fs.readFileSync(path.join(repo, "scripts/floating-fidelity-dev-host.cjs"), "utf8");
    expect(source.indexOf("applyModelsCoverMotionPreference(app, process.argv")).toBeLessThan(source.indexOf("const port = await"));
    expect(source).toContain("syntheticModelsAndCover: modelsCover.report");
    expect(source).toContain("...(motionPreference ? { motionPreference } : {})");
  });
});
