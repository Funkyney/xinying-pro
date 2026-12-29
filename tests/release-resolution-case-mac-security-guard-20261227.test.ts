import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import * as previous from "../scripts/qa/release-resolution-case-security-guard-20261226.mjs";
import * as current from "../scripts/qa/release-resolution-case-mac-security-guard-20261227.mjs";
import { macReleaseBuildOverrides, reviewedMacBuild, inverseMacRuntimeHook, inverseMacSecurityGuard,
  macReleaseGuardPath, macReleaseBaseline } from "../scripts/qa/release-resolution-case-mac-approval-20261227.mjs";

const root = path.resolve(import.meta.dirname, "..");
const originalBuild = () => JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).build;
const macContext = { platform: "darwin", arch: "universal", targets: ["dmg", "zip"] };
describe("Mac-only security hook overlay retains all original runtime and build guards", () => {
  it("keeps every prior guard assertion except the exact new proof import and stricter darwin assertion", () => {
    const original = fs.readFileSync(path.join(root, macReleaseBaseline.guard.path)), successor = fs.readFileSync(path.join(root, macReleaseGuardPath));
    expect(inverseMacSecurityGuard(successor, original)).toEqual(original);
    for (const key of ["reviewedElectronVersion", "reviewedMediumPackages", "reviewedMediumAdvisories", "reviewedResidualAuditPackages", "reviewedResidualAuditAdvisories"] as const)
      expect(current[key]).toEqual(previous[key]);
    expect(Object.keys(current).sort()).toEqual(Object.keys(previous).sort());
  });
  it.each([undefined, "win32", "linux"])("rejects actual non-Mac pack contexts before profile/config/audit I/O: %s", async platform => {
    const read = vi.spyOn(fs, "readFileSync").mockImplementation(() => { throw Error("Unexpected read before platform check"); });
    try { await expect(current.guardBeforePack({ electronPlatformName: platform })).rejects.toThrow("separately authorized macOS");
      await expect(current.guardAfterPack({ electronPlatformName: platform })).rejects.toThrow("separately authorized macOS"); expect(read).not.toHaveBeenCalled(); }
    finally { read.mockRestore(); }
  });
  it("allows only the two explicit new hook paths plus original reviewed signing overrides", () => {
    const before = originalBuild(), reviewed = reviewedMacBuild(before), effective = structuredClone(reviewed);
    Object.assign(effective.mac, { sign: "scripts/macos/sign-native-only.cjs", identity: "-",
      entitlements: "scripts/macos/entitlements-adhoc.plist", entitlementsInherit: "scripts/macos/entitlements-adhoc.plist" });
    expect(current.verifyReleaseConfiguration(reviewed, effective, macContext)).toBe(true);
    expect(before.beforePack).toBe("scripts/packaging/before-pack.cjs"); expect(before.afterPack).toBe("scripts/packaging/after-pack.cjs");
  });
  it.each(["before-old", "after-old", "before-unreviewed", "after-unreviewed", "asar", "file-filter", "metadata", "output", "signing", "thin-target", "runtime"])("rejects an unapproved config or signing mutation %s", change => {
    const reviewed = reviewedMacBuild(originalBuild()), effective = structuredClone(reviewed);
    if (change === "before-old") effective.beforePack = "scripts/packaging/before-pack.cjs";
    if (change === "after-old") effective.afterPack = "scripts/packaging/after-pack.cjs";
    if (change === "before-unreviewed") effective.beforePack = "unreviewed.cjs";
    if (change === "after-unreviewed") effective.afterPack = "unreviewed.cjs";
    if (change === "asar") effective.asar = false;
    if (change === "file-filter") effective.files.push("private/**/*");
    if (change === "metadata") effective.extraMetadata = { preview: true };
    if (change === "output") effective.directories.output = "other-release";
    if (change === "signing") effective.mac.sign = "unreviewed-sign.cjs";
    if (change === "thin-target") effective.mac.target = [{ target: "zip", arch: ["arm64"] }];
    if (change === "runtime") effective.electronVersion = "44.0.0";
    expect(() => current.verifyReleaseConfiguration(reviewed, effective, macContext)).toThrow();
  });
  it.each(["before", "after"] as const)("preserves complete runtime hook order and rejects non-Mac use: %s", async phase => {
    const name = macReleaseBuildOverrides[`${phase}Pack`], source = fs.readFileSync(path.join(root, name), "utf8");
    const old = fs.readFileSync(path.join(root, `scripts/packaging/${phase}-pack.cjs`));
    expect(inverseMacRuntimeHook(Buffer.from(source), old)).toEqual(old);
    const called: string[] = [], context = { electronPlatformName: "darwin" }, module = { exports: undefined as any };
    const guard = `../qa/release-resolution-case-mac-security-guard-20261227.mjs`;
    const require = (entry: string) => entry === "node:assert/strict" ? assert : entry === guard
      ? { [phase === "before" ? "guardBeforePack" : "guardAfterPack"]: async (received: unknown) => { expect(received).toBe(context); called.push(guard); } }
      : async (received: unknown) => { expect(received).toBe(context); called.push(entry); };
    vm.runInNewContext(source, { require, module }); await module.exports(context);
    const runtimes = ["media", "python", "ai-engine", "dsh-mobile"].map(runtime => `../${runtime}/${phase}-pack.cjs`);
    expect(called).toEqual(phase === "before" ? [guard, ...runtimes] : [...runtimes, guard]); called.length = 0;
    await expect(module.exports({ electronPlatformName: "win32" })).rejects.toThrow("separately authorized macOS"); expect(called).toEqual([]);
  });
});
