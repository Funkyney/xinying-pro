import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { projectAuthorizedCoverMain, transitionManifestPath } from "./ui-authorized-business-transition.mjs";
import { rendererApiReferences } from "./ui-renderer-api-inventory.mjs";
import { verifyReleaseVersionTransition } from "./release-version-transition.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRIOR_TRANSITION_SHA256 = "79374be077960458dd12da527a46556e6c34bf5c31a8508abc562f1b5156f784";
const PRIOR_VERIFIER_SHA256 = "0438b037147286e91894aa5c1edfe5e2b2dd90a77ff5f96fe21af5acb8694af4";
export const modelAdaptationTransitionPath = "scripts/qa/model-adaptation-transition-20261214.json";
export const adaptationChangedPaths = ["src/core/service.ts", "src/main/ai/generation-plan.ts", "src/main/official-mcp/boolean-options.ts",
  "src/main/official-mcp/generation-model-adapter.ts", "src/main/official-mcp/generation-model-catalog.ts", "src/main/official-mcp/image-constraints.ts",
  "src/main/official-mcp/image-plan.ts", "src/main/official-mcp/material-contract.ts", "src/main/official-mcp/model-adaptation-contract.ts",
  "src/main/official-mcp/model-selection.ts", "src/main/official-mcp/plan.ts", "src/main/official-mcp/service.ts", "src/shared/ai-quick-generation.ts",
  "src/shared/generation-options.ts", "src/shared/image-generation-constraints.ts", "src/shared/model-profiles.ts", "src/shared/project-draft.ts"].sort();
export const adaptationAddedPaths = ["src/main/official-mcp/duration-options.ts", "src/main/official-mcp/model-declaration.ts", "src/main/official-mcp/native-material-constraints.ts"].sort();
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/** A separately reviewed second transition, not a waiver or recapture of the
 * original UI/cover baselines. Every intermediate before hash remains checked. */
export function verifyModelAdaptationBusinessSnapshot({ manifest, priorManifestBytes, baselineId, baselineBytes, businessBytes, packageBytes, apiCounts }) {
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.kind, "authorized-model-adaptation-business-transition");
  assert.deepEqual(manifest.authorizedFeatures, ["official-model-image-video-adaptation"]);
  assert.equal(manifest.previous.path, transitionManifestPath); assert(validHash(manifest.previous.sha256));
  assert.equal(manifest.previous.sha256, PRIOR_TRANSITION_SHA256, "The original reviewed transition anchor is immutable");
  assert.equal(manifest.previous.verifierSha256, PRIOR_VERIFIER_SHA256, "The previous strict verifier anchor is immutable");
  assert.equal(sha(priorManifestBytes), manifest.previous.sha256, "The previous reviewed transition changed; do not rewrite its bytes");
  const prior = JSON.parse(priorManifestBytes.toString("utf8"));
  assert.equal(prior.kind, "authorized-models-covers-business-transition");
  assert.equal(Object.keys(prior.changed).length, 17); assert.equal(Object.keys(prior.added).length, 7);
  const anchor = prior.baselines.find(item => item.id === baselineId); assert(anchor);
  assert.equal(sha(baselineBytes), anchor.sha256, "Immutable original baseline changed");
  const before = JSON.parse(baselineBytes.toString("utf8")); assert.equal(Object.keys(before.business).length, anchor.businessFiles);
  assert.deepEqual(Object.keys(manifest.changed).sort(), adaptationChangedPaths, "Only the enumerated adaptation business paths are authorized");
  assert.deepEqual(Object.keys(manifest.added).sort(), adaptationAddedPaths, "Only the enumerated adaptation helper additions are authorized");
  const inScope = name => anchor.folders.some(folder => name.startsWith(`${folder}/`));
  const intermediate = { ...before.business, ...Object.fromEntries(Object.entries(prior.changed).filter(([name]) => inScope(name)).map(([name, item]) => [name, item.afterSha256])),
    ...Object.fromEntries(Object.entries(prior.added).filter(([name]) => inScope(name)).map(([name, item]) => [name, item.afterSha256])) };
  for (const [name, item] of Object.entries(prior.changed)) {
    assert.equal(item.beforeSha256, before.business[name], `Previous transition lost its original anchor: ${name}`);
    assert(validHash(item.afterSha256));
  }
  const expected = [...Object.keys(intermediate), ...adaptationAddedPaths.filter(inScope)].sort();
  assert.deepEqual(Object.keys(businessBytes).sort(), expected, "Unlisted business source added, removed or renamed");
  for (const [name, item] of [...Object.entries(manifest.changed), ...Object.entries(manifest.added)]) {
    assert(validHash(item.afterSha256) && typeof item.reason === "string" && item.reason.length >= 30 && item.reason.length < 1000, `Exact reviewed hash/reason required: ${name}`);
    if (manifest.changed[name]) assert.equal(item.beforeSha256, intermediate[name], `Adaptation does not begin at the previous reviewed source: ${name}`);
    else assert(!Object.hasOwn(intermediate, name), "An added helper already existed in the original/previous transition");
  }
  for (const [name, bytes] of Object.entries(businessBytes)) {
    const expectedHash = manifest.changed[name]?.afterSha256 ?? manifest.added[name]?.afterSha256 ?? intermediate[name];
    assert.equal(sha(bytes), expectedHash, `Business bytes differ from the exact authorized chain: ${name}`);
  }
  // The model adaptation does not authorize a main-window or profile change.
  assert.equal(sha(Buffer.from(projectAuthorizedCoverMain(businessBytes["src/main/main.ts"]))), before.business["src/main/main.ts"]);
  // Business/old package anchors remain historical evidence. The current
  // security-maintained lock is accepted only by its independent exact-byte
  // third stage, never disguised as reconstructed old dependency bytes.
  const release = verifyReleaseVersionTransition(packageBytes);
  for (const name of ["package.json", "package-lock.json"]) {
    assert.equal(release.historicalPackageHashes[name], prior.packages[name], "Immutable phase-one package chain anchor changed");
    if (release.packageBytes) assert.equal(sha(release.packageBytes[name]), prior.packages[name], "Historical inverse-projected package bytes differ");
  }
  const originalApis = before.apis ?? before.rendererApiReferences;
  const previousApis = { ...originalApis, "window.xinying.generationProgress.stop": 1, "window.xinying.references.mediaUrl": 19 };
  assert.deepEqual(manifest.rendererApiCountChanges, { "window.xinying.generationCapabilities": { before: 6, after: 5 } });
  const expectedApis = { ...previousApis };
  for (const [name, counts] of Object.entries(manifest.rendererApiCountChanges)) { assert.equal(previousApis[name], counts.before); expectedApis[name] = counts.after; }
  assert.deepEqual(apiCounts, expectedApis, "Unrelated renderer IPC ownership/count changed");
  return { id: baselineId, originalBaselineFiles: anchor.businessFiles, currentFiles: expected.length,
    adaptationChangedFiles: adaptationChangedPaths, adaptationAddedFiles: adaptationAddedPaths, previousTransitionPreserved: true, originalBaselinePreserved: true,
    historicalPackageProjectionPreserved: release.historicalPackageProjectionPreserved, historicalPackageChainPreserved: release.historicalPackageChainPreserved,
    packageProofKind: release.proofKind, releaseVersionChanged: release.releaseVersionChanged,
    securityDependencyChanges: release.securityDependencyChanges, securityPatchSeparatelyReviewed: release.securityPatchSeparatelyReviewed,
    securityTransitionManifestSha256: release.securityTransitionManifestSha256 };
}
function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file); assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file, "Adaptation audit rejects links/nonordinary targets"); return stat;
}
function walk(directory) { ordinary(directory, true); return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => { const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory()); return entry.isDirectory() ? walk(file) : [file]; }); }
export function auditModelAdaptationBusinessTransition(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const read = name => { const file = path.join(root, name); ordinary(file); return fs.readFileSync(file); };
  const manifestBytes = read(modelAdaptationTransitionPath), manifest = JSON.parse(manifestBytes.toString("utf8"));
  const priorManifestBytes = read(transitionManifestPath), prior = JSON.parse(priorManifestBytes.toString("utf8"));
  assert.equal(sha(read("scripts/qa/ui-authorized-business-transition.mjs")), manifest.previous.verifierSha256, "Previous transition verifier changed");
  for (const [name, hash] of Object.entries(prior.historicalGateSources)) assert.equal(sha(read(name)), hash, `Historical strict gate changed: ${name}`);
  for (const [name, hash] of Object.entries(manifest.officialDeclarations)) { assert(/^tests\/fixtures\/official-generation-(models|create|upload)-20261214\.json$/.test(name)); assert.equal(sha(read(name)), hash, "Reviewed official declaration changed"); }
  assert.equal(Object.keys(manifest.officialDeclarations).length, 3);
  const business = Object.fromEntries(["src/core", "src/main", "src/shared", "src/cli"].flatMap(folder => walk(path.join(root, folder))).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  const packageBytes = Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, read(name)])), apiCounts = {};
  for (const file of walk(path.join(root, "src/renderer")).filter(file => /\.[jt]sx?$/.test(file))) for (const api of rendererApiReferences(fs.readFileSync(file, "utf8"), file)) apiCounts[api] = (apiCounts[api] ?? 0) + 1;
  const baselines = prior.baselines.map(anchor => {
    assert(/^artifacts\/(?:floating-ui-integration-20261213\/baseline|(?:ui-liquid|suite-ui)-20261213\/source-baseline)\.json$/.test(anchor.path));
    return verifyModelAdaptationBusinessSnapshot({ manifest, priorManifestBytes, baselineId: anchor.id, baselineBytes: read(anchor.path),
      businessBytes: Object.fromEntries(Object.entries(business).filter(([name]) => anchor.folders.some(folder => name.startsWith(`${folder}/`)))), packageBytes, apiCounts });
  });
  return { schemaVersion: 1, kind: manifest.kind, baselines, manifestSha256: sha(manifestBytes), onlyEnumeratedBusinessChanges: true,
    historicalPackageProjectionPreserved: baselines[0].historicalPackageProjectionPreserved, historicalPackageChainPreserved: baselines[0].historicalPackageChainPreserved,
    packageProofKind: baselines[0].packageProofKind, securityDependencyChanges: baselines[0].securityDependencyChanges,
    securityPatchSeparatelyReviewed: baselines[0].securityPatchSeparatelyReviewed, securityTransitionManifestSha256: baselines[0].securityTransitionManifestSha256 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditModelAdaptationBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
