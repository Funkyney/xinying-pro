import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve("scripts/fixtures/pure-mcp-packaged-business.cjs"), "utf8");
const repo = path.resolve("inert-bootstrap-checkout");
const temporary = path.join(os.tmpdir(), "xinying-preview-startup-inert");
const archive = path.join(repo, "test-results/pure-mcp-preview-inert/win-unpacked/resources/app.asar");
const fixture = path.join(repo, "scripts/fixtures/official-mcp-ui.cjs");

/** Inert bootstrap test: no Electron, native processes, profiles or temporary
 * files. Only mock metadata is available to this VM's filesystem adapter. */
function run(input: { args?: string[]; metadata?: object; packaged?: boolean } = {}) {
  const loads: string[] = [], reads: string[] = [], handlers: string[] = [];
  const args = input.args ?? [`--fixture-package=${archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`];
  const main = { isPackaged: input.packaged ?? true, exit: () => { throw Error("Unexpected native exit"); }, getAppPath: () => "fixture-app" };
  const child = { argv: ["owned-test-executable", "--inspect=0", "--remote-debugging-port=0", ...args],
    resourcesPath: "fixture-resources", on: (name: string) => { handlers.push(name); }, stderr: { write: () => {} } };
  const filesystem = { realpathSync: (file: string) => file, readFileSync: (file: string) => {
    reads.push(file);
    assert.equal(file, path.join(archive, "package.json"));
    return JSON.stringify(input.metadata ?? { version: "1.0.0", xinyingLocalPreview: "pure-mcp-local-v1" });
  } };
  const require = (name: string) => {
    if (name === "node:assert/strict") return assert;
    if (name === "node:path") return path;
    if (name === "node:os") return { tmpdir: () => os.tmpdir() };
    if (name === "node:fs") return filesystem;
    if (name === "electron") return { app: main };
    assert.equal(name, fixture); loads.push(name); return {};
  };
  vm.runInNewContext(source, { require, process: child, __filename: "owned-fixture-bootstrap.cjs" });
  return { loads, reads, handlers, child, main };
}

describe("packaged business probe bootstrap ownership", () => {
  it("tolerates Electron inspector switches but loads only the fixed fixture with the exact owned ASAR", () => {
    const result = run();
    expect(result.loads).toEqual([fixture]);
    expect(result.reads).toEqual([path.join(archive, "package.json")]);
    expect(result.handlers).toEqual(["uncaughtException"]);
    expect(result.child.argv).toEqual(["owned-test-executable", "owned-fixture-bootstrap.cjs", archive, temporary]);
    expect(result.main.getAppPath()).toBe(archive);
    expect(result.child.resourcesPath).toBe(path.dirname(archive));
  });
  it.each([
    [], [`--fixture-package=${archive}`, `--fixture-root=${temporary}`],
    [`--fixture-package=${archive}`, `--fixture-package=${archive}`, `--fixture-source=${repo}`],
    [`--fixture-package=${archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`, "--fixture-unknown=1"],
    [`--fixture-package=${archive}`, "--fixture-root=relative", `--fixture-source=${repo}`],
    [`--fixture-package=${archive}`, `--fixture-root=${path.resolve("not-the-temp-root")}`, `--fixture-source=${repo}`],
    [`--fixture-package=${archive.replace("pure-mcp-preview-inert", "stable-release")}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`],
  ].map(args => ({ args })))("rejects missing, duplicate, relative or out-of-bound fixture arguments: $args", ({ args }) => {
    expect(() => run({ args })).toThrow();
  });
  it.each([{ version: "1.0.0" }, { version: "2.0.0", xinyingLocalPreview: "pure-mcp-local-v1" },
    { version: "1.0.0", xinyingLocalPreview: "unknown-preview" }])("rejects stable or unknown package metadata: %j", metadata => {
    expect(() => run({ metadata })).toThrow();
  });
  it("rejects an unpackaged host instead of making an unverified launch claim", () => {
    expect(() => run({ packaged: false })).toThrow();
  });
});
