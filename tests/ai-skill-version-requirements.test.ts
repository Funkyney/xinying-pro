import { describe, expect, it } from "vitest";
import { compareSkillPackageVersion, pythonFinalVersionSatisfies, safeSkillPackageRequirement } from "../src/main/ai/skill-version-requirements";

describe("bounded, non-executing Skill package version requirements", () => {
  it.each([
    ["1.2.3", ">=1,<2", true], ["2", ">=1,<2", false], ["1.0.0.0", "==1", true],
    ["1.4.6", "~=1.4.5", true], ["1.5.0", "~=1.4.5", false], ["1.9", "~=1.4", true], ["2", "~=1.4", false],
    ["1.2", "==1.2.*", true], ["1.20", "==1.2.*", false], ["1.2", "!=1.2.*", false],
    ["1.3", "!=1.2.*", true], ["1.0", "==1.0.0.*", true], ["1.0", "!=1.0", false],
    ["1.2.3.4", ">=1.2.3.3,<1.2.3.5", true], ["1.2.3.4", "~=1.2.3.4", true], ["1.2.4", "~=1.2.3.4", false],
    ["9007199254740992", ">9007199254740991", true], ["9007199254740992", "==9007199254740993", false],
    ["1", "*", true], ["1.0rc1", ">=1", null], ["1!2.0", ">=1", null], ["1.0+local", ">=1", null],
    ["1.2", "===1.2", null], ["1.2", "~=1", null], ["1.2", ">=1.*", null], ["1.2", "==1.2rc1", null],
    ["1.2", ">=1 || <2", null], ["1.2", ">=1,", null], ["1.2", ">=1\n", null],
  ] as const)("compares supported Python final releases without numeric rounding: %s / %s", (version, range, expected) => {
    expect(pythonFinalVersionSatisfies(version, range)).toBe(expected);
  });
  it.each(["https://SECRET@example.invalid/a", "git+ssh://SECRET@example.invalid/a", "file:SECRET", "npm:SECRET@1", "workspace:*", "latest", "^1\nSECRET", "1".repeat(161)])("never returns an unsupported npm declaration: %s", value => {
    expect(safeSkillPackageRequirement("npm", value)).toBeNull();
  });
  it("does not guess Python conditions, unsupported versions, missing or old declaration fields", () => {
    expect(compareSkillPackageVersion("python", "1.2.3", ">=1", true)).toBe("unknown");
    expect(compareSkillPackageVersion("python", "1.2rc1", ">=1")).toBe("unknown");
    expect(compareSkillPackageVersion("python", "1.2.3", null)).toBe("unknown");
    expect(compareSkillPackageVersion("python", "1.2.3", undefined)).toBe("unknown");
    expect(compareSkillPackageVersion("python", null, ">=1")).toBe("unknown");
    expect(compareSkillPackageVersion("python", "1.2.3", "@ https://SECRET@example.invalid")).toBe("unknown");
  });
  it("applies normal semver prerelease rules rather than treating beta as a final version", () => {
    expect(compareSkillPackageVersion("npm", "2.0.0-beta.2+build.1", ">=2.0.0-beta.1 <3")).toBe("compatible");
    expect(compareSkillPackageVersion("npm", "2.0.0-beta.2", "^2.0.0")).toBe("incompatible");
    expect(compareSkillPackageVersion("npm", "2.0.0-beta.2", "*")).toBe("incompatible");
    expect(compareSkillPackageVersion("npm", "invalid", "*")).toBe("unknown");
  });
  it("normalizes only supported Python version clauses and bounds malicious or complex values", () => {
    expect(safeSkillPackageRequirement("python", " (>=1.2, <2) ")).toBe(">=1.2,<2");
    expect(safeSkillPackageRequirement("python", "")).toBe("*");
    for (const value of ["@ https://SECRET@example.invalid/a", "===1", ">=1; os_name == 'nt'", ">=1\r\n", ">=1".repeat(100)]) {
      expect(safeSkillPackageRequirement("python", value)).toBeNull();
    }
  });
});
