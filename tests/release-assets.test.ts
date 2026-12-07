import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import yaml from "js-yaml";
// @ts-expect-error Release tooling is intentionally plain Node ESM.
import { verifyReleaseAssets } from "../scripts/verify-release-assets.mjs";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-assets-test-")); roots.push(directory);
  for (const [manifest, suffixes] of [["latest.yml", ["win-x64.exe"]], ["latest-mac.yml", ["mac-universal.zip", "mac-universal.dmg"]]] as const) {
    const files = suffixes.map(suffix => {
      const url = `Xinying-Pro-1.0.1-${suffix}`, data = Buffer.from(`synthetic-${suffix}`);
      fs.writeFileSync(path.join(directory, url), data);
      return { url, size: data.length, sha512: createHash("sha512").update(data).digest("base64") };
    });
    fs.writeFileSync(path.join(directory, manifest), yaml.dump({ version: "1.0.1", files, path: files[0].url, sha512: files[0].sha512 }));
  }
  return directory;
}
it("requires both platform manifests and all three immutable payload checksums", async () => {
  expect(await verifyReleaseAssets(fixture(), "1.0.1")).toMatchObject({ ok: true, version: "1.0.1", platforms: "all", assets: expect.any(Array) });
});
it("rejects corrupt payloads before publishing", async () => {
  const dir = fixture(); fs.writeFileSync(path.join(dir, "Xinying-Pro-1.0.1-mac-universal.zip"), "corrupt");
  await expect(verifyReleaseAssets(dir, "1.0.1")).rejects.toThrow();
});
it("rejects stale manifests and never silently treats an old Mac build as a new release", async () => {
  await expect(verifyReleaseAssets(fixture(), "1.0.2")).rejects.toThrow();
});
it("only permits preserving a Mac channel for an explicitly Windows-only verification", async () => {
  const dir = fixture(); fs.unlinkSync(path.join(dir, "latest-mac.yml"));
  await expect(verifyReleaseAssets(dir, "1.0.1")).rejects.toThrow();
  expect(await verifyReleaseAssets(dir, "1.0.1", "windows")).toMatchObject({ ok: true });
});
it("gates a dual-platform release on native Intel and Apple Silicon verification", () => {
  const workflow = yaml.load(fs.readFileSync(".github/workflows/release.yml", "utf8")) as any;
  expect(workflow.jobs.release.needs).toEqual(expect.arrayContaining(["verify", "windows", "macos", "macos-apple-silicon"]));
  expect(workflow.jobs["macos-apple-silicon"].needs).toContain("macos");
  expect(workflow.jobs.macos["runs-on"]).toBe("macos-15-intel");
  expect(workflow.jobs["macos-apple-silicon"]["runs-on"]).toBe("macos-26");
  expect(workflow.jobs.release.steps.some((step: any) => step.run?.includes("verify-release-assets.mjs"))).toBe(true);
});
