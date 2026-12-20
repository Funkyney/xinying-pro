import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { productionDependencyClosure, reviewedElectronVersion, reviewedMediumAdvisories, reviewedMediumPackages,
  verifyActualElectronVersion, verifyReleaseAudit, verifyReleaseConfiguration,
} from "../scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs";
import * as previous from "../scripts/qa/release-model-display-name-security-guard-20261220.mjs";

const root = path.resolve(import.meta.dirname, "..");
function fixture() {
  const pkg: any = { dependencies: { runtime: "1.0.0" } }, lock: any = { packages: { "": {}, "node_modules/runtime": { version: "1" }, "node_modules/electron": { version: "43.9.2", dev: true } } };
  const vulnerabilities: any = {};
  for (const name of reviewedMediumPackages) {
    lock.packages[`node_modules/${name}`] = { version: "1", dev: true };
    const via = name === "glob" ? [{ name, severity: "moderate", url: "https://github.com/advisories/GHSA-c6wh-w8c3-cv3g" }]
      : name === "minimatch" ? ["GHSA-g3hv-75wg-m249", "GHSA-c859-jr93-m5j4"].map(id => ({ name, severity: "moderate", url: `https://github.com/advisories/${id}` })) : ["glob"];
    vulnerabilities[name] = { name, severity: "moderate", via, nodes: [`node_modules/${name}`] };
  }
  lock.packages["node_modules/@electron/universal/node_modules/minimatch"] = { version: "1", dev: true };
  vulnerabilities.minimatch.nodes.push("node_modules/@electron/universal/node_modules/minimatch");
  const audit: any = { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 11, high: 0, critical: 0, total: 11 },
    dependencies: { prod: 1, dev: 13, optional: 0, peer: 0, peerOptional: 0, total: Object.keys(lock.packages).length - 1 } } };
  return { pkg, lock, audit, check: () => verifyReleaseAudit(audit, pkg, lock, 1) };
}
describe("1.0.14 security policy changes proof routing only", () => {
  it("preserves every predecessor security-policy byte after the single proof-import inverse", () => {
    const current = fs.readFileSync(path.join(root, "scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs"), "utf8").replaceAll("\r\n", "\n");
    const old = fs.readFileSync(path.join(root, "scripts/qa/release-model-display-name-security-guard-20261220.mjs"), "utf8").replaceAll("\r\n", "\n");
    expect(current.split("./release-video-authorization-legacy-version-transition-20261220.mjs")).toHaveLength(2);
    expect(current.replace("./release-video-authorization-legacy-version-transition-20261220.mjs", "./release-model-display-name-version-transition-20261220.mjs")).toBe(old);
    expect(reviewedElectronVersion).toBe(previous.reviewedElectronVersion);
    expect(reviewedMediumPackages).toEqual(previous.reviewedMediumPackages);
    expect(reviewedMediumAdvisories).toEqual(previous.reviewedMediumAdvisories);
  });
  it("retains explicit residual build-tool risk, never claiming audit findings were repaired", () => {
    const f = fixture(); expect(f.check()).toEqual(previous.verifyReleaseAudit(f.audit, f.pkg, f.lock, 1));
    expect(f.check()).toMatchObject({ accepted: true, residualModerate: 11, high: 0, critical: 0, productionReachableVulnerabilities: 0 });
    expect(f.check().risk).toContain("NOT fixed");
  });
  it.each(["high", "critical", "unknown-advisory", "partial", "prod-reachable", "audit-failure", "wrong-electron"])("keeps fail-closed %s blocking", mutation => {
    const f = fixture();
    if (mutation === "high" || mutation === "critical") f.audit.metadata.vulnerabilities[mutation] = 1;
    if (mutation === "unknown-advisory") f.audit.vulnerabilities.glob.via[0].url = "https://github.com/advisories/GHSA-aaaa-bbbb-cccc";
    if (mutation === "partial") delete f.audit.vulnerabilities.temp;
    if (mutation === "prod-reachable") f.lock.packages["node_modules/runtime"].dependencies = { glob: "*" };
    if (mutation === "wrong-electron") f.lock.packages["node_modules/electron"].version = "43.4.1";
    if (mutation === "audit-failure") expect(() => verifyReleaseAudit(f.audit, f.pkg, f.lock, 2)).toThrow();
    else expect(f.check).toThrow();
  });
  it("keeps actual runtime dependency reachability and binary version checks", () => {
    const f = fixture(); f.lock.packages["node_modules/runtime"].peerDependencies = { glob: "*" };
    expect(productionDependencyClosure(f.pkg, f.lock).has("node_modules/glob")).toBe(true);
    expect(verifyActualElectronVersion("v43.9.2\n")).toBe("43.9.2");
    expect(() => verifyActualElectronVersion("v43.4.1")).toThrow();
  });
  it("keeps exact packaging filters, target and effective-policy enforcement", () => {
    const build: any = { asar: true, files: ["dist/**/*", "package.json"], directories: { output: "release" },
      win: { target: [{ target: "nsis", arch: ["x64"] }] }, mac: { target: [{ target: "dmg", arch: ["universal"] }, { target: "zip", arch: ["universal"] }] } };
    const context = { platform: "win32", arch: 1, targets: ["nsis"], appOutDir: "release/win-unpacked" };
    expect(verifyReleaseConfiguration(build, structuredClone(build), context)).toBe(true);
    for (const mutate of [(v: any) => { v.files = ["**/*"]; }, (v: any) => { v.beforePack = "skip.cjs"; }, (v: any) => { v.asar = false; }]) {
      const effective = structuredClone(build); mutate(effective); expect(() => verifyReleaseConfiguration(build, effective, context)).toThrow();
    }
  });
});
