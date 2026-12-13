import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installDshMobileExtension } from "../src/main/dsh-mobile-extension";

let home: string;
let mobileRoot: string;
let target: string;
let entry: string;
const runtime = () => ({ appExecutable: process.execPath, cliEntry: entry, appVersion: "1.0.2" });

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "xinying-mobile-test-"));
  mobileRoot = path.join(home, "mobile-access");
  target = path.join(mobileRoot, "extensions", "xinying-pro");
  entry = path.join(home, "cli fixture.cjs");
  await fs.mkdir(path.join(mobileRoot, "remote"), { recursive: true });
  await fs.writeFile(path.join(mobileRoot, "remote", "provider.json"), "fixture-original");
  await fs.writeFile(entry, `if (process.argv.slice(2).join(" ") !== "job list --limit 20") process.exit(2);
console.log(JSON.stringify({ ok: true, data: [{ id: "task-1", status: "running", progress: 42, updatedAt: "2026-12-08T07:00:00Z", promptSnapshot: "secret", projectId: "private", errorMessage: "private" }] }));`);
});
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

describe("DSH Mobile companion", () => {
  it("adds a bounded status action without changing the provider or pairing files", async () => {
    await installDshMobileExtension(home, runtime());
    await installDshMobileExtension(home, runtime());
    expect(await fs.readFile(path.join(mobileRoot, "remote", "provider.json"), "utf8")).toBe("fixture-original");
    expect((await fs.readdir(mobileRoot)).sort()).toEqual(["extensions", "remote"]);
    const host = await import(pathToFileURL(path.join(target, "host.mjs")).href);
    const actions = new Map();
    host.default({ action: (name: string, definition: unknown) => actions.set(name, definition) });
    expect([...actions.keys()]).toEqual(["recent-jobs"]);
    const action = actions.get("recent-jobs");
    expect(() => action.input.parse({ command: "something" })).toThrow();
    expect(() => action.input.parse(null)).toThrow();
    expect(action.input.parse({})).toEqual({});
    expect(await action.run({ signal: new AbortController().signal })).toEqual([{ id: "task-1", status: "running", progress: 42, updatedAt: "2026-12-08T07:00:00Z" }]);
  });

  it("does not overwrite an unmanaged or locally modified extension", async () => {
    await fs.mkdir(target, { recursive: true });
    await expect(installDshMobileExtension(home, runtime())).rejects.toThrow("同名");
    await fs.rmdir(target);
    await installDshMobileExtension(home, runtime());
    await fs.appendFile(path.join(target, "mobile.js"), "// local customization");
    await expect(installDshMobileExtension(home, { ...runtime(), appVersion: "1.0.3" })).rejects.toThrow("手动更改");
    expect(await fs.readFile(path.join(target, "mobile.js"), "utf8")).toContain("// local customization");
  });
});

