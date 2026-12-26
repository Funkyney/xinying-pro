import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectReviewedSubmissionReceiptUiReleaseSnapshot, sha256, submissionReceiptUiReviewPath,
  submissionReceiptUiBeforePath, submissionReceiptUiBaseline } from "../../scripts/qa/local-submission-receipt-ui-repair-20261223.mjs";
import { officialModelUpdateSourceBaseline, readReviewedOfficialModelUpdatePredecessorSnapshot as readSourceOnlyPredecessor,
  readOfficialModelUpdateSourceSnapshot, projectReviewedOfficialModelUpdateSourceSnapshot,
  officialModelUpdateSourceReviewPath, officialModelUpdateSourceBeforePath } from "../../scripts/qa/official-model-update-source-transition-20261223.mjs";
import { readOfficialModelUpdateReleaseSnapshot, projectReviewedOfficialModelUpdateReleaseSourceSnapshot,
  officialModelUpdateReleaseBeforePath, officialModelUpdateReleaseLockPatchPath, officialModelUpdateReleaseReviewPath,
  atomicSubmissionBeforePath, preAtomicReleaseVerifierPath } from "../../scripts/qa/release-official-model-update-version-transition-20261224.mjs";
import { readModelSwitchReleaseSnapshot, projectReviewedModelSwitchReleaseSourceSnapshot,
  modelSwitchReleaseBeforePath, modelSwitchReleaseReviewPath } from "../../scripts/qa/release-model-switch-version-transition-20261225.mjs";
import { readResolutionCaseReleaseSnapshot, projectReviewedResolutionCaseReleaseSourceSnapshot } from "../../scripts/qa/release-resolution-case-version-transition-20261226.mjs";
import { projectReviewedVideoAuthorizationLegacyReleaseSnapshot, releaseVideoAuthorizationLegacyTransitionPath,
  videoAuthorizationLegacyBeforePath } from "../../scripts/qa/release-video-authorization-legacy-version-transition-20261220.mjs";
import { modelDisplayNameBeforePath, releaseModelDisplayNameTransitionPath } from "../../scripts/qa/release-model-display-name-version-transition-20261220.mjs";
import { modelCompatibilityBeforePath, modelCompatibilityTransitionPath } from "../../scripts/qa/model-compatibility-transition-20261218.mjs";
import { releaseVideoReferenceVersionTransitionPath } from "../../scripts/qa/release-video-reference-version-transition-20261218.mjs";
import { videoReferencePermissionBeforePath, videoReferencePermissionTransitionPath } from "../../scripts/qa/video-reference-permission-transition-20261218.mjs";

/** A 1.0.17 checkout must pass its independent proof before an unchanged,
 * complete 1.0.16 snapshot reaches any historical consumer. */
export function readReviewedModelSwitchReleaseSnapshot(repository: string) {
  const version = JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version;
  return version === "1.0.17"
    ? projectReviewedResolutionCaseReleaseSourceSnapshot(readResolutionCaseReleaseSnapshot(repository)).predecessorSnapshot
    : readModelSwitchReleaseSnapshot(repository);
}

/** Each successor passes its independently pinned proof before historical
 * consumers receive the unchanged, complete 1.0.15 snapshot. Never treat the
 * live successor sources or release configuration as approved old bytes. */
export function readReviewedOfficialModelUpdateReleaseSnapshot(repository: string) {
  const version = JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version;
  return version === "1.0.16" || version === "1.0.17"
    ? projectReviewedModelSwitchReleaseSourceSnapshot(readReviewedModelSwitchReleaseSnapshot(repository)).predecessorSnapshot
    : readOfficialModelUpdateReleaseSnapshot(repository);
}

/** Current changes pass their independent proof first. Only the exact
 * 545-source predecessor can enter the unchanged diagnostic gate. */
function readReviewedOfficialModelUpdatePredecessorSnapshot(repository: string) {
  const version = JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version;
  if (version !== "1.0.15" && version !== "1.0.16" && version !== "1.0.17") return readSourceOnlyPredecessor(repository);
  const release = projectReviewedOfficialModelUpdateReleaseSourceSnapshot(readReviewedOfficialModelUpdateReleaseSnapshot(repository));
  return projectReviewedOfficialModelUpdateSourceSnapshot(release.historicalSourceSnapshot).predecessorSnapshot;
}
function readReviewedSubmissionReceiptUiReleaseSnapshot(repository: string) {
  return projectReviewedSubmissionReceiptUiReleaseSnapshot(readReviewedOfficialModelUpdatePredecessorSnapshot(repository)).historicalSnapshot;
}

/** This is a test-consumer bridge, never a release-gate replacement. The new
 * repair must pass first; only then may the unchanged 1.0.14 verifier project
 * its exact old 1.0.13 snapshot for all existing historical tests. */
export function readReviewedVideoAuthorizationLegacyHistoricalSnapshot(repository: string) {
  return projectReviewedVideoAuthorizationLegacyReleaseSnapshot(readReviewedSubmissionReceiptUiReleaseSnapshot(repository)).historicalSnapshot;
}

/** The frozen 1.0.14 gate and all its negative tests still run, but on an owned
 * exact predecessor tree. Current business tests continue using live source.
 * No application profile, installed program or Git credentials are copied. */
export function createReviewedVideoAuthorizationLegacyReleaseMirror(repository: string) {
  return createReleaseMirror(readReviewedSubmissionReceiptUiReleaseSnapshot(repository));
}
function createReleaseMirror(snapshot: any) {
  return writeReleaseMirror(releaseMirrorFiles(snapshot));
}
/** Assemble the verified historical layers in memory. A later layer may
 * replace an older byte at the same path before the owned tree is written. */
function releaseMirrorFiles(snapshot: any): Record<string, Uint8Array> {
  const display = snapshot.historicalSnapshot;
  const previous = display.historicalSnapshot, current = previous.compatibilitySnapshot;
  const release = current.releaseSnapshot, repair = release.repairSnapshot;
  return {
    ...repair.sourceBytes, ...repair.evidenceBytes, ...release.packageBytes, ...release.routingBytes,
    ...current.declarationBytes, ...previous.packageBytes, ...previous.routingBytes, ...previous.workflowBytes, ...previous.verificationBytes,
    ...display.nativeBytes, ...display.officialBytes, ...snapshot.nativeBytes, ...snapshot.officialBytes,
    [videoReferencePermissionTransitionPath]: repair.manifestBytes, [videoReferencePermissionBeforePath]: repair.beforeBytes,
    [releaseVideoReferenceVersionTransitionPath]: release.manifestBytes,
    [modelCompatibilityTransitionPath]: current.manifestBytes, [modelCompatibilityBeforePath]: current.beforeBytes,
    "scripts/qa/video-reference-permission-transition-20261218.mjs": release.repairVerifierBytes,
    "scripts/qa/release-video-reference-version-transition-20261218.mjs": previous.previousVerifierBytes,
    "scripts/qa/model-compatibility-transition-20261218.mjs": previous.compatibilityVerifierBytes,
    "scripts/qa/release-model-compatibility-version-transition-20261218.json": previous.manifestBytes,
    "scripts/qa/release-model-compatibility-version-transition-20261218.mjs": display.previousVerifierBytes,
    "scripts/qa/release-model-display-name-security-guard-20261220.mjs": display.guardBytes,
    [releaseModelDisplayNameTransitionPath]: display.manifestBytes, [modelDisplayNameBeforePath]: display.beforeBytes,
    "scripts/qa/release-model-display-name-version-transition-20261220.mjs": snapshot.previousVerifierBytes,
    "scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs": snapshot.guardBytes,
    [releaseVideoAuthorizationLegacyTransitionPath]: snapshot.manifestBytes, [videoAuthorizationLegacyBeforePath]: snapshot.beforeBytes,
    ".gitattributes": display.attributesBytes,
  };
}
function writeReleaseMirror(files: Record<string, Uint8Array>) {
  const parent = fs.realpathSync(os.tmpdir()), prefix = "xinying-submission-receipt-ui-release-history-";
  const root = fs.mkdtempSync(path.join(parent, prefix));
  const cleanup = () => {
    const stat = fs.lstatSync(root), real = fs.realpathSync(root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || path.dirname(real) !== parent || !path.basename(real).startsWith(prefix)) throw Error("Unexpected owned historical cleanup target");
    fs.rmSync(real, { recursive: true, force: true });
  };
  try {
    for (const [name, bytes] of Object.entries(files)) {
      if (path.isAbsolute(name) || /[\\\p{Cc}]/u.test(name) || name.split("/").some(part => !part || part === "." || part === "..")) throw Error("Unexpected historical source path");
      const file = path.join(root, ...name.split("/"));
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes, { flag: "wx" });
    }
    return { root, cleanup };
  } catch (error) { cleanup(); throw error; }
}

/** Positive/negative tests of the frozen diagnostic gate use an owned exact
 * 545-source tree, not an exception allowing today's 551-source business code. */
export function createReviewedSubmissionReceiptUiRepairMirror(repository: string) {
  const predecessor = readReviewedOfficialModelUpdatePredecessorSnapshot(repository);
  const historical = projectReviewedSubmissionReceiptUiReleaseSnapshot(predecessor).historicalSnapshot;
  const owned = createReleaseMirror(historical);
  try {
    const verifier = fs.readFileSync(path.join(repository, officialModelUpdateSourceBaseline.predecessorVerifierPath));
    if (sha256(verifier) !== officialModelUpdateSourceBaseline.predecessorVerifierSha256) throw Error("Diagnostic predecessor verifier changed");
    const sources = predecessor.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    const files: Record<string, Uint8Array> = { ...sources,
      [officialModelUpdateSourceBaseline.predecessorVerifierPath]: verifier,
      [submissionReceiptUiBaseline.verifierPath]: predecessor.previousVerifierBytes,
      [submissionReceiptUiReviewPath]: predecessor.manifestBytes,
      [submissionReceiptUiBeforePath]: predecessor.beforeBytes };
    for (const [name, bytes] of Object.entries(files)) {
      if (path.isAbsolute(name) || /[\\\p{Cc}]/u.test(name) || name.split("/").some(part => !part || part === "." || part === "..")) throw Error("Unexpected diagnostic historical path");
      const target = path.join(owned.root, ...name.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
    }
    return owned;
  } catch (error) { owned.cleanup(); throw error; }
}

/** The unchanged c8 source-only gate remains a 1.0.14 gate. A 1.0.15 release
 * must pass its new independently pinned release/security proof first, before
 * an owned exact 1.0.14 source-only view is exposed to historical consumers. */
export function createReviewedOfficialModelUpdateSourceReleaseMirror(repository: string) {
  const version = JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version;
  const sourceSnapshot = version === "1.0.15" || version === "1.0.16" || version === "1.0.17"
    ? projectReviewedOfficialModelUpdateReleaseSourceSnapshot(readReviewedOfficialModelUpdateReleaseSnapshot(repository)).historicalSourceSnapshot
    : readOfficialModelUpdateSourceSnapshot(repository);
  return writeReleaseMirror(sourceReleaseMirrorFiles(repository, sourceSnapshot));
}

function sourceReleaseMirrorFiles(repository: string, sourceSnapshot: any): Record<string, Uint8Array> {
  const predecessor = projectReviewedOfficialModelUpdateSourceSnapshot(sourceSnapshot).predecessorSnapshot;
  const historical = projectReviewedSubmissionReceiptUiReleaseSnapshot(predecessor).historicalSnapshot;
  const sourceVerifierPath = "scripts/qa/official-model-update-source-transition-20261223.mjs";
  const sourceVerifier = fs.readFileSync(path.join(repository, sourceVerifierPath));
  if (sha256(sourceVerifier) !== "b882681e98bd2c7b1ba756809c6945ee3ece369d81cfecddab56817ce6776ff0") throw Error("Source-only verifier changed");
  const diagnosticVerifier = fs.readFileSync(path.join(repository, officialModelUpdateSourceBaseline.predecessorVerifierPath));
  if (sha256(diagnosticVerifier) !== officialModelUpdateSourceBaseline.predecessorVerifierSha256) throw Error("Diagnostic verifier changed");
  const sources = sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
  return { ...releaseMirrorFiles(historical), ...sources, ...sourceSnapshot.newDeclarationBytes,
    [sourceVerifierPath]: sourceVerifier, [officialModelUpdateSourceReviewPath]: sourceSnapshot.manifestBytes,
    [officialModelUpdateSourceBeforePath]: sourceSnapshot.beforeBytes,
    [submissionReceiptUiBaseline.verifierPath]: predecessor.previousVerifierBytes,
    [officialModelUpdateSourceBaseline.predecessorVerifierPath]: diagnosticVerifier,
    [submissionReceiptUiReviewPath]: predecessor.manifestBytes, [submissionReceiptUiBeforePath]: predecessor.beforeBytes };
}

/** Keep all positive and tamper-negative tests of the frozen 1.0.15 proposer
 * runnable on a verified, owned old tree. Its bytes come only from the new
 * proof's exact predecessor snapshot, never a version-only rewrite or a
 * permissive source exception. No installed dependencies/profile are copied. */
export function createReviewedOfficialModelUpdateReleaseMirror(repository: string) {
  const snapshot = readReviewedOfficialModelUpdateReleaseSnapshot(repository);
  if (!["1.0.16", "1.0.17"].includes(JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version)) {
    projectReviewedOfficialModelUpdateReleaseSourceSnapshot(snapshot);
  }
  // The reader above has already executed the independently pinned new gate
  // and the complete unchanged 1.0.15 pure verifier. This mirror needs the
  // CURRENT raw 1.0.15 evidence, not another inverse to 1.0.14 and 1.0.13.
  // Collect their retained metadata directly from that verified same snapshot;
  // the old proposer and every tamper-negative case still verify it again.
  return { ...writeReleaseMirror(officialModelUpdateReleaseMirrorFiles(snapshot)), snapshot };
}

function officialModelUpdateReleaseMirrorFiles(snapshot: any): Record<string, Uint8Array> {
  const sourceSnapshot = snapshot.sourceSnapshot, diagnostic = sourceSnapshot.predecessorSnapshot;
  const sources = snapshot.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
  return { ...releaseMirrorFiles(diagnostic.releaseSnapshot), ...sources, ...sourceSnapshot.newDeclarationBytes,
    [officialModelUpdateSourceReviewPath]: sourceSnapshot.manifestBytes,
    [officialModelUpdateSourceBeforePath]: sourceSnapshot.beforeBytes,
    [officialModelUpdateSourceBaseline.predecessorVerifierPath]: sourceSnapshot.predecessorVerifierBytes,
    [submissionReceiptUiBaseline.verifierPath]: diagnostic.previousVerifierBytes,
    [submissionReceiptUiReviewPath]: diagnostic.manifestBytes, [submissionReceiptUiBeforePath]: diagnostic.beforeBytes,
    ...snapshot.currentBytes, ...snapshot.nativeBytes,
    "scripts/qa/official-model-update-source-transition-20261223.mjs": snapshot.sourceVerifierBytes,
    "scripts/qa/release-official-model-update-security-guard-20261224.mjs": snapshot.guardBytes,
    [officialModelUpdateReleaseBeforePath]: snapshot.beforeBytes,
    [officialModelUpdateReleaseLockPatchPath]: snapshot.lockPatchBytes,
    [officialModelUpdateReleaseReviewPath]: snapshot.manifestBytes,
    [atomicSubmissionBeforePath]: snapshot.atomicBeforeBytes,
    [preAtomicReleaseVerifierPath]: snapshot.baseVerifierBytes };
}

/** Execute the original 1.0.16 proposer and every strict negative assertion
 * against its verified owned tree. The 1.0.17 proof supplies exact old bytes;
 * nothing rewrites a version in the live source or loosens the frozen gate. */
export function createReviewedModelSwitchReleaseMirror(repository: string) {
  const snapshot = readReviewedModelSwitchReleaseSnapshot(repository);
  if (JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version !== "1.0.17") {
    projectReviewedModelSwitchReleaseSourceSnapshot(snapshot);
  }
  const files: Record<string, Uint8Array> = {
    ...officialModelUpdateReleaseMirrorFiles(snapshot.predecessorSnapshot),
    ...snapshot.newEvidenceBytes,
    [modelSwitchReleaseBeforePath]: snapshot.beforeBytes,
    [modelSwitchReleaseReviewPath]: snapshot.manifestBytes,
    "scripts/qa/release-official-model-update-version-transition-20261224.mjs": snapshot.predecessorVerifierBytes,
  };
  return { ...writeReleaseMirror(files), snapshot };
}
