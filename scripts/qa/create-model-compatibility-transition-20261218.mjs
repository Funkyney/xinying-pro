import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { modelPatchSourceInventory } from "./model-patch-business-transition.mjs";
import { readVideoReferenceReleaseSnapshot, verifyVideoReferenceReleaseSnapshot,
  releaseVideoReferenceVersionTransitionPath, reviewedReleaseVideoReferenceManifestSha256 } from "./release-video-reference-version-transition-20261218.mjs";
import { modelCompatibilityAddedPaths, modelCompatibilityChangedPaths, modelCompatibilityDeclarationPaths,
  modelCompatibilityTransitionPath, modelCompatibilityBeforePath, reviewedModelCompatibilityBeforeCommit,
  reviewedModelCompatibilityBeforeInventorySha256, modelCompatibilityPermissions, modelCompatibilityHistoricalEvidence,
  readModelCompatibilityOrdinary } from "./model-compatibility-transition-20261218.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const sorted = entries => Object.fromEntries([...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
const json = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

/** Proposal generator ONLY. The fixed old release is read from its commit,
 * never captured from the current tree. No hash pin is edited automatically. */
export function buildModelCompatibilityReview(root, reviewedHistoricalReleaseSnapshot) {
  root = path.resolve(root);
  const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 32 * 1024 * 1024 });
  const beforeNames = git("ls-tree", "-r", "--name-only", reviewedModelCompatibilityBeforeCommit, "src").toString().trim().split(/\r?\n/).sort();
  const beforeSource = Object.fromEntries(beforeNames.map(name => [name, git("show", `${reviewedModelCompatibilityBeforeCommit}:${name}`)]));
  const beforeInventory = modelPatchSourceInventory(beforeSource);
  assert.equal(beforeNames.length, 542); assert.equal(sha(JSON.stringify(beforeInventory)), reviewedModelCompatibilityBeforeInventorySha256);
  const actual = readVideoReferenceReleaseSnapshot(root), releaseSnapshot = reviewedHistoricalReleaseSnapshot ?? actual, sourceBytes = releaseSnapshot.repairSnapshot.sourceBytes;
  // A caller after a separately authorized release may supply its verified
  // historical metadata/routing. It cannot substitute different source.
  assert.deepEqual(modelPatchSourceInventory(sourceBytes), modelPatchSourceInventory(actual.repairSnapshot.sourceBytes));
  const afterInventory = modelPatchSourceInventory(sourceBytes);
  const changed = beforeNames.filter(name => afterInventory[name] !== beforeInventory[name] && Object.hasOwn(afterInventory, name));
  const added = Object.keys(afterInventory).filter(name => !Object.hasOwn(beforeInventory, name));
  const removed = beforeNames.filter(name => !Object.hasOwn(afterInventory, name));
  assert.deepEqual(changed, modelCompatibilityChangedPaths, "Freeze proposal contains an unenumerated or missing source change");
  assert.deepEqual(added, modelCompatibilityAddedPaths, "Freeze proposal contains an unenumerated source addition"); assert.deepEqual(removed, []);
  const historical = { ...releaseSnapshot, repairSnapshot: { ...releaseSnapshot.repairSnapshot, sourceBytes: beforeSource } };
  assert.equal(verifyVideoReferenceReleaseSnapshot(historical).currentSourceFiles, 542);
  const fixture = { schemaVersion: 1, kind: "model-compatibility-released-source-bytes", commit: reviewedModelCompatibilityBeforeCommit,
    provenance: `git show ${reviewedModelCompatibilityBeforeCommit}:<exact enumerated path>; read-only fixed released source, never recaptured from working tree`,
    files: Object.fromEntries(changed.map(name => { const bytes = beforeSource[name]; return [name, { encoding: "gzip+base64", sha256: sha(bytes), size: bytes.length, bytes: gzipSync(bytes, { level: 9 }).toString("base64") }]; })) };
  const beforeBytes = json(fixture);
  const classify = name => name.startsWith("src/main/official-mcp/") ? "official-contract-compatibility" : name.startsWith("src/core/") || name === "src/shared/generation-reference-policy.ts" ? "native-reference-routing" : "model-selection-isolation";
  const reasons = {
    "official-contract-compatibility": "Adapt the exact current official model, material and processing declarations while retaining fresh validation, identity fences and no unsafe write replay.",
    "native-reference-routing": "Route exact reviewed model references through their own official moderation while preserving Seedance portrait scope, stale-owner fences and receipt identity.",
    "model-selection-isolation": "Prevent omitted controls from inheriting another model's settings while preserving explicit choices, same-model saved plans, target identity and historical records.",
  };
  const manifest = { schemaVersion: 1, kind: "authorized-model-compatibility-source-repair", reviewedOn: "2026-12-18",
    authorization: "User requested investigation and repair of HappyWan-family model failures and compatible official MCP model integration. This exact source-only successor does not inherit any historical publication permission and does not authorize generation, upload, installation, replacement, push or publication.",
    authorizationCategories: reasons,
    before: { commit: reviewedModelCompatibilityBeforeCommit, version: "1.0.11", sourceTree: "cedae8912420d18590a04c177e15362e02f6d46a", sourceFileCount: 542,
      sourceInventorySha256: reviewedModelCompatibilityBeforeInventorySha256, sourceInventory: beforeInventory,
      fixturePath: modelCompatibilityBeforePath, fixtureSha256: sha(beforeBytes) },
    changed: Object.fromEntries(changed.map(name => [name, { beforeSha256: beforeInventory[name], afterSha256: afterInventory[name], category: classify(name), reason: reasons[classify(name)] }])),
    added: Object.fromEntries(added.map(name => [name, { afterSha256: afterInventory[name], category: classify(name), reason: reasons[classify(name)] }])), removed: [],
    preservedEvidence: sorted(Object.entries(modelCompatibilityHistoricalEvidence(releaseSnapshot)).map(([name, bytes]) => [name, sha(bytes)])),
    officialDeclarations: Object.fromEntries(modelCompatibilityDeclarationPaths.map(name => [name, sha(readModelCompatibilityOrdinary(root, name))])),
    historicalRelease: { manifestPath: releaseVideoReferenceVersionTransitionPath, manifestSha256: reviewedReleaseVideoReferenceManifestSha256, publicationPermissionInherited: false },
    after: { version: "1.0.11", sourceFileCount: 544, sourceInventorySha256: sha(JSON.stringify(afterInventory)), sourceInventory: afterInventory, permissions: modelCompatibilityPermissions },
    boundaries: { runtimeOrBusinessNetworkInvoked: false, uploadOrGenerationPerformed: false, userProfileRead: false,
      historicalGateOrFixtureRewritten: false, packageOrSecurityPolicyChanged: false, priorPermissionGrantsUpgraded: false, installationOrPublicationApproved: false } };
  assert.deepEqual(modelPatchSourceInventory(readVideoReferenceReleaseSnapshot(root).repairSnapshot.sourceBytes), afterInventory, "Source changed during freeze proposal; discard and review again");
  const manifestBytes = json(manifest);
  return { manifestBytes, beforeBytes, manifestSha256: sha(manifestBytes), beforeSha256: sha(beforeBytes), sourceInventorySha256: manifest.after.sourceInventorySha256 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), result = buildModelCompatibilityReview(root), args = process.argv.slice(2);
    if (args[0] === "--preview" && args.length === 1) console.log(JSON.stringify({ manifestSha256: result.manifestSha256, beforeSha256: result.beforeSha256, sourceInventorySha256: result.sourceInventorySha256 }, null, 2));
    else {
      assert.equal(args.length, 2); assert.equal(args[0], "--write-reviewed-freeze");
      assert.equal(args[1], result.sourceInventorySha256, "Explicit reviewed source-freeze inventory digest required; no implicit recapture");
      for (const [name, bytes] of [[modelCompatibilityTransitionPath, result.manifestBytes], [modelCompatibilityBeforePath, result.beforeBytes]]) {
        const file = path.join(root, name); assert(!fs.existsSync(file), `Never overwrite an existing frozen proof: ${name}`); fs.writeFileSync(file, bytes, { flag: "wx" });
      }
      console.log(JSON.stringify({ manifestSha256: result.manifestSha256, beforeSha256: result.beforeSha256, sourceInventorySha256: result.sourceInventorySha256, reviewPinsMustBeEditedSeparately: true }, null, 2));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
