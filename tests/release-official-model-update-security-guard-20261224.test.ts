import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { reviewedElectronVersion, reviewedMediumPackages, reviewedMediumAdvisories, reviewedResidualAuditPackages, reviewedResidualAuditAdvisories,
  verifyReleaseAudit, productionDependencyClosure, verifyActualElectronVersion, verifyReleaseConfiguration,
} from "../scripts/qa/release-official-model-update-security-guard-20261224.mjs";
import * as previous from "../scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs";
import { officialModelUpdateReleaseGuardInverse, projectOfficialModelUpdateReleaseRoute } from "../scripts/qa/release-official-model-update-version-transition-20261224.mjs";

const root = path.resolve(import.meta.dirname, "..");
function fixture() {
  const pkg: any = { dependencies: { runtime: "1.0.0" } };
  const lock: any = { packages: { "": {}, "node_modules/runtime": { version: "1" }, "node_modules/electron": { version: "43.9.2", dev: true } } };
  const vulnerabilities: any = {};
  for (const name of reviewedResidualAuditPackages) {
    lock.packages[`node_modules/${name}`] = { version: "1", dev: true };
    const via = name === "minimatch" ? reviewedResidualAuditAdvisories.minimatch.map(id => ({ name, severity: "moderate", url: `https://github.com/advisories/${id}` })) : ["minimatch"];
    vulnerabilities[name] = { name, severity: "moderate", via, nodes: [`node_modules/${name}`] };
  }
  lock.packages["node_modules/@electron/universal/node_modules/minimatch"] = { version: "1", dev: true };
  vulnerabilities.minimatch.nodes.push("node_modules/@electron/universal/node_modules/minimatch");
  const audit: any = { auditReportVersion: 2, vulnerabilities, metadata: {
    vulnerabilities: { info: 0, low: 0, moderate: 6, high: 0, critical: 0, total: 6 },
    dependencies: { prod: 1, dev: 8, optional: 0, peer: 0, peerOptional: 0, total: Object.keys(lock.packages).length - 1 },
  } };
  return { pkg, lock, audit, check: () => verifyReleaseAudit(audit, pkg, lock, 1) };
}
describe("independently reviewed 1.0.15 current audit inventory, unchanged runtime/security bans", () => {
  it("inverts only the explicit proof route and current residual inventory policy to exact old guard bytes", () => {
    const old = fs.readFileSync(path.join(root, "scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs"));
    const current = fs.readFileSync(path.join(root, "scripts/qa/release-official-model-update-security-guard-20261224.mjs"));
    expect(projectOfficialModelUpdateReleaseRoute(current, officialModelUpdateReleaseGuardInverse, old)).toEqual(old);
    expect(reviewedMediumPackages).toEqual(previous.reviewedMediumPackages); expect(reviewedMediumPackages).toHaveLength(11);
    expect(reviewedMediumAdvisories).toEqual(previous.reviewedMediumAdvisories); expect(reviewedElectronVersion).toBe("43.9.2");
  });
  it("accepts exactly the new six residual build packages and two reviewed minimatch advisories without claiming zero risk", () => {
    const f = fixture(); expect(f.check()).toMatchObject({ accepted: true, high: 0, critical: 0, residualModerate: 6, productionReachableVulnerabilities: 0,
      residualPackages: [...reviewedResidualAuditPackages].sort(), advisories: [...reviewedResidualAuditAdvisories.minimatch].sort() });
    expect(f.check().risk).toContain("NOT fixed"); expect(reviewedResidualAuditPackages).not.toContain("glob");
  });
  it.each(["high", "critical", "low", "info", "unknown-ghsa", "missing-ghsa", "withdrawn-glob", "extra-package", "partial", "empty",
    "bad-total", "bad-dependency-total", "unknown-node", "duplicate-node", "missing-node", "direct-prod", "transitive-prod", "peer-prod", "cycle", "wrong-electron", "audit-error", "wrong-report-version"])("fails closed for %s", mutation => {
    const f = fixture();
    if (["high", "critical", "low", "info"].includes(mutation)) f.audit.metadata.vulnerabilities[mutation] = 1;
    if (mutation === "unknown-ghsa") f.audit.vulnerabilities.minimatch.via[0].url = "https://github.com/advisories/GHSA-aaaa-bbbb-cccc";
    if (mutation === "missing-ghsa") f.audit.vulnerabilities.minimatch.via.pop();
    if (mutation === "withdrawn-glob" || mutation === "extra-package") { const name = mutation === "withdrawn-glob" ? "glob" : "unreviewed"; f.audit.vulnerabilities[name] = { name, severity: "moderate", via: ["minimatch"], nodes: [`node_modules/${name}`] }; }
    if (mutation === "partial") delete f.audit.vulnerabilities["dmg-builder"];
    if (mutation === "empty") f.audit.vulnerabilities = {};
    if (mutation === "bad-total") f.audit.metadata.vulnerabilities.total--;
    if (mutation === "bad-dependency-total") f.audit.metadata.dependencies.total--;
    if (mutation === "unknown-node") f.audit.vulnerabilities.minimatch.nodes.push("node_modules/nested/node_modules/minimatch");
    if (mutation === "duplicate-node") f.audit.vulnerabilities.minimatch.nodes.push("node_modules/minimatch");
    if (mutation === "missing-node") f.audit.vulnerabilities.minimatch.nodes.pop();
    if (mutation === "direct-prod") f.pkg.dependencies.minimatch = "*";
    if (mutation === "transitive-prod") f.lock.packages["node_modules/runtime"].dependencies = { minimatch: "*" };
    if (mutation === "peer-prod") f.lock.packages["node_modules/runtime"].peerDependencies = { minimatch: "*" };
    if (mutation === "cycle") { f.audit.vulnerabilities.minimatch.via = ["dmg-builder"]; f.audit.vulnerabilities["dmg-builder"].via = ["minimatch"]; }
    if (mutation === "wrong-electron") f.lock.packages["node_modules/electron"].version = "43.4.1";
    if (mutation === "audit-error") f.audit.error = { code: "E503" };
    if (mutation === "wrong-report-version") f.audit.auditReportVersion = 1;
    expect(f.check).toThrow();
  });
  it("keeps npm failure/status checks and actual runtime dependency resolution", () => {
    const f = fixture(); expect(() => verifyReleaseAudit(f.audit, f.pkg, f.lock, 2)).toThrow(); expect(() => verifyReleaseAudit(f.audit, f.pkg, f.lock, 0)).toThrow();
    f.lock.packages["node_modules/runtime"].dependencies = { minimatch: "*" };
    expect(productionDependencyClosure(f.pkg, f.lock).has("node_modules/minimatch")).toBe(true);
    expect(verifyActualElectronVersion("v43.9.2\n")).toBe("43.9.2"); expect(() => verifyActualElectronVersion("v43.4.1")).toThrow();
  });
  it("retains packaging, signing and ASAR filter policy rather than adding a release bypass", () => {
    const build: any = { asar: true, files: ["dist/**/*", "package.json"], directories: { output: "release" },
      win: { target: [{ target: "nsis", arch: ["x64"] }] }, mac: { target: [{ target: "dmg", arch: ["universal"] }, { target: "zip", arch: ["universal"] }] } };
    const context = { platform: "win32", arch: 1, targets: ["nsis"], appOutDir: "release/win-unpacked" };
    expect(verifyReleaseConfiguration(build, structuredClone(build), context)).toBe(true);
    for (const mutate of [(x: any) => { x.files = ["**/*"]; }, (x: any) => { x.asar = false; }, (x: any) => { x.beforePack = "skip.cjs"; }, (x: any) => { x.win.signAndEditExecutable = false; }]) {
      const candidate = structuredClone(build); mutate(candidate); expect(() => verifyReleaseConfiguration(build, candidate, context)).toThrow();
    }
  });
});
