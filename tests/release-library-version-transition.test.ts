import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditCurrentReleasePackageTransition, authorizedLibraryReleaseVersion, projectLibraryReleaseVersionPackages,
  projectReviewedLibraryReleasePackages, releaseLibraryVersionTransitionPath, reviewedReleaseLibraryManifestSha256,
  verifyCurrentReviewedReleasePackageManifest, verifyReleaseLibraryVersionTransition } from "../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath, verifyReleasePatchVersionTransition } from "../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../scripts/qa/security-dependency-transition.mjs";
import { materialLibraryBeforePath, materialLibraryTransitionPath, readMaterialLibraryBusinessSnapshot } from "../scripts/qa/material-library-transition-20261216.mjs";
import { createReviewed108ReleaseMirror } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewed108ReleaseMirror(currentRepository);
const repository = history.root; // Approved successor projected to exact historical 1.0.8 source and packages.
afterAll(history.cleanup);
const read = (name: string) => fs.readFileSync(path.join(repository, name));
const packages = () => Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, read(name)]));
const manifestBytes = read(releaseLibraryVersionTransitionPath), manifest = JSON.parse(manifestBytes.toString("utf8"));
const patchBytes = read(releasePatchVersionTransitionPath), securityBytes = read(securityDependencyTransitionPath);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const check = (bytes = packages(), review = manifestBytes, patch = patchBytes, security = securityBytes) => verifyReleaseLibraryVersionTransition(bytes, review, patch, security);
const synthetic = (versions: unknown[] = Array(3).fill(authorizedLibraryReleaseVersion)) => ({
  "package.json": Buffer.from(JSON.stringify({ version: versions[0], description: "Keep 1.0.8 与中文", extra: { version: "1.0.8" } }, null, 3) + "\r\n"),
  "package-lock.json": Buffer.from(JSON.stringify({ version: versions[1], packages: { "": { version: versions[2] }, "node_modules/example": { version: "1.0.8" } } }, null, 3) + "\r\n"),
});

describe("independent 1.0.8 exact package-version release stage", () => {
  it("does not approve the actual 1.0.10 successor as an unchanged 1.0.8 release", () => {
    const current = Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, fs.readFileSync(path.join(currentRepository, name))]));
    expect(() => verifyReleaseLibraryVersionTransition(current, manifestBytes, patchBytes, securityBytes)).toThrow(/exact authorized 1.0.8/);
    expect(() => auditCurrentReleasePackageTransition(currentRepository)).toThrow(/exact authorized 1.0.8/);
  });

  it("reverses only three root tokens without changing nested versions, dependency strings or formatting", () => {
    const bytes = synthetic(), before = Object.fromEntries(Object.entries(bytes).map(([name, bytes]) => [name, Buffer.from(bytes)]));
    const projected = projectLibraryReleaseVersionPackages(bytes);
    expect(projected).toMatchObject({ version: "1.0.8", fromVersion: "1.0.7" });
    expect(projected.packageBytes).toEqual(synthetic(Array(3).fill("1.0.7")));
    expect(bytes).toEqual(before);
    expect(JSON.parse(projected.packageBytes["package.json"].toString()).extra.version).toBe("1.0.8");
    expect(JSON.parse(projected.packageBytes["package-lock.json"].toString()).packages["node_modules/example"].version).toBe("1.0.8");
  });

  it.each(["1.0.7", "1.0.9", "1.0.8-beta.1", "v1.0.8", "", 108])("never authorizes an arbitrary old or future version: %s", version => {
    expect(() => projectLibraryReleaseVersionPackages(synthetic(Array(3).fill(version)))).toThrow(/exact authorized 1.0.8/);
  });
  it.each([1, 2, 3, 4, 5, 6])("rejects a partial root version change: %s", mask => {
    const versions = Array.from({ length: 3 }, (_, index) => mask & 1 << index ? "1.0.8" : "1.0.7");
    expect(() => projectLibraryReleaseVersionPackages(synthetic(versions))).toThrow(/exact authorized/);
  });

  it.each(["missing-package", "extra-file", "missing-root", "duplicate-root", "duplicate-lock-root", "duplicate-nested", "escaped-version", "invalid-json", "invalid-utf8"])("rejects malformed or ambiguous JSON paths: %s", mutation => {
    const bytes: Record<string, Buffer> = synthetic();
    if (mutation === "missing-package") delete bytes["package.json"];
    if (mutation === "extra-file") bytes["unreviewed.json"] = Buffer.from("{}");
    if (mutation === "missing-root") bytes["package.json"] = Buffer.from('{"extra":{"version":"1.0.8"}}');
    if (mutation === "duplicate-root") bytes["package.json"] = Buffer.from('{"version":"1.0.8","version":"1.0.8"}');
    if (mutation === "duplicate-lock-root") bytes["package-lock.json"] = Buffer.from('{"version":"1.0.8","packages":{"":{"version":"1.0.8","version":"1.0.8"}}}');
    if (mutation === "duplicate-nested") bytes["package.json"] = Buffer.from('{"version":"1.0.8","extra":{"x":1,"x":1}}');
    if (mutation === "escaped-version") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"1.0.8"', '"1.0.\\u0038"'));
    if (mutation === "invalid-json") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from("false")]);
    if (mutation === "invalid-utf8") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from([0xff])]);
    expect(() => projectLibraryReleaseVersionPackages(bytes)).toThrow();
  });

  it("pins exact 1.0.8 bytes and passes only their exact predecessor to unchanged 1.0.7 and security gates", () => {
    const bytes = packages(), result = check(bytes);
    expect(sha(manifestBytes)).toBe(reviewedReleaseLibraryManifestSha256);
    const projected = projectReviewedLibraryReleasePackages(bytes, manifestBytes, patchBytes, securityBytes);
    expect(result).toMatchObject({ version: "1.0.8", fromVersion: "1.0.7", exactCurrentPackageBytesVerified: true,
      libraryVersionProofKind: "reviewed-1.0.8-root-version-token-inverse-projection", onlyThreeRootVersionTokensChanged: true,
      dependencyBytesUnchangedFromReviewedSecurityStage: true, packageVersionApproved: true, sourceRepairProofRequired: true,
      installationAndPublicationAuthorized: true });
    expect(result.currentPackageHashes).toEqual(Object.fromEntries(Object.entries(bytes).map(([name, bytes]) => [name, sha(bytes)])));
    expect(verifyReleasePatchVersionTransition(projected.packageBytes, patchBytes, securityBytes).version).toBe("1.0.7");
    expect(() => verifyReleasePatchVersionTransition(bytes, patchBytes, securityBytes)).toThrow(/exact authorized 1.0.7/);
    expect(() => check(synthetic())).toThrow(/exact reviewed 1.0.8/);
  });

  it.each(["package-field", "lock-field", "script", "dependency", "locked-version", "override", "newline", "whitespace"])("rejects any other package or dependency byte change: %s", mutation => {
    const bytes = packages();
    const change = (name: string, before: string, after: string) => { const text = bytes[name].toString("utf8"); expect(text).toContain(before); bytes[name] = Buffer.from(text.replace(before, after)); };
    if (mutation === "package-field") change("package.json", '"private": true', '"private": false');
    if (mutation === "lock-field") change("package-lock.json", '"lockfileVersion": 3', '"lockfileVersion": 2');
    if (mutation === "script") change("package.json", '"dev":', '"unreviewed-dev":');
    if (mutation === "dependency") change("package.json", '"@assistant-ui/react": "0.15.40"', '"@assistant-ui/react": "0.15.41"');
    if (mutation === "locked-version") change("package-lock.json", '"version": "43.9.2"', '"version": "43.4.1"');
    if (mutation === "override") change("package.json", '"node-gyp": "13.2.0"', '"node-gyp": "12.4.0"');
    if (mutation === "newline") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from("\n")]);
    if (mutation === "whitespace") change("package-lock.json", '  "name":', '   "name":');
    expect(() => check(bytes)).toThrow(/exact reviewed 1.0.8/);
    expect(() => projectReviewedLibraryReleasePackages(bytes, manifestBytes, patchBytes, securityBytes)).toThrow();
  });

  it.each(["authorization", "after-hash", "before-hash", "repair-approval", "repair-digest", "dependency-policy", "whitespace"])("refuses edits to the independently reviewed release manifest: %s", mutation => {
    const changed = structuredClone(manifest);
    if (mutation === "authorization") changed.authorization += " Unreviewed extension.";
    if (mutation === "after-hash") changed.current.packages["package.json"] = "0".repeat(64);
    if (mutation === "before-hash") changed.previous.packages["package.json"] = "0".repeat(64);
    if (mutation === "repair-approval") changed.sourceRepair.historicalRepairStageReleaseApproval = true;
    if (mutation === "repair-digest") changed.sourceRepair.sourceInventorySha256 = "0".repeat(64);
    if (mutation === "dependency-policy") changed.current.dependencyOrBuildPolicyChangesAuthorized = true;
    const bytes = mutation === "whitespace" ? Buffer.concat([manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(changed, null, 2) + "\n");
    expect(() => check(packages(), bytes)).toThrow(/1.0.8 version manifest bytes changed/);
  });

  it("keeps old package/security declarations strict and rejects altered original evidence", () => {
    expect(() => check(packages(), manifestBytes, Buffer.concat([patchBytes, Buffer.from("\n")]))).toThrow(/patch-version manifest bytes changed/);
    expect(() => check(packages(), manifestBytes, patchBytes, Buffer.concat([securityBytes, Buffer.from("\n")]))).toThrow(/security transition manifest bytes changed/);
  });

  it("provides exact new root package/build metadata without filesystem reads when all manifests are supplied", () => {
    const bytes = packages(), spy = vi.spyOn(fs, "readFileSync");
    try {
      expect(verifyCurrentReviewedReleasePackageManifest(bytes["package.json"], manifestBytes, patchBytes, securityBytes)).toMatchObject({
        packageSha256: sha(bytes["package.json"]), package: { version: "1.0.8" }, build: JSON.parse(bytes["package.json"].toString()).build });
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  it("approves the separately authorized release without rewriting repair-only historical evidence", () => {
    const repair = JSON.parse(read(materialLibraryTransitionPath).toString("utf8"));
    expect(repair.after).toMatchObject({ packageVersion: "1.0.7", releaseApproved: false });
    expect(repair.boundaries.installationOrPublicationApproved).toBe(false);
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release proof must remain read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(repository)).toMatchObject({ version: "1.0.8", readOnly: true, formalReleaseApproved: true,
        materialSourceRepairVerified: true, historicalRepairStagePreserved: true, historicalRepairStageReleaseApproval: false });
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
});

describe("portable complete 1.0.8 release proof", () => {
  let temporaryRoot: string;
  const material = readMaterialLibraryBusinessSnapshot(repository);
  beforeAll(() => {
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-release-108-proof-"));
    const extraNames = [manifest.previous.verifierPath, manifest.security.verifierPath, manifest.sourceRepair.verifierPath];
    const files = { ...material.sourceBytes, ...material.evidenceBytes,
      [materialLibraryTransitionPath]: material.manifestBytes, [materialLibraryBeforePath]: material.beforeBytes,
      [releaseLibraryVersionTransitionPath]: manifestBytes, [releasePatchVersionTransitionPath]: patchBytes,
      [securityDependencyTransitionPath]: securityBytes, ...Object.fromEntries(extraNames.map(name => [name, read(name)])), ...packages() };
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array);
    }
  }, 30_000);
  afterAll(() => {
    if (!temporaryRoot) return;
    if (path.dirname(temporaryRoot) !== os.tmpdir() || !path.basename(temporaryRoot).startsWith("xinying-release-108-proof-")) throw Error("Unexpected release proof cleanup target");
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });
  it("needs neither Git history, private artifacts nor user account state", () => {
    for (const absent of [".git", "artifacts", "AppData", "config"]) expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditCurrentReleasePackageTransition(temporaryRoot)).toMatchObject({ version: "1.0.8", materialSourceRepairVerified: true });
  });
  it("rejects source drift even when package bytes still match", () => {
    const file = path.join(temporaryRoot, "src/main/main.ts"), original = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, "\n ");
      expect(() => auditCurrentReleasePackageTransition(temporaryRoot)).toThrow(/Source differs from the exact authorized material-library repair/);
    } finally { fs.writeFileSync(file, original); }
  });
  it("rejects a modified prior verifier and a linked input root", () => {
    const verifier = path.join(temporaryRoot, manifest.previous.verifierPath), original = fs.readFileSync(verifier);
    try {
      fs.appendFileSync(verifier, "\n");
      expect(() => auditCurrentReleasePackageTransition(temporaryRoot)).toThrow(/Exact previous verifier bytes changed/);
    } finally { fs.writeFileSync(verifier, original); }
    const linkedRoot = path.join(temporaryRoot, "linked-release-input");
    try {
      fs.symlinkSync(temporaryRoot, linkedRoot, "junction");
      expect(() => auditCurrentReleasePackageTransition(linkedRoot)).toThrow(/rejects links\/nonordinary inputs/);
    } finally { if (fs.existsSync(linkedRoot)) fs.unlinkSync(linkedRoot); }
  });
});
