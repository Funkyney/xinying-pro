import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releasePatchVersionTransitionPath, reviewedReleasePatchManifestSha256,
  verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackageManifest,
  verifyReleasePatchVersionTransition } from "./release-patch-version-transition.mjs";
import { securityDependencyTransitionPath, reviewedSecurityTransitionManifestSha256 } from "./security-dependency-transition.mjs";
import { auditMaterialLibraryBusinessTransition, materialLibraryTransitionPath, reviewedMaterialLibraryManifestSha256 } from "./material-library-transition-20261216.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseLibraryVersionTransitionPath = "scripts/qa/release-library-version-transition-20261216.json";
export const reviewedReleaseLibraryManifestSha256 = "52e4d193c3d6854ebbbdbb5b8e676801a0b0a8846943c92fecd5651848de603c";
export const reviewedLibraryFromVersion = "1.0.7";
export const authorizedLibraryReleaseVersion = "1.0.8";
const previousPackages = Object.freeze({ "package.json": "00056de729fdcd2c16e42674a15718e0873b392ef3b92c8118b95b120ccab3e8",
  "package-lock.json": "1be6b36e9e07519dbf15e23bff621ad97aa8574f08f9f122404c86788603ce3b" });
const previousVerifier = { path: "scripts/qa/release-patch-version-transition.mjs", sha256: "f561861534a82342c2e9d34be49377613b277b368db58943dc06674f7f136e44" };
const securityVerifier = { path: "scripts/qa/security-dependency-transition.mjs", sha256: "171f6ae2c9b6376d1733efa5a7887ed3259f0768846eb7b71e4cd71b53731e8b" };
const repairVerifier = { path: "scripts/qa/material-library-transition-20261216.mjs", sha256: "58a65d8608c332c532227eb76b7d704f39e30ffd69c6a442f3b1eb6167c23aad" };
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** Token-only planning projection. Exact package hashes and the complete old
 * security chain are still independently required before accepting a release. */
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
    assert.equal(token.value, authorizedLibraryReleaseVersion, "Only the exact authorized 1.0.8 library release version is accepted");
    assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized version token formatting changed: ${name}`);
  }
  return { text, tokens: [...found.values()] };
}

export function projectLibraryReleaseVersionPackages(packageBytes) {
  assert.deepEqual(Object.keys(packageBytes).sort(), Object.keys(previousPackages).sort(), "Exactly the two reviewed package files are required");
  return { version: authorizedLibraryReleaseVersion, fromVersion: reviewedLibraryFromVersion,
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => {
      const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
      for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(reviewedLibraryFromVersion) + projected.slice(token.end);
      return [name, Buffer.from(projected, "utf8")];
    })) };
}

function reviewedManifest(manifestBytes) {
  const bytes = manifestBytes ?? fs.readFileSync(path.join(repository, releaseLibraryVersionTransitionPath));
  assert.equal(sha(bytes), reviewedReleaseLibraryManifestSha256, "The separately reviewed 1.0.8 version manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-material-library-release-version-transition");
  assert.equal(manifest.reviewedOn, "2026-12-16");
  assert.equal(manifest.fromVersion, reviewedLibraryFromVersion); assert.equal(manifest.releaseVersion, authorizedLibraryReleaseVersion);
  assert.deepEqual(manifest.authorizedTokens, Object.fromEntries(Object.keys(previousPackages).map(name => [name, targets(name)])));
  assert.deepEqual(manifest.previous, { manifestPath: releasePatchVersionTransitionPath, manifestSha256: reviewedReleasePatchManifestSha256,
    verifierPath: previousVerifier.path, verifierSha256: previousVerifier.sha256, packages: previousPackages });
  assert.deepEqual(manifest.security, { manifestPath: securityDependencyTransitionPath, manifestSha256: reviewedSecurityTransitionManifestSha256,
    verifierPath: securityVerifier.path, verifierSha256: securityVerifier.sha256 });
  assert.deepEqual(manifest.sourceRepair, { manifestPath: materialLibraryTransitionPath, manifestSha256: reviewedMaterialLibraryManifestSha256,
    verifierPath: repairVerifier.path, verifierSha256: repairVerifier.sha256,
    sourceInventorySha256: "b1d18439c1441b5e62179e0faca58eac9878899864f7cf9555899e32c91f75bb", sourceFileCount: 540,
    historicalRepairStageReleaseApproval: false });
  assert.equal(manifest.current.installationAndPublicationAuthorized, true);
  assert.equal(manifest.current.dependencyOrBuildPolicyChangesAuthorized, false);
  return manifest;
}

/** Current package approval is separate from the preserved repair-only source
 * proof. Only three root version tokens changed; old hashes/gates stay strict. */
export function verifyReleaseLibraryVersionTransition(packageBytes, manifestBytes, patchManifestBytes, securityManifestBytes) {
  const manifest = reviewedManifest(manifestBytes), projected = projectLibraryReleaseVersionPackages(packageBytes);
  for (const name of Object.keys(previousPackages)) {
    assert.equal(sha(packageBytes[name]), manifest.current.packages[name], `Current package bytes differ from the exact reviewed 1.0.8 version transition: ${name}`);
    assert.equal(sha(projected.packageBytes[name]), previousPackages[name], `Library version exceeded the exact reviewed 1.0.7 predecessor bytes: ${name}`);
  }
  const previous = verifyReleasePatchVersionTransition(projected.packageBytes, patchManifestBytes, securityManifestBytes);
  return { ...previous, version: authorizedLibraryReleaseVersion, fromVersion: reviewedLibraryFromVersion,
    libraryVersionProofKind: "reviewed-1.0.8-root-version-token-inverse-projection", libraryVersionTransitionManifestSha256: reviewedReleaseLibraryManifestSha256,
    predecessorPackageHashes: previous.currentPackageHashes, currentPackageHashes: manifest.current.packages,
    exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true, dependencyBytesUnchangedFromReviewedSecurityStage: true,
    packageVersionApproved: true, sourceRepairProofRequired: true, installationAndPublicationAuthorized: true };
}

/** Historical tests may use this only after exact new current-byte approval. */
export function projectReviewedLibraryReleasePackages(packageBytes, manifestBytes, patchManifestBytes, securityManifestBytes) {
  const report = verifyReleaseLibraryVersionTransition(packageBytes, manifestBytes, patchManifestBytes, securityManifestBytes);
  return { ...projectLibraryReleaseVersionPackages(packageBytes), report };
}

/** Same contract consumed by the build-risk guard, now approving ONLY exact
 * 1.0.8 root metadata through unchanged 1.0.7 and security predecessors. */
export function verifyCurrentReviewedReleasePackageManifest(packageJsonBytes, manifestBytes, patchManifestBytes, securityManifestBytes) {
  const manifest = reviewedManifest(manifestBytes);
  assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from the exact reviewed 1.0.8 release package");
  const { text, tokens } = versionTokens(packageJsonBytes, "package.json"), token = tokens[0];
  const predecessor = Buffer.from(text.slice(0, token.start) + JSON.stringify(reviewedLibraryFromVersion) + text.slice(token.end));
  const previous = verifyPreviousPackageManifest(predecessor, patchManifestBytes, securityManifestBytes);
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  return { ...previous, packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

/** Complete current release proof. The prior source repair remains unchanged
 * and explicitly did NOT approve publication; this separate stage records the
 * user's subsequent approval, exact package bytes and the same source digest. */
export function auditCurrentReleasePackageTransition(root = repository) {
  root = path.resolve(root);
  const read = name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file) === file, "1.0.8 release audit rejects links/nonordinary inputs");
    return fs.readFileSync(file);
  };
  const manifestBytes = read(releaseLibraryVersionTransitionPath), manifest = reviewedManifest(manifestBytes);
  for (const verifier of [previousVerifier, securityVerifier, repairVerifier]) assert.equal(sha(read(verifier.path)), verifier.sha256, `Exact previous verifier bytes changed: ${verifier.path}`);
  const packageBytes = Object.fromEntries(Object.keys(previousPackages).map(name => [name, read(name)]));
  const packages = verifyReleaseLibraryVersionTransition(packageBytes, manifestBytes, read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath));
  const repair = auditMaterialLibraryBusinessTransition(root);
  assert.equal(repair.manifestSha256, manifest.sourceRepair.manifestSha256);
  assert.equal(repair.currentSourceInventorySha256, manifest.sourceRepair.sourceInventorySha256);
  assert.equal(repair.currentSourceFiles, manifest.sourceRepair.sourceFileCount);
  assert.equal(repair.installationOrPublicationApproved, false, "Historical repair-only evidence must not be rewritten as release approval");
  return { ...packages, readOnly: true, formalReleaseApproved: true, historicalOnly: false,
    materialSourceRepairVerified: true, materialSourceInventorySha256: repair.currentSourceInventorySha256,
    historicalRepairStagePreserved: true, historicalRepairStageReleaseApproval: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
