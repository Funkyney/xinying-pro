import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { auditModelAdaptationBusinessTransition } from "../scripts/qa/model-adaptation-business-transition.mjs";
import { rendererApiReferences } from "../scripts/qa/ui-renderer-api-inventory.mjs";
import { verifyReleaseVersionTransition } from "../scripts/qa/release-version-transition.mjs";

const repository = path.resolve(import.meta.dirname, "..");
const area = path.join(repository, "artifacts/floating-ui-integration-20261213");
const evidence = path.join(area, "baseline.json");
const exists = fs.existsSync(evidence);
const baseline = exists ? JSON.parse(fs.readFileSync(evidence, "utf8")) : null;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const walk = (directory: string): string[] => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  if (entry.isSymbolicLink()) throw Error(`Unexpected source symlink: ${entry.name}`);
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
});
const relative = (file: string) => path.relative(repository, file).split(path.sep).join("/");
const printer = ts.createPrinter({ removeComments: true });
const parsed = (file: string) => ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const appBefore = () => parsed(path.join(area, "source/src/renderer/App.tsx"));
const appAfter = () => parsed(path.join(repository, "src/renderer/App.tsx"));
function component(source: ts.SourceFile, name: string) {
  const node = source.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name);
  if (!node) throw Error(`Missing real component: ${name}`);
  return node;
}
function componentProps(source: ts.SourceFile, owner: string, name: string) {
  const matches: Record<string, string>[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === name) {
      const properties: Record<string, string> = {};
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) throw Error(`Unexpected spread on ${owner}/${name}`);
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
const omit = (props: Record<string, string>, keys: string[]) => Object.fromEntries(Object.entries(props).filter(([key]) => !keys.includes(key)));

// This is an optional local differential gate. Clean checkouts must not invent
// a baseline; the task separately supplies its captured source evidence.
describe.skipIf(!exists)("Floating Studio real UI business preservation", () => {
  it("preserves the immutable 310-file baseline and verifies only the separately authorized 17-change/7-add feature transition", () => {
    expect(Object.keys(baseline.business)).toHaveLength(310);
    const result = auditModelAdaptationBusinessTransition(repository).baselines.find((item: { id: string }) => item.id === "floating")!;
    expect(result).toMatchObject({ originalBaselineFiles: 310, currentFiles: 320, historicalPackageChainPreserved: true, historicalPackageProjectionPreserved: false, originalBaselinePreserved: true, previousTransitionPreserved: true });
    expect(result.securityDependencyChanges).toContain("ws");
    expect(result.adaptationChangedFiles).toHaveLength(17); expect(result.adaptationAddedFiles).toHaveLength(3);
  });

  it("preserves historical package anchors while separately verifying exact current security-maintained bytes", () => {
    const release = verifyReleaseVersionTransition(Object.fromEntries(["package.json", "package-lock.json"].map(name => [name, fs.readFileSync(path.join(repository, name))])));
    expect(release).toMatchObject({ proofKind: "reviewed-security-dependency-chain", exactCurrentPackageBytesVerified: true, historicalPackageProjectionPreserved: false });
    for (const [name, expected] of Object.entries(baseline.packages)) expect(release.historicalPackageHashes[name], name).toBe(expected);
    for (const [name, expected] of Object.entries(release.currentPackageHashes)) expect(hash(fs.readFileSync(path.join(repository, name))), name).toBe(expected);
  });

  it("keeps all 247 renderer API kinds with only exact shared-cleanup and display-only media-URI branch allowances", () => {
    const counts: Record<string, number> = {};
    for (const file of walk(path.join(repository, "src/renderer")).filter(file => /\.[jt]sx?$/.test(file))) {
      for (const api of rendererApiReferences(fs.readFileSync(file, "utf8"), file)) counts[api] = (counts[api] ?? 0) + 1;
    }
    expect(Object.keys(counts)).toHaveLength(247);
    // Two surfaces now share the existing read-only progress lease. Its one
    // cleanup owner replaces exactly two former stop references; no other API
    // kind or count is relaxed. Lifecycle behavior is covered by the shared
    // generation-progress tests rather than duplicated per-surface cleanup.
    expect(baseline.apis["window.xinying.generationProgress.stop"]).toBe(2);
    // Mutually exclusive legacy/tiles markup adds three URI-formatting source
    // references. Each rendered media still resolves its URI once; this API
    // formats a local URL and does not upload, authorize or submit generation.
    expect(baseline.apis["window.xinying.references.mediaUrl"]).toBe(16);
    expect(counts).toEqual({ ...baseline.apis, "window.xinying.generationProgress.stop": 1, "window.xinying.references.mediaUrl": 19, "window.xinying.generationCapabilities": 5 });
  });

  it.each(["ProjectConversations", "HistoryMaterialEditor", "ReferenceBoard", "SharedMaterialLibrary", "ManualGenerationSubmission", "StudioSubmissionStatus"])("keeps StudioPage/%s once with exact business props and callbacks", name => {
    const before = componentProps(appBefore(), "StudioPage", name);
    expect(before).toHaveLength(1);
    const after = componentProps(appAfter(), "StudioPage", name);
    if (name === "HistoryMaterialEditor" || name === "ReferenceBoard") {
      expect(after).toHaveLength(1);
      expect(after[0].presentation).toBe('{floating ? "tiles" : undefined}');
      expect(omit(after[0], ["presentation"])).toEqual(before[0]);
    } else expect(after).toEqual(before);
  });

  it("allows only the exact manual presentation prop on the sole real StudioParameters", () => {
    const before = componentProps(appBefore(), "StudioPage", "StudioParameters");
    const after = componentProps(appAfter(), "StudioPage", "StudioParameters");
    expect(before).toHaveLength(1); expect(after).toHaveLength(1);
    expect(after[0].presentation).toBe('{floating ? "manual" : undefined}');
    expect(after[0].hasFirstFrame).toBe('{references.some(reference => reference.mimeType.startsWith("image/")) || selectedPortraits.some(portrait => portrait.mediaKind === "image")}');
    expect(omit(after[0], ["presentation", "hasFirstFrame"])).toEqual(before[0]);
  });

  it("allows the horizontal strip and existing results navigation on the sole real ConversationHistory", () => {
    const before = componentProps(appBefore(), "StudioPage", "ConversationHistory");
    const after = componentProps(appAfter(), "StudioPage", "ConversationHistory");
    expect(before).toHaveLength(1); expect(after).toHaveLength(1);
    expect(after[0].presentation).toBe('{floating ? "strip" : undefined}');
    expect(after[0].onOpenLibrary).toBe('{() => onNavigate("results")}');
    expect(omit(after[0], ["presentation", "onOpenLibrary"])).toEqual(before[0]);
  });

  it.each(["DraftUpgradeSummary", "ResultLibraryProjectPicker", "ResultProjectLibrarySync", "GenerationProgressPanel", "ResultQualityFilters", "ImageResultEditor", "ResultHistoryEditButton"])("keeps ResultsPage/%s once with data, busy, selection and callback semantics intact", name => {
    const before = componentProps(appBefore(), "ResultsPage", name);
    expect(before).toHaveLength(1);
    expect(componentProps(appAfter(), "ResultsPage", name)).toEqual(before);
  });

  it.each(["LibraryVideoPreview", "ResultQualityBadges", "DraftUpgradeButton"])("does not duplicate or change ResultsPage/%s media and action instances", name => {
    const before = componentProps(appBefore(), "ResultsPage", name);
    expect(before.length).toBeGreaterThan(0);
    expect(componentProps(appAfter(), "ResultsPage", name)).toEqual(before);
  });

  it.each(["SuiteSidebar", "ProjectTargetPicker", "StudioPage", "ResultsPage", "GlobalTabBar", "WorkspaceSwitcher", "DraftUpgradeProvider"])("retains App/%s original callback and binding props", name => {
    const before = componentProps(appBefore(), "App", name);
    expect(before.length).toBeGreaterThan(0);
    expect(componentProps(appAfter(), "App", name)).toEqual(before);
  });

  it("preserves Dashboard callbacks and permits the authorized shared-composer host", () => {
    const before = componentProps(appBefore(), "App", "DashboardPage"), after = componentProps(appAfter(), "App", "DashboardPage");
    expect(before).toHaveLength(1); expect(after).toHaveLength(1);
    expect(omit(after[0], ["onStartIdea", "onComposerHost"])).toEqual(before[0]);
    expect(after[0].onComposerHost).toBe("{setHomeComposerHost}");
    expect(after[0].onStartIdea).toBe('{text => { if (text.trim())\n    setDirectorComposeRequest({ token: crypto.randomUUID(), text }); navigate("director"); }}');
    expect(after[0].onStartIdea).not.toMatch(/window\.xinying|submit|send\(/);
  });

  it("preserves all Director business callbacks while adding shared presentation and navigation props", () => {
    const before = componentProps(appBefore(), "App", "AiDirectorPage"), after = componentProps(appAfter(), "App", "AiDirectorPage");
    expect(before).toHaveLength(1); expect(after).toHaveLength(1);
    expect(omit(after[0], ["composeRequest", "onComposeConsumed", "composerHost", "homeQuick", "onOpenDirector"])).toEqual(before[0]);
    expect(after[0].composerHost).toBe("{homeComposerHost}");
    expect(after[0].homeQuick).toBe('{page === "dashboard"}');
    expect(after[0].onOpenDirector).toBe('{() => navigate("director")}');
    expect(after[0].composeRequest).toBe("{directorComposeRequest ?? undefined}");
    expect(after[0].onComposeConsumed).toBe("{token => setDirectorComposeRequest(current => current?.token === token ? null : current)}");
    expect(after[0].onComposeConsumed).not.toMatch(/window\.xinying|submit|send\(/);
  });
});
