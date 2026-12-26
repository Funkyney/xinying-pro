import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

// Execute the successor fixture's ACTUAL new acceptance section, not a
// duplicated source-level scenario. These are compiled main modules and a
// temporary SQLite database, not an ASAR/native-platform execution claim.
const repository = path.resolve(import.meta.dirname, ".."), load = createRequire(import.meta.url);
const fixture = fs.readFileSync(path.join(repository, "scripts/fixtures/model-switch-release-native-20261225.cjs"), "utf8");
const embedded = fixture.match(/const embeddedDeclarationsGzipBase64 = "([A-Za-z0-9+/=]+)";/)![1];
const declarations = JSON.parse(gunzipSync(Buffer.from(embedded, "base64")).toString("utf8"));
const start = fixture.indexOf("  // Exercise the packaged director, store and plan services on this isolated");
const lastStatement = "  await director.shutdown(); director = null; replaceDynamicModelProfiles(null, []);";
const end = fixture.indexOf(lastStatement, start) + lastStatement.length;
assert(start > 0 && end > start && fixture.slice(start, end).endsWith(lastStatement));
const nativeSection = fixture.slice(start, end);
const compiled = (name: string) => load(path.join(repository, "dist-electron", name));
const { XinyingDatabase } = compiled("core/database.js"), { XinyingService } = compiled("core/service.js");
const { createAppPaths } = compiled("core/paths.js"), { AiStore } = compiled("main/ai/store.js");
const { AiDirectorService } = compiled("main/ai/service.js"), { AiGenerationPlanService } = compiled("main/ai/generation-plan.js");
const { AiToolServer } = compiled("main/ai/tool-server.js"), { formatAiGenerationSubmissionError } = compiled("main/ai/generation-submission-error.js");
const { adaptGenerationModelSettings } = compiled("shared/generation-model-switch.js");
const { replaceDynamicModelProfiles } = compiled("shared/model-profiles.js");
const { mergeOfficialGenerationCatalog } = compiled("main/official-mcp/generation-catalog-source.js");
const { inspectGenerationModelCatalog } = compiled("main/official-mcp/generation-model-adapter.js");
const models = mergeOfficialGenerationCatalog(declarations.models, { code: 0, data: { total: declarations.catalog.length, items: declarations.catalog } });
const entries = inspectGenerationModelCatalog(models, declarations.createDocument);
const kling = models.find((model: { model_variant: string }) => model.model_variant === "kling-v4-5-preview:img2video");
const temporaryParent = fs.realpathSync(os.tmpdir());
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });

async function executeSection(section: string) {
  const isolatedRoot = fs.mkdtempSync(path.join(temporaryParent, "xinying-native-input-compiled-"));
  const paths = createAppPaths(path.join(isolatedRoot, "synthetic-db"));
  const database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
  let networkCalls = 0;
  vi.stubGlobal("fetch", () => { networkCalls += 1; throw Error("Compiled native-fixture input test forbids network"); });
  const run = new AsyncFunction("support", `
    const { require, assert, fs, path, archive, isolatedRoot, entries, context, core, database, kling,
      AiStore, AiDirectorService, AiGenerationPlanService, AiToolServer, formatAiGenerationSubmissionError,
      adaptGenerationModelSettings } = support;
    let director, planTools;
    const syntheticCreateCalls = 0, syntheticAcceptedCreateCalls = 0, syntheticUnknownCreateCalls = 0,
      syntheticLegacyCreateCalls = 0, syntheticTaskStatusQueries = 0;
    try {
      ${section}
      return { seedDuration: single.plan.manifest.settings.duration, selectedDuration: singlePlan.manifest.settings.duration,
        legacyFallbackDuration: legacyDurationAdaptation.settings.duration, singleMode: singlePlan.manifest.settings.mode,
        pairMode: pairPlan.manifest.settings.mode, oldRevisionRejected: true, atomicRollbackVerified: true,
        referenceReviewAndRedactionVerified: true, authorizationCalls: referenceAuthorizations,
        asyncPlanSaves, generationJobs: core.listJobs().length, catalogModels: entries.length };
    } finally {
      planTools?.close();
      await director?.shutdown();
    }
  `);
  try {
    const result = await run({ require: load, assert, fs, path, archive: repository, isolatedRoot, entries,
      context: { project_id: "synthetic-model-update-project", avp_session_id: "synthetic-model-update-session" },
      core, database, kling, AiStore, AiDirectorService, AiGenerationPlanService, AiToolServer,
      formatAiGenerationSubmissionError, adaptGenerationModelSettings });
    expect(networkCalls).toBe(0);
    return result;
  } finally {
    database.close(); replaceDynamicModelProfiles(null, []);
    expect(path.dirname(fs.realpathSync(isolatedRoot))).toBe(temporaryParent);
    expect(path.basename(isolatedRoot)).toMatch(/^xinying-native-input-compiled-/);
    expect(fs.lstatSync(isolatedRoot).isSymbolicLink()).toBe(false);
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  }
}

describe("successor native fixture inputs with all 58 actual compiled profiles", () => {
  it("executes the complete new fixture section with a legal Seedance seed, retaining 12 seconds and separately adapting legacy zero", async () => {
    expect(entries).toHaveLength(58);
    const seedance = entries.find((entry: { name: string }) => entry.name === "Seedance 2.5 全能参考").profile;
    expect(seedance.adaptiveDuration).toBe(false); expect(seedance.durations).toContain(12);
    expect(seedance.durations).not.toContain(0); expect(seedance.resolutions).toContain("4K");
    await expect(executeSection(nativeSection)).resolves.toEqual({ seedDuration: 12, selectedDuration: 12,
      legacyFallbackDuration: 30, singleMode: "image-to-video", pairMode: "first-last-frame", oldRevisionRejected: true,
      atomicRollbackVerified: true, referenceReviewAndRedactionVerified: true, authorizationCalls: 0, asyncPlanSaves: 0,
      generationJobs: 0, catalogModels: 58 });
  });
  it("reproduces the former fixture failure rather than allowing invalid zero into an actual saved dynamic Seedance plan", async () => {
    const oldSection = nativeSection.replace('aspectRatio: "9:16", duration: 12,', 'aspectRatio: "9:16", duration: 0,');
    expect(oldSection).not.toBe(nativeSection);
    await expect(executeSection(oldSection)).rejects.toThrow("当前时长范围为 4 到 30 秒");
  });
});
