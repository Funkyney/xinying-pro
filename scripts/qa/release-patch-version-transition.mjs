import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { auditSecurityDependencyTransition, securityDependencyTransitionPath, reviewedSecurityTransitionManifestSha256,
  verifySecurityDependencyTransition, verifyReviewedReleasePackageManifest } from "./security-dependency-transition.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releasePatchVersionTransitionPath = "scripts/qa/release-patch-version-transition-20261215.json";
export const reviewedReleasePatchManifestSha256 = "bc10546652a3652675687d4b500d92ba0abb5cce71f5766f315eeaefc212f5b1";
export const reviewedPatchFromVersion = "1.0.6";
export const authorizedPatchReleaseVersion = "1.0.7";
const priorVerifierPath = "scripts/qa/security-dependency-transition.mjs";
const priorVerifierSha256 = "171f6ae2c9b6376d1733efa5a7887ed3259f0768846eb7b71e4cd71b53731e8b";
const priorPackageHashes = Object.freeze({
  "package.json": "a821d3683656f30a13020e0ff21c7fa6426f1e27df1002dabdc9ca4322c3bf93",
  "package-lock.json": "7af964d3f4ddfe42595e73d3fc5590369badf0e2a3ef011f1777eafd9cc77063",
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** Token-only projection, not release approval. Duplicate keys, ambiguous
 * spelling, malformed UTF-8 and a partial version bump are never normalized. */
function versionTokens(bytes, name) {
  assert(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array, `Package bytes required: ${name}`);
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
    assert.equal(token.value, authorizedPatchReleaseVersion, "Only the exact authorized 1.0.7 patch version is accepted");
    assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized version token formatting changed: ${name}`);
  }
  return { text, tokens: [...found.values()] };
}

export function projectReleasePatchVersionPackages(packageBytes) {
  assert.deepEqual(Object.keys(packageBytes).sort(), Object.keys(priorPackageHashes).sort(), "Exactly the two reviewed package files are required");
  return { version: authorizedPatchReleaseVersion, fromVersion: reviewedPatchFromVersion,
    packageBytes: Object.fromEntries(Object.keys(priorPackageHashes).map(name => {
      const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
      for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(reviewedPatchFromVersion) + projected.slice(token.end);
      return [name, Buffer.from(projected, "utf8")];
    })) };
}

function reviewedManifest(manifestBytes) {
  const bytes = manifestBytes ?? fs.readFileSync(path.join(repository, releasePatchVersionTransitionPath));
  assert.equal(sha(bytes), reviewedReleasePatchManifestSha256, "The separately reviewed patch-version manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-release-patch-version-transition");
  assert.equal(manifest.fromVersion, reviewedPatchFromVersion); assert.equal(manifest.releaseVersion, authorizedPatchReleaseVersion);
  assert.deepEqual(manifest.authorizedTokens, Object.fromEntries(Object.keys(priorPackageHashes).map(name => [name, targets(name)])));
  assert.deepEqual(manifest.previous, { manifestPath: securityDependencyTransitionPath, manifestSha256: reviewedSecurityTransitionManifestSha256,
    verifierPath: priorVerifierPath, verifierSha256: priorVerifierSha256, packages: priorPackageHashes });
  return manifest;
}

/** Independently pinned current bytes AND their exact predecessor are required.
 * This does not relabel the old vulnerable lock as current approval and never
 * catches a failed strict proof to try a weaker historical fallback. */
export function verifyReleasePatchVersionTransition(packageBytes, manifestBytes, securityManifestBytes) {
  const manifest = reviewedManifest(manifestBytes), projected = projectReleasePatchVersionPackages(packageBytes);
  for (const name of Object.keys(priorPackageHashes)) {
    assert.equal(sha(packageBytes[name]), manifest.current.packages[name], `Current package bytes differ from the exact reviewed patch-version transition: ${name}`);
    assert.equal(sha(projected.packageBytes[name]), priorPackageHashes[name], `Patch version exceeded the exact reviewed predecessor bytes: ${name}`);
  }
  const security = verifySecurityDependencyTransition(projected.packageBytes, securityManifestBytes);
  return { ...security, version: authorizedPatchReleaseVersion, fromVersion: reviewedPatchFromVersion, releaseVersionChanged: true,
    patchVersionProofKind: "reviewed-root-version-token-inverse-projection", patchVersionTransitionManifestSha256: reviewedReleasePatchManifestSha256,
    predecessorPackageHashes: security.currentPackageHashes, currentPackageHashes: manifest.current.packages,
    exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true, dependencyBytesUnchangedFromReviewedSecurityStage: true };
}

/** Root source package/build approval shared with the existing release guard.
 * Installed/builder-pruned package metadata is deliberately not accepted. */
export function verifyCurrentReviewedReleasePackageManifest(packageJsonBytes, manifestBytes, securityManifestBytes) {
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  if (pkg.version !== authorizedPatchReleaseVersion) return verifyReviewedReleasePackageManifest(packageJsonBytes, securityManifestBytes);
  const manifest = reviewedManifest(manifestBytes);
  assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from the exact reviewed patch release package");
  const { text, tokens } = versionTokens(packageJsonBytes, "package.json"), token = tokens[0];
  const predecessor = Buffer.from(text.slice(0, token.start) + JSON.stringify(reviewedPatchFromVersion) + text.slice(token.end));
  const previous = verifyReviewedReleasePackageManifest(predecessor, securityManifestBytes);
  return { ...previous, packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

export function auditCurrentReleasePackageTransition(root = repository) {
  root = path.resolve(root);
  const read = name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file) === file, "Patch release audit rejects links/nonordinary inputs");
    return fs.readFileSync(file);
  };
  const packageBytes = Object.fromEntries(Object.keys(priorPackageHashes).map(name => [name, read(name)]));
  if (JSON.parse(packageBytes["package.json"].toString("utf8")).version !== authorizedPatchReleaseVersion) return auditSecurityDependencyTransition(root);
  assert.equal(sha(read(priorVerifierPath)), priorVerifierSha256, "The exact previous security verifier must remain unchanged");
  return { ...verifyReleasePatchVersionTransition(packageBytes, read(releasePatchVersionTransitionPath), read(securityDependencyTransitionPath)), readOnly: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
