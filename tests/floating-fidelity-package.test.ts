import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..");
const current = require("../scripts/packaging/local-ui-floating-fidelity.cjs");
const previous = require("../scripts/packaging/local-ui-floating-refined.cjs");
const production = require("../package.json");

describe("independent Floating fidelity acceptance package", () => {
  it("uses a distinct identity/output without changing the source version or publishing", () => {
    expect(current.appId).toBe(`${production.build.appId}.ui.floating.fidelity`);
    expect(current.appId).not.toBe(previous.appId);
    expect(current.directories.output).toBe("test-results/ui-floating-fidelity-20261213");
    expect(current.directories.output).not.toBe(previous.directories.output);
    expect(current.productName).toBe("心影Pro Floating Studio 对照验收版");
    expect(current.publish).toBeNull();
    expect(current.extraMetadata).not.toHaveProperty("version");
  });

  it("retains the proven empty-profile bootstrap and complete real product resources", () => {
    for (const key of ["extraMetadata", "files", "extraResources", "asar", "asarUnpack", "beforePack", "afterPack", "win", "mac", "nsis", "npmRebuild", "electronDist"])
      expect(current[key]).toEqual(previous[key]);
    for (const entry of production.build.files) expect(current.files).toContain(entry);
    expect(current.files).not.toContain("scripts/floating-fidelity-dev-host.cjs");
    expect(current.files).not.toContain("scripts/suite-ui-fixtures.cjs");
  });

  it("preserves the pre-review candidate while giving the reviewed bundle its own identity and output", () => {
    const reviewed = require("../scripts/packaging/local-ui-floating-reviewed.cjs");
    expect(reviewed.appId).toBe(`${current.appId}.reviewed`);
    expect(reviewed.directories.output).toBe("test-results/ui-floating-fidelity-reviewed-20261213");
    for (const key of ["extraMetadata", "files", "extraResources", "beforePack", "afterPack", "win", "publish"]) expect(reviewed[key]).toEqual(current[key]);
  });

  it("keeps the final prompt-readability build separate from both preserved candidates", () => {
    const reviewed = require("../scripts/packaging/local-ui-floating-reviewed.cjs");
    const readable = require("../scripts/packaging/local-ui-floating-readable.cjs");
    expect(readable.appId).toBe(`${reviewed.appId}.readable`);
    expect(readable.directories.output).toBe("test-results/ui-floating-readable-20261213");
    expect(readable.files).toEqual(reviewed.files);
    expect(readable.extraMetadata).toEqual(reviewed.extraMetadata);
    expect(readable.publish).toBeNull();
  });

  it("keeps refusal of existing outputs, frozen compiled-input checks and publish never", () => {
    const source = fs.readFileSync(path.join(root, "scripts/packaging/ui-floating-windows.mjs"), "utf8");
    expect(source).toContain("process.argv.includes('--fidelity')");
    expect(source).toContain("assert(!fs.existsSync(output)");
    expect(source).toContain("report.inputsUnchanged=p.inputs.every");
    expect(source).toContain("'--publish','never'");
    expect(source).not.toMatch(/rmSync|unlinkSync|git\s+push/);
  });
});
