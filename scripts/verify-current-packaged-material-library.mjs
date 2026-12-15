import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { packagedLayout } from "./packaging/package-layout.mjs";
import { auditCurrentReleasePackageTransition } from "./qa/release-project-entry-version-transition-20261216.mjs";

assert.equal(process.argv.length, 3, "Usage: node scripts/verify-current-packaged-material-library.mjs <win-unpacked-or-installed-directory>");
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = auditCurrentReleasePackageTransition(repository);
assert.equal(release.formalReleaseApproved, true);
assert.equal(release.projectEntrySourceRepairVerified, true);
const expectedVersion = release.version;
const target = path.resolve(process.argv[2]);
const ordinary = (file, directory = false) => {
  const info = fs.lstatSync(file);
  assert(!info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()), "Linked/nonordinary package or fixture rejected");
  assert.equal(fs.realpathSync(file).toLowerCase(), path.resolve(file).toLowerCase(), "Package or fixture resolves outside its exact path");
};
ordinary(target, true);
const { executable, resources, archive, metadata, localPreview } = packagedLayout(target);
ordinary(resources, true); ordinary(executable); ordinary(archive);
assert.equal(localPreview, false, "Use the real production-identity package, never an acceptance bootstrap");
assert.equal(metadata.version, expectedVersion, "Selected package must match the exact currently approved release");
assert.equal(metadata.main, "dist-electron/main/main.js");
const fixture = path.join(repository, "scripts/fixtures/current-packaged-material-library.cjs");
const materialDocument = path.join(repository, "tests/fixtures/official-material-list-20261216.json");
const sessionDocument = path.join(repository, "tests/fixtures/official-session-material-membership-20261216.json");
for (const file of [fixture, materialDocument, sessionDocument]) ordinary(file);
const temporaryParent = fs.realpathSync(os.tmpdir());
const temporary = fs.mkdtempSync(path.join(temporaryParent, "xinying-packaged-material-library-"));
const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "" };
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
try {
  // Run the selected package's Electron as Node, from an owned empty directory.
  // No production main, GUI startup, profile, OAuth, or inherited credential env.
  const result = await promisify(execFile)(executable, [fixture, archive, materialDocument, sessionDocument, temporary, expectedVersion],
    { cwd: temporary, env, windowsHide: true, timeout: 90_000, maxBuffer: 1024 * 1024 });
  const report = JSON.parse(result.stdout.trim());
  assert.equal(report.ok, true); assert.equal(report.packagedVersion, expectedVersion, "Fixture must report the exact currently approved release");
  assert.equal(report.originalProductionMainStarted, false); assert.equal(report.productionProfileAccessed, false);
  assert.equal(report.networkRequests, 0); assert.equal(report.subprocesses, 0);
  const hash = createHash("sha256");
  for await (const bytes of fs.createReadStream(archive)) hash.update(bytes);
  console.log(JSON.stringify({ ...report, selectedPackage: target, archiveSha256: hash.digest("hex") }, null, 2));
} finally {
  const info = fs.lstatSync(temporary), resolved = fs.realpathSync(temporary);
  assert(!info.isSymbolicLink() && info.isDirectory());
  assert.equal(path.dirname(resolved), temporaryParent);
  assert(path.basename(resolved).startsWith("xinying-packaged-material-library-"));
  assert.equal(resolved, path.resolve(temporary));
  await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
