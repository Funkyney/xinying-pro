import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { auditSecurityDependencyTransition, verifySecurityDependencyNodes, verifySecurityDependencyPackageHashes, reviewedSecurityBeforePackageHashes,
  reviewedSecurityOverrideAdditions, reviewedSecurityTransitionManifestSha256, securityDependencyTransitionPath, verifySecurityDependencySnapshot,
  verifySecurityDependencyTransition, verifyReviewedReleasePackageManifest } from "../scripts/qa/security-dependency-transition.mjs";
import { projectReleasePatchVersionPackages } from "../scripts/qa/release-patch-version-transition.mjs";
import { readReviewed107Packages } from "./reviewed-package-history-fixture";

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const reason = "Exact synthetic security-maintenance node reviewed for the strict inventory unit test.";
const node = (name: string, version = "1.0.1") => ({ version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: "sha512-QQ==", license: "MIT" });
const summary = (value: ReturnType<typeof node>) => ({ version: value.version, resolved: value.resolved, integrity: value.integrity, nodeSha256: sha(value) });
function fixture() {
  const before = node("updated", "1.0.0"), updated = node("updated"), added = node("added"), removed = node("removed");
  return { packages: { "": {}, "node_modules/added": added, "node_modules/updated": updated } as Record<string, any>,
    changes: [
      { path: "node_modules/added", before: null, after: summary(added), reason },
      { path: "node_modules/removed", before: summary(removed), after: null, reason },
      { path: "node_modules/updated", before: summary(before), after: summary(updated), reason },
    ] as any[], previousCount: 3, currentCount: 3 };
}
const verify = (value: ReturnType<typeof fixture>) => verifySecurityDependencyNodes(value.changes, value.packages, value.previousCount, value.currentCount);

describe("small exact security dependency-node inventory proof", () => {
  it("rejects a complete known-53d lock rollback using its fixed digest without a historical lock fixture", () => {
    const reviewedAfter = { ...reviewedSecurityBeforePackageHashes, "package-lock.json": "a".repeat(64) };
    expect(verifySecurityDependencyPackageHashes(reviewedAfter, reviewedAfter)).toBe(true);
    expect(() => verifySecurityDependencyPackageHashes(reviewedAfter, reviewedSecurityBeforePackageHashes)).toThrow(/exact reviewed security transition/);
    expect(() => verifySecurityDependencyPackageHashes(reviewedSecurityBeforePackageHashes, reviewedSecurityBeforePackageHashes)).toThrow(/distinct reviewed security lock/);
  });
  it("reconciles exact updated, added and removed nodes without a copied lock fixture", () => {
    expect(verify(fixture())).toEqual({ changedLockNodes: ["node_modules/added", "node_modules/removed", "node_modules/updated"],
      securityDependencyChanges: ["added", "removed", "updated"], addedLockNodes: 1, removedLockNodes: 1, updatedLockNodes: 1 });
  });

  it("still requires a complete node hash when only metadata changes at the same version", () => {
    const value = fixture(); value.changes[2].before = summary({ ...value.packages["node_modules/updated"], license: "before-metadata" });
    expect(verify(value).updatedLockNodes).toBe(1);
    value.packages["node_modules/updated"].unreviewed = true;
    expect(() => verify(value)).toThrow(/node bytes differ/);
  });

  it.each(["duplicate", "order", "missing-node", "removed-present", "node-hash", "version-summary", "integrity-summary", "resolved-summary", "after-count", "before-count", "both-null", "downgrade", "unchanged", "reason", "unknown-field"])("rejects inventory drift: %s", mutation => {
    const value = fixture();
    if (mutation === "duplicate") value.changes.push(structuredClone(value.changes[2]));
    if (mutation === "order") value.changes.reverse();
    if (mutation === "missing-node") delete value.packages["node_modules/added"];
    if (mutation === "removed-present") value.packages["node_modules/removed"] = node("removed");
    if (mutation === "node-hash") value.changes[2].after.nodeSha256 = "0".repeat(64);
    if (mutation === "version-summary") value.changes[2].after.version = "1.0.2";
    if (mutation === "integrity-summary") value.changes[2].after.integrity = "sha512-Qg==";
    if (mutation === "resolved-summary") value.changes[2].after.resolved = "https://registry.npmjs.org/updated/-/other.tgz";
    if (mutation === "after-count") value.currentCount++;
    if (mutation === "before-count") value.previousCount++;
    if (mutation === "both-null") value.changes[2].after = value.changes[2].before = null;
    if (mutation === "downgrade") value.changes[2].before = summary(node("updated", "2.0.0"));
    if (mutation === "unchanged") value.changes[2].before = structuredClone(value.changes[2].after);
    if (mutation === "reason") value.changes[2].reason = "waiver";
    if (mutation === "unknown-field") value.changes[2].wildcard = true;
    expect(() => verify(value)).toThrow();
  });

  it.each(["", "../node_modules/added", "node_modules/../added", "node_modules\\added", "node_modules/*", "node_modules/added/elsewhere"])("rejects a broad/ambiguous lock-node path: %s", name => {
    const value = fixture(); value.packages[name] = value.packages["node_modules/added"]; delete value.packages["node_modules/added"];
    value.changes[0].path = name; value.changes.sort((a, b) => a.path.localeCompare(b.path));
    expect(() => verify(value)).toThrow();
  });

  it.each(["http://registry.npmjs.org/added.tgz", "https://example.invalid/added.tgz", "https://user:password@registry.npmjs.org/added.tgz", "https://registry.npmjs.org/added.tgz?other=1", "https://registry.npmjs.org/added.tgz#fragment"])("rejects an unreviewed registry source: %s", url => {
    const value = fixture(); value.changes[0].after.resolved = url;
    expect(() => verify(value)).toThrow();
  });
});

const repository = path.resolve(import.meta.dirname, "..");
// These are tests of the unchanged historical 1.0.6 security stage. First prove
// the exact 1.0.8 packages and reverse their independently reviewed version step,
// then reverse the unchanged 1.0.7 step. Never update any historical hashes.
// As with the owned historical mirrors, construct the complete current-release
// history during module fixture setup. It must verify successfully before any
// case is collected; the security-stage verification and all mutation/read-only
// assertions below still execute under their original test/hook timeouts.
const reviewed107PackageBytes = readReviewed107Packages(repository);
let reviewedCurrentBytes: Readonly<Record<string, Buffer>>;
// Pure byte-mutation cases share only a fully verified, private baseline.
// Every invocation owns independent buffers; no case can mutate another's
// inputs or replace the separate on-disk audit at the end of this suite.
const currentBytes = () => Object.fromEntries(Object.entries(reviewedCurrentBytes).map(([name, bytes]) => [name, Buffer.from(bytes)]));
const manifestBytes = () => fs.readFileSync(path.join(repository, securityDependencyTransitionPath));
const bytesSha = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");

describe("pinned third-stage security dependency release approval", () => {
  beforeAll(() => {
    const bytes = projectReleasePatchVersionPackages(reviewed107PackageBytes).packageBytes;
    verifySecurityDependencyTransition(bytes, manifestBytes());
    reviewedCurrentBytes = Object.freeze(Object.fromEntries(Object.entries(bytes).map(([name, value]) => [name, Buffer.from(value)])));
  });
  it("pins the complete manifest and both current files, with only two separately reviewed override additions", () => {
    const bytes = currentBytes(), manifest = manifestBytes();
    expect(bytesSha(manifest)).toBe(reviewedSecurityTransitionManifestSha256);
    const result = verifySecurityDependencyTransition(bytes, manifest);
    expect(result).toMatchObject({ proofKind: "reviewed-security-dependency-chain", exactCurrentPackageBytesVerified: true,
      historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false, directDeclarationRangesUnchanged: true,
      existingOverridesUnchanged: true, reviewedOverrideAdditions: reviewedSecurityOverrideAdditions, addedLockNodes: 7, removedLockNodes: 10, updatedLockNodes: 72 });
    expect(result.changedLockNodes).toHaveLength(89);
    expect(result.currentPackageHashes).toEqual(Object.fromEntries(Object.entries(bytes).map(([name, data]) => [name, bytesSha(data)])));
    expect(result).not.toHaveProperty("dependenciesUnchanged");
  });

  it.each(["schema", "kind", "force", "direct-range-waiver", "third-override", "before-commit", "before-package", "before-root", "after-to-before", "after-count", "reason", "duplicate", "omitted-node", "unknown-field", "format"])("rejects every change to reviewed manifest bytes: %s", mutation => {
    const raw = manifestBytes(), manifest = JSON.parse(raw.toString("utf8"));
    if (mutation === "schema") manifest.schemaVersion++;
    if (mutation === "kind") manifest.kind = "generic-dependency-waiver";
    if (mutation === "force") manifest.authorization.force = true;
    if (mutation === "direct-range-waiver") manifest.authorization.directDeclarationChanges = true;
    if (mutation === "third-override") manifest.authorization.overrideAdditions.glob = "99.0.0";
    if (mutation === "before-commit") manifest.previous.commit = "0".repeat(40);
    if (mutation === "before-package") manifest.previous.packages["package-lock.json"] = "0".repeat(64);
    if (mutation === "before-root") manifest.previous.lockRootNodeSha256 = "0".repeat(64);
    if (mutation === "after-to-before") manifest.current.packages = structuredClone(manifest.previous.packages);
    if (mutation === "after-count") manifest.current.lockedNodes++;
    if (mutation === "reason") manifest.lockNodeChanges[0].reason += " An unreviewed explanation edit.";
    if (mutation === "duplicate") manifest.lockNodeChanges.push(structuredClone(manifest.lockNodeChanges[0]));
    if (mutation === "omitted-node") manifest.lockNodeChanges.pop();
    if (mutation === "unknown-field") manifest.allowUnlistedDependencies = true;
    const changed = mutation === "format" ? Buffer.concat([raw, Buffer.from("\n")]) : Buffer.from(JSON.stringify(manifest, null, 2));
    expect(() => verifySecurityDependencyTransition(currentBytes(), changed)).toThrow(/manifest bytes changed/);
  });

  it("rejects simultaneous lock mutation and a freshly forged manifest after hash", () => {
    const bytes = currentBytes(), manifest = JSON.parse(manifestBytes().toString("utf8"));
    bytes["package-lock.json"] = Buffer.concat([bytes["package-lock.json"], Buffer.from("\n")]);
    manifest.current.packages["package-lock.json"] = bytesSha(bytes["package-lock.json"]);
    expect(() => verifySecurityDependencyTransition(bytes, Buffer.from(JSON.stringify(manifest, null, 2)))).toThrow(/manifest bytes changed/);
  });

  it.each(["package-newline", "lock-newline", "unknown-node", "direct-range", "old-override", "third-override", "partial-electron", "partial-tar", "partial-node-gyp"])("rejects unreviewed complete-file drift/incomplete security updates: %s", mutation => {
    const bytes = currentBytes();
    if (mutation === "package-newline") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from("\n")]);
    else if (mutation === "lock-newline") bytes["package-lock.json"] = Buffer.concat([bytes["package-lock.json"], Buffer.from("\n")]);
    else if (["direct-range", "old-override", "third-override"].includes(mutation)) {
      const pkg = JSON.parse(bytes["package.json"].toString("utf8"));
      if (mutation === "direct-range") pkg.devDependencies.electron = "*";
      if (mutation === "old-override") pkg.overrides["js-yaml"] = "4.3.3";
      if (mutation === "third-override") pkg.overrides.glob = "99.0.0";
      bytes["package.json"] = Buffer.from(JSON.stringify(pkg));
    } else {
      const lock = JSON.parse(bytes["package-lock.json"].toString("utf8"));
      if (mutation === "unknown-node") lock.packages["node_modules/unreviewed"] = node("unreviewed");
      if (mutation === "partial-electron") lock.packages["node_modules/electron"].version = "43.4.1";
      if (mutation === "partial-tar") lock.packages["node_modules/tar"].version = "7.5.24";
      if (mutation === "partial-node-gyp") lock.packages["node_modules/node-gyp"].version = "12.4.0";
      bytes["package-lock.json"] = Buffer.from(JSON.stringify(lock));
    }
    expect(() => verifySecurityDependencyTransition(bytes, manifestBytes())).toThrow(/exact reviewed security transition/);
  });

  it("keeps semantic declarations and node checks strict even apart from the pinned manifest-byte wrapper", () => {
    // All three cases mutate only the supplied manifest. Validate the fixed
    // package snapshot once, retaining the original timeout and every guard.
    const original = JSON.parse(manifestBytes().toString("utf8")), bytes = currentBytes();
    for (const field of ["directDeclarationChanges", "existingOverridesChanged"]) {
      const manifest = structuredClone(original); manifest.authorization[field] = true;
      expect(() => verifySecurityDependencySnapshot({ manifest, packageBytes: bytes })).toThrow();
    }
    const manifest = structuredClone(original); manifest.previous.packages["package-lock.json"] = "0".repeat(64);
    expect(() => verifySecurityDependencySnapshot({ manifest, packageBytes: bytes })).toThrow(/anchors are immutable/);
  });

  it("provides the guard one pure exact source-package/build API without reading files when supplied bytes", () => {
    const bytes = currentBytes(), manifest = manifestBytes(), read = vi.spyOn(fs, "readFileSync");
    try {
      const result = verifyReviewedReleasePackageManifest(bytes["package.json"], manifest);
      expect(result.packageSha256).toBe(bytesSha(bytes["package.json"])); expect(result.build).toEqual(JSON.parse(bytes["package.json"].toString()).build);
      expect(read).not.toHaveBeenCalled();
      expect(() => verifyReviewedReleasePackageManifest(Buffer.concat([bytes["package.json"], Buffer.from("\n")]), manifest)).toThrow(/Root package bytes differ/);
    } finally { read.mockRestore(); }
  });

  it("audits only current committed inputs, without writes, git history or a private acceptance directory", () => {
    const read = vi.spyOn(fs, "readFileSync"), guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Security audit must remain read-only"); }));
    try {
      // The old stage must still reject current 1.0.8 bytes on its own. Only
      // the explicit new stage may approve their exact inverse projection.
      expect(() => auditSecurityDependencyTransition(repository)).toThrow(/exact reviewed security transition/);
      expect(read.mock.calls.map(call => path.relative(repository, String(call[0])).split(path.sep).join("/")).sort())
        .toEqual(["package-lock.json", "package.json", securityDependencyTransitionPath].sort());
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { read.mockRestore(); for (const guard of guards) guard.mockRestore(); }
  });
});
