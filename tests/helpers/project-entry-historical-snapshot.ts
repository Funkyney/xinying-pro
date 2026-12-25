import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectProjectEntryWorkspaceToMaterialSnapshot, projectEntryWorkspaceBeforePath, projectEntryWorkspaceTransitionPath } from "../../scripts/qa/project-entry-workspace-transition-20261216.mjs";
import { projectReviewedProjectEntryReleasePackages, releaseProjectEntryVersionTransitionPath, verifyReleaseProjectEntryVersionTransition } from "../../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { materialDetailBeforePath, materialDetailTransitionPath, projectMaterialDetailToProjectEntrySnapshot } from "../../scripts/qa/material-detail-transition-20261217.mjs";
import { videoReferencePermissionBeforePath, videoReferencePermissionTransitionPath, projectVideoReferencePermissionToMaterialDetailSnapshot } from "../../scripts/qa/video-reference-permission-transition-20261218.mjs";
import { projectReviewedVideoReferenceReleaseSnapshot, releaseVideoReferenceVersionTransitionPath } from "../../scripts/qa/release-video-reference-version-transition-20261218.mjs";
import { modelCompatibilityTransitionPath, modelCompatibilityBeforePath, projectModelCompatibilityToVideoReferenceReleaseSnapshot } from "../../scripts/qa/model-compatibility-transition-20261218.mjs";
import { readModelCompatibilityReleaseSnapshot, projectReviewedModelCompatibilityReleaseSnapshot } from "../../scripts/qa/release-model-compatibility-version-transition-20261218.mjs";
import { modelDisplayNameBeforePath, projectReviewedModelDisplayNameReleaseSnapshot,
  releaseModelDisplayNameTransitionPath } from "../../scripts/qa/release-model-display-name-version-transition-20261220.mjs";
import { readReviewedVideoAuthorizationLegacyHistoricalSnapshot } from "./submission-receipt-ui-historical-snapshot";
import { materialLibraryBeforePath, materialLibraryTransitionPath } from "../../scripts/qa/material-library-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath } from "../../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "../../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../../scripts/qa/security-dependency-transition.mjs";
import { materialDetailSecurityBeforePath, materialDetailSecurityTransitionPath } from "../../scripts/qa/material-detail-security-transition-20261217.mjs";
import { auditCurrentReleasePackageTransition as auditMaterialDetailRelease, projectReviewedMaterialDetailReleasePackages,
  releaseMaterialDetailVersionTransitionPath } from "../../scripts/qa/release-material-detail-version-transition-20261217.mjs";

/** The complete 1.0.14 approval precedes the unchanged 1.0.13 verifier, which
 * alone may return its exact 1.0.12 view. No historical pin accepts live bytes. */
function readReviewedModelDisplayNameHistoricalSnapshot(repository: string) {
  return projectReviewedModelDisplayNameReleaseSnapshot(readReviewedVideoAuthorizationLegacyHistoricalSnapshot(repository)).historicalSnapshot;
}

/** Ordinary owned 1.0.13 files, reconstructed only after independently
 * validating the complete current release and its exact historical inverse. */
export function createReviewedModelDisplayNameReleaseMirror(repository: string) {
  const snapshot = readReviewedVideoAuthorizationLegacyHistoricalSnapshot(repository), previous = snapshot.historicalSnapshot;
  const current = previous.compatibilitySnapshot, release = current.releaseSnapshot, repair = release.repairSnapshot;
  return mirror({ ...repair.sourceBytes, ...repair.evidenceBytes, ...release.packageBytes, ...release.routingBytes,
    ...current.declarationBytes, ...previous.packageBytes, ...previous.routingBytes, ...previous.workflowBytes, ...previous.verificationBytes,
    ...snapshot.nativeBytes, ...snapshot.officialBytes,
    [videoReferencePermissionTransitionPath]: repair.manifestBytes, [videoReferencePermissionBeforePath]: repair.beforeBytes,
    [releaseVideoReferenceVersionTransitionPath]: release.manifestBytes,
    [modelCompatibilityTransitionPath]: current.manifestBytes, [modelCompatibilityBeforePath]: current.beforeBytes,
    "scripts/qa/video-reference-permission-transition-20261218.mjs": release.repairVerifierBytes,
    "scripts/qa/release-video-reference-version-transition-20261218.mjs": previous.previousVerifierBytes,
    "scripts/qa/model-compatibility-transition-20261218.mjs": previous.compatibilityVerifierBytes,
    "scripts/qa/release-model-compatibility-version-transition-20261218.json": previous.manifestBytes,
    "scripts/qa/release-model-compatibility-version-transition-20261218.mjs": snapshot.previousVerifierBytes,
    "scripts/qa/release-model-display-name-security-guard-20261220.mjs": snapshot.guardBytes,
    [releaseModelDisplayNameTransitionPath]: snapshot.manifestBytes, [modelDisplayNameBeforePath]: snapshot.beforeBytes,
    ".gitattributes": snapshot.attributesBytes,
  }, "xinying-video-authorization-display-name-release-history-");
}

/** Validate the complete successor before projecting its exact enumerated
 * source delta in memory. No old verifier, digest or baseline is rewritten. */
export function readReviewedMaterialSnapshot(repository: string) {
  return projectProjectEntryWorkspaceToMaterialSnapshot(readReviewedProjectEntrySnapshot(repository));
}

/** Full 544-source successor validation precedes this exact 542-source
 * historical release view. No old release grant authorizes today's repair. */
export function readReviewedVideoReferenceReleaseSnapshot(repository: string) {
  return projectModelCompatibilityToVideoReferenceReleaseSnapshot(readReviewedModelCompatibilitySourceSnapshot(repository));
}

/** Only after explicit 1.0.12 source/package/routing/native-probe approval do
 * historical tests get the exact repair-only 1.0.11 metadata and hooks. */
export function readReviewedModelCompatibilitySourceSnapshot(repository: string) {
  return projectReviewedModelCompatibilityReleaseSnapshot(readReviewedModelDisplayNameHistoricalSnapshot(repository)).compatibilitySnapshot;
}

/** The local five-source successor must pass its complete separately pinned
 * proof before frozen release tests receive their exact old filesystem view. */
export function createReviewedModelCompatibilityReleaseMirror(repository: string) {
  const snapshot = readReviewedModelDisplayNameHistoricalSnapshot(repository), current = snapshot.compatibilitySnapshot;
  const release = current.releaseSnapshot, repair = release.repairSnapshot;
  return mirror({ ...repair.sourceBytes, ...repair.evidenceBytes, ...release.packageBytes, ...release.routingBytes,
    ...snapshot.packageBytes, ...snapshot.routingBytes, ...snapshot.workflowBytes, ...snapshot.verificationBytes, ...current.declarationBytes,
    [modelCompatibilityTransitionPath]: current.manifestBytes, [modelCompatibilityBeforePath]: current.beforeBytes,
    [videoReferencePermissionTransitionPath]: repair.manifestBytes, [videoReferencePermissionBeforePath]: repair.beforeBytes,
    [releaseVideoReferenceVersionTransitionPath]: release.manifestBytes,
    "scripts/qa/model-compatibility-transition-20261218.mjs": snapshot.compatibilityVerifierBytes,
    "scripts/qa/release-video-reference-version-transition-20261218.mjs": snapshot.previousVerifierBytes,
    "scripts/qa/release-model-compatibility-version-transition-20261218.json": snapshot.manifestBytes,
    "scripts/qa/video-reference-permission-transition-20261218.mjs": release.repairVerifierBytes,
  }, "xinying-local-display-name-release-history-");
}

/** Give an owned historical fixture access to local immutable Git objects
 * only. Never copy a user's Git config/credentials, make a network request,
 * checkout source, or write into the original repository's metadata. */
export function attachHistoricalGitObjects(historyRoot: string, repository: string) {
  const owned = fs.realpathSync(historyRoot), temporary = fs.realpathSync(os.tmpdir());
  if (path.dirname(owned) !== temporary || !path.basename(owned).startsWith("xinying-model-compatibility-repair-history-")) throw Error("Only the owned repair-history fixture may receive local Git metadata");
  const invalid = () => new Error("Ordinary local Git objects are required");
  const comparable = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  const local = (value: string, base: string) => {
    if (!value || value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value) || /^[\\/]{2}/.test(value)) throw invalid();
    const resolved = path.resolve(base, value);
    if (process.platform === "win32" && (/^[A-Za-z]:[^\\/]/.test(value) || !/^[A-Za-z]:[\\/]/.test(resolved))) throw invalid();
    return resolved;
  };
  const ordinary = (file: string, directory: boolean) => {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
      || comparable(fs.realpathSync(file)) !== comparable(path.resolve(file))) throw invalid();
    return stat;
  };
  const line = (file: string) => {
    const stat = ordinary(file, false);
    if (stat.size < 1 || stat.size > 8192) throw invalid();
    const raw = fs.readFileSync(file), text = raw.toString("utf8"), match = /^([^\r\n]+)(?:\r?\n)?$/.exec(text);
    if (raw.length > 8192 || !Buffer.from(text).equals(raw) || !match || /[\u0000-\u001f\u007f]/.test(match[1]) || match[1] !== match[1].trim()) throw invalid();
    return match[1];
  };
  const root = local(repository, process.cwd()), git = path.join(root, ".git");
  ordinary(root, true);
  let common = git;
  if (fs.lstatSync(git).isDirectory()) ordinary(git, true);
  else {
    const pointer = line(git);
    if (!pointer.startsWith("gitdir: ")) throw invalid();
    const admin = local(pointer.slice(8), root); ordinary(admin, true);
    common = local(line(path.join(admin, "commondir")), admin); ordinary(common, true);
    const worktrees = path.join(common, "worktrees"); ordinary(worktrees, true);
    if (comparable(path.dirname(admin)) !== comparable(worktrees)
      || comparable(local(line(path.join(admin, "gitdir")), admin)) !== comparable(git)) throw invalid();
  }
  const objects = path.join(common, "objects"); ordinary(objects, true);
  const objectPath = fs.realpathSync(objects).split(path.sep).join("/");
  if (/[\r\n]/.test(objectPath)) throw Error("Ambiguous local Git object path rejected");
  const fixtureGit = path.join(owned, ".git");
  if (fs.existsSync(fixtureGit)) throw Error("Refusing to overwrite historical fixture Git metadata");
  fs.mkdirSync(path.join(fixtureGit, "objects", "info"), { recursive: true });
  fs.mkdirSync(path.join(fixtureGit, "refs", "heads"), { recursive: true });
  fs.writeFileSync(path.join(fixtureGit, "HEAD"), "ref: refs/heads/read-only-history\n", { flag: "wx" });
  fs.writeFileSync(path.join(fixtureGit, "objects", "info", "alternates"), objectPath + "\n", { flag: "wx" });
}

export function createReviewedModelCompatibilityMirror(repository: string) {
  const current = readReviewedModelCompatibilitySourceSnapshot(repository), release = current.releaseSnapshot, repair = release.repairSnapshot;
  return mirror({ ...repair.sourceBytes, ...repair.evidenceBytes, ...release.packageBytes, ...release.routingBytes, ...current.declarationBytes,
    [modelCompatibilityTransitionPath]: current.manifestBytes, [modelCompatibilityBeforePath]: current.beforeBytes,
    [videoReferencePermissionTransitionPath]: repair.manifestBytes, [videoReferencePermissionBeforePath]: repair.beforeBytes,
    [releaseVideoReferenceVersionTransitionPath]: release.manifestBytes,
    "scripts/qa/video-reference-permission-transition-20261218.mjs": release.repairVerifierBytes }, "xinying-model-compatibility-repair-history-");
}

export function createReviewedVideoReferenceReleaseMirror(repository: string) {
  const release = readReviewedVideoReferenceReleaseSnapshot(repository), repair = release.repairSnapshot;
  return mirror({ ...repair.sourceBytes, ...repair.evidenceBytes, ...release.packageBytes, ...release.routingBytes,
    [videoReferencePermissionTransitionPath]: repair.manifestBytes, [videoReferencePermissionBeforePath]: repair.beforeBytes,
    [releaseVideoReferenceVersionTransitionPath]: release.manifestBytes,
    "scripts/qa/video-reference-permission-transition-20261218.mjs": release.repairVerifierBytes }, "xinying-model-compatibility-release-history-");
}

/** Full current source, package and new routing approval precedes this exact
 * inverse to the still repair-only stage. No old verifier accepts live hooks. */
export function readReviewedVideoReferencePermissionSnapshot(repository: string) {
  return projectReviewedVideoReferenceReleaseSnapshot(readReviewedVideoReferenceReleaseSnapshot(repository)).repairSnapshot;
}

/** Only an owned historical tree receives the former exact hooks. The actual
 * checkout and all historical proof bytes remain untouched. */
export function createReviewedVideoReferencePermissionMirror(repository: string) {
  const repair = readReviewedVideoReferencePermissionSnapshot(repository);
  return mirror({ ...repair.sourceBytes, ...repair.evidenceBytes,
    [videoReferencePermissionTransitionPath]: repair.manifestBytes, [videoReferencePermissionBeforePath]: repair.beforeBytes },
  "xinying-video-reference-permission-history-");
}

/** Validate the complete separately authorized release before projecting only
 * the exact six fixed Git bytes to the prior material stage. */
export function readReviewedMaterialDetailSnapshot(repository: string) {
  return projectVideoReferencePermissionToMaterialDetailSnapshot(readReviewedVideoReferencePermissionSnapshot(repository));
}

/** Every successor is validated before the next exact in-memory inverse.
 * Old material-detail and project-entry gates never accept current source. */
export function readReviewedProjectEntrySnapshot(repository: string) {
  return projectMaterialDetailToProjectEntrySnapshot(readReviewedMaterialDetailSnapshot(repository));
}

/** Historical material source, not permission to package today's repair. */
export function createReviewedMaterialDetailMirror(repository: string) {
  const source = readReviewedMaterialDetailSnapshot(repository);
  return mirror({ ...source.sourceBytes, ...source.evidenceBytes,
    [materialDetailTransitionPath]: source.manifestBytes, [materialDetailBeforePath]: source.beforeBytes }, "xinying-video-permission-material-history-");
}

/** The frozen 1.0.10 release audit is exercised only on its exact source, hooks
 * and packages in an owned mirror AFTER the complete 1.0.11 release proof.
 * This old approval is never returned as authorization for today's source. */
export function createReviewed110ReleaseMirror(repository: string) {
  const current = projectReviewedVideoReferenceReleaseSnapshot(readReviewedVideoReferenceReleaseSnapshot(repository));
  const repair = current.repairSnapshot;
  const source = projectVideoReferencePermissionToMaterialDetailSnapshot(repair);
  const packages = current.packageBytes;
  const history = mirror({ ...source.sourceBytes, ...repair.evidenceBytes,
    [materialDetailTransitionPath]: source.manifestBytes, [materialDetailBeforePath]: source.beforeBytes,
    ...packages }, "xinying-video-permission-release-110-history-");
  try {
    const approval = auditMaterialDetailRelease(history.root);
    if (approval.version !== "1.0.10" || approval.formalReleaseApproved !== true) throw Error("Complete historical 1.0.10 release approval required");
    return { ...history, approval };
  } catch (error) { history.cleanup(); throw error; }
}

/** The complete current repair precedes an owned historical 1.0.10 release
 * audit, and only that exact predecessor metadata can be projected further.
 * No old publication right is inherited by current permission-repair source. */
export function readReviewed109Packages(repository: string): Record<string, Buffer> {
  const history = createReviewed110ReleaseMirror(repository);
  try {
    const read = (name: string) => fs.readFileSync(path.join(history.root, name));
    const current = Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, read(name)]));
    return projectReviewedMaterialDetailReleasePackages(current, read(releaseMaterialDetailVersionTransitionPath),
      read(releaseProjectEntryVersionTransitionPath), read(releaseLibraryVersionTransitionPath), read(releasePatchVersionTransitionPath),
      read(securityDependencyTransitionPath), read(materialDetailSecurityTransitionPath), read(materialDetailSecurityBeforePath)).packageBytes;
  } finally { history.cleanup(); }
}

/** Exact current approval and the unchanged 1.0.9 gate both precede every
 * historical 1.0.8 package input. */
export function readReviewed108Packages(repository: string): Record<string, Buffer> {
  readReviewedProjectEntrySnapshot(repository);
  const read = (name: string) => fs.readFileSync(path.join(repository, name));
  const historical109 = readReviewed109Packages(repository);
  return projectReviewedProjectEntryReleasePackages(historical109, read(releaseProjectEntryVersionTransitionPath), read(releaseLibraryVersionTransitionPath),
    read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath)).packageBytes;
}

export function createReviewedProjectEntryMirror(repository: string) {
  const source = readReviewedProjectEntrySnapshot(repository);
  return mirror({ ...source.sourceBytes, ...source.evidenceBytes,
    [projectEntryWorkspaceTransitionPath]: source.manifestBytes, [projectEntryWorkspaceBeforePath]: source.beforeBytes }, "xinying-material-detail-entry-history-");
}

/** A historical test fixture, not approval to package the current repair.
 * The complete new source is checked first, the old source is projected only
 * into this owned temporary tree, and 1.0.10 metadata is projected only after
 * its complete separate release approval. Those exact 1.0.9 bytes are then
 * independently checked by the frozen old version verifier. */
export function createReviewed109ReleaseMirror(repository: string) {
  const packageBytes = readReviewed109Packages(repository);
  const repair = readReviewedMaterialDetailSnapshot(repository), source = projectMaterialDetailToProjectEntrySnapshot(repair);
  const manifestBytes = repair.evidenceBytes[releaseProjectEntryVersionTransitionPath];
  verifyReleaseProjectEntryVersionTransition(packageBytes, manifestBytes, repair.evidenceBytes[releaseLibraryVersionTransitionPath],
    repair.evidenceBytes[releasePatchVersionTransitionPath], repair.evidenceBytes[securityDependencyTransitionPath]);
  return mirror({ ...source.sourceBytes, ...repair.evidenceBytes,
    [projectEntryWorkspaceTransitionPath]: source.manifestBytes, [projectEntryWorkspaceBeforePath]: source.beforeBytes,
    ...packageBytes }, "xinying-material-detail-release-109-history-");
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
