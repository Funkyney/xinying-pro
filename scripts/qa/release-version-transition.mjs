import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { verifySecurityDependencyTransition, reviewedSecurityBeforePackageHashes } from "./security-dependency-transition.mjs";
import { authorizedPatchReleaseVersion, verifyReleasePatchVersionTransition } from "./release-patch-version-transition.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const reviewedDevelopmentVersion = "1.0.6-local.6";
export const authorizedReleaseVersion = "1.0.6";
export const reviewedPackageHashes = Object.freeze({
  "package.json": "57c6c4fd785538d5cbbdc583c5b9f2526146a29e3935f39b1b2906eee70fd2b5",
  "package-lock.json": "be4c80835d3457e7565d740c6fd3dc9af7d484ae7a0e6b74771f9a6333e439db",
});
export const reviewedWsSecurityPatch = Object.freeze({
  advisory: "GHSA-37g9-w4hg-h9qr",
  before: Object.freeze({ version: "8.21.3", resolved: "https://registry.npmjs.org/ws/-/ws-8.21.3.tgz",
    integrity: "sha512-201TZ/kPWxoPr/OKWjquZR1SWKXcvxdH+e1xrx89b3YbmzLMFCLfnaG1HFIgWzJOEWZ7MvpK++odZufgYR50Rw==" }),
  after: Object.freeze({ version: "8.23.0", resolved: "https://registry.npmjs.org/ws/-/ws-8.23.0.tgz",
    integrity: "sha512-wCkmX8QMOrKjgO8HW2WyDbTSGeqkocxgDzS9iR79rEAexty6/2qzilx3Ag8Tqf9ykop3irLKle0MtVn5qjVnoQ==" }),
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const targets = name => name === "package.json" ? [["version"]] : [["version"], ["packages", "", "version"],
  ...Object.keys(reviewedWsSecurityPatch.before).map(field => ["packages", "node_modules/ws", field])];

/** Locate JSON value tokens without serializing, normalizing whitespace, or
 * replacing dependency versions/string contents. Reject duplicate keys rather
 * than relying on JSON.parse's last-key-wins behavior at an authorized path. */
function authorizedTokens(bytes, name) {
  assert(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array, `Package bytes required: ${name}`);
  const original = Buffer.from(bytes), text = original.toString("utf8");
  assert(original.equals(Buffer.from(text, "utf8")), `Invalid UTF-8 package bytes: ${name}`);
  JSON.parse(text); // Reject malformed JSON, trailing data and invalid scalars.
  const wanted = new Set(targets(name).map(parts => JSON.stringify(parts))), found = new Map();
  let index = 0;
  const whitespace = () => { while (/\s/.test(text[index] ?? "") && index < text.length) index++; };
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
      index++; whitespace(); const keys = new Set();
      while (text[index] !== "}") {
        const property = string().value;
        assert(!keys.has(property), `Duplicate JSON key in ${name}: ${property}`); keys.add(property);
        whitespace(); assert.equal(text[index++], ":"); value([...parts, property]); whitespace();
        if (text[index] !== ",") break;
        index++; whitespace();
      }
      assert.equal(text[index++], "}");
    } else if (text[index] === "[") {
      index++; whitespace(); let item = 0;
      while (text[index] !== "]") {
        value([...parts, item++]); whitespace(); if (text[index] !== ",") break; index++; whitespace();
      }
      assert.equal(text[index++], "]");
    } else if (text[index] === '"') string();
    else { while (index < text.length && !/[\s,}\]]/.test(text[index])) index++; }
    if (wanted.has(key)) found.set(key, { start, end: index, value: JSON.parse(text.slice(start, index)), parts });
  };
  value([]); whitespace(); assert.equal(index, text.length);
  assert.equal(found.size, wanted.size, `Exact root version and reviewed ws security fields required: ${name}`);
  return { text, tokens: [...found.values()] };
}

/** Pure inverse projection, not an approval by itself. Only the three root
 * versions and the separately reviewed root ws version/resolved/integrity
 * tokens can change. The release MUST have the complete ws security fix;
 * local.6 accepts only the original vulnerable lock as historical evidence.
 * The verifier must still prove ALL inverse-projected bytes by old hashes. */
export function projectReleaseVersionPackages(packageBytes) {
  assert.deepEqual(Object.keys(packageBytes).sort(), Object.keys(reviewedPackageHashes).sort(), "Exactly the two reviewed package files are required");
  const entries = Object.keys(reviewedPackageHashes).map(name => [name, authorizedTokens(packageBytes[name], name)]);
  for (const [name, item] of entries) for (const token of item.tokens) assert.equal(item.text.slice(token.start, token.end), JSON.stringify(token.value), `Authorized token formatting changed: ${name}`);
  const isWs = token => token.parts[1] === "node_modules/ws";
  const versions = entries.flatMap(([, item]) => item.tokens.filter(token => !isWs(token)).map(token => token.value));
  assert(versions.every(version => version === reviewedDevelopmentVersion || version === authorizedReleaseVersion), "Only the exact reviewed development/release versions are authorized");
  assert.equal(new Set(versions).size, 1, "Package and both lock root versions must agree");
  const ws = entries.find(([name]) => name === "package-lock.json")[1].tokens.filter(isWs);
  const originalWs = ws.every(token => token.value === reviewedWsSecurityPatch.before[token.parts[2]]);
  const patchedWs = ws.every(token => token.value === reviewedWsSecurityPatch.after[token.parts[2]]);
  assert(originalWs || patchedWs, "The ws security patch must match all three exact reviewed fields; partial or unknown patches are rejected");
  const release = versions[0] === authorizedReleaseVersion;
  assert(release ? patchedWs : originalWs, release ? "The formal release requires the complete ws 8.23.0 security patch" : "The old local.6 lock is accepted only unchanged as historical evidence");
  return { version: versions[0], securityDependencyChanges: release ? ["ws"] : [], packageBytes: Object.fromEntries(entries.map(([name, item]) => {
    let projected = item.text;
    for (const token of item.tokens.sort((a, b) => b.start - a.start)) projected = projected.slice(0, token.start)
      + JSON.stringify(isWs(token) ? reviewedWsSecurityPatch.before[token.parts[2]] : reviewedDevelopmentVersion) + projected.slice(token.end);
    return [name, Buffer.from(projected, "utf8")];
  })) };
}

/** The fixed phase-one hashes are independent of any caller/manifest options.
 * All historical package bytes are proven only AFTER reversing the separately
 * reviewed ws safety fix. This is not a claim that dependencies are unchanged.
 * No other dependency/field/format/nested-version change is authorized. */
export function verifyHistoricalReleaseVersionTransition(packageBytes) {
  const projected = projectReleaseVersionPackages(packageBytes);
  for (const [name, expected] of Object.entries(reviewedPackageHashes)) assert.equal(sha(projected.packageBytes[name]), expected, `Package bytes exceed the exact release-version transition: ${name}`);
  return { ...projected, proofKind: "historical-version-ws-inverse-projection", historicalOnly: true, formalReleaseApproved: false,
    historicalPackageHashes: reviewedPackageHashes, historicalPackageChainPreserved: true,
    fromVersion: reviewedDevelopmentVersion, releaseVersionChanged: projected.version === authorizedReleaseVersion,
    historicalPackageProjectionPreserved: true, securityPatchSeparatelyReviewed: projected.securityDependencyChanges.length > 0,
    securityPatchAdvisory: reviewedWsSecurityPatch.advisory };
}

/** Formal 1.0.6 has exactly ONE accepted current lock: the separately reviewed
 * full security-transition after hash. Never catch its failure and fall back
 * to the older version/ws-only release (which still had toolchain advisories).
 * The old projection above remains explicitly historical, not release approval. */
export function verifyReleaseVersionTransition(packageBytes) {
  if (JSON.parse(Buffer.from(packageBytes["package.json"]).toString("utf8")).version === authorizedPatchReleaseVersion) {
    const patch = verifyReleasePatchVersionTransition(packageBytes);
    return { ...patch, fromVersion: reviewedDevelopmentVersion, patchFromVersion: patch.fromVersion, historicalOnly: false, formalReleaseApproved: true, historicalPackageHashes: reviewedPackageHashes,
      historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false,
      securityDependencyChanges: [...new Set(["ws", ...patch.securityDependencyChanges])].sort(), previousWsSecurityAdvisory: reviewedWsSecurityPatch.advisory };
  }
  const projection = projectReleaseVersionPackages(packageBytes);
  if (projection.version === reviewedDevelopmentVersion) return verifyHistoricalReleaseVersionTransition(packageBytes);
  const security = verifySecurityDependencyTransition(packageBytes);
  assert.deepEqual(security.previousPackageHashes, reviewedSecurityBeforePackageHashes, "Security maintenance must begin at the reviewed pre-maintenance release package anchors");
  return { ...security, version: authorizedReleaseVersion, fromVersion: reviewedDevelopmentVersion, releaseVersionChanged: true,
    historicalOnly: false, formalReleaseApproved: true, historicalPackageHashes: reviewedPackageHashes,
    // These are chain anchors, NOT hashes of fabricated inverse-projected current bytes.
    historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false,
    securityDependencyChanges: [...new Set(["ws", ...security.securityDependencyChanges])].sort(),
    previousWsSecurityAdvisory: reviewedWsSecurityPatch.advisory };
}

export function auditReleaseVersionTransition(root = repository) {
  root = path.resolve(root);
  const read = name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file) === file, "Release audit rejects links/nonordinary package files");
    return fs.readFileSync(file);
  };
  const result = verifyReleaseVersionTransition(Object.fromEntries(Object.keys(reviewedPackageHashes).map(name => [name, read(name)])));
  const { packageBytes: _bytes, ...report } = result;
  return { ...report, readOnly: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assert.deepEqual(process.argv.slice(2), ["--verify"]); console.log(JSON.stringify(auditReleaseVersionTransition(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
