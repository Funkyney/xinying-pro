import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releaseVideoReferenceVersionTransitionPath, reviewedReleaseVideoReferenceManifestSha256,
  verifyReleaseVideoReferenceVersionTransition, verifyCurrentReviewedReleasePackageManifest as verifyPreviousPackageManifest
} from "./release-video-reference-version-transition-20261218.mjs";
import { modelCompatibilityTransitionPath, modelCompatibilityBeforePath, reviewedModelCompatibilityManifestSha256,
  reviewedModelCompatibilityBeforeSha256, readModelCompatibilityBusinessSnapshot, verifyModelCompatibilityBusinessSnapshot,
  readModelCompatibilityOrdinary } from "./model-compatibility-transition-20261218.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const releaseModelCompatibilityVersionTransitionPath = "scripts/qa/release-model-compatibility-version-transition-20261218.json";
export const reviewedReleaseModelCompatibilityManifestSha256 = "1462d1ad24b6300d40bf23b1eb684638ec5de4241f51c7161d28c0acdea4fd43";
export const reviewedModelCompatibilityFromVersion = "1.0.11";
export const authorizedModelCompatibilityReleaseVersion = "1.0.12";
const previousPackages = Object.freeze({ "package.json": "8c49897bf7efaff6362dbf3b9786b5fde2e386ab8f484e8a961804007e5ac0e5",
  "package-lock.json": "4b7de6f3d7200ed36e2f5ab492d80a3350e3375c2ef2365449877054c1a3077a" });
const previousVerifier = { path: "scripts/qa/release-video-reference-version-transition-20261218.mjs", sha256: "71937ab084bf35609f082b977333a5eab2afafe79571437f3f086811ee95e70b" };
const repairVerifier = { path: "scripts/qa/model-compatibility-transition-20261218.mjs", sha256: "6d554b676fd14fe9668102214c3a5b3815e322f4f1deac76293279c5e3df0611" };
const previousGuard = "scripts/qa/release-video-reference-security-guard-20261218.mjs";
const adapterGuard = "scripts/qa/release-model-compatibility-security-guard-20261218.mjs";
const previousGuardHash = "81a71d527f0381c77ad93f17d90870990ed5f4ac540d516c7a1e42097bab0743";
const sourceInventoryHash = "b27c776ad2c9d7e8c7a14943cf9d415182c861663a2013a49ed6645a55565339";
const hookNames = ["scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"];
export const modelCompatibilityReleaseWorkflowPaths = [".github/workflows/ci.yml", ".github/workflows/release.yml"];
export const modelCompatibilityReleaseVerificationPaths = ["scripts/fixtures/model-compatibility-material-detail-release-20261218.cjs",
  "scripts/fixtures/model-compatibility-release-20261218.cjs", "scripts/fixtures/model-compatibility-video-reference-release-20261218.cjs",
  "scripts/verify-model-compatibility-release-20261218.mjs"];
const historicalWorkflowHashes = { ".github/workflows/ci.yml": "e9084544df6abe3916353d13b5c2b31934d13646429ddfb1f0205757d5b31e8f",
  ".github/workflows/release.yml": "780ac4f065d5f891cfd7834e640b956992f462803f7c1271209fd8f38e0f32ad" };
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const keys = object => Object.keys(object).sort();
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"]];

/** Parse only exact root-version token locations. Unrelated whitespace,
 * escaped tokens, duplicate keys and every dependency byte stay guarded. */
function versionTokens(bytes, name) {
  assert(bytes instanceof Uint8Array, `Package bytes required: ${name}`);
  const original = Buffer.from(bytes), text = original.toString("utf8");
  assert(original.equals(Buffer.from(text, "utf8")), `Invalid UTF-8 package bytes: ${name}`); JSON.parse(text);
  const wanted = new Set(targets(name).map(parts => JSON.stringify(parts))), found = new Map(); let index = 0;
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
      index++; whitespace(); const seen = new Set();
      while (text[index] !== "}") {
        const property = string().value; assert(!seen.has(property), `Duplicate JSON key in ${name}: ${property}`); seen.add(property);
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
  value([]); whitespace(); assert.equal(index, text.length); assert.equal(found.size, wanted.size, `Exact root version tokens required: ${name}`);
  for (const token of found.values()) {
    assert.equal(token.value, authorizedModelCompatibilityReleaseVersion, "Only the exact authorized 1.0.12 model-compatibility release version is accepted");
    assert.equal(text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized version token formatting changed: ${name}`);
  }
  return { text, tokens: [...found.values()] };
}
export function projectModelCompatibilityReleaseVersionPackages(packageBytes) {
  assert.deepEqual(keys(packageBytes), keys(previousPackages), "Exactly the two reviewed package files are required");
  return { version: authorizedModelCompatibilityReleaseVersion, fromVersion: reviewedModelCompatibilityFromVersion,
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => {
      const { text, tokens } = versionTokens(packageBytes[name], name); let projected = text;
      for (const token of tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start) + JSON.stringify(reviewedModelCompatibilityFromVersion) + projected.slice(token.end);
      return [name, Buffer.from(projected, "utf8")];
    })) };
}
function reviewedManifest(bytes) {
  bytes ??= fs.readFileSync(path.join(repository, releaseModelCompatibilityVersionTransitionPath));
  assert(bytes instanceof Uint8Array); assert(typeof reviewedReleaseModelCompatibilityManifestSha256 === "string", "1.0.12 release review must be pinned before packaging");
  assert.equal(sha(bytes), reviewedReleaseModelCompatibilityManifestSha256, "The separately reviewed 1.0.12 model-compatibility release manifest bytes changed");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "reviewed-model-compatibility-release-version-transition");
  assert.equal(manifest.reviewedOn, "2026-12-18");
  assert.equal(manifest.fromVersion, reviewedModelCompatibilityFromVersion); assert.equal(manifest.releaseVersion, authorizedModelCompatibilityReleaseVersion);
  assert.deepEqual(manifest.authorizedTokens, Object.fromEntries(Object.keys(previousPackages).map(name => [name, targets(name)])));
  assert.deepEqual(manifest.previous, { manifestPath: releaseVideoReferenceVersionTransitionPath,
    manifestSha256: reviewedReleaseVideoReferenceManifestSha256, verifierPath: previousVerifier.path,
    verifierSha256: previousVerifier.sha256, packages: previousPackages, publicationPermissionInherited: false });
  assert.deepEqual(manifest.sourceRepair, { manifestPath: modelCompatibilityTransitionPath, manifestSha256: reviewedModelCompatibilityManifestSha256,
    verifierPath: repairVerifier.path, verifierSha256: repairVerifier.sha256, beforeFixturePath: modelCompatibilityBeforePath,
    beforeFixtureSha256: reviewedModelCompatibilityBeforeSha256, sourceInventorySha256: sourceInventoryHash, sourceFileCount: 544,
    historicalRepairStagePublicationAuthorized: false, historicalRepairStageLocalReplacementAuthorized: false });
  assert.deepEqual(manifest.security, { existingSemverPatchPreserved: true, dependencyBytesUnchanged: true, toolchainUnchanged: true,
    historicalRiskPolicyUnchanged: true, fullActualLiveAuditRequired: true, advisoryWaived: false, newSecurityPolicyAuthorized: false });
  assert.deepEqual(manifest.releaseRouting.previousGuard, { path: previousGuard, sha256: previousGuardHash });
  assert.equal(manifest.releaseRouting.adapterGuard.path, adapterGuard); assert.deepEqual(Object.keys(manifest.releaseRouting.hooks), hookNames);
  assert.equal(manifest.releaseRouting.securityPolicyChangesAuthorized, false); assert.equal(manifest.releaseRouting.historicalEvidenceRewritten, false);
  assert.deepEqual(Object.keys(manifest.workflows), modelCompatibilityReleaseWorkflowPaths);
  for (const name of modelCompatibilityReleaseWorkflowPaths) assert.equal(manifest.workflows[name].beforeSha256, historicalWorkflowHashes[name]);
  assert.deepEqual(Object.keys(manifest.nativePackageVerification), modelCompatibilityReleaseVerificationPaths);
  assert.deepEqual(keys(manifest.current.packages), keys(previousPackages));
  assert.deepEqual({ ...manifest.current, packages: undefined }, { packages: undefined, publicationAuthorized: true,
    localReplacementAuthorized: true, dependencyOrBuildPolicyChangesAuthorized: false });
  return manifest;
}
function priorReleaseManifest(evidenceBytes) {
  return evidenceBytes?.[releaseVideoReferenceVersionTransitionPath] ?? fs.readFileSync(path.join(repository, releaseVideoReferenceVersionTransitionPath));
}

/** Root-version approval only, not permission to package an unchecked source. */
export function verifyReleaseModelCompatibilityVersionTransition(packageBytes, manifestBytes, evidenceBytes) {
  const manifest = reviewedManifest(manifestBytes), projected = projectModelCompatibilityReleaseVersionPackages(packageBytes);
  for (const name of Object.keys(previousPackages)) {
    assert.equal(sha(packageBytes[name]), manifest.current.packages[name], `Current package bytes differ from exact reviewed 1.0.12 version transition: ${name}`);
    assert.equal(sha(projected.packageBytes[name]), previousPackages[name], `1.0.12 inverse changed more than three root version tokens: ${name}`);
  }
  const previous = verifyReleaseVideoReferenceVersionTransition(projected.packageBytes, priorReleaseManifest(evidenceBytes), evidenceBytes);
  assert.equal(previous.version, reviewedModelCompatibilityFromVersion); assert.equal(previous.fullActualLiveAuditRequired, true); assert.equal(previous.advisoryWaived, false);
  return { ...previous, version: authorizedModelCompatibilityReleaseVersion, fromVersion: reviewedModelCompatibilityFromVersion,
    modelCompatibilityVersionProofKind: "reviewed-1.0.12-root-version-token-inverse-projection",
    modelCompatibilityVersionTransitionManifestSha256: reviewedReleaseModelCompatibilityManifestSha256,
    predecessorPackageHashes: previous.currentPackageHashes, currentPackageHashes: manifest.current.packages,
    exactCurrentPackageBytesVerified: true, onlyThreeRootVersionTokensChanged: true, dependencyBytesUnchangedFromReviewedSecurityStage: true,
    toolchainUnchanged: true, packageVersionApproved: true, sourceRepairProofRequired: true, publicationPermissionInherited: false,
    publicationAuthorized: true, localReplacementAuthorized: true, installationAndPublicationAuthorized: false };
}
export function verifyCurrentReviewedReleasePackageManifest(packageJsonBytes, manifestBytes, evidenceBytes) {
  const manifest = reviewedManifest(manifestBytes); assert.equal(sha(packageJsonBytes), manifest.current.packages["package.json"], "Root package bytes differ from exact reviewed 1.0.12 release package");
  const { text, tokens } = versionTokens(packageJsonBytes, "package.json"), token = tokens[0];
  const predecessor = Buffer.from(text.slice(0, token.start) + JSON.stringify(reviewedModelCompatibilityFromVersion) + text.slice(token.end));
  assert.equal(sha(predecessor), previousPackages["package.json"]);
  const previous = verifyPreviousPackageManifest(predecessor, priorReleaseManifest(evidenceBytes), evidenceBytes);
  const pkg = JSON.parse(Buffer.from(packageJsonBytes).toString("utf8"));
  return { ...previous, packageSha256: manifest.current.packages["package.json"], package: pkg, build: pkg.build };
}

function routingProjection(files, manifestBytes) {
  const routing = reviewedManifest(manifestBytes).releaseRouting;
  assert.deepEqual(keys(files), [previousGuard, adapterGuard, ...hookNames].sort(), "Exact model-compatibility release routing inventory required");
  assert.equal(sha(files[previousGuard]), previousGuardHash, "Historical 1.0.11 security guard changed");
  assert.equal(sha(files[adapterGuard]), routing.adapterGuard.sha256, "New model-compatibility security adapter differs from reviewed bytes");
  const oldImport = 'from "./release-video-reference-version-transition-20261218.mjs";', newImport = 'from "./release-model-compatibility-version-transition-20261218.mjs";';
  const adapter = Buffer.from(files[adapterGuard]).toString("utf8"); assert.equal(adapter.split(newImport).length, 2); assert(!adapter.includes(oldImport));
  assert(Buffer.from(adapter.replace(newImport, oldImport)).equals(Buffer.from(files[previousGuard])), "Security adapter changed beyond one proof import");
  const projectedHooks = {};
  for (const name of hookNames) {
    const bytes = files[name], item = routing.hooks[name]; assert.equal(sha(bytes), item.afterSha256, `Release hook differs from exact model-compatibility routing: ${name}`);
    const text = Buffer.from(bytes).toString("utf8"), current = "../qa/release-model-compatibility-security-guard-20261218.mjs", previous = "../qa/release-video-reference-security-guard-20261218.mjs";
    assert.equal(text.split(current).length, 2); assert(!text.includes(previous));
    projectedHooks[name] = Buffer.from(text.replace(current, previous)); assert.equal(sha(projectedHooks[name]), item.beforeSha256);
  }
  return { projectedHooks, report: { releaseRoutingVerified: true, historicalGuardPreserved: true, guardOnlyProofImportChanged: true,
    hooksOnlyGuardTargetChanged: true, securityPolicyChanged: false } };
}
export function verifyModelCompatibilityReleaseRouting(files, manifestBytes) { return routingProjection(files, manifestBytes).report; }
export function projectModelCompatibilityReleaseWorkflowBytes(files) {
  assert.deepEqual(keys(files), modelCompatibilityReleaseWorkflowPaths);
  const projected = {};
  for (const name of modelCompatibilityReleaseWorkflowPaths) {
    let text = Buffer.from(files[name]).toString("utf8");
    // Only the test job needs the immutable Git-before input. A global
    // checkout replacement could silently move this exception to packaging.
    const verifyCheckout = `  verify:\n${name.endsWith("release.yml") ? "    needs: prepare\n" : ""}    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v6`;
    const verifyHistoryCheckout = `${verifyCheckout}\n        with:\n          fetch-depth: 0`;
    assert.equal(text.split(verifyHistoryCheckout).length - 1, 1, "Only the verify job must receive complete fixed Git history");
    text = text.replace(verifyHistoryCheckout, verifyCheckout);
    const changes = [
      ["release-model-compatibility-security-guard-20261218.mjs", "release-video-reference-security-guard-20261218.mjs", 1],
      ["release-model-compatibility-version-transition-20261218.mjs", "release-video-reference-version-transition-20261218.mjs", 1],
      ...(name.endsWith("release.yml") ? [["verify-model-compatibility-release-20261218.mjs", "verify-video-reference-release-20261218.mjs", 3],
        ["Verify the separately authorized 1.0.12 model-compatibility repair and preserved historical proof chain", "Verify the separately authorized 1.0.11 video-reference repair and preserved historical proof chain", 1]]
        : [["Verify the current model-compatibility repair and immutable historical release chain", "Verify the current video-reference repair and immutable historical release chain", 1]]),
    ];
    for (const [after, before, count] of changes) { assert.equal(text.split(after).length - 1, count); assert(!text.includes(before)); text = text.replaceAll(after, before); }
    assert.equal(sha(Buffer.from(text)), historicalWorkflowHashes[name], `Workflow changed beyond approved proof/probe targets and verify-only historical checkout: ${name}`);
    projected[name] = Buffer.from(text);
  }
  return projected;
}
export function verifyModelCompatibilityReleaseWorkflows(files, manifestBytes) {
  const manifest = reviewedManifest(manifestBytes);
  for (const name of modelCompatibilityReleaseWorkflowPaths) assert.equal(sha(files[name]), manifest.workflows[name].afterSha256, `Release workflow differs from reviewed bytes: ${name}`);
  projectModelCompatibilityReleaseWorkflowBytes(files);
  return { workflowRoutingVerified: true, nativeWindowsAndBothMacArchitecturesRetained: true, signingAndSecurityPolicyUnchanged: true };
}
function projectedCompatibilitySnapshot(snapshot, hooks, packages) {
  const current = snapshot.compatibilitySnapshot, release = current.releaseSnapshot;
  return { ...current, releaseSnapshot: { ...release, packageBytes: packages,
    routingBytes: { ...release.routingBytes, ...hooks }, repairSnapshot: { ...release.repairSnapshot,
      evidenceBytes: { ...release.repairSnapshot.evidenceBytes, ...hooks } } } };
}
export function verifyModelCompatibilityReleaseSnapshot(snapshot) {
  assert.deepEqual(keys(snapshot), ["compatibilitySnapshot", "compatibilityVerifierBytes", "manifestBytes", "packageBytes", "previousVerifierBytes", "routingBytes", "verificationBytes", "workflowBytes"], "Exact model-compatibility release snapshot inventory required");
  const manifest = reviewedManifest(snapshot.manifestBytes), current = snapshot.compatibilitySnapshot.releaseSnapshot;
  assert.equal(sha(snapshot.compatibilityVerifierBytes), repairVerifier.sha256, "Fixed model-compatibility repair verifier changed");
  assert.equal(sha(snapshot.previousVerifierBytes), previousVerifier.sha256, "Historical 1.0.11 release verifier changed");
  for (const name of Object.keys(previousPackages)) assert(Buffer.from(snapshot.packageBytes[name]).equals(Buffer.from(current.packageBytes[name])), "Actual package and source-repair package bytes disagree before projection");
  const routing = routingProjection(snapshot.routingBytes, snapshot.manifestBytes), workflows = verifyModelCompatibilityReleaseWorkflows(snapshot.workflowBytes, snapshot.manifestBytes);
  for (const name of hookNames) {
    assert(Buffer.from(snapshot.routingBytes[name]).equals(Buffer.from(current.routingBytes[name])), "Actual release hook disagrees with repair routing before projection");
    assert(Buffer.from(snapshot.routingBytes[name]).equals(Buffer.from(current.repairSnapshot.evidenceBytes[name])), "Actual release hook disagrees with repair evidence before projection");
  }
  assert.deepEqual(keys(snapshot.verificationBytes), modelCompatibilityReleaseVerificationPaths);
  for (const [name, hash] of Object.entries(manifest.nativePackageVerification)) assert.equal(sha(snapshot.verificationBytes[name]), hash, `Native package verifier changed: ${name}`);
  const evidence = { ...current.repairSnapshot.evidenceBytes, [releaseVideoReferenceVersionTransitionPath]: current.manifestBytes };
  const packages = verifyReleaseModelCompatibilityVersionTransition(snapshot.packageBytes, snapshot.manifestBytes, evidence);
  const projectedPackages = projectModelCompatibilityReleaseVersionPackages(snapshot.packageBytes).packageBytes;
  const repair = verifyModelCompatibilityBusinessSnapshot(projectedCompatibilitySnapshot(snapshot, routing.projectedHooks, projectedPackages));
  assert.equal(repair.currentSourceFiles, 544); assert.equal(repair.currentSourceInventorySha256, sourceInventoryHash);
  assert.equal(repair.repairOnly, true); assert.equal(repair.publicationAuthorized, false); assert.equal(repair.localReplacementAuthorized, false);
  return { ...packages, ...routing.report, ...workflows, readOnly: true, formalReleaseApproved: true, historicalOnly: false,
    modelCompatibilitySourceRepairVerified: true, modelCompatibilitySourceInventorySha256: sourceInventoryHash,
    completeSourceInventoryVerified: true, currentSourceFiles: 544, changedSourceFiles: repair.changedSourceFiles, addedSourceFiles: repair.addedSourceFiles,
    historicalRepairStagePreserved: true, historicalRepairStagePublicationAuthorized: false, sourceRepairPublicationPermissionInherited: false,
    currentRoutingAndPackagesVerifiedBeforeHistoricalProjection: true, nativePackageVerificationRequired: true,
    userProfileRead: false, generationOrUploadPerformed: false, publicationAuthorized: true, localReplacementAuthorized: true, installationAndPublicationAuthorized: true };
}
/** Only historical QA obtains this old package/routing view after the full
 * separately authorized new release has passed. No checkout byte is changed. */
export function projectReviewedModelCompatibilityReleaseSnapshot(snapshot) {
  const report = verifyModelCompatibilityReleaseSnapshot(snapshot), routing = routingProjection(snapshot.routingBytes, snapshot.manifestBytes);
  return { report, compatibilitySnapshot: projectedCompatibilitySnapshot(snapshot, routing.projectedHooks,
    projectModelCompatibilityReleaseVersionPackages(snapshot.packageBytes).packageBytes) };
}
export function readModelCompatibilityReleaseSnapshot(root = repository) {
  root = path.resolve(root); const read = name => readModelCompatibilityOrdinary(root, name);
  return { manifestBytes: read(releaseModelCompatibilityVersionTransitionPath),
    packageBytes: Object.fromEntries(Object.keys(previousPackages).map(name => [name, read(name)])),
    compatibilitySnapshot: readModelCompatibilityBusinessSnapshot(root), compatibilityVerifierBytes: read(repairVerifier.path), previousVerifierBytes: read(previousVerifier.path),
    routingBytes: Object.fromEntries([previousGuard, adapterGuard, ...hookNames].map(name => [name, read(name)])),
    workflowBytes: Object.fromEntries(modelCompatibilityReleaseWorkflowPaths.map(name => [name, read(name)])),
    verificationBytes: Object.fromEntries(modelCompatibilityReleaseVerificationPaths.map(name => [name, read(name)])) };
}
export function auditCurrentReleasePackageTransition(root = repository) { return verifyModelCompatibilityReleaseSnapshot(readModelCompatibilityReleaseSnapshot(root)); }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditCurrentReleasePackageTransition(), null, 2)); }
  catch (error) { console.error(error.stack); process.exitCode = 1; }
}
