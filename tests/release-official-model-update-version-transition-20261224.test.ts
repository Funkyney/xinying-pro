import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { officialModelUpdateReleaseBeforePath, officialModelUpdateReleaseLockPatchPath, officialModelUpdateReleaseReviewPath,
  officialModelUpdateReleaseSource, officialModelUpdateReleasePermissions, officialModelUpdateReleaseRouteInverses,
  officialModelUpdateReleaseGuardInverse, officialModelUpdateReleaseAttributeRules, officialModelUpdateReleaseSecurityPolicy,
  readOfficialModelUpdateReleaseBefore, readOfficialModelUpdateReleaseLockPatch, rewriteOfficialModelUpdateReleaseRootVersion,
  projectOfficialModelUpdateReleasePackages, projectOfficialModelUpdateReleaseRoute, projectOfficialModelUpdateReleaseAttributes,
  readOfficialModelUpdateReleaseSnapshot, proposeOfficialModelUpdateRelease, inspectOfficialModelUpdateReleaseSnapshot,
  verifyOfficialModelUpdateReleaseSnapshot, reviewedOfficialModelUpdateReleaseManifestSha256, reviewedOfficialModelUpdateReleaseBeforeSha256,
  baseOfficialModelUpdateReleaseSource, atomicSubmissionRepair, atomicSubmissionBeforePath, readAtomicSubmissionBefore,
  preAtomicReleaseVerifierPath, reviewedAtomicSubmissionBeforeSha256,
} from "../scripts/qa/release-official-model-update-version-transition-20261224.mjs";
import { verifyOfficialModelUpdateSourceSnapshot } from "../scripts/qa/official-model-update-source-transition-20261223.mjs";
import * as preAtomic from "../scripts/qa/release-official-model-update-pre-atomic-20261225.mjs";
import { createReviewedOfficialModelUpdateReleaseMirror } from "./helpers/submission-receipt-ui-historical-snapshot";

const repository = path.resolve(import.meta.dirname, ".."), hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
let root = repository, owned: ReturnType<typeof createReviewedOfficialModelUpdateReleaseMirror> | undefined;
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
let beforeBytes: Buffer, patchBytes: Buffer, before: any, patch: any, actual: any, proposal: any, inspected: any;
beforeAll(() => {
  if (["1.0.16", "1.0.17"].includes(JSON.parse(fs.readFileSync(path.join(repository, "package.json"), "utf8")).version)) {
    owned = createReviewedOfficialModelUpdateReleaseMirror(repository); root = owned.root;
  }
  beforeBytes = fs.readFileSync(path.join(root, officialModelUpdateReleaseBeforePath)); before = readOfficialModelUpdateReleaseBefore(beforeBytes);
  patchBytes = fs.readFileSync(path.join(root, officialModelUpdateReleaseLockPatchPath)); patch = readOfficialModelUpdateReleaseLockPatch(patchBytes);
  proposal = proposeOfficialModelUpdateRelease(root);
  // The proposer above still reads and independently checks the owned tree.
  // Its in-memory negative cases can reuse the already verified predecessor
  // snapshot instead of reading that complete 551-source tree a third time.
  actual = owned ? { ...owned.snapshot, manifestBytes: bytes(proposal.review) } : readOfficialModelUpdateReleaseSnapshot(root, bytes(proposal.review));
  inspected = inspectOfficialModelUpdateReleaseSnapshot(actual);
}, 30_000);
afterAll(() => { owned?.cleanup(); });
const mutateReview = (snapshot: any, mutate: (review: any) => void) => {
  const review = JSON.parse(Buffer.from(snapshot.manifestBytes).toString("utf8")); mutate(review); snapshot.manifestBytes = bytes(review);
};
describe("new independent 1.0.15 exact release/security proposal, without rewriting historical gates", () => {
  it("captures original 14 config/route bytes and all 551 canonical/raw source hashes without duplicating assets", () => {
    expect(before.fixture.source.sourceFiles).toBe(551); expect(before.fixture.source.normalizedInventorySha256).toBe(baseOfficialModelUpdateReleaseSource.normalizedInventorySha256);
    expect(before.fixture.source.byteExactInventorySha256).toBe("87e6f1f861862daba1290537763d53b6cc7be0f870058aa7837234706136db60");
    expect(Object.keys(before.files)).toHaveLength(8);
    expect(JSON.parse(before.files["package.json"].toString("utf8")).version).toBe("1.0.14");
    const lock = JSON.parse(before.files["package-lock.json"].toString("utf8")); expect(lock.version).toBe("1.0.14"); expect(lock.packages[""].version).toBe("1.0.14");
    expect(hash(before.files["package-lock.json"])).toBe("3c6e4e1d14d41b2ea5a50f99ff45a3275b23bcc061210346fac8b92de0c98b7b");
  });
  it("inverts exactly three lexical root version tokens and two complete audited lock nodes", () => {
    const current = Object.fromEntries(["package-lock.json", "package.json"].map(name => [name, actual.currentBytes[name]]));
    const old = Object.fromEntries(["package-lock.json", "package.json"].map(name => [name, before.files[name]]));
    expect(projectOfficialModelUpdateReleasePackages(current, old, patchBytes)).toEqual(old);
    expect(rewriteOfficialModelUpdateReleaseRootVersion(current["package.json"], "package.json", "1.0.15", "1.0.14")).toEqual(before.files["package.json"]);
    expect(patch.changedNodes.map((node: any) => node.path)).toEqual(["node_modules/entities", "node_modules/parse5"]);
    expect(patch.changedNodes.map((node: any) => node.after.version)).toEqual(["9.0.0", "8.1.1"]);
    expect(patch.addedNodes).toEqual([]); expect(patch.removedNodes).toEqual([]);
  });
  it.each(["wrong-root-version", "escaped-root-version", "duplicate-key", "dependency", "build-config", "lock-whitespace", "lock-integrity", "lock-runtime", "omit-security-patch", "extra-lock-node"])("rejects package/lock drift: %s", issue => {
    const current: any = { "package.json": Buffer.from(actual.currentBytes["package.json"]), "package-lock.json": Buffer.from(actual.currentBytes["package-lock.json"]) };
    const old = { "package.json": before.files["package.json"], "package-lock.json": before.files["package-lock.json"] };
    const edit = (name: string, from: string, to: string) => { const text = current[name].toString("utf8"); expect(text).toContain(from); current[name] = Buffer.from(text.replace(from, to)); };
    if (issue === "wrong-root-version") edit("package.json", '"version": "1.0.15"', '"version": "1.0.16"');
    if (issue === "escaped-root-version") edit("package.json", '"version": "1.0.15"', '"version": "1.0.1\\u0035"');
    if (issue === "duplicate-key") edit("package.json", '"version": "1.0.15"', '"version": "1.0.15", "version": "1.0.15"');
    if (issue === "dependency") edit("package.json", '"dependencies": {', '"dependencies": { "unreviewed": "*",');
    if (issue === "build-config") edit("package.json", '"asar": true', '"asar": false');
    if (issue === "lock-whitespace") current["package-lock.json"] = Buffer.concat([current["package-lock.json"], Buffer.from(" ")]);
    if (issue === "lock-integrity") edit("package-lock.json", patch.changedNodes[0].after.integrity, "sha512-unreviewed");
    if (issue === "lock-runtime") edit("package-lock.json", '"version": "43.9.2"', '"version": "43.9.1"');
    if (issue === "omit-security-patch") current["package-lock.json"] = rewriteOfficialModelUpdateReleaseRootVersion(before.files["package-lock.json"], "package-lock.json", "1.0.14", "1.0.15");
    if (issue === "extra-lock-node") edit("package-lock.json", '"packages": {', '"packages": { "node_modules/unreviewed": {"version":"1"},');
    expect(() => projectOfficialModelUpdateReleasePackages(current, old, patchBytes)).toThrow();
  });
  it.each(["node-version", "node-raw-block", "node-integrity", "metadata-integrity", "extra-node", "removed-node", "high-advisory", "lock-before", "lock-after"])("rejects security proposal tampering: %s", issue => {
    const candidate = structuredClone(patch);
    if (issue === "node-version") candidate.changedNodes[1].after.version = "8.1.2";
    if (issue === "node-raw-block") candidate.changedNodes[0].afterRaw.entryBlock += " ";
    if (issue === "node-integrity") candidate.changedNodes[0].after.integrity = "sha512-other";
    if (issue === "metadata-integrity") candidate.officialMetadata[0].integrity = "sha512-other";
    if (issue === "extra-node") candidate.changedNodes.push(candidate.changedNodes[0]);
    if (issue === "removed-node") candidate.removedNodes.push("node_modules/runtime");
    if (issue === "high-advisory") candidate.advisory = "unreviewed";
    if (issue === "lock-before") candidate.beforeLockSha256 = hash("other before");
    if (issue === "lock-after") candidate.patchedVersion14LockSha256 = hash("other after");
    expect(() => readOfficialModelUpdateReleaseLockPatch(bytes(candidate))).toThrow();
  });
  it.each(Object.keys(officialModelUpdateReleaseRouteInverses))("allows only the enumerated route inverse for %s", name => {
    expect(projectOfficialModelUpdateReleaseRoute(actual.currentBytes[name], officialModelUpdateReleaseRouteInverses[name], before.files[name])).toEqual(before.files[name]);
    expect(() => projectOfficialModelUpdateReleaseRoute(Buffer.concat([actual.currentBytes[name], Buffer.from("# unreviewed\n")]), officialModelUpdateReleaseRouteInverses[name], before.files[name])).toThrow();
  });
  it("allows exactly two appended byte-preserving fixture attributes, not a blanket source exemption", () => {
    expect(projectOfficialModelUpdateReleaseAttributes(actual.currentBytes[".gitattributes"], before.files[".gitattributes"])).toEqual(before.files[".gitattributes"]);
    expect(officialModelUpdateReleaseAttributeRules).toHaveLength(2);
    for (const suffix of ["/src/** -text\n", " ", "\n"]) expect(() => projectOfficialModelUpdateReleaseAttributes(Buffer.concat([actual.currentBytes[".gitattributes"], Buffer.from(suffix)]), before.files[".gitattributes"])).toThrow();
  });
  it("retains the old .gitattributes CRLF allowance through the full 15→14→c8→545 historical chain", () => {
    const candidate: any = structuredClone(actual);
    const crlf = Buffer.from(Buffer.from(candidate.currentBytes[".gitattributes"]).toString("utf8").replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"));
    candidate.currentBytes[".gitattributes"] = crlf;
    candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.attributesBytes = crlf;
    const result = inspectOfficialModelUpdateReleaseSnapshot(candidate);
    expect(result.report).toMatchObject({ version: "1.0.15", currentSourceFiles: 551, diagnosticSourceFiles: 545, historicalReleaseChainVerified: true });
    expect(verifyOfficialModelUpdateSourceSnapshot(result.historicalSourceSnapshot)).toMatchObject({ version: "1.0.14", currentSourceFiles: 551, diagnosticSourceFiles: 545 });
    expect(projectOfficialModelUpdateReleaseAttributes(crlf, before.files[".gitattributes"])).toEqual(before.files[".gitattributes"]);
  });
  it.each(["content", "space", "lone-cr", "invalid-utf8", "repeated-evidence-disagreement"])("does not let attribute CRLF normalization hide %s", issue => {
    const candidate: any = structuredClone(actual);
    const crlf = Buffer.from(Buffer.from(candidate.currentBytes[".gitattributes"]).toString("utf8").replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"));
    candidate.currentBytes[".gitattributes"] = crlf;
    candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.attributesBytes = issue === "repeated-evidence-disagreement"
      ? Buffer.from(crlf.toString("utf8").replaceAll("\r\n", "\n")) : crlf;
    if (issue === "content") candidate.currentBytes[".gitattributes"] = Buffer.concat([crlf, Buffer.from("/src/** -text\r\n")]);
    if (issue === "space") candidate.currentBytes[".gitattributes"] = Buffer.concat([crlf, Buffer.from(" ")]);
    if (issue === "lone-cr") candidate.currentBytes[".gitattributes"] = Buffer.concat([crlf, Buffer.from("\r")]);
    if (issue === "invalid-utf8") candidate.currentBytes[".gitattributes"] = Buffer.concat([crlf, Buffer.from([0xff])]);
    expect(() => inspectOfficialModelUpdateReleaseSnapshot(candidate)).toThrow();
  });
  it.each(["package.json", "package-lock.json", ".github/workflows/ci.yml", ".github/workflows/release.yml", "scripts/packaging/before-pack.cjs", "scripts/packaging/after-pack.cjs"])("does not extend attribute-only EOL handling to protected %s", name => {
    const candidate: any = structuredClone(actual);
    candidate.currentBytes[name] = Buffer.from(Buffer.from(candidate.currentBytes[name]).toString("utf8").replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"));
    expect(() => inspectOfficialModelUpdateReleaseSnapshot(candidate)).toThrow();
  });
  it("proves new guard policy differs only by the fixed current-inventory policy and proof routing", () => {
    expect(projectOfficialModelUpdateReleaseRoute(actual.guardBytes, officialModelUpdateReleaseGuardInverse, before.files["scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs"]))
      .toEqual(before.files["scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs"]);
    expect(officialModelUpdateReleaseSecurityPolicy.originalElevenPackageRuntimeBanUnchanged).toBe(true);
    expect(officialModelUpdateReleaseSecurityPolicy.highCriticalAndProductionReachabilityChecksUnchanged).toBe(true);
  });
  it("validates the actual 551→545 diagnostic→immutable14 chain as a proposal without operational grants", () => {
    expect(inspected.report).toMatchObject({ version: "1.0.15", currentSourceFiles: 551, currentSourceInventorySha256: officialModelUpdateReleaseSource.normalizedInventorySha256,
      diagnosticSourceFiles: 545, diagnosticPredecessorVerified: true, historicalReleaseChainVerified: true, formalReleaseApproved: false,
      publicationAuthorized: false, localReplacementAuthorized: false, versionChangeAuthorized: false, proposalOnly: true,
      sourceOnlyPublicationPermissionInherited: false, historicalPublicationPermissionInherited: false, dependencySecurityPatchVerified: true,
      signingAndSecurityPolicyUnchanged: true, fullActualLiveAuditRequired: true, nativePackageVerificationRequired: true });
    expect(verifyOfficialModelUpdateSourceSnapshot(inspected.historicalSourceSnapshot)).toMatchObject({ version: "1.0.14", currentSourceFiles: 551, diagnosticSourceFiles: 545, publicationAuthorized: false });
    expect(() => verifyOfficialModelUpdateSourceSnapshot(actual.sourceSnapshot)).toThrow();
  });
  it("keeps original 8c gate/d4ca approval/85ebd58 CLI bytes immutable and validates only the atomic one-file successor", () => {
    const sealed = readAtomicSubmissionBefore(actual.atomicBeforeBytes);
    expect(atomicSubmissionBeforePath).toBe("tests/fixtures/official-generation-atomic-submission-before-20261225.json");
    expect(hash(fs.readFileSync(path.join(root, preAtomicReleaseVerifierPath)))).toBe("8c76130e9fbbb36ebbcc97363b11b4edfe79a7a048fa7bfde08c79256e52fe21");
    expect(hash(sealed.files["scripts/qa/release-official-model-update-version-transition-20261224.json"])).toBe("d4cae4ab4d854f65b5874b02a7a7c938b9e50398af63144737ff98e82de4d63b");
    expect(sealed.fixture.baseCommit).toBe("85ebd58b11a481a58ee6e19647102f638eadda60");
    expect(hash(sealed.files[atomicSubmissionRepair.path])).toBe("c2997c302771c4fb6352754c281896d03cfb64085c305e27adb6c473b6154fdd");
    expect(inspected.report).toMatchObject({ atomicAiSubmissionRepairVerified: true, exactAtomicChangedSourcePaths: ["src/cli/director-run.ts"],
      currentSourceInventorySha256: "c27c2b1106d9ccc395827178c0e73ef1fc09a11e9db11041bf1ee4300d3ae3a7",
      baseSourceInventorySha256: "3254e904f915354d469f2e2e2d47b8ca97b3caedd460e8767fd3b6b0d157b136",
      preAtomicReleaseVerified: true, onlyThreeNativeMetadataLiteralsChanged: true, otherSixNativeFixturesUnchanged: true,
      basePublicationPermissionInherited: false, publicationAuthorized: false, atomicAiSubmissionRepairAuthorized: false });
    expect(preAtomic.verifyOfficialModelUpdateReleaseSnapshot(inspected.preAtomicReleaseSnapshot)).toMatchObject({ formalReleaseApproved: true,
      currentSourceInventorySha256: baseOfficialModelUpdateReleaseSource.normalizedInventorySha256 });
    expect(() => preAtomic.verifyOfficialModelUpdateReleaseSnapshot(actual)).toThrow();
  });
  it.each(["atomic-before", "preserved-verifier", "atomic-source", "second-source", "extra-source", "atomic-path", "atomic-before-sha", "atomic-after-sha", "broader-business", "inherited-grant", "native-source", "driver-extra-code", "sixth-fixture-policy"])("does not widen the exact atomic successor: %s", issue => {
    const candidate: any = structuredClone(actual), append = (value: Uint8Array) => Buffer.concat([value, Buffer.from("\n ")]);
    const source = candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    if (issue === "atomic-before") candidate.atomicBeforeBytes = append(candidate.atomicBeforeBytes);
    if (issue === "preserved-verifier") candidate.baseVerifierBytes = append(candidate.baseVerifierBytes);
    if (issue === "atomic-source") source[atomicSubmissionRepair.path] = append(source[atomicSubmissionRepair.path]);
    if (issue === "second-source") source["src/core/service.ts"] = append(source["src/core/service.ts"]);
    if (issue === "extra-source") source["src/unreviewed.ts"] = Buffer.from("extra");
    if (issue === "atomic-path") mutateReview(candidate, review => { review.atomicRepair.path = "src/core/service.ts"; });
    if (issue === "atomic-before-sha") mutateReview(candidate, review => { review.atomicRepair.beforeNormalizedSha256 = hash("other before"); });
    if (issue === "atomic-after-sha") mutateReview(candidate, review => { review.atomicRepair.afterNormalizedSha256 = hash("other after"); });
    if (issue === "broader-business") mutateReview(candidate, review => { review.atomicRepair.broaderBusinessChangesAuthorized = true; });
    if (issue === "inherited-grant") mutateReview(candidate, review => { review.authorization.basePublicationPermissionInherited = true; });
    if (issue === "native-source") candidate.nativeBytes["scripts/fixtures/model-update-release-native-20261224.cjs"] = append(candidate.nativeBytes["scripts/fixtures/model-update-release-native-20261224.cjs"]);
    if (issue === "driver-extra-code") candidate.nativeBytes["scripts/verify-official-model-update-release-20261224.mjs"] = append(candidate.nativeBytes["scripts/verify-official-model-update-release-20261224.mjs"]);
    if (issue === "sixth-fixture-policy") mutateReview(candidate, review => { review.current.nativeVerification["scripts/fixtures/model-update-release-material-library-20261224.cjs"] = hash("unreviewed fixture policy"); });
    expect(() => inspectOfficialModelUpdateReleaseSnapshot(candidate)).toThrow();
  });
  it.each(["source", "gate", "manifest", "driver", "native"])("rejects changed sealed before bytes for %s", issue => {
    const sealed = JSON.parse(Buffer.from(actual.atomicBeforeBytes).toString("utf8"));
    const names = { source: atomicSubmissionRepair.path, gate: "scripts/qa/release-official-model-update-version-transition-20261224.mjs",
      manifest: "scripts/qa/release-official-model-update-version-transition-20261224.json", driver: "scripts/verify-official-model-update-release-20261224.mjs",
      native: "scripts/fixtures/model-update-release-native-20261224.cjs" };
    sealed.files[names[issue]].sha256 = hash("forged old evidence");
    expect(() => readAtomicSubmissionBefore(bytes(sealed))).toThrow();
  });
  it("does not read or write during in-memory complete proposal verification", () => {
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(() => { throw Error("pure check read"); });
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => { throw Error("pure check write"); });
    try { expect(inspectOfficialModelUpdateReleaseSnapshot(actual).report.publicationAuthorized).toBe(false); expect(read).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled(); }
    finally { read.mockRestore(); write.mockRestore(); }
  });
  it("permits only the predecessor's known-text CRLF normalization rather than requiring this Windows raw inventory on every checkout", () => {
    const candidate: any = structuredClone(actual);
    const sources = candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    const name = "src/shared/active-generation-receipt-evidence.ts";
    sources[name] = Buffer.from(Buffer.from(sources[name]).toString("utf8").replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"));
    expect(inspectOfficialModelUpdateReleaseSnapshot(candidate).report).toMatchObject({ currentSourceFiles: 551,
      currentSourceInventorySha256: officialModelUpdateReleaseSource.normalizedInventorySha256, onlyPreviouslyReviewedSourceEolNormalization: true,
      rawSourceInventoryMatchesCapture: false, publicationAuthorized: false });
  });
  it.each(["source", "source-crlf-content", "source-manifest", "source-before", "source-verifier", "diagnostic-manifest", "lock-patch", "guard", "native", "extra-native", "root-package", "nested-package", "nested-hooks", "attributes", "unlisted-current-file", "local-grant", "generation-grant", "security-policy", "runtime-version", "extra-field"])("fails closed for full snapshot tampering: %s", issue => {
    const candidate: any = structuredClone(actual), append = (value: Uint8Array) => Buffer.concat([value, Buffer.from("\n ")]);
    const sources = candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    if (issue === "source") sources["src/core/service.ts"] = append(sources["src/core/service.ts"]);
    if (issue === "source-crlf-content") sources["src/core/service.ts"] = Buffer.from(Buffer.from(sources["src/core/service.ts"]).toString("utf8").replace("import", "//changed\r\nimport"));
    if (issue === "source-manifest") candidate.sourceSnapshot.manifestBytes = append(candidate.sourceSnapshot.manifestBytes);
    if (issue === "source-before") candidate.sourceSnapshot.beforeBytes = append(candidate.sourceSnapshot.beforeBytes);
    if (issue === "source-verifier") candidate.sourceVerifierBytes = append(candidate.sourceVerifierBytes);
    if (issue === "diagnostic-manifest") candidate.sourceSnapshot.predecessorSnapshot.manifestBytes = append(candidate.sourceSnapshot.predecessorSnapshot.manifestBytes);
    if (issue === "lock-patch") candidate.lockPatchBytes = append(candidate.lockPatchBytes);
    if (issue === "guard") candidate.guardBytes = append(candidate.guardBytes);
    if (issue === "native") { const name = Object.keys(candidate.nativeBytes)[0]; candidate.nativeBytes[name] = append(candidate.nativeBytes[name]); }
    if (issue === "extra-native") candidate.nativeBytes["scripts/fixtures/not-reviewed.cjs"] = Buffer.from("");
    if (issue === "root-package") candidate.currentBytes["package.json"] = append(candidate.currentBytes["package.json"]);
    if (issue === "nested-package") candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.packageBytes["package.json"] = append(candidate.currentBytes["package.json"]);
    if (issue === "nested-hooks") candidate.sourceSnapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.routingBytes["scripts/packaging/before-pack.cjs"] = append(candidate.currentBytes["scripts/packaging/before-pack.cjs"]);
    if (issue === "attributes") candidate.currentBytes[".gitattributes"] = append(candidate.currentBytes[".gitattributes"]);
    if (issue === "unlisted-current-file") candidate.currentBytes["src/extra.ts"] = Buffer.from("");
    if (issue === "local-grant") mutateReview(candidate, review => { review.authorization.localReplacementAuthorized = true; });
    if (issue === "generation-grant") mutateReview(candidate, review => { review.authorization.generationOrUploadAuthorized = true; });
    if (issue === "security-policy") mutateReview(candidate, review => { review.securityPolicy.originalElevenPackageRuntimeBanUnchanged = false; });
    if (issue === "runtime-version") mutateReview(candidate, review => { review.current.electronVersion = "43.4.1"; });
    if (issue === "extra-field") candidate.skipHistoricalGate = true;
    expect(() => inspectOfficialModelUpdateReleaseSnapshot(candidate)).toThrow();
  });
  it("requires separate exact-byte pins rather than treating a generated proposal or local installed candidate as publication approval", () => {
    expect(proposal.proposalOnly).toBe(true); expect(proposal.publicationAuthorized).toBe(false); expect(proposal.localReplacementAuthorized).toBe(false);
    expect(officialModelUpdateReleasePermissions.priorPermissionGrantsInherited).toBe(false);
    const pinned = /^[a-f0-9]{64}$/.test(reviewedOfficialModelUpdateReleaseManifestSha256) && /^[a-f0-9]{64}$/.test(reviewedOfficialModelUpdateReleaseBeforeSha256)
      && /^[a-f0-9]{64}$/.test(reviewedAtomicSubmissionBeforeSha256);
    if (!pinned) expect(() => verifyOfficialModelUpdateReleaseSnapshot(actual)).toThrow(/not pinned/);
    else expect(verifyOfficialModelUpdateReleaseSnapshot(readOfficialModelUpdateReleaseSnapshot(root))).toMatchObject({ formalReleaseApproved: true, publicationAuthorized: true, localReplacementAuthorized: false });
    expect(officialModelUpdateReleaseReviewPath).toBe("scripts/qa/release-official-model-update-version-transition-20261224.json");
  });
});
