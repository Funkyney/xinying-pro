import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditSubmissionReceiptUiRepair, projectReviewedSubmissionReceiptUiReleaseSnapshot,
  proposeSubmissionReceiptUiRepair, readSubmissionReceiptUiRepairSnapshot, reviewedSubmissionReceiptUiManifestSha256,
  sha256, submissionReceiptUiBaseline, submissionReceiptUiBeforeFixtureSha256, submissionReceiptUiBeforePath,
  verifySubmissionReceiptUiDelta, verifySubmissionReceiptUiRepairSnapshot,
} from "../scripts/qa/local-submission-receipt-ui-repair-20261223.mjs";
import { auditCurrentReleasePackageTransition, verifyVideoAuthorizationLegacyReleaseSnapshot } from "../scripts/qa/release-video-authorization-legacy-version-transition-20261220.mjs";
import { createReviewedSubmissionReceiptUiRepairMirror, createReviewedVideoAuthorizationLegacyReleaseMirror } from "./helpers/submission-receipt-ui-historical-snapshot";

const currentRepository = path.resolve(import.meta.dirname, ".."), diagnosticHistory = createReviewedSubmissionReceiptUiRepairMirror(currentRepository);
const repository = diagnosticHistory.root, read = (name: string) => fs.readFileSync(path.join(repository, name));
afterAll(() => diagnosticHistory.cleanup());
let releaseHistory: ReturnType<typeof createReviewedVideoAuthorizationLegacyReleaseMirror>;
beforeAll(() => { releaseHistory = createReviewedVideoAuthorizationLegacyReleaseMirror(repository); }, 30_000);
afterAll(() => releaseHistory?.cleanup());
const fixture = JSON.parse(read(submissionReceiptUiBeforePath).toString("utf8")), before = fixture.sourceInventory;
const changedPaths = ["src/core/service.ts", "src/main/official-mcp/service.ts"], addedPath = "src/shared/synthetic-receipt-ui-test.ts";
const sorted = (value: Record<string, string>) => Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
const after = sorted({ ...before, ...Object.fromEntries(changedPaths.map(name => [name, sha256(`synthetic reviewed repair:${name}`)])), [addedPath]: sha256("synthetic source addition") });
const permissions = { sourceRepairApproved: true, localReplacementAuthorized: false, publicationAuthorized: false,
  versionChangeAuthorized: false, credentialsOrProfileAccessAuthorized: false, generationOrUploadAuthorized: false };
const proposal = () => ({ schemaVersion: 1, kind: "reviewed-submission-receipt-ui-local-repair-20261223", version: "1.0.14",
  authorization: { ...permissions }, before: { ...submissionReceiptUiBaseline }, after: { sourceFiles: 545, sourceInventorySha256: sha256(JSON.stringify(after)) },
  changes: Object.fromEntries(changedPaths.map(name => [name, { beforeSha256: before[name], afterSha256: after[name] }])),
  added: { [addedPath]: { sha256: after[addedPath] } }, beforeFixture: { path: submissionReceiptUiBeforePath, sha256: submissionReceiptUiBeforeFixtureSha256 } });
const sourceBytes = (snapshot: any) => snapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
const mutate = (bytes: Uint8Array) => Buffer.concat([Buffer.from(bytes), Buffer.from("\n ")]);

describe("repair-only submission receipt/UI delta, without inheriting a release or installation grant", () => {
  it("still rejects the new 551-source checkout in the unchanged 545-source diagnostic gate", () => {
    expect(() => auditSubmissionReceiptUiRepair(currentRepository)).toThrow();
    expect(auditSubmissionReceiptUiRepair(repository)).toMatchObject({ currentSourceFiles: 545,
      currentSourceInventorySha256: "6ca356dfee228c84fc507095895544a4f851981a532aab6b8f5bfd02282a66f1" });
  });
  it("checks a complete fixed 544-source baseline and exact synthetic changed/added sets", () => {
    expect(verifySubmissionReceiptUiDelta(before, after, proposal())).toMatchObject({ exactChangedSources: changedPaths, exactAddedSources: [addedPath], currentSourceFiles: 545 });
  });
  it.each(["extra-source", "removed-source", "unlisted-change", "missing-change", "wrong-after", "wrong-before", "wrong-added", "missing-added", "wrong-count", "wrong-inventory",
    "publication", "replacement", "version-permission", "profile", "generation", "wrong-version", "old-commit", "old-verifier", "wrong-before-fixture", "extra-field"])("rejects %s", kind => {
    const current = { ...after }, review: any = proposal();
    if (kind === "extra-source") current["src/unreviewed.ts"] = sha256("unreviewed");
    if (kind === "removed-source") delete current["src/core/database.ts"];
    if (kind === "unlisted-change") current["src/core/database.ts"] = sha256("unlisted");
    if (kind === "missing-change") current[changedPaths[0]] = before[changedPaths[0]];
    if (kind === "wrong-after") review.changes[changedPaths[0]].afterSha256 = sha256("wrong after");
    if (kind === "wrong-before") review.changes[changedPaths[0]].beforeSha256 = sha256("wrong before");
    if (kind === "wrong-added") review.added[addedPath].sha256 = sha256("wrong addition");
    if (kind === "missing-added") delete review.added[addedPath];
    if (kind === "wrong-count") review.after.sourceFiles--;
    if (kind === "wrong-inventory") review.after.sourceInventorySha256 = sha256("wrong complete inventory");
    if (kind === "publication") review.authorization.publicationAuthorized = true;
    if (kind === "replacement") review.authorization.localReplacementAuthorized = true;
    if (kind === "version-permission") review.authorization.versionChangeAuthorized = true;
    if (kind === "profile") review.authorization.credentialsOrProfileAccessAuthorized = true;
    if (kind === "generation") review.authorization.generationOrUploadAuthorized = true;
    if (kind === "wrong-version") review.version = "1.0.15";
    if (kind === "old-commit") review.before.commit = "0".repeat(40);
    if (kind === "old-verifier") review.before.verifierSha256 = sha256("different verifier");
    if (kind === "wrong-before-fixture") review.beforeFixture.sha256 = sha256("other before fixture");
    if (kind === "extra-field") review.skipHistoricalProof = true;
    expect(() => verifySubmissionReceiptUiDelta(before, current, review)).toThrow();
  });
  it("requires independent pin approval before actual source or a historical view is accepted", () => {
    const actual = readSubmissionReceiptUiRepairSnapshot(repository), proof = verifySubmissionReceiptUiRepairSnapshot(actual);
    expect(reviewedSubmissionReceiptUiManifestSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(proof).toMatchObject({ version: "1.0.14", repairOnly: true, formalReleaseApproved: false, sourceRepairApproved: true,
      historicalProofUnchanged: true, historicalPublicationPermissionInherited: false, localReplacementAuthorized: false,
      publicationAuthorized: false, versionChangeAuthorized: false, credentialsOrProfileAccessAuthorized: false,
      generationOrUploadAuthorized: false, profileReadOrCopied: false, uploads: 0, generations: 0 });
    expect(proof.exactChangedSources.length + proof.exactAddedSources.length).toBeGreaterThan(0);
    const projected = projectReviewedSubmissionReceiptUiReleaseSnapshot(actual);
    expect(verifyVideoAuthorizationLegacyReleaseSnapshot(projected.historicalSnapshot)).toMatchObject({ version: "1.0.14", currentSourceFiles: 544, formalReleaseApproved: true });
    expect(() => auditCurrentReleasePackageTransition(repository)).toThrow();
  });
  it.each(["current-source", "unlisted-source", "source-addition", "before-bytes", "previous-verifier", "old-manifest", "old-guard", "package", "workflow", "permission", "extra-field"])("does not project tampered %s", kind => {
    const actual: any = structuredClone(readSubmissionReceiptUiRepairSnapshot(repository));
    const review = JSON.parse(Buffer.from(actual.manifestBytes).toString("utf8"));
    if (kind === "current-source") { const name = Object.keys(review.changes)[0] ?? Object.keys(review.added)[0]; sourceBytes(actual)[name] = mutate(sourceBytes(actual)[name]); }
    if (kind === "unlisted-source") sourceBytes(actual)["src/main/main.ts"] = mutate(sourceBytes(actual)["src/main/main.ts"]);
    if (kind === "source-addition") sourceBytes(actual)["src/unreviewed.ts"] = Buffer.from("export {};\n");
    if (kind === "before-bytes") actual.beforeBytes = mutate(actual.beforeBytes);
    if (kind === "previous-verifier") actual.previousVerifierBytes = mutate(actual.previousVerifierBytes);
    if (kind === "old-manifest") actual.releaseSnapshot.manifestBytes = mutate(actual.releaseSnapshot.manifestBytes);
    if (kind === "old-guard") actual.releaseSnapshot.guardBytes = mutate(actual.releaseSnapshot.guardBytes);
    if (kind === "package") actual.releaseSnapshot.historicalSnapshot.historicalSnapshot.packageBytes["package.json"] = mutate(actual.releaseSnapshot.historicalSnapshot.historicalSnapshot.packageBytes["package.json"]);
    if (kind === "workflow") actual.releaseSnapshot.historicalSnapshot.historicalSnapshot.workflowBytes[".github/workflows/release.yml"] = mutate(actual.releaseSnapshot.historicalSnapshot.historicalSnapshot.workflowBytes[".github/workflows/release.yml"]);
    if (kind === "permission") { review.authorization.publicationAuthorized = true; actual.manifestBytes = Buffer.from(JSON.stringify(review)); }
    if (kind === "extra-field") actual.skipHistoricalProof = true;
    expect(() => verifySubmissionReceiptUiRepairSnapshot(actual)).toThrow();
    expect(() => projectReviewedSubmissionReceiptUiReleaseSnapshot(actual)).toThrow();
  });
  it("gives historical positive/negative tests an owned exact 1.0.14 mirror only", () => {
    expect(auditCurrentReleasePackageTransition(releaseHistory.root)).toMatchObject({ version: "1.0.14", formalReleaseApproved: true, currentSourceFiles: 544 });
  });
  it("keeps pure proof verification free of reads", () => {
    const snapshot = readSubmissionReceiptUiRepairSnapshot(repository), reader = vi.spyOn(fs, "readFileSync");
    try { expect(verifySubmissionReceiptUiRepairSnapshot(snapshot).publicationAuthorized).toBe(false); expect(reader).not.toHaveBeenCalled(); }
    finally { reader.mockRestore(); }
  });
  it("keeps the complete on-disk diagnostic audit free of writes", () => {
    const writers = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Repair audit must be read-only"); }));
    try {
      expect(auditSubmissionReceiptUiRepair(repository).formalReleaseApproved).toBe(false);
      for (const writer of writers) expect(writer).not.toHaveBeenCalled();
    } finally { for (const writer of writers) writer.mockRestore(); }
  });
  it("reproduces the exact separately reviewed diagnostic proposal without writing", () => {
    const writers = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const)
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Repair proposal must be read-only"); }));
    try {
      expect(proposeSubmissionReceiptUiRepair(repository)).toMatchObject({ proposalOnly: true, manifestSha256: reviewedSubmissionReceiptUiManifestSha256, publicationAuthorized: false, localReplacementAuthorized: false });
      for (const writer of writers) expect(writer).not.toHaveBeenCalled();
    } finally { for (const writer of writers) writer.mockRestore(); }
  });
});
