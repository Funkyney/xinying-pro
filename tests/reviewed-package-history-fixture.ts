import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectReviewedLibraryReleasePackages, releaseLibraryVersionTransitionPath } from "../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../scripts/qa/security-dependency-transition.mjs";
import { readReviewed108Packages } from "./helpers/project-entry-historical-snapshot";

/** Historical-stage inputs, never replacement current release approval. The
 * independent 1.0.9 gate approves the exact current package bytes before the
 * unchanged 1.0.8 gate reverses its three tokens. Old hashes stay unchanged. */
export function readReviewed107Packages(repository: string): Record<string, Buffer> {
  const read = (name: string) => fs.readFileSync(path.join(repository, name));
  const current = readReviewed108Packages(repository);
  return projectReviewedLibraryReleasePackages(current, read(releaseLibraryVersionTransitionPath),
    read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath)).packageBytes;
}

export function createReviewed107PackageMirror(currentRepository: string) {
  const released = readReviewed107Packages(currentRepository);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-reviewed-107-package-mirror-"));
  const evidence = [releasePatchVersionTransitionPath, securityDependencyTransitionPath, "scripts/qa/security-dependency-transition.mjs",
    "scripts/qa/ui-models-covers-transition-20261214.json"];
  const files = { ...Object.fromEntries(evidence.map(name => [name, fs.readFileSync(path.join(currentRepository, name))])), ...released };
  for (const [name, bytes] of Object.entries(files)) {
    const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array);
  }
  return { root, cleanup() {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("xinying-reviewed-107-package-mirror-")) throw Error("Unexpected historical package cleanup target");
    fs.rmSync(root, { recursive: true, force: true });
  } };
}
