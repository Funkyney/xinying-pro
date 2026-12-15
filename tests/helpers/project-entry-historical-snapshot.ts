import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readProjectEntryWorkspaceBusinessSnapshot, projectProjectEntryWorkspaceToMaterialSnapshot } from "../../scripts/qa/project-entry-workspace-transition-20261216.mjs";
import { projectReviewedProjectEntryReleasePackages, releaseProjectEntryVersionTransitionPath } from "../../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { materialLibraryBeforePath, materialLibraryTransitionPath } from "../../scripts/qa/material-library-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath } from "../../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "../../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../../scripts/qa/security-dependency-transition.mjs";

/** Validate the complete successor before projecting its exact enumerated
 * source delta in memory. No old verifier, digest or baseline is rewritten. */
export function readReviewedMaterialSnapshot(repository: string) {
  return projectProjectEntryWorkspaceToMaterialSnapshot(readProjectEntryWorkspaceBusinessSnapshot(repository));
}

/** Exact 1.0.9 approval must precede every historical 1.0.8 package input. */
export function readReviewed108Packages(repository: string): Record<string, Buffer> {
  const read = (name: string) => fs.readFileSync(path.join(repository, name));
  const current = Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, read(name)]));
  return projectReviewedProjectEntryReleasePackages(current, read(releaseProjectEntryVersionTransitionPath), read(releaseLibraryVersionTransitionPath),
    read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath)).packageBytes;
}

function mirror(files: Record<string, Uint8Array>, prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const [name, bytes] of Object.entries(files)) {
    if (path.isAbsolute(name) || name.split(/[\\/]/).some(part => part === ".." || part === ".")) throw Error("Unexpected historical mirror source path");
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
  }
  return { root, cleanup() {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith(prefix)) throw Error("Unexpected project-entry historical cleanup target");
    fs.rmSync(root, { recursive: true, force: true });
  } };
}

/** On-disk historical audit tests get only independently verified old bytes
 * in a temporary root, never an edited application checkout or profile. */
export function createReviewedMaterialMirror(repository: string) {
  const material = readReviewedMaterialSnapshot(repository);
  return mirror({ ...material.sourceBytes, ...material.evidenceBytes,
    [materialLibraryTransitionPath]: material.manifestBytes, [materialLibraryBeforePath]: material.beforeBytes }, "xinying-entry-material-history-");
}

export function createReviewed108ReleaseMirror(repository: string) {
  const material = readReviewedMaterialSnapshot(repository), packages = readReviewed108Packages(repository);
  const read = (name: string) => fs.readFileSync(path.join(repository, name));
  const manifestBytes = read(releaseLibraryVersionTransitionPath), manifest = JSON.parse(manifestBytes.toString("utf8"));
  const extraNames = [manifest.previous.verifierPath, manifest.security.verifierPath, manifest.sourceRepair.verifierPath];
  return mirror({ ...material.sourceBytes, ...material.evidenceBytes,
    [materialLibraryTransitionPath]: material.manifestBytes, [materialLibraryBeforePath]: material.beforeBytes,
    [releaseLibraryVersionTransitionPath]: manifestBytes, [releasePatchVersionTransitionPath]: read(releasePatchVersionTransitionPath),
    [securityDependencyTransitionPath]: read(securityDependencyTransitionPath), ...Object.fromEntries(extraNames.map(name => [name, read(name)])),
    ...packages }, "xinying-entry-release-108-history-");
}
