import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import receiptBefore from "./fixtures/official-generation-submission-receipt-ui-before-20261223.json";
import receiptReview from "../scripts/qa/local-submission-receipt-ui-repair-20261223.json";
import { auditOfficialModelUpdateSource, officialModelUpdateSourceBaseline, officialModelUpdateSourceBeforePath,
  officialModelUpdateSourcePermissions, projectReviewedOfficialModelUpdateSourceSnapshot,
  readOfficialModelUpdateSourceSnapshot, reviewedOfficialModelUpdateSourceBeforeSha256,
  reviewedOfficialModelUpdateSourceManifestSha256, sha256, verifyOfficialModelUpdateSourceDelta,
  verifyOfficialModelUpdateSourceSnapshot } from "../scripts/qa/official-model-update-source-transition-20261223.mjs";
import { createReviewedOfficialModelUpdateSourceReleaseMirror } from "./helpers/submission-receipt-ui-historical-snapshot";

const sorted = (value: Record<string, string>) => Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
// Reconstruct the independently pinned diagnostic AFTER inventory, never the
// released 544-source tree and never whatever is currently being edited.
const before = sorted({ ...receiptBefore.sourceInventory,
  ...Object.fromEntries(Object.entries(receiptReview.changes).map(([name, item]) => [name, item.afterSha256])),
  ...Object.fromEntries(Object.entries(receiptReview.added).map(([name, item]) => [name, item.sha256])) });
const changedPath = "src/main/official-mcp/generation-model-catalog.ts", addedPath = "src/shared/synthetic-model-update-test.ts";
const after = sorted({ ...before, [changedPath]: sha256("synthetic model catalog update"), [addedPath]: sha256("synthetic source addition") });
const review = () => ({ schemaVersion: 1, kind: "official-model-update-source-only-20261223", version: "1.0.14",
  authorization: { ...officialModelUpdateSourcePermissions }, before: { ...officialModelUpdateSourceBaseline },
  after: { sourceFiles: 546, sourceInventorySha256: sha256(JSON.stringify(after)) },
  changes: { [changedPath]: { beforeSha256: before[changedPath], afterSha256: after[changedPath] } },
  added: { [addedPath]: { sha256: after[addedPath] } },
  beforeFixture: { path: officialModelUpdateSourceBeforePath, sha256: sha256("synthetic before bytes, not an approval") },
  officialDeclarations: { "tests/fixtures/synthetic-model-declaration.json": sha256("synthetic declaration bytes") } });
const repository = path.resolve(import.meta.dirname, "..");
let actualSnapshot: any;
let owned: ReturnType<typeof createReviewedOfficialModelUpdateSourceReleaseMirror>;
beforeAll(() => { owned = createReviewedOfficialModelUpdateSourceReleaseMirror(repository); actualSnapshot = readOfficialModelUpdateSourceSnapshot(owned.root); });
afterAll(() => { owned?.cleanup(); });

describe("new model source-only successor scaffold preserves the diagnostic predecessor", () => {
  it("starts with all 545 independently reviewed diagnostic sources, not the released 544", () => {
    expect(Object.keys(before)).toHaveLength(545);
    expect(sha256(JSON.stringify(before))).toBe("6ca356dfee228c84fc507095895544a4f851981a532aab6b8f5bfd02282a66f1");
    expect(before["src/main/job-worker.ts"]).toBe(receiptReview.changes["src/main/job-worker.ts"].afterSha256);
    expect(before["src/shared/official-create-response-inspection.ts"]).toBe(receiptReview.added["src/shared/official-create-response-inspection.ts"].sha256);
    expect(officialModelUpdateSourceBaseline.predecessorManifestSha256).toBe("b54e4a4b0ce3f137585e122d81d91f2cc0a21bddee544bcdc1311e6c9b521a93");
  });
  it("checks only an exact synthetic changed/added set without approving or touching files", () => {
    const reader = vi.spyOn(fs, "readFileSync").mockImplementation(() => { throw Error("Pure source delta must not read"); });
    const writer = vi.spyOn(fs, "writeFileSync").mockImplementation(() => { throw Error("Pure source delta must not write"); });
    try {
      expect(verifyOfficialModelUpdateSourceDelta(before, after, review())).toEqual({ exactChangedSources: [changedPath], exactAddedSources: [addedPath],
        currentSourceFiles: 546, currentSourceInventorySha256: sha256(JSON.stringify(after)) });
      expect(reader).not.toHaveBeenCalled(); expect(writer).not.toHaveBeenCalled();
    } finally { reader.mockRestore(); writer.mockRestore(); }
  });
  it.each(["extra", "removed", "renamed", "unlisted-change", "missing-change", "wrong-before", "wrong-after", "wrong-added", "missing-added", "wrong-count", "wrong-inventory",
    "wrong-parent-proof", "wrong-parent-gate", "released-544-baseline", "wrong-version", "extra-field", "declaration-path", "missing-declarations", "revert-diagnostic-worker", "remove-diagnostic-helper"])("rejects %s without widening a historical gate", issue => {
    const candidate = { ...after }, proposal: any = review();
    if (issue === "extra") candidate["src/extra.ts"] = sha256("extra");
    if (issue === "removed") delete candidate["src/core/database.ts"];
    if (issue === "renamed") { delete candidate[changedPath]; candidate["src/renamed.ts"] = after[changedPath]; }
    if (issue === "unlisted-change") candidate["src/core/database.ts"] = sha256("not listed");
    if (issue === "missing-change") candidate[changedPath] = before[changedPath];
    if (issue === "wrong-before") proposal.changes[changedPath].beforeSha256 = sha256("wrong");
    if (issue === "wrong-after") proposal.changes[changedPath].afterSha256 = sha256("wrong");
    if (issue === "wrong-added") proposal.added[addedPath].sha256 = sha256("wrong");
    if (issue === "missing-added") delete proposal.added[addedPath];
    if (issue === "wrong-count") proposal.after.sourceFiles--;
    if (issue === "wrong-inventory") proposal.after.sourceInventorySha256 = sha256("wrong complete inventory");
    if (issue === "wrong-parent-proof") proposal.before.predecessorManifestSha256 = sha256("other predecessor");
    if (issue === "wrong-parent-gate") proposal.before.predecessorVerifierSha256 = sha256("rewritten old gate");
    if (issue === "released-544-baseline") proposal.before.sourceFiles = 544;
    if (issue === "wrong-version") proposal.version = "1.0.15";
    if (issue === "extra-field") proposal.skipPredecessor = true;
    if (issue === "declaration-path") proposal.officialDeclarations = { "../../profile/token.json": sha256("not read") };
    if (issue === "missing-declarations") proposal.officialDeclarations = {};
    if (issue === "revert-diagnostic-worker") candidate["src/main/job-worker.ts"] = receiptReview.changes["src/main/job-worker.ts"].beforeSha256;
    if (issue === "remove-diagnostic-helper") delete candidate["src/shared/official-create-response-inspection.ts"];
    expect(() => verifyOfficialModelUpdateSourceDelta(before, sorted(candidate), proposal)).toThrow();
  });
  it.each(["candidateBuildApproved", "localReplacementAuthorized", "publicationAuthorized", "versionChangeAuthorized", "credentialsOrProfileAccessAuthorized", "generationOrUploadAuthorized"])("does not inherit or manufacture %s", permission => {
    const proposal: any = review(); proposal.authorization[permission] = true;
    expect(() => verifyOfficialModelUpdateSourceDelta(before, after, proposal)).toThrow();
  });
  it("rejects a no-op rather than passing an arbitrary unchanged inventory as new adaptation approval", () => {
    const proposal = review(); proposal.changes = {} as any; proposal.added = {} as any;
    proposal.after = { sourceFiles: 545, sourceInventorySha256: sha256(JSON.stringify(before)) };
    expect(() => verifyOfficialModelUpdateSourceDelta(before, before, proposal)).toThrow();
  });
  it("requires the independently reviewed exact manifest/before pins and validates the full current chain without inheriting grants", () => {
    expect(reviewedOfficialModelUpdateSourceManifestSha256).toBe("c8ca460a117f6c8c9bfb4eefc0ea010167ca7f5b058c6b495110a99b2ab3a50c");
    expect(reviewedOfficialModelUpdateSourceBeforeSha256).toBe("5c2c2eb50e6ec81cf90a0320b6ac3205145884726c68dd3e063f726f2f4adc17");
    const reader = vi.spyOn(fs, "readFileSync");
    try {
      expect(verifyOfficialModelUpdateSourceSnapshot(actualSnapshot)).toMatchObject({ version: "1.0.14", currentSourceFiles: 551,
        currentSourceInventorySha256: "3254e904f915354d469f2e2e2d47b8ca97b3caedd460e8767fd3b6b0d157b136",
        predecessorDiagnosticRepairVerified: true, diagnosticSourceFiles: 545, formalReleaseApproved: false,
        historicalPublicationPermissionInherited: false, ...officialModelUpdateSourcePermissions });
      expect(reader).not.toHaveBeenCalled();
    } finally { reader.mockRestore(); }
  });
  it("projects only the fully verified 545-source diagnostic predecessor", () => {
    expect(projectReviewedOfficialModelUpdateSourceSnapshot(actualSnapshot).predecessorSnapshot).toBeDefined();
  });
  it("audits the owned exact 1.0.14 source bytes under the unchanged separately pinned proof", () => {
    expect(auditOfficialModelUpdateSource(owned.root).manifestSha256).toBe(reviewedOfficialModelUpdateSourceManifestSha256);
  });
  it("keeps the unchanged source-only gate rejecting current 1.0.15 release configuration", () => {
    const current = readOfficialModelUpdateSourceSnapshot(repository);
    const version = JSON.parse(Buffer.from(current.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.packageBytes["package.json"]).toString("utf8")).version;
    if (version === "1.0.15") expect(() => verifyOfficialModelUpdateSourceSnapshot(current)).toThrow();
    else expect(verifyOfficialModelUpdateSourceSnapshot(current).version).toBe("1.0.14");
  });
  it.each(["new-source", "unchanged-diagnostic-worker", "added-helper", "removed-diagnostic-helper", "before-bytes", "manifest", "predecessor-verifier", "predecessor-proof", "predecessor-before", "package", "workflow", "declaration", "extra-declaration", "extra-field"])("rejects tampered current or predecessor bytes: %s", issue => {
    const snapshot: any = structuredClone(actualSnapshot);
    const bytes = (value: Uint8Array) => Buffer.concat([Buffer.from(value), Buffer.from("\n ")]);
    const sources = snapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.compatibilitySnapshot.releaseSnapshot.repairSnapshot.sourceBytes;
    if (issue === "new-source") sources[changedPath] = bytes(sources[changedPath]);
    if (issue === "unchanged-diagnostic-worker") sources["src/main/job-worker.ts"] = bytes(sources["src/main/job-worker.ts"]);
    if (issue === "added-helper") sources["src/main/official-mcp/generation-protocol.ts"] = bytes(sources["src/main/official-mcp/generation-protocol.ts"]);
    if (issue === "removed-diagnostic-helper") delete sources["src/shared/official-create-response-inspection.ts"];
    if (issue === "before-bytes") snapshot.beforeBytes = bytes(snapshot.beforeBytes);
    if (issue === "manifest") snapshot.manifestBytes = bytes(snapshot.manifestBytes);
    if (issue === "predecessor-verifier") snapshot.predecessorVerifierBytes = bytes(snapshot.predecessorVerifierBytes);
    if (issue === "predecessor-proof") snapshot.predecessorSnapshot.manifestBytes = bytes(snapshot.predecessorSnapshot.manifestBytes);
    if (issue === "predecessor-before") snapshot.predecessorSnapshot.beforeBytes = bytes(snapshot.predecessorSnapshot.beforeBytes);
    if (issue === "package") { const p = snapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.packageBytes; p["package.json"] = bytes(p["package.json"]); }
    if (issue === "workflow") { const w = snapshot.predecessorSnapshot.releaseSnapshot.historicalSnapshot.historicalSnapshot.workflowBytes; w[".github/workflows/release.yml"] = bytes(w[".github/workflows/release.yml"]); }
    if (issue === "declaration") { const name = Object.keys(snapshot.newDeclarationBytes)[0]; snapshot.newDeclarationBytes[name] = bytes(snapshot.newDeclarationBytes[name]); }
    if (issue === "extra-declaration") snapshot.newDeclarationBytes["tests/fixtures/not-reviewed.json"] = Buffer.from("{}\n");
    if (issue === "extra-field") snapshot.skipPredecessor = true;
    expect(() => verifyOfficialModelUpdateSourceSnapshot(snapshot)).toThrow();
    expect(() => projectReviewedOfficialModelUpdateSourceSnapshot(snapshot)).toThrow();
  });
});
