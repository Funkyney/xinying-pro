import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packagedLayout } from "./package-layout.mjs";

const product = "心影Pro MCP 体验版";
const contained = (root, target) => target === root || target.startsWith(root + path.sep);

/** Test tooling only. An exact repository-owned preview, not an arbitrary
 * installed app, release artifact, linked profile or unknown build identity. */
export function pureMcpPreviewLayout(input, repoRoot, platform = process.platform) {
  assert.ok(["win32", "darwin"].includes(platform), "Pure MCP package verification requires Windows or macOS");
  const repo = fs.realpathSync(repoRoot), directory = fs.realpathSync(path.resolve(input));
  const outputRoot = platform === "darwin" ? path.dirname(path.dirname(directory)) : path.dirname(directory);
  assert.equal(path.dirname(outputRoot), path.join(repo, "test-results"));
  assert.match(path.basename(outputRoot), /^pure-mcp-preview-[\w-]+$/);
  if (platform === "darwin") {
    assert.equal(path.basename(directory), `${product}.app`);
    assert.match(path.basename(path.dirname(directory)), /^mac(?:-(?:universal|arm64|x64))?$/);
  } else assert.equal(path.basename(directory), "win-unpacked");
  const resources = path.join(directory, platform === "darwin" ? "Contents/Resources" : "resources");
  assert.equal(fs.realpathSync(resources), resources, "Preview resources must not redirect outside the owned package");
  const archiveStat = fs.lstatSync(path.join(resources, "app.asar"));
  assert.equal(archiveStat.isFile() && !archiveStat.isSymbolicLink(), true);
  const layout = packagedLayout(directory, platform);
  assert.equal(layout.localPreview, true, "This verifier cannot run a stable or unknown package");
  assert.equal(layout.metadata.version, "1.0.0");
  assert.equal(fs.realpathSync(layout.executable), layout.executable);
  return { ...layout, platform, directory, outputRoot };
}

/** Validate a relative framework link before preserving it. Neither absolute
 * links nor relative links escaping the original bundle enter a fixture. */
export function assertPreviewBundleLink(root, link, target, resolved) {
  assert.ok(!path.isAbsolute(target), "Absolute bundle symlink is not an isolated fixture resource");
  assert.ok(contained(root, path.resolve(path.dirname(link), target)), "Bundle symlink escapes the original package");
  assert.ok(contained(root, resolved), "Bundle symlink resolves outside the original package");
}

/** Copy only a byte-matched native host, never the user's profile or the
 * package's app resources. Production main/ASAR will be loaded by the existing
 * synthetic bootstrap. On Mac, retain safe internal framework symlinks. */
export function copyPureMcpPreviewHost(layout, temporary) {
  const root = fs.realpathSync(temporary);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(root), /^xinying-preview-startup-/);
  const host = path.join(root, "host");
  assert.equal(fs.existsSync(host), false, "Do not overwrite an existing fixture host");
  fs.mkdirSync(host);
  if (layout.platform === "win32") {
    for (const entry of fs.readdirSync(layout.directory, { withFileTypes: true })) {
      assert.equal(entry.isSymbolicLink(), false, "Unexpected linked Windows host binary");
      if (entry.isFile() || entry.name === "locales") {
        fs.cpSync(path.join(layout.directory, entry.name), path.join(host, entry.name), { recursive: true, errorOnExist: true, force: false });
      }
    }
    return { executable: path.join(host, path.basename(layout.executable)), fixtureApp: path.join(host, "resources/app") };
  }
  assert.equal(layout.platform, "darwin");
  const bundle = path.join(host, path.basename(layout.directory));
  let visits = 0;
  const validate = source => {
    if (source === layout.resources) return;
    assert.ok(++visits <= 100_000, "Unexpectedly large native host tree");
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) {
      assertPreviewBundleLink(layout.directory, source, fs.readlinkSync(source), fs.realpathSync(source));
    } else if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(source)) validate(path.join(source, entry));
    } else assert.equal(stat.isFile(), true, "Special files are not allowed in an isolated native host");
  };
  validate(layout.directory);
  fs.cpSync(layout.directory, bundle, { recursive: true, dereference: false, verbatimSymlinks: true,
    errorOnExist: true, force: false, filter: source => source !== layout.resources });
  return { executable: path.join(bundle, path.relative(layout.directory, layout.executable)), fixtureApp: path.join(bundle, "Contents/Resources/app") };
}
