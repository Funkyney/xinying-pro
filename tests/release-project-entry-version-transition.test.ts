import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditCurrentReleasePackageTransition, authorizedProjectEntryReleaseVersion, projectProjectEntryReleaseVersionPackages,
  projectReviewedProjectEntryReleasePackages, releaseProjectEntryVersionTransitionPath, reviewedReleaseProjectEntryManifestSha256,
  verifyCurrentReviewedReleasePackageManifest, verifyReleaseProjectEntryVersionTransition } from "../scripts/qa/release-project-entry-version-transition-20261216.mjs";
import { releaseLibraryVersionTransitionPath, verifyReleaseLibraryVersionTransition } from "../scripts/qa/release-library-version-transition-20261216.mjs";
import { releasePatchVersionTransitionPath } from "../scripts/qa/release-patch-version-transition.mjs";
import { securityDependencyTransitionPath } from "../scripts/qa/security-dependency-transition.mjs";
import { projectEntryWorkspaceBeforePath, projectEntryWorkspaceTransitionPath, readProjectEntryWorkspaceBusinessSnapshot } from "../scripts/qa/project-entry-workspace-transition-20261216.mjs";
import { createReviewed109ReleaseMirror } from "./helpers/project-entry-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, "..");
const history = createReviewed109ReleaseMirror(currentRepository);
const repository = history.root;
afterAll(() => history.cleanup());
const read = (name: string) => fs.readFileSync(path.join(repository, name));
const packages = (): Record<string, Buffer> => Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, read(name)]));
const manifestBytes = read(releaseProjectEntryVersionTransitionPath), manifest = JSON.parse(manifestBytes.toString("utf8"));
const libraryBytes = read(releaseLibraryVersionTransitionPath), patchBytes = read(releasePatchVersionTransitionPath), securityBytes = read(securityDependencyTransitionPath);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const check = (bytes = packages(), review = manifestBytes, library = libraryBytes, patch = patchBytes, security = securityBytes) => verifyReleaseProjectEntryVersionTransition(bytes, review, library, patch, security);
const synthetic = (versions: unknown[] = Array(3).fill(authorizedProjectEntryReleaseVersion)) => ({
  "package.json": Buffer.from(JSON.stringify({ version: versions[0], description: "Keep 1.0.9 与中文", extra: { version: "1.0.9" } }, null, 3) + "\r\n"),
  "package-lock.json": Buffer.from(JSON.stringify({ version: versions[1], packages: { "": { version: versions[2] }, "node_modules/example": { version: "1.0.9" } } }, null, 3) + "\r\n"),
});

describe("portable complete 1.0.9 publication proof", () => {
  it("does not inherit historical publication approval for the current material-detail source repair", () => {
    expect(() => auditCurrentReleasePackageTransition(currentRepository)).toThrow(/Source differs from the exact authorized project-entry repair/);
  });
  let temporaryRoot: string;
  beforeAll(() => {
    const source = readProjectEntryWorkspaceBusinessSnapshot(repository);
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-release-109-proof-"));
    const extraNames = [manifest.previous.verifierPath, manifest.patch.verifierPath, manifest.security.verifierPath, manifest.sourceRepair.verifierPath];
    const files = { ...source.sourceBytes, ...source.evidenceBytes,
      [projectEntryWorkspaceTransitionPath]: source.manifestBytes, [projectEntryWorkspaceBeforePath]: source.beforeBytes,
      [releaseProjectEntryVersionTransitionPath]: manifestBytes, [releaseLibraryVersionTransitionPath]: libraryBytes,
      [releasePatchVersionTransitionPath]: patchBytes, [securityDependencyTransitionPath]: securityBytes,
      ...Object.fromEntries(extraNames.map(name => [name, read(name)])), ...packages() };
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(temporaryRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes as Uint8Array);
    }
  });
  afterAll(() => {
    if (!temporaryRoot) return;
    if (path.dirname(temporaryRoot) !== os.tmpdir() || !path.basename(temporaryRoot).startsWith("xinying-release-109-proof-")) throw Error("Unexpected release proof cleanup target");
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });

  it("uses no Git history, artifacts, network or user account configuration", () => {
    for (const absent of [".git", "artifacts", "AppData", "config", "node_modules"]) expect(fs.existsSync(path.join(temporaryRoot, absent))).toBe(false);
    expect(auditCurrentReleasePackageTransition(temporaryRoot)).toMatchObject({ version: "1.0.9", currentSourceFiles: 542,
      projectEntrySourceRepairVerified: true, publicationAuthorized: true, localReplacementAuthorized: false });
  });

  it("rejects current source drift and unlisted files even if exact current packages remain unchanged", () => {
    const file = path.join(temporaryRoot, "src/main/main.ts"), original = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, "\n "); expect(() => auditCurrentReleasePackageTransition(temporaryRoot)).toThrow(/Source differs|source inventory/);
    } finally { fs.writeFileSync(file, original); }
    const extra = path.join(temporaryRoot, "src/unreviewed-release-input.ts");
    try {
      fs.writeFileSync(extra, "export const unreviewed = true;\n");
      expect(() => auditCurrentReleasePackageTransition(temporaryRoot)).toThrow(/inventory/);
    } finally { fs.unlinkSync(extra); }
  });

  it.each(["previous", "sourceRepair"])("rejects modified %s verifier bytes", key => {
    const file = path.join(temporaryRoot, manifest[key].verifierPath), original = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, "\n"); expect(() => auditCurrentReleasePackageTransition(temporaryRoot)).toThrow(/Exact previous\/source verifier bytes changed/);
    } finally { fs.writeFileSync(file, original); }
  });

  it("rejects a linked release root rather than following unreviewed inputs", () => {
    const linkedRoot = path.join(temporaryRoot, "linked-release-input");
    try {
      fs.symlinkSync(temporaryRoot, linkedRoot, "junction");
      expect(() => auditCurrentReleasePackageTransition(linkedRoot)).toThrow(/rejects links\/nonordinary inputs/);
    } finally { if (fs.existsSync(linkedRoot)) fs.unlinkSync(linkedRoot); }
  });
});

describe("independent exact 1.0.9 package/publication stage", () => {
  it("reverses only three root tokens, preserving nested versions, strings, Unicode and formatting", () => {
    const bytes = synthetic(), before = Object.fromEntries(Object.entries(bytes).map(([name, value]) => [name, Buffer.from(value)]));
    const projected = projectProjectEntryReleaseVersionPackages(bytes);
    expect(projected).toMatchObject({ version: "1.0.9", fromVersion: "1.0.8" });
    expect(projected.packageBytes).toEqual(synthetic(Array(3).fill("1.0.8"))); expect(bytes).toEqual(before);
    expect(JSON.parse(projected.packageBytes["package.json"].toString()).extra.version).toBe("1.0.9");
    expect(JSON.parse(projected.packageBytes["package-lock.json"].toString()).packages["node_modules/example"].version).toBe("1.0.9");
  });

  it.each(["1.0.8", "1.0.10", "1.0.9-beta.1", "v1.0.9", "", 109])("does not authorize any other old/future version: %s", version => {
    expect(() => projectProjectEntryReleaseVersionPackages(synthetic(Array(3).fill(version)))).toThrow(/exact authorized 1.0.9/);
  });
  it.each([1, 2, 3, 4, 5, 6])("rejects a partial root version change: %s", mask => {
    const versions = Array.from({ length: 3 }, (_, index) => mask & 1 << index ? "1.0.9" : "1.0.8");
    expect(() => projectProjectEntryReleaseVersionPackages(synthetic(versions))).toThrow(/exact authorized/);
  });

  it.each(["missing-package", "extra-file", "missing-root", "missing-lock-root", "duplicate-root", "duplicate-lock-root", "duplicate-nested", "escaped-version", "invalid-json", "invalid-utf8"])("rejects malformed/ambiguous input: %s", mutation => {
    const bytes: Record<string, Buffer> = synthetic();
    if (mutation === "missing-package") delete bytes["package.json"];
    if (mutation === "extra-file") bytes["unreviewed.json"] = Buffer.from("{}");
    if (mutation === "missing-root") bytes["package.json"] = Buffer.from('{"extra":{"version":"1.0.9"}}');
    if (mutation === "missing-lock-root") bytes["package-lock.json"] = Buffer.from('{"version":"1.0.9","packages":{}}');
    if (mutation === "duplicate-root") bytes["package.json"] = Buffer.from('{"version":"1.0.9","version":"1.0.9"}');
    if (mutation === "duplicate-lock-root") bytes["package-lock.json"] = Buffer.from('{"version":"1.0.9","packages":{"":{"version":"1.0.9","version":"1.0.9"}}}');
    if (mutation === "duplicate-nested") bytes["package.json"] = Buffer.from('{"version":"1.0.9","extra":{"x":1,"x":1}}');
    if (mutation === "escaped-version") bytes["package.json"] = Buffer.from(bytes["package.json"].toString().replace('"1.0.9"', '"1.0.\\u0039"'));
    if (mutation === "invalid-json") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from("false")]);
    if (mutation === "invalid-utf8") bytes["package.json"] = Buffer.concat([bytes["package.json"], Buffer.from([0xff])]);
    expect(() => projectProjectEntryReleaseVersionPackages(bytes)).toThrow();
  });

  it("pins exact current bytes before delegating to the unchanged 1.0.8/1.0.7/security chain", () => {
    const bytes = packages(), result = check(bytes);
    expect(sha(manifestBytes)).toBe(reviewedReleaseProjectEntryManifestSha256);
    const projected = projectReviewedProjectEntryReleasePackages(bytes, manifestBytes, libraryBytes, patchBytes, securityBytes);
    expect(result).toMatchObject({ version: "1.0.9", fromVersion: "1.0.8", exactCurrentPackageBytesVerified: true,
      projectEntryVersionProofKind: "reviewed-1.0.9-root-version-token-inverse-projection", onlyThreeRootVersionTokensChanged: true,
      dependencyBytesUnchangedFromReviewedSecurityStage: true, packageVersionApproved: true, sourceRepairProofRequired: true,
      publicationAuthorized: true, localReplacementAuthorized: false, installationAndPublicationAuthorized: false });
    expect(result.currentPackageHashes).toEqual(Object.fromEntries(Object.entries(bytes).map(([name, value]) => [name, sha(value)])));
    expect(verifyReleaseLibraryVersionTransition(projected.packageBytes, libraryBytes, patchBytes, securityBytes).version).toBe("1.0.8");
    expect(() => verifyReleaseLibraryVersionTransition(bytes, libraryBytes, patchBytes, securityBytes)).toThrow(/exact authorized 1.0.8/);
    expect(() => check(projected.packageBytes)).toThrow(/exact authorized 1.0.9/);
    expect(() => check(synthetic())).toThrow(/exact reviewed 1.0.9/);
  });

  it.each(["package-field", "lock-field", "script", "dependency", "locked-version", "override", "newline", "whitespace"])("does not grant any other package change: %s", mutation => {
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
    expect(() => check(bytes)).toThrow(/exact reviewed 1.0.9/);
    expect(() => projectReviewedProjectEntryReleasePackages(bytes, manifestBytes, libraryBytes, patchBytes, securityBytes)).toThrow();
  });

  it.each(["authorization", "after-hash", "before-hash", "repair-approval", "repair-digest", "local-replacement", "dependency-policy", "whitespace"])("rejects edits to independently reviewed authorization: %s", mutation => {
    const changed = structuredClone(manifest);
    if (mutation === "authorization") changed.authorization += " Unreviewed extension.";
    if (mutation === "after-hash") changed.current.packages["package.json"] = "0".repeat(64);
    if (mutation === "before-hash") changed.previous.packages["package.json"] = "0".repeat(64);
    if (mutation === "repair-approval") changed.sourceRepair.historicalRepairStageReleaseApproval = true;
    if (mutation === "repair-digest") changed.sourceRepair.sourceInventorySha256 = "0".repeat(64);
    if (mutation === "local-replacement") changed.current.localReplacementAuthorized = true;
    if (mutation === "dependency-policy") changed.current.dependencyOrBuildPolicyChangesAuthorized = true;
    const bytes = mutation === "whitespace" ? Buffer.concat([manifestBytes, Buffer.from("\n")]) : Buffer.from(JSON.stringify(changed, null, 2) + "\n");
    expect(() => check(packages(), bytes)).toThrow(/1.0.9 version manifest bytes changed/);
  });

  it("rejects altered old manifests rather than silently reapproving historical evidence", () => {
    expect(() => check(packages(), manifestBytes, Buffer.concat([libraryBytes, Buffer.from("\n")]))).toThrow(/1.0.8 version manifest bytes changed/);
    expect(() => check(packages(), manifestBytes, libraryBytes, Buffer.concat([patchBytes, Buffer.from("\n")]))).toThrow(/patch-version manifest bytes changed/);
    expect(() => check(packages(), manifestBytes, libraryBytes, patchBytes, Buffer.concat([securityBytes, Buffer.from("\n")]))).toThrow(/security transition manifest bytes changed/);
  });

  it("supplies exact new package/build metadata without filesystem reads when manifests are supplied", () => {
    const bytes = packages(), spy = vi.spyOn(fs, "readFileSync");
    try {
      expect(verifyCurrentReviewedReleasePackageManifest(bytes["package.json"], manifestBytes, libraryBytes, patchBytes, securityBytes)).toMatchObject({
        packageSha256: sha(bytes["package.json"]), package: { version: "1.0.9" }, build: JSON.parse(bytes["package.json"].toString()).build });
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  it("changes precisely the release-security guard import, preserving every other byte and security rule", () => {
    const oldImport = 'from "./release-library-version-transition-20261216.mjs";', newImport = 'from "./release-project-entry-version-transition-20261216.mjs";';
    const bytes = read("scripts/qa/release-security-guard.mjs"), text = bytes.toString("utf8");
    expect(text.split(newImport)).toHaveLength(2); expect(text).not.toContain(oldImport);
    expect(sha(Buffer.from(text.replace(newImport, oldImport), "utf8"))).toBe("abf5a811d4ac8d2b10df50f9ecfd4a8be65347598361b766912cf7fa71bab3af");
  });

  it("checks all new source through its independent repair proof before approving publication, without writes", () => {
    const source = JSON.parse(read(projectEntryWorkspaceTransitionPath).toString("utf8"));
    expect(source.after.installationOrPublicationApproved).toBe(false); expect(source.boundaries.installationOrPublicationApproved).toBe(false);
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Release verification must remain read-only"); }));
    try {
      expect(auditCurrentReleasePackageTransition(repository)).toMatchObject({ version: "1.0.9", readOnly: true, formalReleaseApproved: true,
        projectEntrySourceRepairVerified: true, currentSourceFiles: 542, historicalRepairStagePreserved: true,
        historicalRepairStageReleaseApproval: false, publicationAuthorized: true, localReplacementAuthorized: false });
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
});
