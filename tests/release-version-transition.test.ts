import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { auditReleaseVersionTransition, authorizedReleaseVersion, projectReleaseVersionPackages, reviewedDevelopmentVersion,
  reviewedPackageHashes, reviewedWsSecurityPatch, verifyHistoricalReleaseVersionTransition, verifyReleaseVersionTransition } from "../scripts/qa/release-version-transition.mjs";
import { projectReleasePatchVersionPackages } from "../scripts/qa/release-patch-version-transition.mjs";
import { createReviewed107PackageMirror } from "./reviewed-package-history-fixture";

const history = createReviewed107PackageMirror(path.resolve(import.meta.dirname, ".."));
const repository = history.root; // Preserve the prior release-stage assertions; current 1.0.8 has its own strict gate.
afterAll(history.cleanup);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
type Packages = Record<string, Buffer>;
const readPackages = (): Packages => Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, fs.readFileSync(path.join(repository, name))]));
// A token projection of the CURRENT security-maintained lock is not a claim
// that those bytes equal the old lock; the old strict proof must reject it.
const predecessorPackages = (): Packages => projectReleasePatchVersionPackages(readPackages()).packageBytes;
const projectedCurrentPackages = (): Packages => projectReleaseVersionPackages(predecessorPackages()).packageBytes;
function wsFields(packages: Packages, patch: Record<string, string>): Packages {
  const text = packages["package-lock.json"].toString("utf8"), start = text.indexOf('"node_modules/ws": {'), end = text.indexOf("}", start);
  expect(start).toBeGreaterThan(-1); expect(end).toBeGreaterThan(start);
  const current = JSON.parse(text).packages["node_modules/ws"];
  let block = text.slice(start, end);
  for (const [field, value] of Object.entries(patch)) {
    const original = `"${field}": ${JSON.stringify(current[field])}`; expect(block).toContain(original);
    block = block.replace(original, `"${field}": ${JSON.stringify(value)}`);
  }
  return { ...packages, "package-lock.json": Buffer.from(text.slice(0, start) + block + text.slice(end)) };
}
function releasedPackages(): Packages {
  const packages = Object.fromEntries(Object.entries(projectedCurrentPackages()).map(([name, bytes]) => {
    const before = `"version": "${reviewedDevelopmentVersion}"`, after = `"version": "${authorizedReleaseVersion}"`;
    const text = bytes.toString("utf8");
    expect(text.split(before)).toHaveLength(name === "package.json" ? 2 : 3);
    return [name, Buffer.from(text.replaceAll(before, after))];
  }));
  return wsFields(packages, reviewedWsSecurityPatch.after);
}
function synthetic(versions: string[] = Array(3).fill(authorizedReleaseVersion)): Packages {
  const packageText = JSON.stringify({ name: "合成 fixture", version: versions[0], description: `Keep ${authorizedReleaseVersion} and ${reviewedDevelopmentVersion}`,
    extra: [{ version: authorizedReleaseVersion }], dependencies: { fixture: reviewedDevelopmentVersion } }, null, 3) + "\r\n";
  const lockText = JSON.stringify({ name: "fixture", version: versions[1], lockfileVersion: 3,
    packages: { "": { name: "fixture", version: versions[2] }, "node_modules/fixture": { version: authorizedReleaseVersion, integrity: "unchanged" },
      "node_modules/ws": { ...(versions.every(version => version === reviewedDevelopmentVersion) ? reviewedWsSecurityPatch.before : reviewedWsSecurityPatch.after), license: "MIT" } } }, null, 3) + "\r\n";
  return { "package.json": Buffer.from(packageText), "package-lock.json": Buffer.from(lockText) };
}

describe("strict release-version token projection", () => {
  it("changes only the three root versions and reviewed ws tokens, preserving other nested versions, strings, Unicode and formatting", () => {
    const packages = synthetic(), before = Object.fromEntries(Object.entries(packages).map(([name, bytes]) => [name, Buffer.from(bytes)]));
    const result = projectReleaseVersionPackages(packages);
    const expected = synthetic(Array(3).fill(reviewedDevelopmentVersion));
    expect(result.version).toBe(authorizedReleaseVersion); expect(result.packageBytes).toEqual(expected); expect(packages).toEqual(before);
    expect(JSON.parse(result.packageBytes["package-lock.json"].toString()).packages["node_modules/fixture"].version).toBe(authorizedReleaseVersion);
    expect(JSON.parse(result.packageBytes["package.json"].toString()).extra[0].version).toBe(authorizedReleaseVersion);
  });

  it("is an identity projection for the unchanged reviewed development version", () => {
    const packages = synthetic(Array(3).fill(reviewedDevelopmentVersion));
    expect(projectReleaseVersionPackages(packages).packageBytes).toEqual(packages);
  });

  it.each([1, 2, 3, 4, 5, 6])("rejects every mixed root-version combination: %s", mask => {
    const versions = Array.from({ length: 3 }, (_, index) => mask & 1 << index ? authorizedReleaseVersion : reviewedDevelopmentVersion);
    expect(() => projectReleaseVersionPackages(synthetic(versions))).toThrow(/must agree/);
  });

  it.each(["1.0.7", "1.0.6-local.7", "1.0.6-beta.1", "v1.0.6", "", 106])("rejects an unauthorized version: %s", version => {
    expect(() => projectReleaseVersionPackages(synthetic(Array(3).fill(version) as string[]))).toThrow(/exact reviewed/);
  });

  it.each(["missing-package", "extra-file", "missing-root", "missing-lock-root", "duplicate-package", "duplicate-lock-root", "duplicate-lock-packages", "escaped-version", "invalid-json", "invalid-utf8"])("rejects malformed or ambiguous projection input: %s", mutation => {
    const packages = synthetic();
    if (mutation === "missing-package") delete packages["package.json"];
    if (mutation === "extra-file") packages["other.json"] = Buffer.from("{}");
    if (mutation === "missing-root") packages["package.json"] = Buffer.from('{"nested":{"version":"1.0.6"}}');
    if (mutation === "missing-lock-root") packages["package-lock.json"] = Buffer.from('{"version":"1.0.6","packages":{"node_modules/fixture":{"version":"1.0.6"}}}');
    if (mutation === "duplicate-package") packages["package.json"] = Buffer.from('{"version":"1.0.6","version":"1.0.6"}');
    if (mutation === "duplicate-lock-root") packages["package-lock.json"] = Buffer.from('{"version":"1.0.6","packages":{"":{"version":"1.0.6","version":"1.0.6"}}}');
    if (mutation === "duplicate-lock-packages") packages["package-lock.json"] = Buffer.from('{"version":"1.0.6","packages":{},"packages":{"":{"version":"1.0.6"}}}');
    if (mutation === "escaped-version") packages["package.json"] = Buffer.from(packages["package.json"].toString().replace('"version": "1.0.6"', '"version": "1.0.\\u0036"'));
    if (mutation === "invalid-json") packages["package.json"] = Buffer.concat([packages["package.json"], Buffer.from("false")]);
    if (mutation === "invalid-utf8") packages["package.json"] = Buffer.concat([packages["package.json"], Buffer.from([0xff])]);
    expect(() => projectReleaseVersionPackages(packages)).toThrow();
  });
});

describe("immutable reviewed package byte proof", () => {
  it("keeps historical anchors but proves current bytes through the separately reviewed exact-hash security chain", () => {
    const prior = JSON.parse(fs.readFileSync(path.join(repository, "scripts/qa/ui-models-covers-transition-20261214.json"), "utf8"));
    expect(reviewedPackageHashes).toEqual(prior.packages);
    const result = verifyReleaseVersionTransition(readPackages());
    expect(result).toMatchObject({ proofKind: "reviewed-security-dependency-chain", historicalPackageChainPreserved: true,
      historicalPackageProjectionPreserved: false, releaseVersionChanged: true, formalReleaseApproved: true, securityPatchSeparatelyReviewed: true });
    expect(result.securityDependencyChanges).toContain("ws"); expect(result).not.toHaveProperty("dependenciesUnchanged"); expect(result).not.toHaveProperty("packageBytes");
    expect(result.historicalPackageHashes).toEqual(reviewedPackageHashes);
    for (const [name, bytes] of Object.entries(readPackages())) expect(sha(bytes), name).toBe(result.currentPackageHashes[name]);
    expect(sha(projectedCurrentPackages()["package-lock.json"])).not.toBe(reviewedPackageHashes["package-lock.json"]);
    expect(() => verifyHistoricalReleaseVersionTransition(predecessorPackages())).toThrow(/exceed the exact release-version/);
  });

  it("rejects an unpatched formal release and a patched local.6 pretending to be unchanged historical evidence", () => {
    expect(() => verifyReleaseVersionTransition(wsFields(releasedPackages(), reviewedWsSecurityPatch.before))).toThrow(/release requires the complete ws 8.23.0/);
    expect(() => verifyReleaseVersionTransition(wsFields(projectedCurrentPackages(), reviewedWsSecurityPatch.after))).toThrow(/only unchanged as historical evidence/);
  });

  it.each([1, 2, 3, 4, 5, 6])("rejects every partial ws security patch combination: %s", mask => {
    const patch = Object.fromEntries(Object.keys(reviewedWsSecurityPatch.before).map((field, index) => [field, (mask & 1 << index ? reviewedWsSecurityPatch.after : reviewedWsSecurityPatch.before)[field]]));
    expect(() => verifyReleaseVersionTransition(wsFields(releasedPackages(), patch))).toThrow(/partial or unknown patches/);
  });

  it.each([
    { version: "8.22.0" }, { version: "8.23.1" }, { resolved: "http://registry.npmjs.org/ws/-/ws-8.23.0.tgz" },
    { resolved: "https://example.invalid/ws-8.23.0.tgz" }, { integrity: reviewedWsSecurityPatch.before.integrity },
  ])("rejects an unreviewed ws version/source/integrity: %j", patch => {
    expect(() => verifyReleaseVersionTransition(wsFields(releasedPackages(), patch))).toThrow(/partial or unknown patches/);
  });

  it.each(["package-newline", "lock-newline", "package-format", "lock-format", "package-field", "lock-field", "package-extra-version", "lock-extra-version", "dependency", "locked-version", "ws-range", "ws-license", "script"])("rejects every other package byte change: %s", mutation => {
    const packages = releasedPackages();
    const change = (name: string, before: string, after: string) => {
      const text = packages[name].toString("utf8"); expect(text).toContain(before); packages[name] = Buffer.from(text.replace(before, after));
    };
    if (mutation === "package-newline") packages["package.json"] = Buffer.concat([packages["package.json"], Buffer.from("\n")]);
    if (mutation === "lock-newline") packages["package-lock.json"] = Buffer.concat([packages["package-lock.json"], Buffer.from("\n")]);
    if (mutation === "package-format") change("package.json", '  "name":', '   "name":');
    if (mutation === "lock-format") change("package-lock.json", '  "name":', '   "name":');
    if (mutation === "package-field") change("package.json", "{", '{"unreviewed":true,');
    if (mutation === "lock-field") change("package-lock.json", "{", '{"unreviewed":true,');
    if (mutation === "package-extra-version") change("package.json", "{", '{"unreviewed":{"version":"1.0.6"},');
    if (mutation === "lock-extra-version") change("package-lock.json", "{", '{"unreviewed":{"version":"1.0.6"},');
    if (mutation === "dependency") change("package.json", '"@assistant-ui/react": "0.15.40"', '"@assistant-ui/react": "0.15.41"');
    if (mutation === "locked-version") change("package-lock.json", '"version": "0.15.40"', '"version": "0.15.41"');
    if (mutation === "ws-range") change("package.json", '"ws": "^8.21.3"', '"ws": "^8.23.0"');
    if (mutation === "ws-license") packages["package-lock.json"] = wsFields(packages, { license: "unreviewed-license" })["package-lock.json"];
    if (mutation === "script") change("package.json", '"dev":', '"unreviewed-dev":');
    expect(() => verifyReleaseVersionTransition(packages)).toThrow(/exact reviewed security transition/);
  });

  it("does not let a caller supply replacement hashes or use a synthetic lock as reviewed evidence", () => {
    expect(() => verifyReleaseVersionTransition(synthetic())).toThrow(/exact reviewed security transition/);
    expect(() => verifyReleaseVersionTransition({ ...readPackages(), hashes: reviewedPackageHashes })).toThrow(/Exactly the two/);
  });

  it("audits exact historical predecessor files read-only without rewriting package or baseline evidence", () => {
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const).map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release audit must remain read-only"); }));
    try {
      const report = auditReleaseVersionTransition(repository);
      expect(report).toMatchObject({ fromVersion: reviewedDevelopmentVersion, historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false,
        securityPatchSeparatelyReviewed: true, historicalPackageHashes: reviewedPackageHashes, readOnly: true });
      expect(report.securityDependencyChanges).toContain("ws");
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
});
