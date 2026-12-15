import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { auditCurrentReleasePackageTransition, authorizedPatchReleaseVersion, projectReleasePatchVersionPackages,
  releasePatchVersionTransitionPath, reviewedReleasePatchManifestSha256, verifyCurrentReviewedReleasePackageManifest,
  verifyReleasePatchVersionTransition } from "../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath, verifySecurityDependencyTransition } from "../scripts/qa/security-dependency-transition.mjs";
import { createReviewed107PackageMirror } from "./reviewed-package-history-fixture";

const history = createReviewed107PackageMirror(path.resolve(import.meta.dirname, ".."));
const repository = history.root; // Exact historical 1.0.7 bytes, independently projected from approved 1.0.8.
afterAll(history.cleanup);
type Packages = Record<string, Buffer>;
const readPackages = (): Packages => Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, fs.readFileSync(path.join(repository, name))]));
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const manifest = () => fs.readFileSync(path.join(repository, releasePatchVersionTransitionPath));
const securityManifest = () => fs.readFileSync(path.join(repository, securityDependencyTransitionPath));
const synthetic = (versions: unknown[] = Array(3).fill(authorizedPatchReleaseVersion)): Packages => ({
  "package.json": Buffer.from(JSON.stringify({ version: versions[0], description: "Keep 1.0.7 and 中文", extra: { version: "1.0.7" } }, null, 3) + "\r\n"),
  "package-lock.json": Buffer.from(JSON.stringify({ version: versions[1], packages: { "": { version: versions[2] }, "node_modules/fixture": { version: "1.0.7" } } }, null, 3) + "\r\n"),
});

describe("exact 1.0.7 patch version stage without reapproving old dependencies", () => {
  it("projects only the three root tokens and preserves arbitrary nested versions and bytes", () => {
    const bytes = synthetic(), before = Object.fromEntries(Object.entries(bytes).map(([name, data]) => [name, Buffer.from(data)])), projected = projectReleasePatchVersionPackages(bytes);
    expect(projected.version).toBe("1.0.7"); expect(projected.fromVersion).toBe("1.0.6");
    expect(projected.packageBytes).toEqual(synthetic(Array(3).fill("1.0.6")));
    expect(bytes).toEqual(before);
    expect(JSON.parse(projected.packageBytes["package.json"].toString()).extra.version).toBe("1.0.7");
    expect(JSON.parse(projected.packageBytes["package-lock.json"].toString()).packages["node_modules/fixture"].version).toBe("1.0.7");
  });

  it.each(["1.0.6", "1.0.8", "1.0.7-beta.1", "v1.0.7", "", 107])("does not grant an arbitrary future/historical version: %s", version => {
    expect(() => projectReleasePatchVersionPackages(synthetic(Array(3).fill(version)))).toThrow(/exact authorized/);
  });

  it.each([1, 2, 3, 4, 5, 6])("rejects every partial version bump: %s", mask => {
    const versions = Array.from({ length: 3 }, (_, index) => mask & 1 << index ? "1.0.7" : "1.0.6");
    expect(() => projectReleasePatchVersionPackages(synthetic(versions))).toThrow(/exact authorized/);
  });

  it.each(["missing-package", "extra-file", "missing-root", "missing-lock-root", "duplicate-root", "duplicate-lock-root", "duplicate-nested", "escaped-version", "invalid-json", "invalid-utf8"])("rejects malformed or ambiguous token paths: %s", mutation => {
    const bytes = synthetic();
    if (mutation === "missing-package") delete bytes["package.json"];
    if (mutation === "extra-file") bytes["extra.json"] = Buffer.from("{}");
    if (mutation === "missing-root") bytes["package.json"] = Buffer.from('{"extra":{"version":"1.0.7"}}');
    if (mutation === "missing-lock-root") bytes["package-lock.json"] = Buffer.from('{"version":"1.0.7","packages":{}}');
    if (mutation === "duplicate-root") bytes["package.json"] = Buffer.from('{"version":"1.0.7","version":"1.0.7"}');
    if (mutation === "duplicate-lock-root") bytes["package-lock.json"] = Buffer.from('{"version":"1.0.7","packages":{"":{"version":"1.0.7","version":"1.0.7"}}}');
    if (mutation === "duplicate-nested") bytes["package.json"] = Buffer.from('{"version":"1.0.7","extra":{"x":1,"x":1}}');
    if (mutation === "escaped-version") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"1.0.7"', '"1.0.\\u0037"'));
    if (mutation === "invalid-json") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from("false")]);
    if (mutation === "invalid-utf8") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from([0xff])]);
    expect(() => projectReleasePatchVersionPackages(bytes)).toThrow();
  });

  it("pins new current bytes and then passes only their exact 1.0.6 predecessor to the unchanged strict security stage", () => {
    const bytes = readPackages(), review = manifest(), previous = projectReleasePatchVersionPackages(bytes).packageBytes;
    expect(sha(review)).toBe(reviewedReleasePatchManifestSha256);
    const before = verifySecurityDependencyTransition(previous, securityManifest()), result = verifyReleasePatchVersionTransition(bytes, review, securityManifest());
    expect(result).toMatchObject({ version: "1.0.7", fromVersion: "1.0.6", proofKind: "reviewed-security-dependency-chain",
      patchVersionProofKind: "reviewed-root-version-token-inverse-projection", onlyThreeRootVersionTokensChanged: true,
      dependencyBytesUnchangedFromReviewedSecurityStage: true, exactCurrentPackageBytesVerified: true });
    expect(result.predecessorPackageHashes).toEqual(before.currentPackageHashes);
    expect(result.currentPackageHashes).toEqual(Object.fromEntries(Object.entries(bytes).map(([name, data]) => [name, sha(data)])));
    expect(result.securityDependencyChanges).toEqual(before.securityDependencyChanges);
    expect(() => verifySecurityDependencyTransition(bytes, securityManifest())).toThrow(/exact reviewed security transition/);
    expect(() => verifyReleasePatchVersionTransition(previous, review, securityManifest())).toThrow(/exact authorized/);
    expect(() => verifyReleasePatchVersionTransition(synthetic(), review, securityManifest())).toThrow(/exact reviewed patch-version/);
  });

  it.each(["package-field", "lock-field", "script", "dependency", "locked-version", "electron-rollback", "override", "newline", "whitespace"])("does not authorize any additional metadata/dependency change: %s", mutation => {
    const bytes = readPackages();
    const change = (name: string, before: string, after: string) => { const text = bytes[name].toString(); expect(text).toContain(before); bytes[name] = Buffer.from(text.replace(before, after)); };
    if (mutation === "package-field") change("package.json", '"private": true', '"private": false');
    if (mutation === "lock-field") change("package-lock.json", '"lockfileVersion": 3', '"lockfileVersion": 2');
    if (mutation === "script") change("package.json", '"dev":', '"unreviewed-dev":');
    if (mutation === "dependency") change("package.json", '"@assistant-ui/react": "0.15.40"', '"@assistant-ui/react": "0.15.41"');
    if (mutation === "locked-version") change("package-lock.json", '"version": "0.15.40"', '"version": "0.15.41"');
    if (mutation === "electron-rollback") change("package-lock.json", '"version": "43.9.2"', '"version": "43.4.1"');
    if (mutation === "override") change("package.json", '"node-gyp": "13.2.0"', '"node-gyp": "12.4.0"');
    if (mutation === "newline") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from("\n")]);
    if (mutation === "whitespace") change("package-lock.json", '  "name":', '   "name":');
    expect(() => verifyReleasePatchVersionTransition(bytes, manifest(), securityManifest())).toThrow(/exact reviewed patch-version/);
  });

  it("will not accept a modified manifest, fabricated current hash, or rewritten old security declaration", () => {
    const bytes = readPackages(), raw = manifest(), edited = JSON.parse(raw.toString());
    edited.current.packages["package.json"] = "0".repeat(64);
    expect(() => verifyReleasePatchVersionTransition(bytes, Buffer.from(JSON.stringify(edited)), securityManifest())).toThrow(/manifest bytes changed/);
    expect(() => verifyReleasePatchVersionTransition(bytes, Buffer.concat([raw, Buffer.from("\n")]), securityManifest())).toThrow(/manifest bytes changed/);
    expect(() => verifyReleasePatchVersionTransition(bytes, raw, Buffer.concat([securityManifest(), Buffer.from("\n")]))).toThrow(/security transition manifest bytes changed/);
  });

  it("gives packaging exact current package/build metadata with no file reads when supplied both manifests", () => {
    const bytes = readPackages(), review = manifest(), security = securityManifest(), read = vi.spyOn(fs, "readFileSync");
    try {
      expect(verifyCurrentReviewedReleasePackageManifest(bytes["package.json"], review, security)).toMatchObject({
        packageSha256: sha(bytes["package.json"]), package: { version: "1.0.7" }, build: JSON.parse(bytes["package.json"].toString()).build });
      expect(read).not.toHaveBeenCalled();
    } finally { read.mockRestore(); }
  });

  it("audits the exact reconstructed 1.0.7 inputs read-only while pinning the unchanged verifier and manifest", () => {
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Patch audit must remain read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(repository)).toMatchObject({ version: "1.0.7", readOnly: true, onlyThreeRootVersionTokensChanged: true });
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
});
