import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configureLocalPreview, configurePackagedPreviewClient, LOCAL_PREVIEW_BUILD, localPreviewEndpoint, localPreviewPortCandidates, prepareLocalPreviewPort, recordLocalPreviewPort } from "../src/shared/local-preview-profile";

const roots: string[] = [];
function fixture(metadata: unknown = { xinyingLocalPreview: LOCAL_PREVIEW_BUILD }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-local-profile-test-")); roots.push(root);
  const appData = path.join(root, "roaming"), appRoot = path.join(root, "app");
  fs.mkdirSync(appData); fs.mkdirSync(appRoot);
  fs.writeFileSync(path.join(appRoot, "package.json"), JSON.stringify(metadata));
  const setPath = vi.fn(), getPath = vi.fn(() => appData);
  const host = { isPackaged: true, getAppPath: () => appRoot, getPath, setPath };
  const env = { APPDATA: appData, XINYING_DATA_DIR: path.join(root, "stable-do-not-use"), XINYING_CDP_PORT: "9333", VITE_DEV_SERVER_URL: "http://127.0.0.1:5173" };
  return { root, appData, appRoot, host, env, candidate: path.join(appData, "xinying-pro-pure-mcp-local-preview") };
}
afterEach(() => {
  vi.useRealTimers(); vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-local-profile-test-/);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("embedded local preview profile", () => {
  it("does not inspect metadata or paths in development", () => {
    const host = { isPackaged: false, getAppPath: vi.fn(), getPath: vi.fn(), setPath: vi.fn() };
    expect(configureLocalPreview(host, {})).toBeNull(); expect(host.getAppPath).not.toHaveBeenCalled(); expect(host.getPath).not.toHaveBeenCalled();
  });
  it("does not change stable builds even with inherited preview-like environment", () => {
    const f = fixture({ version: "1.0.0", productName: "心影Pro MCP 体验版" }), before = { ...f.env };
    expect(configureLocalPreview(f.host, f.env)).toBeNull(); expect(f.env).toEqual(before);
    expect(f.host.getPath).not.toHaveBeenCalled(); expect(f.host.setPath).not.toHaveBeenCalled();
  });
  it.each([null, false, "unknown", {}, 1])("fails closed for unknown embedded marker %j", marker => {
    const f = fixture({ xinyingLocalPreview: marker });
    expect(() => configureLocalPreview(f.host, f.env)).toThrow("构建标记"); expect(f.host.getPath).not.toHaveBeenCalled();
  });
  it("isolates database, both Electron paths, dev server and updater without touching stable", () => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    expect(profile.root).toBe(f.candidate);
    expect(f.env.XINYING_DATA_DIR).toBe(profile.dataDir); expect(f.env).not.toHaveProperty("XINYING_CDP_PORT");
    expect(f.env).not.toHaveProperty("VITE_DEV_SERVER_URL"); expect(f.env).toHaveProperty("XINYING_DISABLE_AUTO_UPDATE", "1");
    expect(f.host.setPath.mock.calls).toEqual([["userData", profile.chromiumDir], ["sessionData", profile.chromiumDir]]);
    expect(fs.existsSync(path.join(f.root, "stable-do-not-use"))).toBe(false);
    fs.writeFileSync(path.join(profile.dataDir, "fixture.txt"), "persist");
    expect(configureLocalPreview(f.host, f.env)).toEqual(profile); expect(fs.readFileSync(path.join(profile.dataDir, "fixture.txt"), "utf8")).toBe("persist");
  });
  it("refuses to adopt a nonempty unowned profile", () => {
    const f = fixture(); fs.mkdirSync(f.candidate); fs.writeFileSync(path.join(f.candidate, "keep.txt"), "untouched");
    expect(() => configureLocalPreview(f.host, f.env)).toThrow("未归属");
    expect(fs.readdirSync(f.candidate)).toEqual(["keep.txt"]); expect(f.host.setPath).not.toHaveBeenCalled();
  });
  it("rejects a mismatched ownership marker and preserves it", () => {
    const f = fixture(); fs.mkdirSync(f.candidate);
    const proof = path.join(f.candidate, ".xinying-preview-profile.json"), data = '{"schemaVersion":1,"build":"other"}';
    fs.writeFileSync(proof, data); expect(() => configureLocalPreview(f.host, f.env)).toThrow("归属标记"); expect(fs.readFileSync(proof, "utf8")).toBe(data);
  });
  it("refuses a root junction without reading its contents", () => {
    const f = fixture(), target = path.join(f.root, "protected"); fs.mkdirSync(target); fs.writeFileSync(path.join(target, "keep.txt"), "untouched");
    fs.symlinkSync(target, f.candidate, process.platform === "win32" ? "junction" : "dir");
    expect(() => configureLocalPreview(f.host, f.env)).toThrow("独立普通目录"); expect(fs.readdirSync(target)).toEqual(["keep.txt"]);
  });
  it.each(["data", "electron-profile"])("refuses a child %s junction", name => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    fs.rmdirSync(path.join(profile.root, name)); const target = path.join(f.root, "protected"); fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(profile.root, name), process.platform === "win32" ? "junction" : "dir");
    expect(() => configureLocalPreview(f.host, f.env)).toThrow("独立普通目录"); expect(fs.readdirSync(target)).toEqual([]);
  });
  it.each(["xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm", "automation-port", "preview-browser.json"])("refuses a directory in place of %s", name => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!; fs.mkdirSync(path.join(profile.dataDir, name));
    expect(() => configureLocalPreview(f.host, f.env)).toThrow("文件类型异常");
  });
  it("invalidates only old debug receipts before a new owner launch", () => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    fs.writeFileSync(path.join(profile.chromiumDir, "DevToolsActivePort"), "12345\n/devtools/browser/old");
    fs.writeFileSync(path.join(profile.dataDir, "automation-port"), "12345");
    fs.writeFileSync(path.join(profile.dataDir, "preview-browser.json"), "{}");
    fs.writeFileSync(path.join(profile.dataDir, "xinying.sqlite3"), "synthetic-db");
    prepareLocalPreviewPort(profile); expect(localPreviewPortCandidates(profile)).toEqual([]); expect(localPreviewEndpoint(profile)).toBeNull();
    expect(fs.readFileSync(path.join(profile.dataDir, "xinying.sqlite3"), "utf8")).toBe("synthetic-db");
  });
  it("waits for Chromium's own receipt and publishes exact browser identity", async () => {
    vi.useFakeTimers(); const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    const pending = recordLocalPreviewPort(profile);
    fs.writeFileSync(path.join(profile.chromiumDir, "DevToolsActivePort"), "23456\n/devtools/browser/fixture-uuid\n");
    await vi.advanceTimersByTimeAsync(25); await expect(pending).resolves.toBe(23456);
    expect(localPreviewPortCandidates(profile)).toEqual([23456]); expect(localPreviewEndpoint(profile)).toBe("ws://127.0.0.1:23456/devtools/browser/fixture-uuid");
    fs.writeFileSync(path.join(profile.dataDir, "automation-port"), "23457"); expect(localPreviewEndpoint(profile)).toBeNull();
  });
  it.each(["EBUSY", "ENOENT"])("retries only the isolated Chromium receipt after a transient %s read", async code => {
    vi.useFakeTimers(); const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    const file = path.join(profile.chromiumDir, "DevToolsActivePort");
    fs.writeFileSync(file, "23456\n/devtools/browser/fixture-uuid\n");
    const original = fs.readFileSync; let reads = 0;
    vi.spyOn(fs, "readFileSync").mockImplementation(((target: fs.PathOrFileDescriptor, ...args: any[]) => {
      if (target === file && ++reads === 1) throw Object.assign(Error("Synthetic Chromium write race"), { code });
      return (original as any)(target, ...args);
    }) as typeof fs.readFileSync);
    const pending = recordLocalPreviewPort(profile);
    expect(localPreviewPortCandidates(profile)).toEqual([]); expect(localPreviewEndpoint(profile)).toBeNull();
    await vi.advanceTimersByTimeAsync(25); await expect(pending).resolves.toBe(23456);
    expect(reads).toBe(2); expect(localPreviewEndpoint(profile)).toBe("ws://127.0.0.1:23456/devtools/browser/fixture-uuid");
  });
  it("times out a persistently busy isolated receipt without publishing an endpoint", async () => {
    vi.useFakeTimers(); const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    const file = path.join(profile.chromiumDir, "DevToolsActivePort"); fs.writeFileSync(file, "23456\n/devtools/browser/fixture-uuid\n");
    const original = fs.readFileSync;
    vi.spyOn(fs, "readFileSync").mockImplementation(((target: fs.PathOrFileDescriptor, ...args: any[]) => {
      if (target === file) throw Object.assign(Error("Synthetic persistent lock"), { code: "EBUSY" });
      return (original as any)(target, ...args);
    }) as typeof fs.readFileSync);
    const pending = expect(recordLocalPreviewPort(profile)).rejects.toThrow("尚未确认"); await vi.advanceTimersByTimeAsync(5_000); await pending;
    expect(localPreviewPortCandidates(profile)).toEqual([]); expect(localPreviewEndpoint(profile)).toBeNull();
  });
  it("does not treat a Chromium receipt permission failure as a transient write", async () => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    const file = path.join(profile.chromiumDir, "DevToolsActivePort"); fs.writeFileSync(file, "23456\n/devtools/browser/fixture-uuid\n");
    const original = fs.readFileSync, error = Object.assign(Error("Synthetic permission failure"), { code: "EACCES" });
    vi.spyOn(fs, "readFileSync").mockImplementation(((target: fs.PathOrFileDescriptor, ...args: any[]) => {
      if (target === file) throw error;
      return (original as any)(target, ...args);
    }) as typeof fs.readFileSync);
    await expect(recordLocalPreviewPort(profile)).rejects.toBe(error);
    expect(localPreviewPortCandidates(profile)).toEqual([]); expect(localPreviewEndpoint(profile)).toBeNull();
  });
  it("times out without any default endpoint or production-port fallback", async () => {
    vi.useFakeTimers(); const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    const pending = expect(recordLocalPreviewPort(profile)).rejects.toThrow("尚未确认"); await vi.advanceTimersByTimeAsync(5_000); await pending;
    expect(localPreviewPortCandidates(profile)).toEqual([]); expect(localPreviewEndpoint(profile)).toBeNull();
  });
  it.each(["9333\nhttp://localhost:9333", "0\n/devtools/browser/id", "65536\n/devtools/browser/id", "abc\n/devtools/browser/id"])("rejects an invalid Chromium receipt %j", async text => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!; fs.writeFileSync(path.join(profile.chromiumDir, "DevToolsActivePort"), text);
    await expect(recordLocalPreviewPort(profile)).rejects.toThrow("回执无效"); expect(localPreviewEndpoint(profile)).toBeNull();
  });
  it.each(["not-json", "null", "{}", '{"port":9333,"browserPath":"https://external.invalid"}', '{"port":"9333","browserPath":"/devtools/browser/id"}'])("rejects malformed exact endpoint %j", text => {
    const f = fixture(), profile = configureLocalPreview(f.host, f.env)!;
    fs.writeFileSync(path.join(profile.dataDir, "preview-browser.json"), text); expect(localPreviewEndpoint(profile)).toBeNull();
  });
  it.skipIf(process.platform !== "win32")("applies the embedded profile policy to packaged CLI/MCP and clears inherited app launch", () => {
    const f = fixture(), env = { ...f.env, XINYING_APP_EXECUTABLE: "C:\\stable-do-not-start.exe" };
    const profile = configurePackagedPreviewClient(f.appRoot, env)!;
    expect(profile.root).toBe(f.candidate); expect(env).not.toHaveProperty("XINYING_APP_EXECUTABLE");
    expect(env.XINYING_DATA_DIR).toBe(profile.dataDir); expect(localPreviewEndpoint(profile)).toBeNull();
  });
});
