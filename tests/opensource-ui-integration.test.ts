import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { approvedUiDependencies, auditBusinessSources, auditDependencyChanges, auditLiquiRegistry, liquiLicenseSha256 } from "../scripts/qa/opensource-ui-audit.mjs";
import { auditModelAdaptationBusinessTransition } from "../scripts/qa/model-adaptation-business-transition.mjs";
import { auditReleaseVersionTransition } from "../scripts/qa/release-version-transition.mjs";

const repository = path.resolve(import.meta.dirname, ".."), renderer = path.join(repository, "src/renderer");
const baselineExists = fs.existsSync(path.join(repository, "artifacts/opensource-ui-integration-20261213/baseline.json"));
const read = (file: string) => fs.readFileSync(path.join(renderer, file), "utf8");
const parse = (file: string) => ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function relativeTarget(owner: string, specifier: string) {
  const candidate = path.resolve(path.dirname(owner), specifier);
  for (const file of [candidate, `${candidate}.tsx`, `${candidate}.ts`, path.join(candidate, "index.tsx"), path.join(candidate, "index.ts")]) {
    if (file.startsWith(`${renderer}${path.sep}`) && /\.[jt]sx?$/.test(file) && fs.existsSync(file)) return file;
  }
  return null;
}
function rendererGraph() {
  const reached = new Set<string>(), queue = [path.join(renderer, "main.tsx")], external = new Map<string, string[]>();
  for (let index = 0; index < queue.length; index++) {
    const file = queue[index]; if (reached.has(file)) continue; reached.add(file);
    const source = parse(file);
    for (const statement of source.statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      if (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly) continue;
      const specifier = statement.moduleSpecifier.text;
      expect(specifier).not.toMatch(/prototypes[\\/].*node_modules/);
      if (specifier.startsWith(".")) { const target = relativeTarget(file, specifier); if (target) queue.push(target); }
      else external.set(specifier, [...(external.get(specifier) ?? []), file]);
    }
  }
  return { reached, external };
}
const printer = ts.createPrinter({ removeComments: true });
function dndContracts(file: string) {
  const source = parse(file), contracts: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ["DndContext", "SortableContext"].includes(node.tagName.getText(source))) contracts.push(printer.printNode(ts.EmitHint.Unspecified, node, source));
    if (ts.isCallExpression(node) && ["useSortable", "useSensor", "useSensors"].includes(node.expression.getText(source))) contracts.push(printer.printNode(ts.EmitHint.Unspecified, node, source));
    ts.forEachChild(node, visit);
  };
  visit(source); return contracts;
}

describe.skipIf(!baselineExists)("audited open-source UI boundary, without the obsolete package hash freeze", () => {
  it("keeps the original UI-only business audit strict and validates the independent authorized feature transition", () => {
    expect(() => auditBusinessSources(repository)).toThrow();
    const original = JSON.parse(fs.readFileSync(path.join(repository, "artifacts/opensource-ui-integration-20261213/baseline.json"), "utf8"));
    const suite = JSON.parse(fs.readFileSync(path.join(repository, "artifacts/suite-ui-20261213/source-baseline.json"), "utf8"));
    expect(original.business).toEqual(suite.business);
    const report = auditModelAdaptationBusinessTransition(repository).baselines.find((item: { id: string }) => item.id === "suite")!;
    expect(report).toMatchObject({ originalBaselineFiles: 307, currentFiles: 317, historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false, originalBaselinePreserved: true, previousTransitionPreserved: true });
    expect(report.securityDependencyChanges).toContain("ws");
    expect(report.adaptationChangedFiles).toHaveLength(17); expect(report.adaptationAddedFiles).toHaveLength(3);
  });

  it("permits exactly the selected exact additions and attributes the sole existing transitive update", () => {
    const release = auditReleaseVersionTransition(repository);
    expect(release.historicalPackageChainPreserved).toBe(true);
    if (release.releaseVersionChanged) {
      // Immutable history and exact current security-maintained package bytes
      // are separate proofs, not an assertion that dependencies are unchanged.
      expect(release.historicalPackageProjectionPreserved).toBe(false);
      expect(release.securityDependencyChanges).toContain("ws");
      expect(() => auditDependencyChanges(repository)).toThrow(/Non-dependency package metadata/);
      return;
    }
    const result = auditDependencyChanges(repository);
    expect(Object.keys(approvedUiDependencies.dependencies)).toHaveLength(10);
    expect(Object.keys(approvedUiDependencies.devDependencies)).toHaveLength(2);
    expect(result.oldDirectDeclarationsUnchanged).toBe(true);
    expect(result.addedLockedEntries).toBe(179); expect(result.removedLockedEntries).toBe(0);
    expect(result.bundledLockedEntries).toBe(6); expect(result.addedEntriesAttributedToSelectedUi).toBe(true);
    expect(result.versionChanges).toEqual([{ path: "node_modules/@jridgewell/sourcemap-codec", before: "1.5.5", after: "1.6.0" }]);
    expect(result.metadataChanges).toEqual([
      { path: "node_modules/@standard-schema/spec", version: "1.1.0", change: "dev -> runtime-reachable" },
      { path: "node_modules/@types/react-dom", version: "19.2.4", change: "dev -> devOptional" },
      { path: "node_modules/js-tokens", version: "4.0.0", change: "dev -> runtime-reachable" },
    ]);
    expect(result.transitiveChangeReason).toContain("nested magic-string 1.4.5");
  });

  it("pins all 10 registry UI / 2 lib files to their audited original contents and MIT license", () => {
    const result = auditLiquiRegistry(repository);
    expect(result.auditedCommit).toBe("27fea1b66069fcb8dcce133486c6fe5f49744db9");
    expect(result.registryFiles).toHaveLength(12);
    expect(result.licenseSha256).toBe(liquiLicenseSha256);
    expect(result.localChanges).toEqual(["@/lib/ -> ../lib/", "line-ending/trailing-LF normalization"]);
  });
});

describe("the seven selected projects have real reachable product call sites", () => {
  it("reaches actual package consumers from the real main entry, not only an unused dependency/import", () => {
    const { reached, external } = rendererGraph();
    for (const name of ["@liqui-design/glass", "motion", "motion/react", "@assistant-ui/react", "react-resizable-panels", "@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities", "react-zoom-pan-pinch", "react-player/ReactPlayer"]) expect(external.has(name), name).toBe(true);
    for (const file of ["liqui/ProductControls.tsx", "liqui/ProductSelect.tsx", "liqui/ProductSwitch.tsx", "AiAssistantThread.tsx", "DirectorResizableWorkspace.tsx", "AiChatAttachments.tsx", "AiGenerationPlanPanel.tsx", "components/HistoryMaterialEditor.tsx", "components/ImageResultEditor.tsx", "components/ReferenceBoard.tsx", "components/ImageZoomCanvas.tsx", "components/ProductMediaPlayer.tsx"]) expect(reached.has(path.join(renderer, file)), file).toBe(true);
    expect([...reached].some(file => file.includes(`${path.sep}vendor${path.sep}liquid-glass${path.sep}`))).toBe(false);
  });

  it("claims only the registry components actually called; scaffold files remain explicitly unclaimed", () => {
    const { reached } = rendererGraph();
    for (const file of ["button", "dialog", "input", "popover", "select", "switch", "tabs", "tooltip"]) expect(reached.has(path.join(renderer, `liqui/ui/${file}.tsx`)), file).toBe(true);
    for (const file of ["progress", "scroll-area"]) expect(reached.has(path.join(renderer, `liqui/ui/${file}.tsx`)), file).toBe(false);
    expect(read("liqui/ProductControls.tsx")).toContain("<LiquiGlass");
    expect(read("liquid-presentation.tsx")).toMatch(/animate\(surface/);
    expect(read("AiAssistantThread.tsx")).toContain("useExternalStoreRuntime<AiMessage>");
    expect(read("AiAssistantThread.tsx")).toContain("<ThreadPrimitive.Messages>");
    expect(read("DirectorResizableWorkspace.tsx")).toContain("<Group");
    expect(read("DirectorResizableWorkspace.tsx")).toContain("<Separator");
    expect(read("components/ImageZoomCanvas.tsx")).toContain("<TransformWrapper");
    expect(read("components/ProductMediaPlayer.tsx")).toContain("createReactPlayer([entry(VideoElement)]");
  });

  it("keeps detail media HTML-only and does not create N ReactPlayers for hover cards", () => {
    const player = read("components/ProductMediaPlayer.tsx");
    expect(player).toContain('from "react-player/ReactPlayer"');
    expect(player).not.toContain('from "react-player"');
    expect(player).not.toMatch(/youtube|vimeo|wistia|mux-video|ReactPlayer\.addCustomPlayer/i);
    expect(read("AiLocalMediaPlayer.tsx")).toContain("<ProductMediaPlayer");
    const preview = parse(path.join(renderer, "components/HistoryResultPreview.tsx"));
    const cards = preview.statements.filter(node => ts.isFunctionDeclaration(node) && ["LibraryVideoPreview", "LibraryCover", "LazyVideoCover", "VideoFrame"].includes(node.name?.text ?? "")).map(node => node.getText(preview)).join("\n");
    expect(cards).not.toContain("ProductMediaPlayer"); expect(cards).toContain("<video");
  });
});

describe("existing dnd-kit business contract still drives material operations", () => {
  const original = path.join(repository, "artifacts/suite-ui-20261213/source/src/renderer");
  it.each(["AiChatAttachments.tsx", "AiGenerationPlanPanel.tsx", "AiPlanSortableMaterial.tsx", "components/HistoryMaterialEditor.tsx", "components/ImageResultEditor.tsx", "components/ReferenceBoard.tsx"])("preserves %s real sensors, sortable callbacks and ordering inputs", file => {
    const current = dndContracts(path.join(renderer, file));
    expect(current.length).toBeGreaterThan(0);
    if (fs.existsSync(path.join(original, file))) expect(current).toEqual(dndContracts(path.join(original, file)));
    else expect(fs.existsSync(original)).toBe(false); // clean checkout has no private task evidence
  });
});
