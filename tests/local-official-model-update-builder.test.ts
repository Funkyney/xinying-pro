import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { artifactRoot, candidateVersion, compiledRoot, expectedInstalledProgramFiles, installRoot, installedVersion,
  modelUpdateBaseReviewPath, modelUpdateBuildApprovalPath, modelUpdatePermissions, modelUpdateSourceVerifierPath,
  proposeOfficialModelUpdateBase, proposeOfficialModelUpdateBuildApproval, reviewedOfficialModelUpdateBaseManifestSha256,
  reviewedOfficialModelUpdateBuildApprovalSha256, reviewedOfficialModelUpdateSourceVerifierSha256, sourceBaselineVersion,
  summarizeOfficialModelUpdateBase, verifyOfficialModelUpdateBaseReview, verifyOfficialModelUpdateBuildApproval,
  verifyOfficialModelUpdateProgramDelta, verifyOfficialModelUpdateCandidatePins,
} from "../scripts/packaging/local-official-model-update-20261223.mjs";

const hash = "a".repeat(64), root = path.resolve(import.meta.dirname, "..");
const packageIdentity = () => ({ name: "xinying-director", version: "1.0.13", main: "dist-electron/main/main.js", appPackageSha256: "d".repeat(64) });
const inspected = () => ({ sourceBaselineVersion: "1.0.14", installedVersion: "1.0.13", candidateVersion: "1.0.13",
  installedSourceCorrespondence: "not-established-by-package-version", baseProgram: { fileCount: 3768, inventorySha256: hash,
    asarSha256: "b".repeat(64), exeSha256: "c".repeat(64), packageIdentity: packageIdentity() } });
const base = () => proposeOfficialModelUpdateBase(inspected()).review;

describe("independent model-update candidate scaffold, no inherited old diagnostic approval", () => {
  it("separates source14 from actual package13 and starts every operation permission and review pin empty", () => {
    expect([sourceBaselineVersion, installedVersion, candidateVersion]).toEqual(["1.0.14", "1.0.13", "1.0.13"]);
    expect(expectedInstalledProgramFiles).toBe(3768);
    expect(compiledRoot).toBe("C:\\Users\\liam\\.codex\\worktrees\\official-receipt-audit-20261223\\xinying-director");
    expect(artifactRoot).toBe(path.join(root, "artifacts/local-official-model-update-20261223"));
    expect(modelUpdateBaseReviewPath).toBe("scripts/qa/local-official-model-update-base-20261223.json");
    expect(modelUpdateBuildApprovalPath).toBe("scripts/qa/local-official-model-update-build-approval-20261223.json");
    expect(modelUpdateSourceVerifierPath).toBe("scripts/qa/official-model-update-source-transition-20261223.mjs");
    for (const value of [reviewedOfficialModelUpdateBaseManifestSha256, reviewedOfficialModelUpdateBuildApprovalSha256, reviewedOfficialModelUpdateSourceVerifierSha256]) expect(value === "" || /^[a-f0-9]{64}$/.test(value)).toBe(true);
    expect(Object.values(modelUpdatePermissions).every(value => value === false)).toBe(true);
    expect(verifyOfficialModelUpdateBaseReview(base())).toMatchObject({ installRoot, installedSourceCorrespondence: "not-established-by-package-version", authorization: modelUpdatePermissions });
  });
  it.each(["version", "source-version", "install-root", "source-guess", "count", "package", "missing-hash", "build", "replace", "publish", "version-permission", "credentials", "upload", "old-evidence"])("rejects an altered installed-base proposal: %s", mutation => {
    const value: any = base();
    if (mutation === "version") value.version = "1.0.14";
    if (mutation === "source-version") value.sourceBaselineVersion = "1.0.13";
    if (mutation === "install-root") value.installRoot = root;
    if (mutation === "source-guess") value.installedSourceCorrespondence = "1.0.14-assumed";
    if (mutation === "count") value.baseProgram.fileCount--;
    if (mutation === "package") value.baseProgram.packageIdentity.version = "1.0.14";
    if (mutation === "missing-hash") delete value.baseProgram.exeSha256;
    const flag = { build: "candidateBuildApproved", replace: "localReplacementAuthorized", publish: "publicationAuthorized",
      "version-permission": "versionChangeAuthorized", credentials: "credentialsOrProfileAccessAuthorized", upload: "generationOrUploadAuthorized" }[mutation];
    if (flag) value.authorization[flag] = true;
    if (mutation === "old-evidence") value.legacyEvidence = { candidateBuildApproved: true };
    expect(() => verifyOfficialModelUpdateBaseReview(value)).toThrow();
  });
  it("makes deterministic base and build-approval proposals from explicit input without reading installed files or writing", () => {
    const reader = vi.spyOn(fs, "readFileSync"), writer = vi.spyOn(fs, "writeFileSync");
    try {
      const proposal = proposeOfficialModelUpdateBase(inspected()); expect(proposal).toEqual(proposeOfficialModelUpdateBase(inspected()));
      const approval = proposeOfficialModelUpdateBuildApproval(proposal.manifestSha256);
      expect(approval).toMatchObject({ proposalOnly: true, candidateBuildApproved: false, localReplacementAuthorized: false, publicationAuthorized: false, uploads: 0, generations: 0 });
      expect(approval.review.authorization).toEqual(modelUpdatePermissions);
      expect(() => verifyOfficialModelUpdateBuildApproval(approval.review, proposal.manifestSha256)).toThrow();
      const independentlyReviewed = { ...approval.review, authorization: { ...modelUpdatePermissions, candidateBuildApproved: true } };
      expect(verifyOfficialModelUpdateBuildApproval(independentlyReviewed, proposal.manifestSha256)).toEqual(independentlyReviewed);
      expect(() => verifyOfficialModelUpdateBuildApproval(independentlyReviewed, "f".repeat(64))).toThrow();
      expect(() => verifyOfficialModelUpdateBuildApproval({ ...independentlyReviewed, kind: "reviewed-submission-receipt-diagnostic-base-20261223" }, proposal.manifestSha256)).toThrow();
      expect(reader).not.toHaveBeenCalled(); expect(writer).not.toHaveBeenCalled();
    } finally { reader.mockRestore(); writer.mockRestore(); }
  });
  it("rejects empty independent pins purely, without ever invoking a real candidate build or installed-program reads", () => {
    const writer = vi.spyOn(fs, "writeFileSync"), mkdir = vi.spyOn(fs, "mkdirSync"), copier = vi.spyOn(fs, "copyFileSync");
    try {
      const complete = { baseManifestSha256: hash, buildApprovalSha256: "b".repeat(64), sourceVerifierSha256: "c".repeat(64) };
      for (const name of Object.keys(complete)) expect(() => verifyOfficialModelUpdateCandidatePins({ ...complete, [name]: "" })).toThrow("not pinned");
      expect(verifyOfficialModelUpdateCandidatePins(complete)).toBe(true);
      expect(writer).not.toHaveBeenCalled(); expect(mkdir).not.toHaveBeenCalled(); expect(copier).not.toHaveBeenCalled();
    } finally { writer.mockRestore(); mkdir.mockRestore(); copier.mockRestore(); }
  });
  it("pins only generic helpers and preserves the exact-byte/fuse/signature protections, with no install or launch action", () => {
    const source = fs.readFileSync(path.join(root, "scripts/packaging/local-official-model-update-20261223.mjs"), "utf8");
    expect(source).toContain("0f1b7f0d461b7bed4877a40cff359f05ed183eb30f792d87dc51c77adad3d01c");
    expect(source).toContain("149c17eb49adebf810aa42e6503ddf4d369d982526944a4416439dd622dbbbbb");
    expect(source).toContain("auditOfficialModelUpdateSource(compiledRoot)"); expect(source).toContain("patchIntegrityBytes(originalExe");
    expect(source).toContain("fuses.getCurrentFuseWire"); expect(source).toContain("verifyProgramDelta(before, after)");
    expect(source).not.toMatch(/from ["'][^"']*local-submission-receipt-diagnostic|legacyCandidateEvidencePath|reviewedDiagnosticBaseManifestSha256|Start-Process|Stop-Process|taskkill|--install|--launch/);
    const prepare = source.slice(source.indexOf("export function prepareBuildTree()"), source.indexOf("function copyTree"));
    expect(prepare).not.toMatch(/copyFile|writeFile|mkdir|execFile/);
  });
});

describe("complete model-update runtime/native inventory permits only ASAR and the existing PE integrity hash", () => {
  const before = [{ path: "resources/app.asar", bytes: 10, sha256: "a".repeat(64) }, { path: "resources/native.dll", bytes: 20, sha256: "b".repeat(64) },
    { path: "心影Pro.exe", bytes: 30, sha256: "c".repeat(64) }];
  const after = () => before.map(item => item.path === "resources/native.dll" ? { ...item } : { ...item, sha256: "d".repeat(64) });
  it("preserves package identity and every non-target program entry", () => {
    expect(verifyOfficialModelUpdateProgramDelta(before, after())).toEqual(["resources/app.asar", "心影Pro.exe"]);
    expect(summarizeOfficialModelUpdateBase(before, packageIdentity())).toMatchObject({ fileCount: 3, packageIdentity: packageIdentity() });
  });
  it.each(["native", "added", "removed", "no-exe-change"])("rejects %s", kind => {
    const value = after(); if (kind === "native") value[1].sha256 = hash;
    if (kind === "added") value.push({ path: "unexpected.dll", bytes: 1, sha256: hash });
    if (kind === "removed") value.splice(1, 1); if (kind === "no-exe-change") value[2] = { ...before[2] };
    expect(() => verifyOfficialModelUpdateProgramDelta(before, value)).toThrow();
  });
});
