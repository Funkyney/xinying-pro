import assert from "node:assert/strict";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const modelPatchTransitionPath = "scripts/qa/model-patch-business-transition-20261215.json";
export const reviewedModelPatchManifestSha256 = "85c7ff83ceff466849c217f4a305fbe38e04e744880687dade85e80db1957f61";
export const reviewedModelPatchBeforeInventorySha256 = "da63f7f093bffa08132fad2dee20ad6f1edba86e381c052abecc9452dfe3181a";
export const reviewedModelPatchBeforeCommit = "a2080f031a5caf29e2092b6c7ed5769a07c733a1";
const sourceTextExtensions = [".cjs", ".css", ".cts", ".html", ".js", ".json", ".jsx", ".md", ".mjs", ".mts", ".svg", ".ts", ".tsx", ".txt", ".yaml", ".yml"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sortedKeys = object => Object.keys(object).sort();
const sourcePath = name => typeof name === "string" && /^src\/(?:[A-Za-z0-9_.@ -]+\/)*[A-Za-z0-9_.@ -]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");
const evidencePath = name => typeof name === "string" && /^(?:scripts\/|tests\/fixtures\/)[A-Za-z0-9_.\/-]+$/.test(name)
  && !name.split("/").some(part => part === "." || part === "..");

/** Only UTF-8 CRLF pairs are normalized. BOMs, lone CRs, whitespace and every
 * other byte remain significant; binary assets retain their exact bytes. */
export function normalizeModelPatchSourceBytes(name, bytes) {
  assert(sourcePath(name), `Invalid source inventory path: ${name}`);
  assert(bytes instanceof Uint8Array, `Source bytes required: ${name}`);
  const buffer = Buffer.from(bytes);
  if (!sourceTextExtensions.includes(path.posix.extname(name))) return buffer;
  assert(isUtf8(buffer), `Source text is not valid UTF-8: ${name}`);
  return Buffer.from(buffer.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

export function modelPatchSourceInventory(sourceBytes) {
  return Object.fromEntries(sortedKeys(sourceBytes).map(name => [name, sha(normalizeModelPatchSourceBytes(name, sourceBytes[name]))]));
}

function readReviewedManifest(bytes) {
  assert(bytes instanceof Uint8Array, "Reviewed manifest bytes are required");
  assert.equal(sha(bytes), reviewedModelPatchManifestSha256, "Model patch manifest differs from the exact independently reviewed bytes");
  const manifest = JSON.parse(Buffer.from(bytes).toString("utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.kind, "authorized-model-patch-business-transition");
  assert.equal(manifest.reviewedOn, "2026-12-15");
  assert.deepEqual(manifest.normalization, { sourceText: "UTF-8 CRLF pairs to LF only; retain BOM, lone CR and all other whitespace", textExtensions: sourceTextExtensions, binary: "exact bytes", manifestAndEvidence: "exact bytes" });
  assert.equal(manifest.before.commit, reviewedModelPatchBeforeCommit);
  assert.equal(manifest.before.version, "1.0.6");
  assert.equal(manifest.before.sourceTree, "e832d124f16fedb6f6bfb2ea1dc8422a1abfd84f");
  assert.equal(manifest.before.provenance, "git show a2080f031a5caf29e2092b6c7ed5769a07c733a1:<path>; read-only, never recaptured from the working tree");
  assert.equal(manifest.before.sourceFileCount, 535);
  assert.equal(sortedKeys(manifest.before.sourceInventory).length, manifest.before.sourceFileCount);
  assert.equal(sha(JSON.stringify(manifest.before.sourceInventory)), reviewedModelPatchBeforeInventorySha256, "The complete released before inventory is immutable");
  assert.equal(manifest.before.sourceInventorySha256, reviewedModelPatchBeforeInventorySha256);
  assert.deepEqual(sortedKeys(manifest.before.sourceInventory), Object.keys(manifest.before.sourceInventory), "Before inventory must use deterministic path order");
  for (const [name, value] of Object.entries(manifest.before.sourceInventory)) assert(sourcePath(name) && hash(value), `Invalid released source inventory entry: ${name}`);
  assert.equal(sortedKeys(manifest.changed).length, 29);
  assert.equal(sortedKeys(manifest.added).length, 3);
  assert.deepEqual(manifest.removed, [], "This patch does not authorize source deletion");
  assert.deepEqual(sortedKeys(manifest.added), ["src/renderer/components/ImageOutputFormatControl.tsx", "src/shared/image-output-format.ts", "src/shared/image-result-reference.ts"]);
  for (const collection of [manifest.changed, manifest.added]) {
    assert.deepEqual(Object.keys(collection), sortedKeys(collection), "Authorized source changes must use deterministic path order");
    for (const [name, item] of Object.entries(collection)) {
      assert(sourcePath(name) && hash(item.afterSha256), `Exact authorized source hash required: ${name}`);
      assert(Object.hasOwn(manifest.authorizationCategories, item.category), `An explicit authorization category is required: ${name}`);
      assert(typeof item.reason === "string" && item.reason.length >= 40 && item.reason.length < 1000, `A scoped per-file authorization reason is required: ${name}`);
      if (collection === manifest.changed) {
        assert.equal(item.beforeSha256, manifest.before.sourceInventory[name], `Change must begin at the released source: ${name}`);
        assert.notEqual(item.beforeSha256, item.afterSha256, `Unchanged source cannot be presented as a patch: ${name}`);
      } else {
        assert(!Object.hasOwn(manifest.before.sourceInventory, name), `Added helper already existed in the released source: ${name}`);
        assert(!Object.hasOwn(manifest.changed, name), `Changed/added entries must not overlap: ${name}`);
      }
    }
  }
  for (const collection of [manifest.preservedEvidence, manifest.officialDeclarations]) {
    for (const [name, value] of Object.entries(collection)) assert(evidencePath(name) && hash(value), `Exact evidence anchor required: ${name}`);
  }
  assert.equal(sortedKeys(manifest.preservedEvidence).length, 11);
  assert.deepEqual(sortedKeys(manifest.officialDeclarations), ["tests/fixtures/official-generation-create-20261215.json", "tests/fixtures/official-generation-models-20261215.json"]);
  assert.equal(manifest.after.sourceFileCount, 538);
  assert.equal(manifest.after.version, "1.0.7");
  assert.equal(manifest.installation, "ordinary versioned NSIS update; not the historical same-version two-file replacement");
  return manifest;
}

/** Independent patch proof. It intentionally does not call, relax, invert or
 * overwrite the prior UI/model-adaptation gates, and makes no UI-only claim. */
export function verifyModelPatchBusinessSnapshot({ manifestBytes, sourceBytes, evidenceBytes }) {
  const manifest = readReviewedManifest(manifestBytes);
  const evidence = { ...manifest.preservedEvidence, ...manifest.officialDeclarations };
  assert.deepEqual(sortedKeys(evidenceBytes), sortedKeys(evidence), "Exact old and new declaration/evidence inventory required");
  for (const [name, expected] of Object.entries(evidence)) assert.equal(sha(evidenceBytes[name]), expected, `Historical gate or official declaration bytes changed: ${name}`);
  const expected = { ...manifest.before.sourceInventory };
  for (const [name, item] of Object.entries(manifest.changed)) expected[name] = item.afterSha256;
  for (const [name, item] of Object.entries(manifest.added)) expected[name] = item.afterSha256;
  const current = modelPatchSourceInventory(sourceBytes);
  assert.deepEqual(sortedKeys(current), sortedKeys(expected), "Complete src inventory differs: unlisted source added, deleted or renamed");
  for (const [name, expectedHash] of Object.entries(expected)) assert.equal(current[name], expectedHash, `Source differs from the exact authorized model patch: ${name}`);
  assert.equal(sortedKeys(current).length, manifest.after.sourceFileCount);
  assert.equal(sha(JSON.stringify(current)), manifest.after.sourceInventorySha256, "Complete current source inventory digest differs");
  return { schemaVersion: 1, kind: manifest.kind, beforeCommit: manifest.before.commit, beforeVersion: manifest.before.version,
    afterVersion: manifest.after.version, beforeSourceFiles: manifest.before.sourceFileCount, currentSourceFiles: sortedKeys(current).length,
    changedSourceFiles: sortedKeys(manifest.changed), addedSourceFiles: sortedKeys(manifest.added), removedSourceFiles: [],
    manifestSha256: sha(manifestBytes), beforeSourceInventorySha256: reviewedModelPatchBeforeInventorySha256,
    currentSourceInventorySha256: manifest.after.sourceInventorySha256, completeSourceInventoryVerified: true,
    onlyEnumeratedAuthorizedChanges: true, immutableHistoricalEvidencePreserved: true, officialDeclarationBytesPreserved: true,
    unchangedBusinessClaim: false, historicalGatesRewritten: false, artifactBaselinesRead: false, userProfileRead: false,
    generationOrUploadPerformed: false, installation: manifest.installation };
}

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && fs.realpathSync(file) === file, `Model patch audit rejects links or nonordinary targets: ${file}`);
}
function walk(directory) {
  ordinary(directory, true);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap(entry => {
    const file = path.join(directory, entry.name); ordinary(file, entry.isDirectory());
    return entry.isDirectory() ? walk(file) : [file];
  });
}

/** Reads only the fixed manifest, src tree, official fixtures and old strict
 * gate anchors. No Git runtime, artifacts, profile, database or API is needed. */
export function auditModelPatchBusinessTransition(root = repository) {
  root = path.resolve(root); ordinary(root, true);
  const read = name => {
    const parts = name.split("/");
    for (let index = 1; index < parts.length; index++) ordinary(path.join(root, ...parts.slice(0, index)), true);
    const file = path.join(root, ...parts); ordinary(file); return fs.readFileSync(file);
  };
  const manifestBytes = read(modelPatchTransitionPath), manifest = readReviewedManifest(manifestBytes);
  const evidenceBytes = Object.fromEntries([...sortedKeys(manifest.preservedEvidence), ...sortedKeys(manifest.officialDeclarations)].map(name => [name, read(name)]));
  const sourceBytes = Object.fromEntries(walk(path.join(root, "src")).map(file => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file)]));
  return verifyModelPatchBusinessSnapshot({ manifestBytes, sourceBytes, evidenceBytes });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditModelPatchBusinessTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
