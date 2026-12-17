import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const rootSemver = require("semver");
const resolveFrom = (name: string) => {
  const owner = createRequire(require.resolve(`${name}/package.json`));
  return { owner, semver: owner("semver"), version: owner("semver/package.json").version };
};

describe("scoped semver security repair uses the actual installed resolution", () => {
  it.each(["electron-updater", "app-builder-lib"])("resolves %s's affected 7.7.x edge to the existing fixed 7.8.6", name => {
    const dependency = resolveFrom(name);
    expect(dependency.version).toBe("7.8.6");
    expect(dependency.semver).toBe(rootSemver);
    expect(dependency.owner.resolve("semver")).toBe(require.resolve("semver"));
  });

  it("preserves stable, prerelease and historical update version comparisons", () => {
    const semver = resolveFrom("electron-updater").semver;
    expect(semver.gt("1.0.10", "1.0.9")).toBe(true);
    expect(semver.gt("1.0.10-beta.1", "1.0.9")).toBe(true);
    expect(semver.lt("1.0.10-beta.1", "1.0.10")).toBe(true);
    expect(semver.satisfies("1.0.10", ">=1.0.9 <2.0.0")).toBe(true);
    expect(semver.valid("v1.0.10")).toBe("1.0.10");
    expect(semver.valid("invalid-update-version")).toBeNull();
    expect(semver.valid(`1.0.${"9".repeat(300)}`)).toBeNull();
  });

  it("does not override the build subtree's unrelated semver 5 and 6 APIs", () => {
    const builder = createRequire(require.resolve("app-builder-lib/package.json"));
    const downloader = createRequire(builder.resolve("@electron/get/package.json"));
    const pool = createRequire(builder.resolve("tiny-async-pool/package.json"));
    expect(downloader("semver/package.json").version).toBe("6.3.2");
    expect(pool("semver/package.json").version).toBe("5.7.3");
  });
});
