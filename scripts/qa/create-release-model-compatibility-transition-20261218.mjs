import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releaseVideoReferenceVersionTransitionPath, reviewedReleaseVideoReferenceManifestSha256 } from "./release-video-reference-version-transition-20261218.mjs";
import { readModelCompatibilityBusinessSnapshot, verifyModelCompatibilityBusinessSnapshot, readModelCompatibilityOrdinary,
  modelCompatibilityTransitionPath, modelCompatibilityBeforePath, reviewedModelCompatibilityManifestSha256,
  reviewedModelCompatibilityBeforeSha256 } from "./model-compatibility-transition-20261218.mjs";
import { releaseModelCompatibilityVersionTransitionPath, projectModelCompatibilityReleaseVersionPackages,
  projectModelCompatibilityReleaseWorkflowBytes, modelCompatibilityReleaseWorkflowPaths,
  modelCompatibilityReleaseVerificationPaths } from "./release-model-compatibility-version-transition-20261218.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const previousVerifierPath = "scripts/qa/release-video-reference-version-transition-20261218.mjs";
const repairVerifierPath = "scripts/qa/model-compatibility-transition-20261218.mjs";
const previousGuard = "scripts/qa/release-video-reference-security-guard-20261218.mjs", adapterGuard = "scripts/qa/release-model-compatibility-security-guard-20261218.mjs";
const hooks = ["scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"];

/** Read-only proposal. Verifies the exact full frozen repair and dependency
 * inverse before emitting a new explicit authorization, never editing a pin. */
export function buildModelCompatibilityReleaseReview(root) {
  root = path.resolve(root); const read = name => readModelCompatibilityOrdinary(root, name);
  const current = readModelCompatibilityBusinessSnapshot(root), release = current.releaseSnapshot;
  const projectedPackages = projectModelCompatibilityReleaseVersionPackages(release.packageBytes).packageBytes;
  const rawRepair = JSON.parse(current.manifestBytes.toString("utf8"));
  const projectedHooks = Object.fromEntries(hooks.map(name => {
    const text = read(name).toString("utf8"), next = "../qa/release-model-compatibility-security-guard-20261218.mjs", previous = "../qa/release-video-reference-security-guard-20261218.mjs";
    assert.equal(text.split(next).length, 2); assert(!text.includes(previous));
    const bytes = Buffer.from(text.replace(next, previous)); assert.equal(sha(bytes), rawRepair.preservedEvidence[name]); return [name, bytes];
  }));
  const historical = { ...current, releaseSnapshot: { ...release, packageBytes: projectedPackages,
    routingBytes: { ...release.routingBytes, ...projectedHooks }, repairSnapshot: { ...release.repairSnapshot,
      evidenceBytes: { ...release.repairSnapshot.evidenceBytes, ...projectedHooks } } } };
  const repair = verifyModelCompatibilityBusinessSnapshot(historical);
  assert.equal(repair.currentSourceInventorySha256, "b27c776ad2c9d7e8c7a14943cf9d415182c861663a2013a49ed6645a55565339");
  const adapter = read(adapterGuard), priorGuardBytes = read(previousGuard), before = 'from "./release-video-reference-version-transition-20261218.mjs";', after = 'from "./release-model-compatibility-version-transition-20261218.mjs";';
  assert.equal(adapter.toString().split(after).length, 2); assert(!adapter.toString().includes(before));
  assert(Buffer.from(adapter.toString().replace(after, before)).equals(priorGuardBytes), "New guard must be a byte-exact single proof-import successor");
  const workflowBytes = Object.fromEntries(modelCompatibilityReleaseWorkflowPaths.map(name => [name, read(name)]));
  const previousWorkflows = projectModelCompatibilityReleaseWorkflowBytes(workflowBytes);
  const priorManifest = JSON.parse(release.manifestBytes.toString("utf8"));
  const manifest = { schemaVersion: 1, kind: "reviewed-model-compatibility-release-version-transition", reviewedOn: "2026-12-18",
    authorization: "After the complete HappyWan and official-model compatibility repair, live verification and regression validation, the user explicitly requested local replacement and publication. This separate release authorization approves only version 1.0.12, the frozen 544-file model-compatibility repair, the three root version tokens, and the enumerated unchanged-policy proof/probe routing for Windows and both native macOS architectures. The verify job alone receives complete Git history for tests of the fixed immutable Git-before input; packaging jobs, signing and native gates remain unchanged. It does not inherit prior permissions, change dependencies, weaken security or signing/native gates, authorize further paid generation or uploads, change identity/project/context, or rewrite historical proof bytes.",
    fromVersion: "1.0.11", releaseVersion: "1.0.12",
    authorizedTokens: { "package.json": [["version"]], "package-lock.json": [["version"], ["packages", "", "version"]] },
    previous: { manifestPath: releaseVideoReferenceVersionTransitionPath, manifestSha256: reviewedReleaseVideoReferenceManifestSha256,
      verifierPath: previousVerifierPath, verifierSha256: sha(read(previousVerifierPath)), packages: priorManifest.current.packages, publicationPermissionInherited: false },
    sourceRepair: { manifestPath: modelCompatibilityTransitionPath, manifestSha256: reviewedModelCompatibilityManifestSha256,
      verifierPath: repairVerifierPath, verifierSha256: sha(read(repairVerifierPath)), beforeFixturePath: modelCompatibilityBeforePath,
      beforeFixtureSha256: reviewedModelCompatibilityBeforeSha256, sourceInventorySha256: repair.currentSourceInventorySha256, sourceFileCount: 544,
      historicalRepairStagePublicationAuthorized: false, historicalRepairStageLocalReplacementAuthorized: false },
    security: { existingSemverPatchPreserved: true, dependencyBytesUnchanged: true, toolchainUnchanged: true, historicalRiskPolicyUnchanged: true,
      fullActualLiveAuditRequired: true, advisoryWaived: false, newSecurityPolicyAuthorized: false },
    releaseRouting: { previousGuard: { path: previousGuard, sha256: sha(priorGuardBytes) }, adapterGuard: { path: adapterGuard, sha256: sha(adapter),
      onlyChange: "Replace exactly one proof import with the separately authorized 1.0.12 release proof; every other security guard byte, fresh actual audit rule and signing/runtime policy is unchanged." },
      hooks: Object.fromEntries(hooks.map(name => [name, { beforeSha256: sha(projectedHooks[name]), afterSha256: sha(read(name)) }])),
      securityPolicyChangesAuthorized: false, historicalEvidenceRewritten: false },
    workflows: Object.fromEntries(modelCompatibilityReleaseWorkflowPaths.map(name => [name, { beforeSha256: sha(previousWorkflows[name]), afterSha256: sha(workflowBytes[name]),
      onlyChanges: "Select the separately authorized release proof, identical security adapter and current native acceptance runner; provide complete immutable Git history only to the verify job for fixed-before tests; retain all packaging jobs and other verification, signing, platform and publication conditions byte-for-byte." }])),
    nativePackageVerification: Object.fromEntries(modelCompatibilityReleaseVerificationPaths.map(name => [name, sha(read(name))])),
    current: { packages: Object.fromEntries(Object.entries(release.packageBytes).map(([name, bytes]) => [name, sha(bytes)])),
      publicationAuthorized: true, localReplacementAuthorized: true, dependencyOrBuildPolicyChangesAuthorized: false } };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
  return { manifestBytes, manifestSha256: sha(manifestBytes), sourceInventorySha256: repair.currentSourceInventorySha256 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), result = buildModelCompatibilityReleaseReview(root), args = process.argv.slice(2);
    if (args[0] === "--preview" && args.length === 1) console.log(JSON.stringify({ manifestSha256: result.manifestSha256, sourceInventorySha256: result.sourceInventorySha256 }, null, 2));
    else {
      assert.deepEqual(args, ["--write-reviewed-release", result.sourceInventorySha256], "Explicit frozen source inventory digest required; no implicit release authorization");
      const file = path.join(root, releaseModelCompatibilityVersionTransitionPath); assert(!fs.existsSync(file), "Never overwrite a frozen release proof");
      fs.writeFileSync(file, result.manifestBytes, { flag: "wx" });
      console.log(JSON.stringify({ manifestSha256: result.manifestSha256, sourceInventorySha256: result.sourceInventorySha256, reviewPinMustBeEditedSeparately: true }, null, 2));
    }
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
