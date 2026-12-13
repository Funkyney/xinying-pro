import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import semver from "semver";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const securityDependencyTransitionPath = "scripts/qa/security-dependency-transition-20261214.json";
export const reviewedSecurityTransitionManifestSha256 = "a9c91fd69a7e8f7751746f58a6bfd8637dd889b15b41fe55f894430c75460dd6";
export const reviewedSecurityBeforePackageHashes = Object.freeze({
  "package.json": "c6a8c9a6f90dd2518e8f892987f709774547740f95b46ba4ad9ac0f6c33b3b01",
  "package-lock.json": "28e76555b0b856e567fcff641818bda08ab8b57a5a00efb6af6504b909599144",
});
export const reviewedSecurityOverrideAdditions = Object.freeze({
  "@electron/rebuild@4.2.1": Object.freeze({ "node-gyp": "13.2.0" }),
  "app-builder-lib@26.18.1": Object.freeze({ tar: "$tar" }),
});
const existingOverrides = Object.freeze({ "@xmldom/xmldom": "0.8.15", "fast-uri": "3.1.9", "js-yaml": "4.3.2" });
const previous = Object.freeze({
  commit: "53d22d3340dedc05f3f77c53417398d6dd64cc09", packages: reviewedSecurityBeforePackageHashes,
  declarationSha256: "e5a33445dfc3ae11dc013d69b3f83259a2e9a0fa385302dcfb8416c64a18727b",
  directDeclarationSha256: "4ba9d65f89015c9d56de2a3dc3a4b7d5f280cc2ec040719023b2b3947e5c0725",
  packageMetadataWithoutOverridesSha256: "3e904bc425a5dae275e16a02ce4e276b4018bbe86587f452c2e72cceb4484d1d",
  lockRootNodeSha256: "610c6624ee40af75e98252a61409308efd29725f0c7471e1f21c9a27441a73b8",
  lockMetadataSha256: "378a9573c72902f03aa25ec795467922d08fbd06d5e289b4f91a967b46188696", lockedNodes: 814,
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const nodeSha = value => sha(Buffer.from(JSON.stringify(value)));
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const record = value => value && typeof value === "object" && !Array.isArray(value);
const keys = (value, expected) => assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), "Security transition structure differs from the reviewed schema");
const declarations = ["dependencies", "devDependencies", "optionalDependencies"];
const nodeName = name => name.slice(name.lastIndexOf("node_modules/") + "node_modules/".length);

/** Hash-only boundary permits testing a full known-before rollback without
 * embedding the large historical lock. Production hashes are computed from
 * current bytes only after the complete manifest has been independently pinned. */
export function verifySecurityDependencyPackageHashes(currentHashes, actualHashes) {
  keys(currentHashes, Object.keys(reviewedSecurityBeforePackageHashes)); keys(actualHashes, Object.keys(reviewedSecurityBeforePackageHashes));
  assert(validHash(currentHashes["package.json"]), "An exact reviewed source package hash is required");
  assert(validHash(currentHashes["package-lock.json"]) && currentHashes["package-lock.json"] !== previous.packages["package-lock.json"], "An exact distinct reviewed security lock hash is required");
  for (const name of Object.keys(reviewedSecurityBeforePackageHashes)) assert.equal(actualHashes[name], currentHashes[name], `Current package bytes differ from the exact reviewed security transition: ${name}`);
  return true;
}

/** Small pure inventory checker. This accepts synthetic nodes for unit tests;
 * only the pinned manifest/full-byte production wrapper grants release proof. */
export function verifySecurityDependencyNodes(changes, packages, previousCount, currentCount) {
  assert(Array.isArray(changes) && changes.length > 0 && changes.length <= 256);
  const names = changes.map(item => item.path);
  assert.deepEqual(names, [...new Set(names)].sort(), "Changed lock nodes must be unique and exactly sorted");
  assert.equal(Object.keys(packages).length, currentCount, "Lock node inventory differs");
  let added = 0, removed = 0, updated = 0;
  const summary = item => {
    assert(record(item)); keys(item, ["version", "resolved", "integrity", "nodeSha256"]);
    assert(semver.valid(item.version) && validHash(item.nodeSha256));
    const url = new URL(item.resolved); assert.equal(url.origin, "https://registry.npmjs.org"); assert(!url.username && !url.password && !url.search && !url.hash);
    assert(typeof item.integrity === "string" && /^sha512-[A-Za-z0-9+/]+=*$/.test(item.integrity));
  };
  for (const change of changes) {
    keys(change, ["path", "before", "after", "reason"]);
    assert(typeof change.reason === "string" && change.reason.length >= 30 && change.reason.length <= 1000, "Each exact dependency node requires its separately reviewed reason");
    assert(typeof change.path === "string" && change.path.length <= 512 && /^(?:node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)(?:\/node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)*$/.test(change.path), "Only exact registry lock-node paths can be reviewed");
    assert(change.before !== null || change.after !== null);
    if (change.before !== null) summary(change.before);
    if (change.after !== null) {
      summary(change.after); const actual = packages[change.path]; assert(actual, `Reviewed updated/added node absent: ${change.path}`);
      assert.equal(nodeSha(actual), change.after.nodeSha256, `Reviewed current lock-node bytes differ: ${change.path}`);
      for (const field of ["version", "resolved", "integrity"]) assert.equal(actual[field], change.after[field], `Reviewed current node metadata differs: ${change.path}/${field}`);
    } else assert(!Object.hasOwn(packages, change.path), `Reviewed removed node still present: ${change.path}`);
    if (change.before === null) added++;
    else if (change.after === null) removed++;
    else { assert.notEqual(change.before.nodeSha256, change.after.nodeSha256); assert(semver.gte(change.after.version, change.before.version), "A reviewed existing lock node must not be downgraded"); updated++; }
  }
  assert.equal(currentCount, previousCount + added - removed, "Added/removed node inventory does not reconcile");
  return { changedLockNodes: names, securityDependencyChanges: [...new Set(names.map(nodeName))].sort(), addedLockNodes: added, removedLockNodes: removed, updatedLockNodes: updated };
}

/** Schema/current-node checks are separately exposed for small synthetic tests.
 * They are NOT release approval: the production entry below additionally pins
 * the complete reviewed manifest bytes and the complete package/lock bytes. */
export function verifySecurityDependencySnapshot({ manifest, packageBytes }) {
  assert(record(manifest)); keys(manifest, ["schemaVersion", "kind", "authorization", "previous", "current", "lockNodeChanges"]);
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-release-security-dependency-transition");
  assert.deepEqual(manifest.authorization, { command: "npm audit fix --package-lock-only --ignore-scripts", force: false,
    directDeclarationChanges: false, existingOverridesChanged: false, overrideAdditions: reviewedSecurityOverrideAdditions, lockMaintenanceScriptsExecuted: false });
  assert.deepEqual(manifest.previous, previous, "The reviewed 53d22d3 package/declaration anchors are immutable");
  keys(manifest.current, ["packages", "lockedNodes"]); keys(manifest.current.packages, Object.keys(reviewedSecurityBeforePackageHashes));
  assert(Number.isSafeInteger(manifest.current.lockedNodes) && manifest.current.lockedNodes > 0 && manifest.current.lockedNodes <= 2000);
  assert(record(packageBytes)); keys(packageBytes, Object.keys(reviewedSecurityBeforePackageHashes));
  const actualHashes = Object.fromEntries(Object.keys(reviewedSecurityBeforePackageHashes).map(name => {
    assert(Buffer.isBuffer(packageBytes[name]) || packageBytes[name] instanceof Uint8Array); return [name, sha(packageBytes[name])];
  }));
  verifySecurityDependencyPackageHashes(manifest.current.packages, actualHashes);
  const pkg = JSON.parse(Buffer.from(packageBytes["package.json"]).toString("utf8")), lock = JSON.parse(Buffer.from(packageBytes["package-lock.json"]).toString("utf8"));
  assert.equal(pkg.version, "1.0.6"); assert.equal(lock.version, "1.0.6"); assert.equal(lock.packages?.[""]?.version, "1.0.6");
  assert.equal(nodeSha(Object.fromEntries(declarations.map(name => [name, pkg[name] ?? {}]))), previous.directDeclarationSha256, "Existing direct declaration ranges changed");
  assert.deepEqual(pkg.overrides, { ...existingOverrides, ...reviewedSecurityOverrideAdditions }, "Only the two exact reviewed override additions are authorized");
  assert.equal(nodeSha(Object.fromEntries(Object.entries(pkg).filter(([name]) => name !== "overrides"))), previous.packageMetadataWithoutOverridesSha256, "Package metadata/scripts/build outside the reviewed override additions changed");
  assert.equal(nodeSha(lock.packages[""]), previous.lockRootNodeSha256, "Lock root metadata/declarations changed");
  assert.equal(nodeSha(Object.fromEntries(Object.entries(lock).filter(([name]) => name !== "packages"))), previous.lockMetadataSha256, "Non-package lock metadata changed");
  for (const name of ["dependencies", "devDependencies", "optionalDependencies"]) for (const [dependency, range] of Object.entries(pkg[name] ?? {})) {
    const resolved = lock.packages[`node_modules/${dependency}`];
    assert(resolved && semver.valid(resolved.version) && semver.satisfies(resolved.version, range), `Direct resolution leaves its existing declaration range: ${dependency}`);
  }
  const nodes = verifySecurityDependencyNodes(manifest.lockNodeChanges, lock.packages, previous.lockedNodes, manifest.current.lockedNodes);
  return { proofKind: "reviewed-security-dependency-chain", exactCurrentPackageBytesVerified: true, directDeclarationRangesUnchanged: true,
    existingOverridesUnchanged: true, reviewedOverrideAdditions: reviewedSecurityOverrideAdditions,
    historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false, previousPackageHashes: reviewedSecurityBeforePackageHashes,
    currentPackageHashes: manifest.current.packages, ...nodes, securityPatchSeparatelyReviewed: true };
}

/** Fixed complete bytes, no wildcard dependencies, git history, local artifacts,
 * before-lock fixture, recapture or filesystem mutation. A rollback to the old
 * reviewed-but-vulnerable lock is NOT an accepted formal release. */
function reviewedManifest(manifestBytes) {
  const reviewed = manifestBytes ?? fs.readFileSync(path.join(repository, securityDependencyTransitionPath));
  assert.equal(sha(reviewed), reviewedSecurityTransitionManifestSha256, "The separately reviewed security transition manifest bytes changed");
  return JSON.parse(Buffer.from(reviewed).toString("utf8"));
}

/** One shared source-package approval for packaging policy consumers. Do not
 * apply this to builder-pruned/rewritten installed package metadata: it verifies
 * the exact reviewed ROOT source package, including its build configuration. */
export function verifyReviewedReleasePackageManifest(packageJsonBytes, manifestBytes) {
  const manifest = reviewedManifest(manifestBytes);
  assert(Buffer.isBuffer(packageJsonBytes) || packageJsonBytes instanceof Uint8Array);
  assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from the exact reviewed release package");
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  assert.equal(pkg.version, "1.0.6"); assert(record(pkg.build));
  return { packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

export function verifySecurityDependencyTransition(packageBytes, manifestBytes) {
  return { ...verifySecurityDependencySnapshot({ manifest: reviewedManifest(manifestBytes), packageBytes }),
    securityTransitionManifestSha256: reviewedSecurityTransitionManifestSha256 };
}

export function auditSecurityDependencyTransition(root = repository) {
  root = path.resolve(root);
  const read = name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file) === file, "Security audit rejects links/nonordinary inputs");
    return fs.readFileSync(file);
  };
  return { ...verifySecurityDependencyTransition(Object.fromEntries(Object.keys(reviewedSecurityBeforePackageHashes).map(name => [name, read(name)])), read(securityDependencyTransitionPath)), readOnly: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditSecurityDependencyTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
