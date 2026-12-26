import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { auditAuthorizedBusinessTransition, projectAuthorizedCoverMain, transitionManifestPath } from "../scripts/qa/ui-authorized-business-transition.mjs";
import { auditModelAdaptationBusinessTransition, verifyModelAdaptationBusinessSnapshot, modelAdaptationTransitionPath } from "../scripts/qa/model-adaptation-business-transition.mjs";
import { verifyBusinessSourceBytes } from "../scripts/qa/ui-window-presentation-contract.mjs";
import { readReviewedMaterialSnapshot } from "./helpers/project-entry-historical-snapshot";

const repository = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(repository, transitionManifestPath), "utf8"));
const priorManifestBytes = fs.readFileSync(path.join(repository, transitionManifestPath));
const adaptationManifest = JSON.parse(fs.readFileSync(path.join(repository, modelAdaptationTransitionPath), "utf8"));
const missingHistoricalEvidence = manifest.baselines.filter((item: any) => !fs.existsSync(path.join(repository, item.path))).map((item: any) => item.id);
const historicalEvidenceAvailable = missingHistoricalEvidence.length === 0;
const baselineBytes = historicalEvidenceAvailable ? fs.readFileSync(path.join(repository, manifest.baselines.find((item: any) => item.id === "floating").path)) : undefined;
const baseline = baselineBytes ? JSON.parse(baselineBytes.toString("utf8")) : null;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const make = () => {
  if (!historicalEvidenceAvailable || !baselineBytes || !baseline) throw Error("Original local historical acceptance evidence is unavailable; never synthesize or recapture it");
  return { manifest: structuredClone(adaptationManifest), priorManifestBytes, baselineId: "floating", baselineBytes,
  businessBytes: Object.fromEntries([...Object.keys(baseline.business), ...Object.keys(manifest.added), ...Object.keys(adaptationManifest.added)].map(name => [name, fs.readFileSync(path.join(repository, name))])),
  packageBytes: Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, fs.readFileSync(path.join(repository, name))])),
  apiCounts: { ...baseline.apis, "window.xinying.generationProgress.stop": 1, "window.xinying.references.mediaUrl": 19, "window.xinying.generationCapabilities": 5 },
  };
};

// These full differential audits genuinely require the original local evidence.
// A clean clone must skip only this group, never invent historical source bytes.
describe.skipIf(!historicalEvidenceAvailable)(`optional original historical acceptance evidence${historicalEvidenceAvailable ? "" : ` unavailable (${missingHistoricalEvidence.join(", ")}); not recreated`}`, () => {
  it("verifies all three immutable baselines, protects unrelated hashes and never writes", () => {
    const guards = (["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "rmSync", "unlinkSync", "copyFileSync"] as const).map(name => vi.spyOn(fs, name).mockImplementation(() => { throw Error("Transition audit must remain read-only"); }));
    try {
      const result = auditModelAdaptationBusinessTransition(repository);
      expect(result).toMatchObject({ onlyEnumeratedBusinessChanges: true, historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false, securityPatchSeparatelyReviewed: true });
      expect(result.securityDependencyChanges).toContain("ws");
      expect(result).not.toHaveProperty("dependenciesUnchanged");
      expect(result.baselines.map((item: any) => [item.id, item.originalBaselineFiles, item.currentFiles])).toEqual([["floating", 310, 320], ["liquid", 307, 317], ["suite", 307, 317]]);
      for (const item of result.baselines) { expect(item.adaptationChangedFiles).toHaveLength(17); expect(item.adaptationAddedFiles).toHaveLength(3); expect(item.originalBaselinePreserved).toBe(true); expect(item.previousTransitionPreserved).toBe(true); }
      for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    } finally { for (const guard of guards) guard.mockRestore(); }
  });
  it("keeps the original strict helper strict rather than disguising features as presentation-only", () => {
    const snapshot = make(), name = "src/core/service.ts";
    expect(() => verifyBusinessSourceBytes(name, snapshot.businessBytes[name], baseline.business[name])).toThrow(/Business source changed/);
    expect(Object.keys(manifest.historicalGateSources)).toHaveLength(4);
    expect(() => auditAuthorizedBusinessTransition(repository)).toThrow(/outside the exact authorized transition/);
    expect(verifyModelAdaptationBusinessSnapshot(snapshot).originalBaselinePreserved).toBe(true);
  });
  it.each(["unrelated", "reviewed", "added", "missing", "extra", "baseline", "before-hash", "packages", "api", "prior-manifest", "prior-anchor", "new-helper", "allowlist"])('rejects negative drift: %s', mutation => {
    const snapshot = make();
    if (mutation === "unrelated") snapshot.businessBytes["src/main/local-video-response.ts"] = Buffer.from("unapproved change");
    if (mutation === "reviewed") snapshot.businessBytes["src/core/service.ts"] = Buffer.concat([snapshot.businessBytes["src/core/service.ts"], Buffer.from("\n// later change\n")]);
    if (mutation === "added") snapshot.businessBytes["src/main/home-cover-service.ts"] = Buffer.from("different cover service");
    if (mutation === "missing") delete snapshot.businessBytes["src/main/local-video-response.ts"];
    if (mutation === "extra") snapshot.businessBytes["src/main/unreviewed-service.ts"] = Buffer.from("not authorized");
    if (mutation === "baseline") snapshot.baselineBytes = Buffer.concat([baselineBytes!, Buffer.from("\n")]);
    if (mutation === "before-hash") snapshot.manifest.changed["src/core/service.ts"].beforeSha256 = "0".repeat(64);
    if (mutation === "packages") snapshot.packageBytes["package.json"] = Buffer.concat([snapshot.packageBytes["package.json"], Buffer.from("\n")]);
    if (mutation === "api") snapshot.apiCounts["window.xinying.jobs.submit"] = (snapshot.apiCounts["window.xinying.jobs.submit"] ?? 0) + 1;
    if (mutation === "prior-manifest") snapshot.priorManifestBytes = Buffer.concat([snapshot.priorManifestBytes, Buffer.from("\n")]);
    if (mutation === "prior-anchor") snapshot.manifest.previous.sha256 = "f".repeat(64);
    if (mutation === "new-helper") snapshot.businessBytes["src/main/official-mcp/duration-options.ts"] = Buffer.from("unreviewed helper change");
    if (mutation === "allowlist") snapshot.manifest.changed["src/main/local-video-response.ts"] = { beforeSha256: baseline.business["src/main/local-video-response.ts"], afterSha256: sha(snapshot.businessBytes["src/main/local-video-response.ts"]), reason: "This unrelated file is not in the narrowly enumerated model adaptation scope." };
    expect(() => verifyModelAdaptationBusinessSnapshot(snapshot)).toThrow();
  });
  it("proves every legacy main byte even if someone changes its newly recorded post-feature hash", () => {
    const snapshot = make(), name = "src/main/main.ts";
    expect(sha(Buffer.from(projectAuthorizedCoverMain(snapshot.businessBytes[name])))).toBe(baseline.business[name]);
    const original = snapshot.businessBytes[name].toString("utf8"), changed = original.replace("worker?.start();", "worker?.stop();"); expect(changed).not.toBe(original);
    snapshot.businessBytes[name] = Buffer.from(changed);
    expect(() => verifyModelAdaptationBusinessSnapshot(snapshot)).toThrow(/Business bytes/);
    snapshot.manifest.changed[name] = { beforeSha256: manifest.changed[name].afterSha256, afterSha256: sha(snapshot.businessBytes[name]), reason: "Unrelated main mutation cannot be added to the model-adaptation allowlist." };
    expect(() => verifyModelAdaptationBusinessSnapshot(snapshot)).toThrow(/Only the enumerated/);
  });
});

describe("clean-checkout transition contracts without private historical evidence", () => {
  it("keeps strict business SHA verification meaningful with clearly synthetic bytes", () => {
    const name = "src/core/synthetic-contract-fixture.ts", original = Buffer.from("export const syntheticOnly = true;\n"), expected = sha(original);
    expect(verifyBusinessSourceBytes(name, original, expected)).toEqual({ rawHashUnchanged: true, presentationOnlyChange: false });
    for (const changed of [Buffer.concat([original, Buffer.from("\n")]), Buffer.from("export const syntheticOnly = false;\n")]) {
      expect(() => verifyBusinessSourceBytes(name, changed, expected)).toThrow(/Business source changed/);
    }
  });

  it.each(["prior-anchor", "prior-verifier", "prior-manifest", "synthetic-not-history"])("rejects independent immutable-anchor violations: %s", mutation => {
    const snapshot = { manifest: structuredClone(adaptationManifest), priorManifestBytes, baselineId: "floating",
      // This is intentionally NOT historical evidence and must never pass as it.
      baselineBytes: Buffer.from("clearly synthetic; not a captured acceptance baseline"), businessBytes: {}, packageBytes: {}, apiCounts: {} };
    let reason = /Immutable original baseline changed/;
    if (mutation === "prior-anchor") { snapshot.manifest.previous.sha256 = "f".repeat(64); reason = /original reviewed transition anchor is immutable/; }
    if (mutation === "prior-verifier") { snapshot.manifest.previous.verifierSha256 = "f".repeat(64); reason = /previous strict verifier anchor is immutable/; }
    if (mutation === "prior-manifest") { snapshot.priorManifestBytes = Buffer.concat([priorManifestBytes, Buffer.from("\n")]); reason = /previous reviewed transition changed/; }
    expect(() => verifyModelAdaptationBusinessSnapshot(snapshot)).toThrow(reason);
  });

  describe("reviewed historical legacy main projection without a local baseline", () => {
    const name = "src/main/main.ts", expected = manifest.changed[name].beforeSha256;
    let bytes: Buffer;
    beforeAll(() => {
      // Validate the complete current successor once as fixture preparation.
      // Only its reviewed integration delta is reversed; the strict helper
      // must still reject drift before any legacy byte assertion can run.
      bytes = Buffer.from(readReviewedMaterialSnapshot(repository).sourceBytes[name]);
    }, 30_000);
    it("proves exact legacy bytes with the immutable transition and verifier anchors", () => {
      expect(sha(priorManifestBytes)).toBe(adaptationManifest.previous.sha256);
      expect(sha(fs.readFileSync(path.join(repository, "scripts/qa/ui-authorized-business-transition.mjs")))).toBe(adaptationManifest.previous.verifierSha256);
      expect(sha(Buffer.from(projectAuthorizedCoverMain(bytes)))).toBe(expected);
    });
    it("does not hide an unrelated historical worker mutation in the projection", () => {
      const changed = bytes.toString("utf8").replace("worker?.start();", "worker?.stop();");
      expect(changed).not.toBe(bytes.toString("utf8"));
      expect(sha(Buffer.from(projectAuthorizedCoverMain(Buffer.from(changed))))).not.toBe(expected);
    });
    it("does not present current main bytes as that exact historical baseline", () => {
      const current = fs.readFileSync(path.join(repository, name));
      expect(sha(Buffer.from(projectAuthorizedCoverMain(current)))).not.toBe(expected);
    });
  });

  it("records exact typed new bridge methods and fixed sandbox IPC names", () => {
    const methods = (file: string, name: string) => {
      const source = ts.createSourceFile(file, fs.readFileSync(path.join(repository, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const node = source.statements.find(item => ts.isInterfaceDeclaration(item) && item.name.text === name) as ts.InterfaceDeclaration;
      expect(node).toBeDefined(); return node.members.map(member => member.name!.getText(source)).sort();
    };
    expect(methods("src/shared/home-cover.ts", "HomeCoverApi")).toEqual(["get", "import", "onChanged", "onVisibility", "reset", "update"]);
    expect(methods("src/shared/generation-model-catalog.ts", "GenerationModelCatalogApi")).toEqual(["configure", "refresh", "status"]);
    const fixed = { generationModelsStatus: "generation-models:status", generationModelsRefresh: "generation-models:refresh", generationModelsConfigure: "generation-models:configure",
      homeCoverGet: "home-cover:get", homeCoverImport: "home-cover:import", homeCoverUpdate: "home-cover:update", homeCoverReset: "home-cover:reset", homeCoverChanged: "home-cover:changed", homeCoverVisibility: "home-cover:visibility" };
    for (const file of ["src/shared/ipc.ts", "src/main/preload.ts"]) {
      const source = fs.readFileSync(path.join(repository, file), "utf8");
      for (const [key, value] of Object.entries(fixed)) expect(source.match(new RegExp(`\\b${key}: ["']${value}["']`, "g")), `${file}/${key}`).toHaveLength(1);
    }
  });
});
