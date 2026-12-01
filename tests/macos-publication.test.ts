import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import yaml from "js-yaml";
// @ts-expect-error Release utility intentionally uses executable ESM.
import { inspectAssets, names, verifyEvidence, verificationLogArguments } from "../scripts/macos/publish-v100.mjs";

const producer = "46734332827", verification = "46742965942", artifact = 15539175311;
const artifactDigest = "375c9ff4bff80c29aed15d54caafbd0e954282747bae6e30a28c67ff1ef77a3c";
function evidence() {
  const base = { event: "workflow_dispatch", head_branch: "main", repository: { full_name: "Funkyney/xinying-pro" } };
  const values: Record<string, any> = {
    [`actions/runs/${producer}`]: { ...base, path: ".github/workflows/build-macos.yml", head_sha: "d0bca3b1c95e2c146027c014ee0406d21cb294ff" },
    [`actions/runs/${verification}`]: { ...base, path: ".github/workflows/verify-macos-candidate.yml", head_sha: "b6b704b5853d0b96e759944527ca2d8d439cade7", status: "completed", conclusion: "success" },
    [`actions/runs/${producer}/jobs`]: { jobs: [{ name: "build", steps: ["Verify immutable release source", "Build unsigned macOS candidate", "Run actions/upload-artifact@v4"].map(name => ({ name, conclusion: "success" })) }] },
    [`actions/runs/${producer}/artifacts`]: { artifacts: [{ id: artifact, name: "macos-v1.0.0", expired: false, digest: `sha256:${artifactDigest}` }] },
    [`actions/runs/${verification}/jobs`]: { jobs: [{ id: 1, name: "native (macos-15-intel, x86_64)", conclusion: "success" }, { id: 2, name: "native (macos-26, arm64)", conclusion: "success" }] },
  };
  const log = (id: number) => `Downloading artifact '${artifact}' from 'Funkyney/xinying-pro'\nSHA256 digest of downloaded artifact is ${artifactDigest}\n` +
    JSON.stringify({ arch: id === 1 ? "x64" : "arm64", appVersion: "1.0.0", nativeDirectorEngineExecuted: true, nativeDocumentCanvasExecuted: true, fixtureProviderCalls: 1, realModelCalls: 0, productionProfileAccessed: false }, null, 2);
  return { values, api: (endpoint: string) => values[endpoint], log };
}

describe("Mac-only 1.0.0 publication gates", () => {
  let temporary: string | undefined;
  afterEach(() => { if (temporary) { expect(path.dirname(temporary)).toBe(os.tmpdir()); expect(path.basename(temporary)).toMatch(/^mac-release-fixture-/); fs.rmSync(temporary, { recursive: true, force: true }); temporary = undefined; } });
  it("requires two successful native runs of the exact artifact and exact tooling commits", () => {
    const valid = evidence(); expect(() => verifyEvidence(valid.api, valid.log)).not.toThrow();
    expect(verificationLogArguments(1)).toEqual(["api", "repos/Funkyney/xinying-pro/actions/jobs/1/logs", "--allow-escape-sequences"]);
    expect(() => verifyEvidence(valid.api, (id: number) => `\x1b[36m${valid.log(id)}\x1b[0m`)).not.toThrow();
    for (const alter of [
      (x: any) => { x[`actions/runs/${verification}`].conclusion = "failure"; },
      (x: any) => { x[`actions/runs/${verification}`].head_sha = "different"; },
      (x: any) => { x[`actions/runs/${verification}/jobs`].jobs.pop(); },
      (x: any) => { x[`actions/runs/${producer}/artifacts`].artifacts[0].digest = "different"; },
      (x: any) => { x[`actions/runs/${producer}/jobs`].jobs[0].steps[1].conclusion = "failure"; },
    ]) { const invalid = evidence(); alter(invalid.values); expect(() => verifyEvidence(invalid.api, invalid.log)).toThrow(); }
    expect(() => verifyEvidence(valid.api, () => "unrelated successful logs")).toThrow();
  });
  it("verifies both installer hashes and complete blockmaps and rejects extra files", async () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "mac-release-fixture-"));
    const files = [names[0], names[2]].map((url: string) => {
      const bytes = Buffer.from(`synthetic installer bytes, not executable: ${url}`); fs.writeFileSync(path.join(temporary!, url), bytes);
      fs.writeFileSync(path.join(temporary!, `${url}.blockmap`), gzipSync(JSON.stringify({ version: "2", files: [{ sizes: [bytes.length], checksums: ["fixture"] }] })));
      return { url, size: bytes.length, sha512: createHash("sha512").update(bytes).digest("base64") };
    });
    fs.writeFileSync(path.join(temporary, "latest-mac.yml"), yaml.dump({ version: "1.0.0", files, path: names[2], sha512: files[1].sha512 }));
    expect(await inspectAssets(temporary)).toHaveLength(5);
    fs.appendFileSync(path.join(temporary, names[0]), "changed"); await expect(inspectAssets(temporary)).rejects.toThrow();
    fs.writeFileSync(path.join(temporary, "unexpected.exe"), "not an executable"); await expect(inspectAssets(temporary)).rejects.toThrow();
  });
  it("is manually dispatched, never builds, and clobbers only the Mac update manifest", () => {
    const workflow = yaml.load(fs.readFileSync(".github/workflows/publish-macos-v100.yml", "utf8")) as any;
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
    expect(workflow.jobs.publish.permissions).toEqual({ contents: "write", actions: "read" });
    const script = fs.readFileSync("scripts/macos/publish-v100.mjs", "utf8");
    expect(script.match(/"--clobber"/g)).toHaveLength(1);
    expect(script).toContain('file.name !== "latest-mac.yml"');
    expect(script).toContain('path.join(directory, manifest.name), "--repo", repository, "--clobber"');
    expect(script).not.toMatch(/release", "(?:delete|create)|git", "(?:tag|push)|electron-builder/);
  });
});
