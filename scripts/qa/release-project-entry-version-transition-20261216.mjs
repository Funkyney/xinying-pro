import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releaseLibraryVersionTransitionPath, reviewedReleaseLibraryManifestSha256,
  verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackageManifest,
  verifyReleaseLibraryVersionTransition } from "./release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath, reviewedReleasePatchManifestSha256 } from "./release-patch-version-transition.mjs";
import { securityDependencyTransitionPath, reviewedSecurityTransitionManifestSha256 } from "./security-dependency-transition.mjs";
import { auditProjectEntryWorkspaceBusinessTransition, projectEntryWorkspaceTransitionPath,
  reviewedProjectEntryWorkspaceManifestSha256 } from "./project-entry-workspace-transition-20261216.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseProjectEntryVersionTransitionPath = "scripts/qa/release-project-entry-version-transition-20261216.json";
export const reviewedReleaseProjectEntryManifestSha256 = "b1fcd705c6861896c8aee3497f0183616f4b1e4f9e73a29b9febc6b1ac0bea0a";
export const reviewedProjectEntryFromVersion = "1.0.8";
export const authorizedProjectEntryReleaseVersion = "1.0.9";
const previousPackages = Object.freeze({ "package.json": "c27870fe1c8683bf50ce0d5ce5bb3553a12cce927eb997c6bf47773e9b68eb2c",
  "package-lock.json": "b6b0f1354b7b5e8bc51015a3bcd0e60ddd4ee2175e62d6d8e09052bdb7c058a1" });
const previousVerifier = { path: "scripts/qa/release-library-version-transition-20261216.mjs", sha256: "c55c58c2477ce3c112cb0a16bd8f24363b4bd8b0d5750072e395fc28a4e08efb" };
const patchVerifier = { path: "scripts/qa/release-patch-version-transition.mjs", sha256: "f561861534a82342c2e9d34be49377613b277b368db58943dc06674f7f136e44" };
const securityVerifier = { path: "scripts/qa/security-dependency-transition.mjs", sha256: "171f6ae2c9b6376d1733efa5a7887ed3259f0768846eb7b71e4cd71b53731e8b" };
const repairVerifier = { path: "scripts/qa/project-entry-workspace-transition-20261216.mjs", sha256: "e34333743629170829adb02d48ca1da5cb64d80764def36be98f1c0bff75042f" };
const reviewedSourceInventorySha256 = "2c508031e5df19c5c742a2b71473b4515fddc3909bebc6432bbf80dda4b629e5";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** A lossless token-only inverse, not approval. Every other byte is checked
 * separately against the frozen 1.0.8 packages and the unchanged old gates. */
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
    assert.equal(token.value, authorizedProjectEntryReleaseVersion, "Only the exact authorized 1.0.9 project-entry release version is accepted");
    assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized version token formatting changed: ${name}`);
  }
  return { text, tokens: [...found.values()] };
}

export function projectProjectEntryReleaseVersionPackages(packageBytes) {
  assert.deepEqual(Object.keys(packageBytes).sort(), Object.keys(previousPackages).sort(), "Exactly the two reviewed package files are required");
  return { version: authorizedProjectEntryReleaseVersion, fromVersion: reviewedProjectEntryFromVersion,
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => {
      const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
      for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(reviewedProjectEntryFromVersion) + projected.slice(token.end);
      return [name, Buffer.from(projected, "utf8")];
    })) };
}

function reviewedManifest(manifestBytes) {
  const bytes = manifestBytes ?? fs.readFileSync(path.join(repository, releaseProjectEntryVersionTransitionPath));
  assert.equal(sha(bytes), reviewedReleaseProjectEntryManifestSha256, "The separately reviewed 1.0.9 version manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-project-entry-release-version-transition");
  assert.equal(manifest.reviewedOn, "2026-12-16");
  assert.equal(manifest.fromVersion, reviewedProjectEntryFromVersion); assert.equal(manifest.releaseVersion, authorizedProjectEntryReleaseVersion);
  assert.deepEqual(manifest.authorizedTokens, Object.fromEntries(Object.keys(previousPackages).map(name => [name, targets(name)])));
  assert.deepEqual(manifest.previous, { manifestPath: releaseLibraryVersionTransitionPath, manifestSha256: reviewedReleaseLibraryManifestSha256,
    verifierPath: previousVerifier.path, verifierSha256: previousVerifier.sha256, packages: previousPackages });
  assert.deepEqual(manifest.patch, { manifestPath: releasePatchVersionTransitionPath, manifestSha256: reviewedReleasePatchManifestSha256,
    verifierPath: patchVerifier.path, verifierSha256: patchVerifier.sha256 });
  assert.deepEqual(manifest.security, { manifestPath: securityDependencyTransitionPath, manifestSha256: reviewedSecurityTransitionManifestSha256,
    verifierPath: securityVerifier.path, verifierSha256: securityVerifier.sha256 });
  assert.deepEqual(manifest.sourceRepair, { manifestPath: projectEntryWorkspaceTransitionPath, manifestSha256: reviewedProjectEntryWorkspaceManifestSha256,
    verifierPath: repairVerifier.path, verifierSha256: repairVerifier.sha256, sourceInventorySha256: reviewedSourceInventorySha256,
    sourceFileCount: 542, historicalRepairStageReleaseApproval: false });
  assert.equal(manifest.current.publicationAuthorized, true);
  assert.equal(manifest.current.localReplacementAuthorized, false);
  assert.equal(manifest.current.dependencyOrBuildPolicyChangesAuthorized, false);
  return manifest;
}

/** Exact 1.0.9 package approval delegates to the unchanged 1.0.8 -> 1.0.7 ->
 * security chain. New source proof and publication permission stay separate. */
export function verifyReleaseProjectEntryVersionTransition(packageBytes, manifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes) {
  const manifest = reviewedManifest(manifestBytes), projected = projectProjectEntryReleaseVersionPackages(packageBytes);
  for (const name of Object.keys(previousPackages)) {
    assert.equal(sha(packageBytes[name]), manifest.current.packages[name], `Current package bytes differ from the exact reviewed 1.0.9 version transition: ${name}`);
    assert.equal(sha(projected.packageBytes[name]), previousPackages[name], `Project-entry version exceeded the exact reviewed 1.0.8 predecessor bytes: ${name}`);
  }
  const previous = verifyReleaseLibraryVersionTransition(projected.packageBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes);
  return { ...previous, version: authorizedProjectEntryReleaseVersion, fromVersion: reviewedProjectEntryFromVersion,
    projectEntryVersionProofKind: "reviewed-1.0.9-root-version-token-inverse-projection", projectEntryVersionTransitionManifestSha256: reviewedReleaseProjectEntryManifestSha256,
    predecessorPackageHashes: previous.currentPackageHashes, currentPackageHashes: manifest.current.packages,
    exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true, dependencyBytesUnchangedFromReviewedSecurityStage: true,
    packageVersionApproved: true, sourceRepairProofRequired: true, publicationAuthorized: true, localReplacementAuthorized: false,
    installationAndPublicationAuthorized: false };
}

/** Historical tests can reverse current metadata only AFTER exact new-byte
 * approval. This never permits old packages as current release inputs. */
export function projectReviewedProjectEntryReleasePackages(packageBytes, manifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes) {
  const report = verifyReleaseProjectEntryVersionTransition(packageBytes, manifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes);
  return { ...projectProjectEntryReleaseVersionPackages(packageBytes), report };
}

/** Contract consumed by the unchanged build-risk guard. This wrapper changes
 * the accepted root version, not dependencies, build options or audit policy. */
export function verifyCurrentReviewedReleasePackageManifest(packageJsonBytes, manifestBytes, libraryManifestBytes, patchManifestBytes, securityManifestBytes) {
  const manifest = reviewedManifest(manifestBytes);
  assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from the exact reviewed 1.0.9 release package");
  const { text, tokens } = versionTokens(packageJsonBytes, "package.json"), token = tokens[0];
  const predecessor = Buffer.from(text.slice(0, token.start) + JSON.stringify(reviewedProjectEntryFromVersion) + text.slice(token.end));
  const previous = verifyPreviousPackageManifest(predecessor, libraryManifestBytes, patchManifestBytes, securityManifestBytes);
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  return { ...previous, packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

/** Complete formal release proof: ALL 542 current source files are checked
 * before the source gate's in-memory 540-file inverse and exact package chain.
 * No current source/evidence is rewritten or hidden from a historical gate. */
export function auditCurrentReleasePackageTransition(root = repository) {
  root = path.resolve(root);
  const read = name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file) === file, "1.0.9 release audit rejects links/nonordinary inputs");
    return fs.readFileSync(file);
  };
  const manifestBytes = read(releaseProjectEntryVersionTransitionPath), manifest = reviewedManifest(manifestBytes);
  for (const verifier of [previousVerifier, patchVerifier, securityVerifier, repairVerifier]) assert.equal(sha(read(verifier.path)), verifier.sha256, `Exact previous/source verifier bytes changed: ${verifier.path}`);
  const repair = auditProjectEntryWorkspaceBusinessTransition(root);
  assert.equal(repair.manifestSha256, manifest.sourceRepair.manifestSha256);
  assert.equal(repair.currentSourceInventorySha256, manifest.sourceRepair.sourceInventorySha256);
  assert.equal(repair.currentSourceFiles, manifest.sourceRepair.sourceFileCount);
  assert.equal(repair.installationOrPublicationApproved, false, "Repair-only source evidence must not be rewritten as publication approval");
  const packageBytes = Object.fromEntries(Object.keys(previousPackages).map(name => [name, read(name)]));
  const packages = verifyReleaseProjectEntryVersionTransition(packageBytes, manifestBytes, read(releaseLibraryVersionTransitionPath), read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath));
  return { ...packages, readOnly: true, formalReleaseApproved: true, historicalOnly: false,
    projectEntrySourceRepairVerified: true, projectEntrySourceInventorySha256: repair.currentSourceInventorySha256,
    currentSourceFiles: repair.currentSourceFiles, historicalRepairStagePreserved: true, historicalRepairStageReleaseApproval: false,
    publicationAuthorized: true, localReplacementAuthorized: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
