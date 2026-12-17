import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releaseProjectEntryVersionTransitionPath, reviewedReleaseProjectEntryManifestSha256,
  verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackageManifest,
  verifyReleaseProjectEntryVersionTransition } from "./release-project-entry-version-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath } from "./release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "./release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "./security-dependency-transition.mjs";
import { auditMaterialDetailBusinessTransition, materialDetailTransitionPath,
  reviewedMaterialDetailManifestSha256 } from "./material-detail-transition-20261217.mjs";
import { materialDetailSecurityTransitionPath, materialDetailSecurityBeforePath, reviewedMaterialDetailSecurityManifestSha256,
  verifyMaterialDetailSecurityTransition, verifyMaterialDetailSecurityPackageManifest } from "./material-detail-security-transition-20261217.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseMaterialDetailVersionTransitionPath = "scripts/qa/release-material-detail-version-transition-20261217.json";
export const reviewedReleaseMaterialDetailManifestSha256 = "08f51fb4afec80f53b28423313ebc681def5e2ac95bf50f8d62ff1d49f067e77";
export const reviewedMaterialDetailFromVersion = "1.0.9";
export const authorizedMaterialDetailReleaseVersion = "1.0.10";
const previousPackages = Object.freeze({ "package.json": "31a3f5fc5de4f13438f119407c47e8461a9d7d9e4b3bf80f0024a7fea8619f75",
  "package-lock.json": "3abaf128b9fefda976d6ca53450a24d4cfab678914401aa0b1607821813947db" });
const previousVerifier = Object.freeze({ path: "scripts/qa/release-project-entry-version-transition-20261216.mjs", sha256: "c1c5d38681a8cb8c4c56525b2a2687db35289f78c3b2b82ef332867d81021fe8" });
const repairVerifier = Object.freeze({ path: "scripts/qa/material-detail-transition-20261217.mjs", sha256: "6d6980be9d2d2c0538a8811f1bdb6ba86c8a51cc54ecbb109af7da8f116549a1" });
const securityVerifier = Object.freeze({ path: "scripts/qa/material-detail-security-transition-20261217.mjs", sha256: "640471e30185d5e05e6773e8d269ed95e5f549641773f010f9d5a6b785ed19c4" });
const oldGuard = "scripts/qa/release-security-guard.mjs";
const newGuard = "scripts/qa/release-material-detail-security-guard-20261217.mjs";
const previousGuardHash = "0fc8d71160bc208ae18fc5b3985a88e36aca00ae19e9e5c876e9a8550a11e692";
const sourceInventoryHash = "1866b196b95b76698cb5464f0795e16dfe57047d30c5752683e04d01d7875a6f";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** Locate only the three root metadata tokens without reserializing JSON.
 * This inverse is lossless and is not permission to accept arbitrary bytes. */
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
      index++; whitespace(); const keys = new Set();
      while (text[index] !== "}") {
        const property = string().value; assert(!keys.has(property), `Duplicate JSON key in ${name}: ${property}`); keys.add(property);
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
    assert.equal(token.value, authorizedMaterialDetailReleaseVersion, "Only the exact authorized 1.0.10 material-detail release version is accepted");
    assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized version token formatting changed: ${name}`);
  }
  return { text, tokens: [...found.values()] };
}

export function projectMaterialDetailReleaseVersionPackages(packageBytes) {
  assert.deepEqual(Object.keys(packageBytes).sort(), Object.keys(previousPackages).sort(), "Exactly the two reviewed package files are required");
  return { version: authorizedMaterialDetailReleaseVersion, fromVersion: reviewedMaterialDetailFromVersion,
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => {
      const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
      for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(reviewedMaterialDetailFromVersion) + projected.slice(token.end);
      return [name, Buffer.from(projected, "utf8")];
    })) };
}

function reviewedManifest(manifestBytes) {
  const bytes = manifestBytes ?? fs.readFileSync(path.join(repository, releaseMaterialDetailVersionTransitionPath));
  assert(bytes instanceof Uint8Array);
  assert.equal(sha(bytes), reviewedReleaseMaterialDetailManifestSha256, "The separately reviewed 1.0.10 material-detail version manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-material-detail-release-version-transition");
  assert.equal(manifest.reviewedOn, "2026-12-17");
  assert.equal(manifest.fromVersion, reviewedMaterialDetailFromVersion); assert.equal(manifest.releaseVersion, authorizedMaterialDetailReleaseVersion);
  assert.deepEqual(manifest.authorizedTokens, Object.fromEntries(Object.keys(previousPackages).map(name => [name, targets(name)])));
  assert.deepEqual(manifest.previous, { manifestPath: releaseProjectEntryVersionTransitionPath, manifestSha256: reviewedReleaseProjectEntryManifestSha256,
    verifierPath: previousVerifier.path, verifierSha256: previousVerifier.sha256, packages: previousPackages });
  assert.deepEqual(manifest.sourceRepair, { manifestPath: materialDetailTransitionPath, manifestSha256: reviewedMaterialDetailManifestSha256,
    verifierPath: repairVerifier.path, verifierSha256: repairVerifier.sha256, sourceInventorySha256: sourceInventoryHash,
    sourceFileCount: 542, historicalRepairStageReleaseApproval: false });
  assert.deepEqual(manifest.securityRepair, { manifestPath: materialDetailSecurityTransitionPath,
    manifestSha256: reviewedMaterialDetailSecurityManifestSha256, verifierPath: securityVerifier.path, verifierSha256: securityVerifier.sha256,
    scopedSemverOnly: true, historicalRiskPolicyUnchanged: true, fullActualLiveAuditRequired: true, historicalStagePublicationApproval: false });
  assert.deepEqual(manifest.releaseRouting.previousGuard, { path: oldGuard, sha256: previousGuardHash });
  assert.equal(manifest.releaseRouting.adapterGuard.path, newGuard);
  assert.deepEqual(Object.keys(manifest.releaseRouting.hooks), ["scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"]);
  assert.equal(manifest.releaseRouting.securityPolicyChangesAuthorized, false);
  assert.equal(manifest.releaseRouting.historicalGuardRewritten, false);
  assert.equal(manifest.current.publicationAuthorized, true); assert.equal(manifest.current.localReplacementAuthorized, false);
  assert.equal(manifest.current.dependencyOrBuildPolicyChangesAuthorized, false);
  return manifest;
}

/** Exact new metadata approval delegates to the unchanged complete 1.0.9
 * package chain. Source authorization is checked separately, never inherited. */
export function verifyReleaseMaterialDetailVersionTransition(packageBytes, manifestBytes, previousManifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes, semverManifestBytes, semverBeforeBytes) {
  const manifest = reviewedManifest(manifestBytes), projected = projectMaterialDetailReleaseVersionPackages(packageBytes);
  for (const name of Object.keys(previousPackages)) {
    assert.equal(sha(packageBytes[name]), manifest.current.packages[name], `Current package bytes differ from the exact reviewed 1.0.10 version transition: ${name}`);
  }
  const security = verifyMaterialDetailSecurityTransition(projected.packageBytes, semverManifestBytes, semverBeforeBytes);
  for (const name of Object.keys(previousPackages)) assert.equal(sha(security.packageBytes[name]), previousPackages[name], `Material-detail security inverse exceeded the exact reviewed 1.0.9 predecessor bytes: ${name}`);
  const previous = verifyReleaseProjectEntryVersionTransition(security.packageBytes, previousManifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes);
  return { ...previous, version: authorizedMaterialDetailReleaseVersion, fromVersion: reviewedMaterialDetailFromVersion,
    materialDetailVersionProofKind: "reviewed-1.0.10-root-version-token-inverse-projection",
    materialDetailVersionTransitionManifestSha256: reviewedReleaseMaterialDetailManifestSha256,
    predecessorPackageHashes: previous.currentPackageHashes, currentPackageHashes: manifest.current.packages,
    exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: false, versionStageOnlyThreeRootTokensChanged: true,
    dependencyBytesUnchangedFromReviewedSecurityStage: false, ...security.report, packageVersionApproved: true, sourceRepairProofRequired: true,
    publicationAuthorized: true, localReplacementAuthorized: false, installationAndPublicationAuthorized: false };
}

/** For historical tests only: approval precedes the exact in-memory inverse. */
export function projectReviewedMaterialDetailReleasePackages(packageBytes, manifestBytes, previousManifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes, semverManifestBytes, semverBeforeBytes) {
  const report = verifyReleaseMaterialDetailVersionTransition(packageBytes, manifestBytes, previousManifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes, semverManifestBytes, semverBeforeBytes);
  const projected = projectMaterialDetailReleaseVersionPackages(packageBytes);
  const security = verifyMaterialDetailSecurityTransition(projected.packageBytes, semverManifestBytes, semverBeforeBytes);
  return { ...projected, packageBytes: security.packageBytes, report };
}

/** The risk guard receives new exact metadata with identical dependencies,
 * build policy and complete old-chain validation. */
export function verifyCurrentReviewedReleasePackageManifest(packageJsonBytes, manifestBytes, previousManifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes, semverManifestBytes, semverBeforeBytes) {
  const manifest = reviewedManifest(manifestBytes);
  assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from the exact reviewed 1.0.10 release package");
  const { text, tokens } = versionTokens(packageJsonBytes, "package.json"), token = tokens[0];
  const predecessor = Buffer.from(text.slice(0, token.start) + JSON.stringify(reviewedMaterialDetailFromVersion) + text.slice(token.end));
  const security = verifyMaterialDetailSecurityPackageManifest(predecessor, semverManifestBytes, semverBeforeBytes);
  const previous = verifyPreviousPackageManifest(security.packageJsonBytes, previousManifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes);
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  return { ...previous, packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

/** A new adapter cannot silently change a policy or bypass a historical gate.
 * Its inverse must reproduce every byte of the old immutable guard/hooks. */
export function verifyMaterialDetailReleaseRouting(files, manifestBytes) {
  const manifest = reviewedManifest(manifestBytes), routing = manifest.releaseRouting;
  const wanted = [oldGuard, newGuard, ...Object.keys(routing.hooks)].sort();
  assert.deepEqual(Object.keys(files).sort(), wanted, "Exact material-detail release routing inventory required");
  const oldBytes = files[oldGuard], adapter = files[newGuard];
  assert.equal(sha(oldBytes), routing.previousGuard.sha256, "Historical release-security guard changed");
  assert.equal(sha(adapter), routing.adapterGuard.sha256, "New release-security adapter differs from the reviewed bytes");
  const oldImport = 'from "./release-project-entry-version-transition-20261216.mjs";', newImport = 'from "./release-material-detail-version-transition-20261217.mjs";';
  const text = Buffer.from(adapter).toString("utf8");
  assert.equal(text.split(newImport).length, 2, "Exact one-import adapter required"); assert(!text.includes(oldImport));
  assert(Buffer.from(text.replace(newImport, oldImport)).equals(Buffer.from(oldBytes)), "Security adapter changed more than its single release-proof import");
  for (const [name, item] of Object.entries(routing.hooks)) {
    assert.equal(sha(files[name]), item.afterSha256, `Release hook differs from exact adapter routing: ${name}`);
    const hook = Buffer.from(files[name]).toString("utf8"), current = '../qa/release-material-detail-security-guard-20261217.mjs', previous = '../qa/release-security-guard.mjs';
    assert.equal(hook.split(current).length, 2); assert(!hook.includes(previous));
    assert.equal(sha(Buffer.from(hook.replace(current, previous))), item.beforeSha256, `Release hook changed beyond the exact guard target: ${name}`);
  }
  return { releaseRoutingVerified: true, historicalGuardPreserved: true, guardOnlyProofImportChanged: true,
    hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false };
}

/** Portable formal release proof. ALL 542 production files and immutable
 * historical evidence are verified before approving these exact metadata and
 * routing bytes. No Git, artifacts, network, profile reads or writes required. */
export function auditCurrentReleasePackageTransition(root = repository) {
  root = path.resolve(root);
  const read = name => {
    assert(typeof name === "string" && !path.isAbsolute(name) && !name.split("/").some(part => !part || part === "." || part === ".."));
    const file = path.join(root, name), stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file) === file, "1.0.10 release audit rejects links/nonordinary inputs");
    return fs.readFileSync(file);
  };
  const manifestBytes = read(releaseMaterialDetailVersionTransitionPath), manifest = reviewedManifest(manifestBytes);
  for (const verifier of [previousVerifier, repairVerifier, securityVerifier]) assert.equal(sha(read(verifier.path)), verifier.sha256, `Exact previous/source verifier bytes changed: ${verifier.path}`);
  const repair = auditMaterialDetailBusinessTransition(root);
  assert.equal(repair.manifestSha256, manifest.sourceRepair.manifestSha256);
  assert.equal(repair.currentSourceInventorySha256, sourceInventoryHash); assert.equal(repair.currentSourceFiles, 542);
  assert.equal(repair.installationOrPublicationApproved, false); assert.equal(repair.publicationAuthorized, false);
  assert.equal(repair.localReplacementAuthorized, false, "Historical repair-only rights must not be rewritten or inherited");
  const packageBytes = Object.fromEntries(Object.keys(previousPackages).map(name => [name, read(name)]));
  const packages = verifyReleaseMaterialDetailVersionTransition(packageBytes, manifestBytes, read(releaseProjectEntryVersionTransitionPath),
    read(releaseLibraryVersionTransitionPath), read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath),
    read(materialDetailSecurityTransitionPath), read(materialDetailSecurityBeforePath));
  const routing = verifyMaterialDetailReleaseRouting(Object.fromEntries([oldGuard, newGuard, ...Object.keys(manifest.releaseRouting.hooks)].map(name => [name, read(name)])), manifestBytes);
  return { ...packages, ...routing, readOnly: true, formalReleaseApproved: true, historicalOnly: false,
    materialDetailSourceRepairVerified: true, materialDetailSourceInventorySha256: sourceInventoryHash,
    projectEntrySourceRepairVerified: repair.historicalProjectEntryVerified, currentSourceFiles: 542,
    historicalRepairStagePreserved: true, historicalRepairStageReleaseApproval: false,
    sourceRepairPublicationPermissionInherited: false, publicationAuthorized: true, localReplacementAuthorized: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
