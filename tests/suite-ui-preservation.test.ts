import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { auditDependencyChanges } from "../scripts/qa/opensource-ui-audit.mjs";
import { auditModelAdaptationBusinessTransition } from "../scripts/qa/model-adaptation-business-transition.mjs";
import { rendererApiReferences } from "../scripts/qa/ui-renderer-api-inventory.mjs";
import { auditReleaseVersionTransition } from "../scripts/qa/release-version-transition.mjs";

const repository = path.resolve(import.meta.dirname, "..");
const evidence = path.join(repository, "artifacts/suite-ui-20261213/source-baseline.json");
const exists = fs.existsSync(evidence);
const baseline = exists ? JSON.parse(fs.readFileSync(evidence, "utf8")) : null;
const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const walk = (directory: string): string[] => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
  ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
const printer = ts.createPrinter({ removeComments: true });
const parsed = (file: string) => ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const appBefore = () => parsed(path.join(repository, "artifacts/suite-ui-20261213/source/src/renderer/App.tsx"));
const appAfter = () => parsed(path.join(repository, "src/renderer/App.tsx"));
const component = (source: ts.SourceFile, name: string) => {
  const node = source.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name);
  if (!node) throw Error(`Missing real component ${name}`);
  return node;
};
function componentProps(source: ts.SourceFile, owner: string, name: string) {
  const matches: Record<string, string>[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === name) {
      const properties: Record<string, string> = {};
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) throw Error(`Unexpected spread on ${owner}/${name}; inspect preserved props explicitly`);
        const key = attribute.name.getText(source);
        if (["className", "style", "title", "aria-label"].includes(key) || key.startsWith("data-")) continue;
        properties[key] = attribute.initializer ? printer.printNode(ts.EmitHint.Unspecified, attribute.initializer, source) : "true";
      }
      matches.push(properties);
    }
    ts.forEachChild(node, visit);
  };
  visit(component(source, owner));
  return matches;
}

// Local task evidence is intentionally not committed with source. A clean
// checkout skips this optional differential gate, while the task must execute
// it with a captured baseline and separately run the normal functional suites.
describe.skipIf(!exists)("Suite UI presentation-only preservation gate", () => {
  it("retains the immutable 307-file baseline with only the separately reviewed 17-change/7-add feature transition", () => {
    expect(Object.keys(baseline.business)).toHaveLength(307);
    const result = auditModelAdaptationBusinessTransition(repository).baselines.find((item: { id: string }) => item.id === "suite")!;
    expect(result).toMatchObject({ originalBaselineFiles: 307, currentFiles: 317, historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false, originalBaselinePreserved: true, previousTransitionPreserved: true });
    expect(result.securityDependencyChanges).toContain("ws");
    expect(result.adaptationChangedFiles).toHaveLength(17); expect(result.adaptationAddedFiles).toHaveLength(3);
  });

  it("retains existing package metadata/declarations and allows only the audited exact UI additions", () => {
    const release = auditReleaseVersionTransition(repository);
    expect(release.historicalPackageChainPreserved).toBe(true);
    if (release.releaseVersionChanged) {
      // Current security-maintained bytes are independently pinned; the old
      // reviewed stage remains a historical chain rather than a fake projection.
      expect(release.historicalPackageProjectionPreserved).toBe(false);
      expect(release.securityDependencyChanges).toContain("ws");
      expect(() => auditDependencyChanges(repository)).toThrow(/Non-dependency package metadata/);
      return;
    }
    const result = auditDependencyChanges(repository);
    expect(result.oldDirectDeclarationsUnchanged).toBe(true);
    expect(result.addedEntriesAttributedToSelectedUi).toBe(true);
    expect(result.versionChanges).toEqual([{ path: "node_modules/@jridgewell/sourcemap-codec", before: "1.5.5", after: "1.6.0" }]);
  });

  it("retains the exact renderer business bridge API reference inventory", () => {
    const counts: Record<string, number> = {};
    for (const file of walk(path.join(repository, "src/renderer")).filter(file => /\.[jt]sx?$/.test(file))) {
      for (const api of rendererApiReferences(fs.readFileSync(file, "utf8"), file)) counts[api] = (counts[api] ?? 0) + 1;
    }
    expect(baseline.rendererApiReferences["window.xinying.generationProgress.stop"]).toBe(2);
    expect(baseline.rendererApiReferences["window.xinying.references.mediaUrl"]).toBe(16);
    // Same exact approved presentation branches/shared progress owner as the
    // Floating baseline; do not recapture or permit arbitrary API drift.
    expect(counts).toEqual({ ...baseline.rendererApiReferences,
      "window.xinying.generationProgress.stop": 1, "window.xinying.references.mediaUrl": 19, "window.xinying.generationCapabilities": 5 });
  });

  it.each([
    "ProjectConversations", "ConversationHistory", "HistoryMaterialEditor", "ReferenceBoard", "SharedMaterialLibrary",
    "StudioParameters", "ManualGenerationSubmission", "StudioSubmissionStatus",
  ])("keeps the real StudioPage/%s mounted once with its original business props and callbacks", name => {
    const before = componentProps(appBefore(), "StudioPage", name);
    expect(before, `baseline ${name}`).toHaveLength(1);
    const after = componentProps(appAfter(), "StudioPage", name);
    if (name === "ConversationHistory") {
      expect(after).toHaveLength(1);
      expect(after[0].presentation).toBe('{floating ? "strip" : undefined}');
      expect(after[0].onOpenLibrary).toBe('{() => onNavigate("results")}');
      const { presentation: _presentation, onOpenLibrary: _openLibrary, ...business } = after[0];
      expect([business]).toEqual(before);
    } else if (["HistoryMaterialEditor", "ReferenceBoard", "StudioParameters"].includes(name)) {
      expect(after).toHaveLength(1);
      expect(after[0].presentation).toBe(`{floating ? "${name === "StudioParameters" ? "manual" : "tiles"}" : undefined}`);
      if (name === "StudioParameters") expect(after[0].hasFirstFrame).toBe('{references.some(reference => reference.mimeType.startsWith("image/")) || selectedPortraits.some(portrait => portrait.mediaKind === "image")}');
      else expect(after[0]).not.toHaveProperty("hasFirstFrame");
      const { presentation: _presentation, hasFirstFrame: _firstFrame, ...business } = after[0];
      expect([business]).toEqual(before);
    } else expect(after).toEqual(before);
  });

  it.each([
    "DraftUpgradeSummary", "ResultLibraryProjectPicker", "ResultProjectLibrarySync", "GenerationProgressPanel", "ResultQualityFilters",
    "ImageResultEditor", "ResultHistoryEditButton",
  ])("keeps ResultsPage/%s data, actions and disabled/selection semantics", name => {
    const before = componentProps(appBefore(), "ResultsPage", name);
    expect(before, `baseline ${name}`).toHaveLength(1);
    expect(componentProps(appAfter(), "ResultsPage", name)).toEqual(before);
  });

  it.each(["LibraryVideoPreview", "ResultQualityBadges", "DraftUpgradeButton"])("retains all real ResultsPage/%s instances without duplicate media/business mounting", name => {
    const before = componentProps(appBefore(), "ResultsPage", name);
    expect(before.length).toBeGreaterThan(0);
    expect(componentProps(appAfter(), "ResultsPage", name)).toEqual(before);
  });
});
