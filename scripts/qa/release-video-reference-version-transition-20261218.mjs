import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releaseMaterialDetailVersionTransitionPath, reviewedReleaseMaterialDetailManifestSha256,
  verifyReleaseMaterialDetailVersionTransition, verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackageManifest
} from "./release-material-detail-version-transition-20261217.mjs";
import { releaseProjectEntryVersionTransitionPath } from "./release-project-entry-version-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath } from "./release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "./release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "./security-dependency-transition.mjs";
import { materialDetailSecurityTransitionPath, materialDetailSecurityBeforePath } from "./material-detail-security-transition-20261217.mjs";
import { videoReferencePermissionTransitionPath, videoReferencePermissionBeforePath,
  reviewedVideoReferencePermissionManifestSha256, reviewedVideoReferencePermissionBeforeSha256,
  readVideoReferencePermissionBusinessSnapshot, verifyVideoReferencePermissionBusinessSnapshot
} from "./video-reference-permission-transition-20261218.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseVideoReferenceVersionTransitionPath = "scripts/qa/release-video-reference-version-transition-20261218.json";
export const reviewedReleaseVideoReferenceManifestSha256 = "c818fe45b03f59bf69b92f6b25b39fc37d01e61f4333569f2b4ddbc164c5279c";
export const reviewedVideoReferenceFromVersion = "1.0.10";
export const authorizedVideoReferenceReleaseVersion = "1.0.11";
const previousPackages = Object.freeze({ "package.json": "68944c020bced36031c03a68d18448fb702011194ff652d5066d1b34e90e79fe",
  "package-lock.json": "7935749dc4c64d7e1ff687b0a300b6b7bdb1569b5c45767782fa2745fb4168d2" });
const previousVerifier = Object.freeze({ path: "scripts/qa/release-material-detail-version-transition-20261217.mjs",
  sha256: "bbf24548aee80580e597b9eaf0ea0daa5a3be93b76c96b2c86cb479929ceb96f" });
const repairVerifier = Object.freeze({ path: "scripts/qa/video-reference-permission-transition-20261218.mjs",
  sha256: "475ef28e20ba683e3b96db74ad8ef165fa8e8300616424acb0637d1ad5f9df53" });
const previousGuard = "scripts/qa/release-material-detail-security-guard-20261217.mjs";
const adapterGuard = "scripts/qa/release-video-reference-security-guard-20261218.mjs";
const previousGuardHash = "a4a057a7fff3df058ad18228af8fadafc04e964d305e42cd0374695020682fa1";
const sourceInventoryHash = "a3a5bc00337bc3bb4fa94ac08e27800edb10d0051b54f8edf5c512c1e62e03cd";
const hookNames = ["scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"];
const historicalManifestPaths = [releaseMaterialDetailVersionTransitionPath, releaseProjectEntryVersionTransitionPath,
  releaseLibraryVersionTransitionPath, releasePatchVersionTransitionPath, securityDependencyTransitionPath,
  materialDetailSecurityTransitionPath, materialDetailSecurityBeforePath];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = value => Object.keys(value).sort();
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** Locate only the three root version tokens. JSON is not reserialized, all
 * unrelated bytes (including whitespace and duplicate keys) remain guarded. */
function versionTokens(bytes, name) {
  assert(bytes instanceof Uint8Array, `Package bytes required: ${name}`);
  const original = Buffer.from(bytes), text = original.toString("utf8");
  assert(original.equals(Buffer.from(text, "utf8")), `Invalid UTF-8 package bytes: ${name}`);
  JSON.parse(text);
  const wanted = new Set(targets(name).map(parts => JSON.stringify(parts))), found = new Map();
  let index = 0;
  const whitespace = () => { while (index < text.length && /\s/.test(text[index])) index++; };
  const string = () => {
    const start = index++; assert.equal(text[start], '"');
    while (index < text.length) {
      if (text[index] === "\\") { index += 2; continue; }
      if (text[index++] === '"') return { start, end: index, value: JSON.parse(text.slice(start, index)) };
    }
    assert.fail(`Unterminated JSON string: ${name}`);
  };
  const value = parts => {
    whitespace(); const start = index, key = JSON.stringify(parts);
    if (text[index] === "{") {
      index++; whitespace(); const seen = new Set();
      while (text[index] !== "}") {
        const property = string().value; assert(!seen.has(property), `Duplicate JSON key in ${name}: ${property}`); seen.add(property);
        whitespace(); assert.equal(text[index++], ":"); value([...parts, property]); whitespace();
        if (text[index] !== ",") break; index++; whitespace();
      }
      assert.equal(text[index++], "}");
    } else if (text[index] === "[") {
      index++; whitespace(); let item = 0;
      while (text[index] !== "]") { value([...parts, item++]); whitespace(); if (text[index] !== ",") break; index++; whitespace(); }
      assert.equal(text[index++], "]");
    } else if (text[index] === '"') string();
    else while (index < text.length && !/[\s,}\]]/.test(text[index])) index++;
    if (wanted.has(key)) found.set(key, { start, end: index, value: JSON.parse(text.slice(start, index)) });
  };
  value([]); whitespace(); assert.equal(index, text.length);
  assert.equal(found.size, wanted.size, `Exact root version tokens required: ${name}`);
  for (const token of found.values()) {
    assert.equal(token.value, authorizedVideoReferenceReleaseVersion, "Only the exact authorized 1.0.11 video-reference release version is accepted");
    assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized version token formatting changed: ${name}`);
  }
  return { text, tokens: [...found.values()] };
}

export function projectVideoReferenceReleaseVersionPackages(packageBytes) {
  assert.deepEqual(keys(packageBytes), keys(previousPackages), "Exactly the two reviewed package files are required");
  return { version: authorizedVideoReferenceReleaseVersion, fromVersion: reviewedVideoReferenceFromVersion,
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => {
      const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
      for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(reviewedVideoReferenceFromVersion) + projected.slice(token.end);
      return [name, Buffer.from(projected, "utf8")];
    })) };
}

function reviewedManifest(manifestBytes) {
  const bytes = manifestBytes ?? fs.readFileSync(path.join(repository, releaseVideoReferenceVersionTransitionPath));
  assert(bytes instanceof Uint8Array);
  assert.equal(sha(bytes), reviewedReleaseVideoReferenceManifestSha256, "The separately reviewed 1.0.11 video-reference release manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-video-reference-release-version-transition");
  assert.equal(manifest.reviewedOn, "2026-12-18");
  assert.equal(manifest.fromVersion, reviewedVideoReferenceFromVersion); assert.equal(manifest.releaseVersion, authorizedVideoReferenceReleaseVersion);
  assert.deepEqual(manifest.authorizedTokens, Object.fromEntries(Object.keys(previousPackages).map(name => [name, targets(name)])));
  assert.deepEqual(manifest.previous, { manifestPath: releaseMaterialDetailVersionTransitionPath,
    manifestSha256: reviewedReleaseMaterialDetailManifestSha256, verifierPath: previousVerifier.path,
    verifierSha256: previousVerifier.sha256, packages: previousPackages, publicationPermissionInherited: false });
  assert.deepEqual(manifest.sourceRepair, { manifestPath: videoReferencePermissionTransitionPath,
    manifestSha256: reviewedVideoReferencePermissionManifestSha256, verifierPath: repairVerifier.path,
    verifierSha256: repairVerifier.sha256, beforeFixturePath: videoReferencePermissionBeforePath,
    beforeFixtureSha256: reviewedVideoReferencePermissionBeforeSha256, sourceInventorySha256: sourceInventoryHash,
    sourceFileCount: 542, historicalRepairStagePublicationAuthorized: false });
  assert.deepEqual(manifest.security, { existingSemverPatchPreserved: true, dependencyBytesUnchanged: true,
    toolchainUnchanged: true, historicalRiskPolicyUnchanged: true, fullActualLiveAuditRequired: true,
    advisoryWaived: false, newSecurityPolicyAuthorized: false });
  assert.deepEqual(manifest.releaseRouting.previousGuard, { path: previousGuard, sha256: previousGuardHash });
  assert.equal(manifest.releaseRouting.adapterGuard.path, adapterGuard);
  assert.deepEqual(Object.keys(manifest.releaseRouting.hooks), hookNames);
  assert.equal(manifest.releaseRouting.securityPolicyChangesAuthorized, false);
  assert.equal(manifest.releaseRouting.historicalEvidenceRewritten, false);
  assert.deepEqual(keys(manifest.current.packages), keys(previousPackages));
  assert.equal(manifest.current.publicationAuthorized, true); assert.equal(manifest.current.localReplacementAuthorized, false);
  assert.equal(manifest.current.dependencyOrBuildPolicyChangesAuthorized, false);
  return manifest;
}

function historicalBytes(evidenceBytes) {
  return historicalManifestPaths.map(name => evidenceBytes?.[name] ?? fs.readFileSync(path.join(repository, name)));
}

/** Exact 1.0.11 metadata approval chains to unchanged 1.0.10 dependency,
 * semver, build and runtime proofs. It does not approve source or inherit rights. */
export function verifyReleaseVideoReferenceVersionTransition(packageBytes, manifestBytes, evidenceBytes) {
  const manifest = reviewedManifest(manifestBytes), projected = projectVideoReferenceReleaseVersionPackages(packageBytes);
  for (const name of Object.keys(previousPackages)) {
    assert.equal(sha(packageBytes[name]), manifest.current.packages[name], `Current package bytes differ from the exact reviewed 1.0.11 version transition: ${name}`);
    assert.equal(sha(projected.packageBytes[name]), previousPackages[name], `1.0.11 inverse changed more than three root version tokens: ${name}`);
  }
  const previous = verifyReleaseMaterialDetailVersionTransition(projected.packageBytes, ...historicalBytes(evidenceBytes));
  assert.equal(previous.version, reviewedVideoReferenceFromVersion);
  assert.equal(previous.semverSecurityPatchVerified, true); assert.equal(previous.historicalAuditPolicyUnchanged, true);
  assert.equal(previous.fullActualLiveAuditRequired, true); assert.equal(previous.advisoryWaived, false);
  return { ...previous, version: authorizedVideoReferenceReleaseVersion, fromVersion: reviewedVideoReferenceFromVersion,
    videoReferenceVersionProofKind: "reviewed-1.0.11-root-version-token-inverse-projection",
    videoReferenceVersionTransitionManifestSha256: reviewedReleaseVideoReferenceManifestSha256,
    predecessorPackageHashes: previous.currentPackageHashes, currentPackageHashes: manifest.current.packages,
    exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true,
    dependencyBytesUnchangedFromReviewedSecurityStage: true, toolchainUnchanged: true,
    packageVersionApproved: true, sourceRepairProofRequired: true, publicationPermissionInherited: false,
    publicationAuthorized: true, localReplacementAuthorized: false, installationAndPublicationAuthorized: false };
}

/** Metadata-only projection. Callers requiring source approval must use the
 * full snapshot API below before relying on a historical source stage. */
export function projectReviewedVideoReferenceReleasePackages(packageBytes, manifestBytes, evidenceBytes) {
  const report = verifyReleaseVideoReferenceVersionTransition(packageBytes, manifestBytes, evidenceBytes);
  return { ...projectVideoReferenceReleaseVersionPackages(packageBytes), report };
}

export function verifyCurrentReviewedReleasePackageManifest(packageJsonBytes, manifestBytes, evidenceBytes) {
  const manifest = reviewedManifest(manifestBytes);
  assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from the exact reviewed 1.0.11 release package");
  const { text, tokens } = versionTokens(packageJsonBytes, "package.json"), token = tokens[0];
  const predecessor = Buffer.from(text.slice(0, token.start) + JSON.stringify(reviewedVideoReferenceFromVersion) + text.slice(token.end));
  assert.equal(sha(predecessor), previousPackages["package.json"]);
  const previous = verifyPreviousPackageManifest(predecessor, ...historicalBytes(evidenceBytes));
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  return { ...previous, packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

function routingProjection(files, manifestBytes) {
  const manifest = reviewedManifest(manifestBytes), routing = manifest.releaseRouting;
  assert.deepEqual(keys(files), [previousGuard, adapterGuard, ...hookNames].sort(), "Exact video-reference release routing inventory required");
  assert.equal(sha(files[previousGuard]), previousGuardHash, "Historical 1.0.10 release security guard changed");
  assert.equal(sha(files[adapterGuard]), routing.adapterGuard.sha256, "New video-reference security adapter differs from the reviewed bytes");
  const oldImport = 'from "./release-material-detail-version-transition-20261217.mjs";', newImport = 'from "./release-video-reference-version-transition-20261218.mjs";';
  const adapter = Buffer.from(files[adapterGuard]).toString("utf8");
  assert.equal(adapter.split(newImport).length, 2, "Exactly one new release-proof import required"); assert(!adapter.includes(oldImport));
  assert(Buffer.from(adapter.replace(newImport, oldImport)).equals(Buffer.from(files[previousGuard])), "Security adapter changed beyond one proof import");
  const projectedHooks = {};
  for (const name of hookNames) {
    const item = routing.hooks[name], bytes = files[name];
    assert.equal(sha(bytes), item.afterSha256, `Release hook differs from the exact video-reference routing: ${name}`);
    const hook = Buffer.from(bytes).toString("utf8"), current = "../qa/release-video-reference-security-guard-20261218.mjs", previous = "../qa/release-material-detail-security-guard-20261217.mjs";
    assert.equal(hook.split(current).length, 2); assert(!hook.includes(previous));
    const old = Buffer.from(hook.replace(current, previous));
    assert.equal(sha(old), item.beforeSha256, `Release hook changed beyond the exact guard target: ${name}`);
    projectedHooks[name] = old;
  }
  return { projectedHooks, report: { releaseRoutingVerified: true, historicalGuardPreserved: true,
    guardOnlyProofImportChanged: true, hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false } };
}

export function verifyVideoReferenceReleaseRouting(files, manifestBytes) {
  return routingProjection(files, manifestBytes).report;
}

function projectedRepairSnapshot(snapshot, projectedHooks) {
  return { ...snapshot, evidenceBytes: { ...snapshot.evidenceBytes, ...projectedHooks } };
}

/** Complete current release approval: validate actual routing before restoring
 * the two historical hook bytes in memory; never alter source-only evidence. */
export function verifyVideoReferenceReleaseSnapshot(snapshot) {
  assert.deepEqual(keys(snapshot), ["manifestBytes", "packageBytes", "repairSnapshot", "repairVerifierBytes", "routingBytes"].sort(), "Exact video-reference release snapshot inventory required");
  const manifest = reviewedManifest(snapshot.manifestBytes);
  assert.equal(sha(snapshot.repairVerifierBytes), repairVerifier.sha256, "Fixed video-reference repair verifier changed");
  const routing = routingProjection(snapshot.routingBytes, snapshot.manifestBytes);
  for (const name of hookNames) assert(Buffer.from(snapshot.repairSnapshot.evidenceBytes[name]).equals(Buffer.from(snapshot.routingBytes[name])),
    `Actual release hook and repair snapshot disagree before historical projection: ${name}`);
  const repairSnapshot = projectedRepairSnapshot(snapshot.repairSnapshot, routing.projectedHooks);
  assert.equal(sha(repairSnapshot.evidenceBytes[previousVerifier.path]), previousVerifier.sha256, "Historical 1.0.10 release verifier changed");
  const repair = verifyVideoReferencePermissionBusinessSnapshot(repairSnapshot);
  assert.equal(repair.currentSourceFiles, 542); assert.equal(repair.currentSourceInventorySha256, sourceInventoryHash);
  assert.equal(repair.manifestSha256, manifest.sourceRepair.manifestSha256);
  assert.equal(repair.repairOnly, true); assert.equal(repair.installationOrPublicationApproved, false);
  assert.equal(repair.publicationAuthorized, false); assert.equal(repair.localReplacementAuthorized, false);
  const packages = verifyReleaseVideoReferenceVersionTransition(snapshot.packageBytes, snapshot.manifestBytes, repairSnapshot.evidenceBytes);
  return { ...packages, ...routing.report, readOnly: true, formalReleaseApproved: true, historicalOnly: false,
    videoReferenceSourceRepairVerified: true, videoReferenceSourceInventorySha256: sourceInventoryHash,
    completeSourceInventoryVerified: true, currentSourceFiles: 542, changedSourceFiles: repair.changedSourceFiles,
    historicalRepairStagePreserved: true, historicalRepairStagePublicationAuthorized: false,
    sourceRepairPublicationPermissionInherited: false, historicalHookProjectionOnlyAfterCurrentRoutingVerified: true,
    userProfileRead: false, generationOrUploadPerformed: false,
    publicationAuthorized: true, localReplacementAuthorized: false };
}

/** Historical consumers receive exact old-stage packages/evidence only after
 * the current source, immutable chain and independently authorized routing pass. */
export function projectReviewedVideoReferenceReleaseSnapshot(snapshot) {
  const report = verifyVideoReferenceReleaseSnapshot(snapshot);
  const routing = routingProjection(snapshot.routingBytes, snapshot.manifestBytes);
  return { report, packageBytes: projectVideoReferenceReleaseVersionPackages(snapshot.packageBytes).packageBytes,
    repairSnapshot: projectedRepairSnapshot(snapshot.repairSnapshot, routing.projectedHooks) };
}

function readOrdinary(root, name) {
  assert(typeof name === "string" && !path.isAbsolute(name) && !name.split("/").some(part => !part || part === "." || part === ".."));
  const parts = name.split("/");
  for (let index = 0; index <= parts.length; index++) {
    const target = path.join(root, ...parts.slice(0, index)), stat = fs.lstatSync(target);
    assert(!stat.isSymbolicLink() && (index < parts.length ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(target) === target,
      "1.0.11 release audit rejects links/nonordinary inputs");
  }
  return fs.readFileSync(path.join(root, ...parts));
}

/** Portable, bounded, read-only inputs. No Git, artifacts, business network,
 * runtime, user profiles, writes or previous installation is consulted. */
export function readVideoReferenceReleaseSnapshot(root = repository) {
  root = path.resolve(root); const read = name => readOrdinary(root, name);
  return { manifestBytes: read(releaseVideoReferenceVersionTransitionPath),
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => [name, read(name)])),
    repairSnapshot: readVideoReferencePermissionBusinessSnapshot(root), repairVerifierBytes: read(repairVerifier.path),
    routingBytes: Object.fromEntries([previousGuard, adapterGuard, ...hookNames].map(name => [name, read(name)])) };
}

export function auditCurrentReleasePackageTransition(root = repository) {
  return verifyVideoReferenceReleaseSnapshot(readVideoReferenceReleaseSnapshot(root));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
