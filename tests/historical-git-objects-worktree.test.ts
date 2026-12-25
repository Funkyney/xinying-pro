import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachHistoricalGitObjects } from "./helpers/project-entry-historical-snapshot";

let sandbox: string, history: string;
beforeEach(() => {
  const parent = fs.realpathSync(os.tmpdir());
  sandbox = fs.mkdtempSync(path.join(parent, "xinying-historical-git-metadata-test-"));
  history = fs.mkdtempSync(path.join(parent, "xinying-model-compatibility-repair-history-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  const parent = fs.realpathSync(os.tmpdir());
  for (const [directory, prefix] of [[sandbox, "xinying-historical-git-metadata-test-"], [history, "xinying-model-compatibility-repair-history-"]]) {
    const real = fs.realpathSync(directory);
    if (path.dirname(real) !== parent || !path.basename(real).startsWith(prefix) || fs.lstatSync(directory).isSymbolicLink()) throw Error("Unsafe synthetic Git metadata cleanup");
    fs.rmSync(real, { recursive: true, force: true });
  }
});
function layout() {
  const repository = path.join(sandbox, "linked-repository"), common = path.join(sandbox, "main-repository", ".git"), admin = path.join(common, "worktrees", "linked-repository");
  fs.mkdirSync(repository); fs.mkdirSync(path.join(common, "objects"), { recursive: true }); fs.mkdirSync(admin, { recursive: true });
  const pointer = path.join(repository, ".git"), commonFile = path.join(admin, "commondir"), backPointer = path.join(admin, "gitdir");
  fs.writeFileSync(pointer, `gitdir: ${admin.split(path.sep).join("/")}\n`);
  fs.writeFileSync(commonFile, "../..\n"); fs.writeFileSync(backPointer, pointer.split(path.sep).join("/") + "\n");
  return { repository, common, admin, pointer, commonFile, backPointer, objects: path.join(common, "objects") };
}
const assertUnwritten = () => expect(fs.existsSync(path.join(history, ".git"))).toBe(false);

describe("owned historical Git objects support ordinary main repositories and linked worktrees only", () => {
  it("retains the original ordinary .git-directory object sharing behavior", () => {
    const repository = path.join(sandbox, "ordinary-repository"), objects = path.join(repository, ".git", "objects"); fs.mkdirSync(objects, { recursive: true });
    attachHistoricalGitObjects(history, repository);
    expect(fs.readFileSync(path.join(history, ".git", "objects", "info", "alternates"), "utf8")).toBe(fs.realpathSync(objects).split(path.sep).join("/") + "\n");
  });
  it("resolves a worktree's reciprocal metadata to common objects without reading or copying config", () => {
    const value = layout(); fs.writeFileSync(path.join(value.common, "config"), "SYNTHETIC_CONFIG_MUST_NOT_BE_READ\n");
    const read = vi.spyOn(fs, "readFileSync");
    attachHistoricalGitObjects(history, value.repository);
    expect(read.mock.calls.map(([file]) => file)).toEqual([value.pointer, value.commonFile, value.backPointer]); read.mockRestore();
    expect(fs.readFileSync(path.join(history, ".git", "objects", "info", "alternates"), "utf8")).toBe(fs.realpathSync(value.objects).split(path.sep).join("/") + "\n");
    expect(fs.readFileSync(path.join(history, ".git", "HEAD"), "utf8")).toBe("ref: refs/heads/read-only-history\n");
    expect(fs.existsSync(path.join(history, ".git", "config"))).toBe(false);
  });
  it("supports bounded relative gitdir/backpointer metadata and an explicit absolute common-dir", () => {
    const value = layout();
    fs.writeFileSync(value.pointer, `gitdir: ${path.relative(value.repository, value.admin).split(path.sep).join("/")}\r\n`);
    fs.writeFileSync(value.commonFile, value.common.split(path.sep).join("/") + "\r\n");
    fs.writeFileSync(value.backPointer, path.relative(value.admin, value.pointer).split(path.sep).join("/") + "\r\n");
    expect(() => attachHistoricalGitObjects(history, value.repository)).not.toThrow();
  });
  it("rejects a wrong reciprocal worktree path before writing fixture metadata", () => {
    const value = layout(); fs.writeFileSync(value.backPointer, path.join(sandbox, "different-repository", ".git") + "\n");
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow(); assertUnwritten();
  });
  it.each(["pointer", "commondir", "backpointer"])("rejects extra metadata lines in %s", field => {
    const value = layout(), file = field === "pointer" ? value.pointer : field === "commondir" ? value.commonFile : value.backPointer;
    fs.appendFileSync(file, "unexpected second line\n");
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow(); assertUnwritten();
  });
  it.each(["empty", "oversized", "invalid-utf8", "control", "trailing-space", "missing-prefix", "network-path"])("rejects malformed/untrusted pointer metadata: %s", issue => {
    const value = layout();
    const data = issue === "empty" ? "" : issue === "oversized" ? "gitdir: " + "a".repeat(8192) : issue === "invalid-utf8" ? Buffer.from([0xff])
      : issue === "control" ? `gitdir: ${value.admin}\t\n` : issue === "trailing-space" ? `gitdir: ${value.admin} \n`
        : issue === "missing-prefix" ? value.admin : "gitdir: \\\\invalid.example\\share\\metadata\n";
    fs.writeFileSync(value.pointer, data);
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow(); assertUnwritten();
  });
  it("rejects an admin directory outside the common-dir's direct worktrees namespace", () => {
    const value = layout(), different = path.join(value.common, "untrusted", "entry"); fs.mkdirSync(different, { recursive: true });
    fs.writeFileSync(path.join(different, "commondir"), "../..\n"); fs.writeFileSync(path.join(different, "gitdir"), value.pointer + "\n");
    fs.writeFileSync(value.pointer, `gitdir: ${different}\n`);
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow(); assertUnwritten();
  });
  it("rejects a symlink/junction object directory instead of trusting its spelled path", () => {
    const value = layout(), redirect = path.join(sandbox, "redirected-objects"); fs.mkdirSync(redirect); fs.rmdirSync(value.objects);
    fs.symlinkSync(redirect, value.objects, process.platform === "win32" ? "junction" : "dir");
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow(); assertUnwritten();
  });
  it("rejects a symlink/junction admin directory even when metadata contents point back correctly", () => {
    const value = layout(), redirected = path.join(sandbox, "redirected-admin"); fs.renameSync(value.admin, redirected);
    fs.symlinkSync(redirected, value.admin, process.platform === "win32" ? "junction" : "dir");
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow(); assertUnwritten();
  });
  it("never overwrites an existing fixture Git directory", () => {
    const value = layout(); fs.mkdirSync(path.join(history, ".git"));
    expect(() => attachHistoricalGitObjects(history, value.repository)).toThrow("overwrite");
    expect(fs.readdirSync(path.join(history, ".git"))).toEqual([]);
  });
});
