import fs from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { isLocalAiPreviewVersion } from "../src/main/app-updater";
import { IPC } from "../src/shared/ipc";

const require = createRequire(import.meta.url);
const verifyPreviewUpdater = require("../scripts/fixtures/ai-preview-updater.cjs");

describe("local AI preview update-channel isolation", () => {
  it("matches only the deliberate AI preview version family, not public or other local releases", () => {
    for (const version of ["0.5.0-local.ai-client.1", "0.5.0-local.ai-client.2", "1.0.0-local.ai-client.31"]) expect(isLocalAiPreviewVersion(version)).toBe(true);
    for (const version of ["0.5.71", "0.5.0", "0.5.0-local.agentlab.11", "0.5.0-beta.1", "0.5.0-local.ai-client", "0.5.0-local.ai-client.1-extra"]) expect(isLocalAiPreviewVersion(version)).toBe(false);
  });
  it("executes the real updater's preview branch with all external effects forbidden", () => {
    const source = ts.transpileModule(fs.readFileSync("src/main/app-updater.ts", "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    expect(verifyPreviewUpdater(source, "0.5.0-local.ai-client.2", IPC)).toEqual({
      verified: true, automaticAndExplicitUpdatesBlocked: true, productionUpdaterOperations: 0,
    });
  });
  it("blocks the stable-version local MCP preview by explicit build policy, not by version spoofing", () => {
    const source = ts.transpileModule(fs.readFileSync("src/main/app-updater.ts", "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    expect(verifyPreviewUpdater(source, "1.0.0", IPC, { localPreview: true })).toEqual({
      verified: true, automaticAndExplicitUpdatesBlocked: true, productionUpdaterOperations: 0,
    });
  });
});
