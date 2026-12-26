import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as previous from "../scripts/qa/release-model-switch-security-guard-20261225.mjs";
import * as current from "../scripts/qa/release-resolution-case-security-guard-20261226.mjs";

const root = path.resolve(import.meta.dirname, "..");
describe("1.0.17 release security keeps all 1.0.16 policies unchanged", () => {
  it("has exactly one new proof import and not a weakened audit/config/runtime assertion", () => {
    const oldSource = fs.readFileSync(path.join(root, "scripts/qa/release-model-switch-security-guard-20261225.mjs"), "utf8");
    const newSource = fs.readFileSync(path.join(root, "scripts/qa/release-resolution-case-security-guard-20261226.mjs"), "utf8");
    const oldGate = "./release-model-switch-version-transition-20261225.mjs", newGate = "./release-resolution-case-version-transition-20261226.mjs";
    expect(newSource.split(newGate)).toHaveLength(2);
    expect(newSource).toBe(oldSource.replace(oldGate, newGate));
    for (const name of ["reviewedElectronVersion", "reviewedMediumPackages", "reviewedMediumAdvisories", "reviewedResidualAuditPackages", "reviewedResidualAuditAdvisories"] as const)
      expect(current[name]).toEqual(previous[name]);
    expect(Object.keys(current).sort()).toEqual(Object.keys(previous).sort());
  });
  it("retains production closure and fail-closed unsafe path/runtime validation", () => {
    const pkg = { dependencies: { safe: "1" } }, lock = { packages: { "": pkg, "node_modules/safe": { version: "1", dependencies: { nested: "1" } }, "node_modules/nested": { version: "1" } } };
    expect(current.productionDependencyClosure(pkg, lock)).toEqual(previous.productionDependencyClosure(pkg, lock));
    for (const value of ["relative", path.resolve(root, "{unsafe}"), path.resolve(root, "control\npath")]) expect(() => current.assertSafeBuildPath(value)).toThrow();
    expect(() => current.verifyActualElectronVersion("v43.9.2")).not.toThrow();
    for (const version of ["v43.9.1", "v44.0.0", "", "43.9.2 extra"]) expect(() => current.verifyActualElectronVersion(version)).toThrow();
  });
  it("changes only the exact security hook import, preserving all runtime pack hooks", () => {
    for (const name of ["before-pack.cjs", "after-pack.cjs"]) {
      const source = fs.readFileSync(path.join(root, "scripts/packaging", name), "utf8");
      expect(source.split("release-resolution-case-security-guard-20261226.mjs")).toHaveLength(2);
      for (const runtime of ["media", "python", "ai-engine", "dsh-mobile"]) expect(source).toContain(`../${runtime}/${name}`);
    }
  });
});
