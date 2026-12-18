import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";
import { afterEach, describe, expect, it } from "vitest";
import { assertSafeBuildPath, auditPackagedRuntime, productionDependencyClosure, reviewedMediumPackages,
  verifyActualElectronVersion, verifyReleaseAudit, verifyReleaseConfiguration } from "../scripts/qa/release-security-guard.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary: string[] = [];
const temp = () => { const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-security-guard-")); temporary.push(root); return root; };
afterEach(() => {
  for (const root of temporary.splice(0)) {
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-security-guard-/);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const pkg: any = { dependencies: { runtime: "1.0.0" } };
  const lock: any = { packages: { "": pkg, "node_modules/runtime": { version: "1.0.0" }, "node_modules/electron": { version: "43.9.2", dev: true } } };
  const vulnerabilities: any = {};
  for (const name of reviewedMediumPackages) {
    lock.packages[`node_modules/${name}`] = { version: "1.0.0", dev: true };
    const via = name === "glob" ? [{ name, severity: "moderate", url: "https://github.com/advisories/GHSA-c6wh-w8c3-cv3g" }]
      : name === "minimatch" ? ["GHSA-g3hv-75wg-m249", "GHSA-c859-jr93-m5j4"].map(id => ({ name, severity: "moderate", url: `https://github.com/advisories/${id}` })) : ["glob"];
    vulnerabilities[name] = { name, severity: "moderate", nodes: [`node_modules/${name}`], via };
  }
  lock.packages["node_modules/@electron/universal/node_modules/minimatch"] = { version: "1.0.0", dev: true };
  vulnerabilities.minimatch.nodes.push("node_modules/@electron/universal/node_modules/minimatch");
  const audit: any = { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 11, high: 0, critical: 0, total: 11 },
    dependencies: { prod: 1, dev: 13, optional: 0, peer: 0, peerOptional: 0, total: Object.keys(lock.packages).length - 1 } } };
  return { pkg, lock, audit, check: () => verifyReleaseAudit(audit, pkg, lock, 1) };
}

describe("reviewed moderate BUILD-only audit policy", () => {
  it("accepts only the reviewed packages/advisories and explicitly reports remaining risk", () => {
    expect(fixture().check()).toMatchObject({ accepted: true, residualModerate: 11, productionReachableVulnerabilities: 0, high: 0, critical: 0 });
    expect(fixture().check().risk).toContain("NOT fixed");
  });
  it.each(["high", "critical"])("blocks %s even when every affected node says dev", severity => {
    const f = fixture(); f.audit.metadata.vulnerabilities[severity] = 1; expect(f.check).toThrow(/block release/);
  });
  it("blocks an unreviewed moderate package and an unknown vulnerable node", () => {
    const f = fixture(); delete f.audit.vulnerabilities.temp; f.audit.vulnerabilities.newPackage = { name: "newPackage", severity: "moderate", via: ["glob"], nodes: ["node_modules/newPackage"] };
    expect(f.check).toThrow(/complete reviewed/);
    const g = fixture(); g.audit.vulnerabilities.glob.nodes = ["node_modules/missing/node_modules/glob"]; expect(g.check).toThrow(/Unknown\/incomplete/);
  });
  it.each(["GHSA-aaaa-bbbb-cccc", "GHSA-g3hv-75wg-m249?ignored=1"])("blocks unknown or modified GHSA URLs: %s", id => {
    const f = fixture(); f.audit.vulnerabilities.glob.via[0].url = `https://github.com/advisories/${id}`; expect(f.check).toThrow(/GHSA/);
  });
  it("does not let a known advisory migrate to another package or propagate from an unknown package", () => {
    const f = fixture(); f.audit.vulnerabilities.glob.via[0].url = "https://github.com/advisories/GHSA-g3hv-75wg-m249"; expect(f.check).toThrow(/GHSA/);
    const g = fixture(); g.audit.vulnerabilities.temp.via = ["unreviewed"]; expect(g.check).toThrow(/transitive advisory/);
  });
  it("rejects advisory cycles without a real reviewed underlying advisory", () => {
    const f = fixture(); f.audit.vulnerabilities.glob.via = ["temp"]; expect(f.check).toThrow(/no reviewed GHSA/);
  });
  it.each(["dependencies", "optionalDependencies", "peerDependencies"])("rejects fake-dev runtime reachability through %s", field => {
    const f = fixture(); f.lock.packages["node_modules/runtime"][field] = { glob: "*" }; expect(f.check).toThrow(/production-reachable/);
  });
  it("rejects a direct prod dependency despite its dev flag and follows a private nested resolution", () => {
    const f = fixture(); f.pkg.dependencies.glob = "*"; expect(f.check).toThrow(/production-reachable/);
    const g = fixture(), nested = "node_modules/runtime/node_modules/glob";
    g.lock.packages[nested] = { version: "1.0.0", dev: true }; g.lock.packages["node_modules/runtime"].dependencies = { glob: "*" };
    // The locked nested node must be discovered even though the reviewed
    // vulnerable root node remains separately present.
    expect(productionDependencyClosure(g.pkg, g.lock).has(nested)).toBe(true);
  });
  it("does not discard an installed optional peer and fails on missing required runtime nodes", () => {
    const f = fixture(); Object.assign(f.lock.packages["node_modules/runtime"], { peerDependencies: { glob: "*" }, peerDependenciesMeta: { glob: { optional: true } } });
    expect(f.check).toThrow(/production-reachable/);
    const g = fixture(); g.lock.packages["node_modules/runtime"].dependencies = { missing: "*" }; expect(g.check).toThrow(/missing/);
    const h = fixture(); h.lock.packages["node_modules/runtime"].peerDependencies = { absent: "*" }; h.lock.packages["node_modules/runtime"].peerDependenciesMeta = { absent: { optional: true } };
    expect(productionDependencyClosure(h.pkg, h.lock).has("node_modules/runtime")).toBe(true);
  });
  it("rejects linked production nodes and an unreviewed embedded Electron resolution", () => {
    const f = fixture(); f.lock.packages["node_modules/runtime"].link = true; expect(f.check).toThrow(/Linked/);
    const g = fixture(); g.lock.packages["node_modules/electron"].version = "43.4.1"; expect(g.check).toThrow(/Electron/);
  });
  it("never treats audit failure, empty JSON or inconsistent totals/status as a clean audit", () => {
    const f = fixture(); expect(() => verifyReleaseAudit({}, f.pkg, f.lock, 1)).toThrow(/JSON/);
    expect(() => verifyReleaseAudit(f.audit, f.pkg, f.lock, 2)).toThrow(/failed/);
    expect(() => verifyReleaseAudit(f.audit, f.pkg, f.lock, 0)).toThrow(/status/);
    f.audit.metadata.vulnerabilities.total = 0; expect(f.check).toThrow(/totals/);
  });
  it("rejects plausible empty and partial audit reports and omitted dependency metadata", () => {
    const f = fixture(), empty = { auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } } };
    expect(() => verifyReleaseAudit(empty, f.pkg, f.lock, 0)).toThrow(/complete reviewed/);
    delete f.audit.metadata.dependencies; expect(f.check).toThrow(/dependency metadata/);
    const g = fixture(); g.audit.metadata.dependencies.total = 1; expect(g.check).toThrow(/inventory differs/);
  });
});

describe("real build path boundary", () => {
  it.each(["bad{root}", "bad\nroot", "bad\u0000root", "bad\u0085root"])("rejects dangerous spelled components: %j", component => {
    expect(() => assertSafeBuildPath(path.join(temp(), component, "future-stage"))).toThrow(/Unsafe/);
  });
  it("checks the real nearest-existing ancestor of an output/cache/stage that does not exist yet", () => {
    const root = temp(), real = path.join(root, "bad{ancestor}"); fs.mkdirSync(real);
    const link = path.join(root, "safe-looking"); fs.symlinkSync(real, link, process.platform === "win32" ? "junction" : "dir");
    expect(() => assertSafeBuildPath(path.join(link, "new-output", "stage"))).toThrow(/Unsafe/);
    expect(assertSafeBuildPath(path.join(root, "new-cache", "stage")).realAncestor).toBe(fs.realpathSync(root));
  });
  it("rejects relative/unresolved inputs", () => { expect(() => assertSafeBuildPath("relative-stage")).toThrow(/Absolute/); });
});

function configuration() {
  const build: any = { asar: true, files: ["dist/**/*", "package.json"], asarUnpack: ["node_modules/sharp/**/*"], directories: { output: "release" },
    win: { target: [{ target: "nsis", arch: ["x64"] }] }, mac: { target: [{ target: "dmg", arch: ["universal"] }, { target: "zip", arch: ["universal"] }] } };
  return { build, effective: structuredClone(build), context: { platform: "win32", arch: 1, targets: [{ name: "nsis" }], appOutDir: "win-unpacked" } };
}
describe("frozen matcher/installer boundary", () => {
  it("accepts builder's equivalent normalized FileSet representation", () => {
    const f = configuration(); f.effective.files = [{ filter: ["dist/**/*", "package.json"] }]; expect(verifyReleaseConfiguration(f.build, f.effective, f.context)).toBe(true);
  });
  it.each(["files", "extraFiles", "extraResources"])("blocks unreviewed %s filters", name => {
    const f = configuration(); f.effective[name] = ["**/*"]; expect(() => verifyReleaseConfiguration(f.build, f.effective, f.context)).toThrow(/matchers/);
  });
  it("blocks matcher options and ASAR/metadata/distribution overrides", () => {
    const f = configuration(); f.effective.files = [{ filter: ["dist/**/*"], optimizationLevel: 2 }]; expect(() => verifyReleaseConfiguration(f.build, f.effective, f.context)).toThrow(/matcher options/);
    for (const [name, value] of [["asar", false], ["extraMetadata", { dependencies: { glob: "*" } }], ["electronDist", "unreviewed"]]) {
      const g = configuration(); g.effective[name as string] = value; expect(() => verifyReleaseConfiguration(g.build, g.effective, g.context)).toThrow(/Unreviewed/);
    }
  });
  it("rejects actual Squirrel/unknown targets and standalone thin macOS builds", () => {
    const f = configuration(); f.context.targets = [{ name: "squirrel" }]; expect(() => verifyReleaseConfiguration(f.build, f.effective, f.context)).toThrow(/targets/);
    const g = configuration(); const mac = { platform: "darwin", arch: 1, targets: ["zip", "dmg"], appOutDir: "release/mac" };
    expect(() => verifyReleaseConfiguration(g.build, g.effective, mac)).toThrow(/universal/);
    expect(verifyReleaseConfiguration(g.build, g.effective, { ...mac, appOutDir: "release/mac-universal-x64-temp" })).toBe(true);
  });
  it.each(["beforePack", "afterPack", "appId"])("rejects a non-signing effective %s override", field => {
    const f = configuration(); f.effective[field] = "unreviewed"; expect(() => verifyReleaseConfiguration(f.build, f.effective, f.context)).toThrow(/effective release configuration/);
  });
  it("rejects a different application source directory and accepts only exact approved signing settings", () => {
    const f = configuration(); f.effective.directories.app = "other-app"; expect(() => verifyReleaseConfiguration(f.build, f.effective, f.context)).toThrow(/effective release configuration/);
    const g = configuration(); g.effective.mac.sign = "scripts/macos/sign-native-only.cjs"; g.effective.mac.identity = "-";
    expect(verifyReleaseConfiguration(g.build, g.effective, g.context)).toBe(true);
    g.effective.mac.sign = "other-sign.cjs"; expect(() => verifyReleaseConfiguration(g.build, g.effective, g.context)).toThrow(/signing override/);
  });
});

const json = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
async function packageFixture(extra?: (source: string, resources: string) => void) {
  const root = temp(), source = path.join(root, "source"), resources = path.join(root, "resources");
  json(path.join(source, "package.json"), { name: "xinying-director", version: "1.0.6" });
  json(path.join(source, "node_modules/runtime/lib/package.json"), { type: "module" });
  json(path.join(resources, "dsh-mobile/package.json"), { name: "dsh-mobile", version: "0.9.13-xinying.1" });
  json(path.join(resources, "dsh-mobile/node_modules/runtime/package.json"), { name: "safe-runtime", version: "1.0.0" });
  extra?.(source, resources); await finished(await asar.createPackage(source, path.join(resources, "app.asar"))); return resources;
}
describe("actual ASAR/resources/mobile distribution proof", () => {
  it("inventories actual manifests and anonymous module scopes without executing the app", async () => {
    const result = await auditPackagedRuntime(await packageFixture());
    expect(result).toMatchObject({ appAsarManifests: 2, mobileManifests: 2, reviewedVulnerableBuildPackagesShipped: 0 });
    expect(result.packageInventorySha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.actualPackageInventory.some((p: any) => p.name === "dsh-mobile")).toBe(true);
  });
  it("rejects a build dependency inside the actual ASAR", async () => {
    const resources = await packageFixture(source => json(path.join(source, "node_modules/glob/package.json"), { name: "glob", version: "1.0.0" }));
    await expect(auditPackagedRuntime(resources)).rejects.toThrow(/build package shipped/);
  });
  it("rejects an aliased build package in mobile/resources and package-less banned directories", async () => {
    const resources = await packageFixture((_source, r) => json(path.join(r, "dsh-mobile/node_modules/alias/package.json"), { name: "minimatch", version: "1.0.0" }));
    await expect(auditPackagedRuntime(resources)).rejects.toThrow(/build package shipped/);
    const other = await packageFixture((_source, r) => fs.mkdirSync(path.join(r, "app.asar.unpacked/node_modules/glob"), { recursive: true }));
    await expect(auditPackagedRuntime(other)).rejects.toThrow(/build package shipped/);
  });
  it("rejects a resource symlink to the source checkout rather than blessing dev declarations", async () => {
    const resources = await packageFixture((source, r) => fs.symlinkSync(source, path.join(r, "checkout-link"), process.platform === "win32" ? "junction" : "dir"));
    await expect(auditPackagedRuntime(resources)).rejects.toThrow(/escapes resources/);
  });
  it("requires actual app and mobile inventories", async () => {
    const resources = await packageFixture(); fs.rmSync(path.join(resources, "dsh-mobile"), { recursive: true });
    await expect(auditPackagedRuntime(resources)).rejects.toThrow(/mobile runtime inventory/);
  });
  it("requires the actual binary-reported Electron version, not a declaration or Node --version", () => {
    expect(verifyActualElectronVersion("v43.9.2\n")).toBe("43.9.2");
    expect(() => verifyActualElectronVersion("v24.0.0")).toThrow(/Actual packaged Electron/);
    expect(() => verifyActualElectronVersion("v43.4.1")).toThrow(/Actual packaged Electron/);
  });
});

describe("release guard integration", () => {
  it("runs before all pack work and after real mobile resource copying", () => {
    const before = fs.readFileSync(path.join(repository, "scripts/packaging/before-pack.cjs"), "utf8"), after = fs.readFileSync(path.join(repository, "scripts/packaging/after-pack.cjs"), "utf8");
    expect(before.indexOf("guardBeforePack")).toBeLessThan(before.indexOf('../media/before-pack.cjs'));
    expect(after.indexOf("guardAfterPack")).toBeGreaterThan(after.indexOf('../dsh-mobile/after-pack.cjs'));
  });
  it("hands audit JSON AND its captured exit status to the guard in both CI verify jobs", () => {
    for (const name of ["ci.yml", "release.yml"]) {
      const workflow = fs.readFileSync(path.join(repository, ".github/workflows", name), "utf8");
      expect(workflow).toContain("npm audit --json --ignore-scripts"); expect(workflow).toContain("AUDIT_EXIT=$?");
      expect(workflow).toContain('--audit-exit-code "$AUDIT_EXIT"'); expect(workflow).not.toContain("npm audit --json --ignore-scripts || true");
    }
  });
});
