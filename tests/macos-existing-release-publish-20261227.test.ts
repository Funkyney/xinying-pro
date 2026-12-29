import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import yaml from "js-yaml";
import { afterEach, describe, expect, it, vi } from "vitest";

// Native report internals have their own exhaustive immutable-driver tests.
// Here only that delegation is mocked: real byte hashes/YAML, publication
// order, API boundaries and failure compensation execute without any network.
const native = vi.hoisted(() => ({ combined: null as any }));
vi.mock("../scripts/verify-resolution-case-mac-release-20261227.mjs", () => ({
  assertMacReleaseEvidence: vi.fn(() => ({ reviewed: "unit-only driver delegation" })),
  assertSingleMacReport: vi.fn(value => value), assertSameUniversalMacReports: vi.fn(() => native.combined),
}));
import { captureExistingRelease, publishMacSupplement, prependMacNotes, readMacPayload, githubClient, githubRequestPlan,
  publishedBaseline, releaseCommit, releaseId, sourceInventorySha256, windowsAssetPins, macInstallNames, reportNames,
} from "../scripts/macos/publish-existing-release-20261227.mjs";

const workflowSha = "a".repeat(40), digest = (bytes: Buffer | string) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const notes = "<!-- xinying-macos-1.0.17-supplement -->\n## Mac verified\n<!-- /xinying-macos-1.0.17-supplement -->\n";
// Exact public old update metadata, NOT an invented Windows update manifest.
const oldMetadata = Buffer.from("version: 1.0.15\nfiles:\n  - url: Xinying-Pro-1.0.15-mac-universal.zip\n    sha512: F9d93Ywkur/+Znt0WU1D4PihQxlTCto6esxjOnlx/e44itFYRnLGz/EyiiQTnhuR3HZdvN1jD+NKpsm8iGdJlQ==\n    size: 914154418\n  - url: Xinying-Pro-1.0.15-mac-universal.dmg\n    sha512: oo4Bk3be7AzDRcHjfMeHHA+uzNZWKW+e2JnlNcRnCf/Lj4Z59wmjsP3SA7trbA/BV9a6FqCuULEEM9BJ0fazMg==\n    size: 937435356\npath: Xinying-Pro-1.0.15-mac-universal.zip\nsha512: F9d93Ywkur/+Znt0WU1D4PihQxlTCto6esxjOnlx/e44itFYRnLGz/EyiiQTnhuR3HZdvN1jD+NKpsm8iGdJlQ==\nreleaseDate: '2026-12-25T04:38:56.785Z'\n");
const descriptor = (name: string, bytes: Buffer | string) => { const value = Buffer.from(bytes); return { name, bytes: value, size: value.length, digest: digest(value) }; };
function payload() { return { files: [...macInstallNames, ...reportNames].map(name => descriptor(name, `synthetic unit payload: ${name}`)), metadata: descriptor("latest-mac.yml", "verified-new-mac-metadata") }; }
function fixture() {
  const live: any = { id: releaseId, tag_name: "v1.0.17", target_commitish: releaseCommit, name: "心影Pro 1.0.17", body: "Windows-only historical note.\r\n旧正文逐字保留。\n",
    draft: false, prerelease: false, created_at: "public-created", published_at: "public-published",
    assets: structuredClone([...windowsAssetPins, ...publishedBaseline.preservedMacAssets, publishedBaseline.originalMacMetadata]) };
  const contents = new Map<number, Buffer>([[publishedBaseline.originalMacMetadata.id, oldMetadata]]), writes: any[] = [];
  const hooks: any = {}; let nextId = 1_000_000_000;
  const client: any = {
    mainSha: workflowSha, release: async () => { await hooks.release?.(); return structuredClone(live); },
    tag: async () => ({ object: { type: "commit", sha: hooks.tagSha ?? releaseCommit } }),
    main: async () => ({ object: { type: "commit", sha: client.mainSha } }), latest: async () => ({ id: hooks.latestId ?? releaseId }),
    downloadMetadata: async (asset: any) => contents.get(asset.id),
    upload: async (file: any) => {
      await hooks.upload?.(file); assert(!live.assets.some((asset: any) => asset.name === file.name), "duplicate upload");
      const asset = { name: file.name, id: nextId++, size: file.size, digest: file.digest };
      live.assets.push(asset); contents.set(asset.id, Buffer.from(file.bytes ?? fs.readFileSync(file.file))); writes.push({ method: "POST", ...asset });
      await hooks.afterUpload?.(file, asset); return structuredClone(asset);
    },
    removeMetadata: async (asset: any) => {
      assert.equal(asset.name, "latest-mac.yml"); assert(live.assets.some((item: any) => item.id === asset.id && item.name === "latest-mac.yml"));
      live.assets = live.assets.filter((item: any) => item.id !== asset.id); writes.push({ method: "DELETE", ...asset }); await hooks.remove?.(asset);
    },
    prependBody: async (value: any) => { assert.deepEqual(Object.keys(value), ["body"]); writes.push({ method: "PATCH", keys: Object.keys(value) }); live.body = value.body; return structuredClone(live); },
  };
  return { client, live, writes, contents, hooks };
}
const options = { workflowSha, notes };

describe("existing-release Mac-only controlled publication, no real GitHub calls", () => {
  it("uses the independently reviewed public 537-byte metadata and Windows pins", async () => {
    expect(oldMetadata.length).toBe(537); expect(digest(oldMetadata)).toBe(publishedBaseline.originalMacMetadata.digest);
    const h = fixture(), baseline = await captureExistingRelease(h.client);
    expect(baseline.windows).toEqual(windowsAssetPins); expect(h.writes).toEqual([]);
  });
  it("uploads a verified backup and all Mac files before metadata, then body-only prepends while preserving old text", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), body = h.live.body;
    const result = await publishMacSupplement(h.client, baseline, payload(), options);
    expect(result).toMatchObject({ ok: true, windowsAssetsUnchanged: true, oldMacInstallersPreserved: true, controlledCompensationNotAtomic: true });
    expect(h.writes[0].name).toMatch(/^latest-mac\.before-1\.0\.17-[a-f0-9]{64}\.yml$/);
    const deleted = h.writes.findIndex(item => item.method === "DELETE"), switched = h.writes.findIndex(item => item.method === "POST" && item.name === "latest-mac.yml");
    expect(deleted).toBe(8); expect(switched).toBe(9); expect(h.writes.at(-1)).toEqual({ method: "PATCH", keys: ["body"] });
    expect(h.live.body).toBe(notes + "\n\n" + body);
    for (const pin of [...windowsAssetPins, ...publishedBaseline.preservedMacAssets]) expect(h.live.assets.find((asset: any) => asset.name === pin.name)).toEqual(pin);
  });
  it("reuses identical Mac assets/metadata/notes without any second write", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), p = payload();
    await publishMacSupplement(h.client, baseline, p, options); h.writes.length = 0;
    expect(await publishMacSupplement(h.client, baseline, p, options)).toMatchObject({ bodyAlreadyIdentical: true }); expect(h.writes).toEqual([]);
  });
  it.each(["windows-id", "windows-size", "windows-digest", "tag", "latest", "old-mac"])("stops before any write after immutable %s drift", async issue => {
    const h = fixture(), baseline = await captureExistingRelease(h.client);
    if (issue.startsWith("windows")) { const asset = h.live.assets.find((item: any) => item.name === "latest.yml"); asset[issue.slice(8)] = issue === "windows-digest" ? "sha256:" + "0".repeat(64) : -1; }
    if (issue === "tag") h.hooks.tagSha = "f".repeat(40);
    if (issue === "latest") h.hooks.latestId = 99;
    if (issue === "old-mac") h.live.assets.find((item: any) => item.name.endsWith("1.0.15-mac-universal.dmg")).id++;
    await expect(publishMacSupplement(h.client, baseline, payload(), options)).rejects.toThrow(); expect(h.writes).toEqual([]);
  });
  it("fails closed on a same-name different-digest Mac installer rather than overwriting it", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), p = payload();
    h.live.assets.push({ ...p.files[0], id: 987, digest: "sha256:" + "0".repeat(64) });
    await expect(publishMacSupplement(h.client, baseline, p, options)).rejects.toThrow("conflicts"); expect(h.writes.some(item => item.method === "DELETE")).toBe(false);
  });
  it("rejects an obsolete workflow source before any write", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client); h.client.mainSha = "b".repeat(40);
    await expect(publishMacSupplement(h.client, baseline, payload(), options)).rejects.toThrow("current main"); expect(h.writes).toEqual([]);
  });
  it("after main advances following metadata deletion, restores only the original bytes without publishing new metadata or notes", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client); h.hooks.remove = () => { h.client.mainSha = "b".repeat(40); };
    await expect(publishMacSupplement(h.client, baseline, payload(), options)).rejects.toThrow("previous metadata restored");
    const afterDelete = h.writes.slice(h.writes.findIndex(item => item.method === "DELETE") + 1);
    expect(afterDelete).toHaveLength(1); expect(afterDelete[0]).toMatchObject({ method: "POST", name: "latest-mac.yml", digest: baseline.metadata.digest });
  });
  it("restores a failed metadata switch and permits controlled retry with the restored new metadata asset ID", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), p = payload(); let fail = true;
    h.hooks.upload = (file: any) => { if (file.name === "latest-mac.yml" && file.digest === p.metadata.digest && fail) { fail = false; throw Error("synthetic metadata upload failure"); } };
    await expect(publishMacSupplement(h.client, baseline, p, options)).rejects.toThrow("previous metadata restored");
    const restored = h.live.assets.find((asset: any) => asset.name === "latest-mac.yml"); expect(restored.id).not.toBe(baseline.metadata.id); expect(restored.digest).toBe(baseline.metadata.digest);
    h.writes.length = 0; await publishMacSupplement(h.client, baseline, p, options);
    expect(h.writes.find(item => item.method === "DELETE").id).toBe(restored.id);
  });
  it("recovers confirmed absence after a lost DELETE response without replaying the delete", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client); h.hooks.remove = () => { throw Error("lost DELETE response"); };
    await expect(publishMacSupplement(h.client, baseline, payload(), options)).rejects.toThrow("previous metadata restored");
    expect(h.writes.filter(item => item.method === "DELETE")).toHaveLength(1); expect(h.live.assets.find((asset: any) => asset.name === "latest-mac.yml").digest).toBe(baseline.metadata.digest);
  });
  it("does not overwrite unknown concurrent metadata during compensation", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), concurrent = descriptor("latest-mac.yml", "someone else's metadata");
    h.hooks.remove = () => { const asset = { ...concurrent, id: 123456 }; h.live.assets.push(asset); h.contents.set(asset.id, concurrent.bytes); };
    await expect(publishMacSupplement(h.client, baseline, payload(), options)).rejects.toThrow("Unknown or concurrent");
    expect(h.writes.filter(item => item.method === "DELETE")).toHaveLength(1); expect(h.live.assets.find((asset: any) => asset.name === "latest-mac.yml").id).toBe(123456);
  });
  it("never deletes an unreturned metadata ID after a lost POST response even if its content digest matches", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), p = payload();
    h.hooks.afterUpload = (file: any) => { if (file.name === "latest-mac.yml") throw Error("lost POST response"); };
    await expect(publishMacSupplement(h.client, baseline, p, options)).rejects.toThrow("Unknown or concurrent");
    expect(h.writes.filter(item => item.method === "DELETE")).toHaveLength(1);
    expect(h.live.assets.find((asset: any) => asset.name === "latest-mac.yml").digest).toBe(p.metadata.digest);
  });
  it("keeps a fully verified Mac update when the final body step discovers a concurrent edit", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client), p = payload();
    h.hooks.afterUpload = (file: any) => { if (file.name === "latest-mac.yml") { let reads = 0; h.hooks.release = () => { if (++reads === 2) h.live.body += "concurrent edit"; }; } };
    await expect(publishMacSupplement(h.client, baseline, p, options)).rejects.toThrow("changed concurrently");
    expect(h.live.assets.find((asset: any) => asset.name === "latest-mac.yml").digest).toBe(p.metadata.digest);
    expect(h.writes.some(item => item.method === "PATCH")).toBe(false);
  });
  it("does not overwrite a concurrent release-body edit, preserving already published Mac content", async () => {
    const h = fixture(), baseline = await captureExistingRelease(h.client); let reads = 0;
    h.hooks.release = () => { if (++reads === 2) h.live.body += "concurrent edit"; };
    await expect(prependMacNotes(h.client, baseline, notes, async () => {})).rejects.toThrow("changed concurrently"); expect(h.writes).toEqual([]);
  });
  it("has no capability to upload Windows assets, delete installers, or PATCH other release fields", () => {
    const client = githubClient(); expect(() => client.upload(descriptor("latest.yml", "invalid"))).toThrow();
    expect(() => client.removeMetadata(windowsAssetPins[0])).toThrow(); expect(() => client.removeMetadata({ name: "latest-mac.yml", id: windowsAssetPins[0].id })).toThrow();
    expect(() => client.prependBody({ body: notes, name: "new title" })).toThrow();
  });
});

const scratch: string[] = [];
afterEach(() => { for (const directory of scratch.splice(0)) { const real = fs.realpathSync(directory); assert.equal(path.dirname(real), fs.realpathSync(os.tmpdir())); assert(path.basename(real).startsWith("xinying-mac-payload-test-")); fs.rmSync(real, { recursive: true, force: true }); } vi.clearAllMocks(); });
function payloadDirectory() {
  const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-mac-payload-test-")); scratch.push(directory);
  for (const name of macInstallNames) fs.writeFileSync(path.join(directory, name), `synthetic checksum fixture: ${name}`);
  const sha512 = (name: string) => createHash("sha512").update(fs.readFileSync(path.join(directory, name))).digest("base64");
  const files = ["zip", "dmg"].map(suffix => { const name = `Xinying-Pro-1.0.17-mac-universal.${suffix}`; return { url: name, size: fs.statSync(path.join(directory, name)).size, sha512: sha512(name) }; });
  fs.writeFileSync(path.join(directory, "latest-mac.yml"), yaml.dump({ version: "1.0.17", files, path: files[0].url, sha512: files[0].sha512 }));
  const zip = fs.readFileSync(path.join(directory, files[0].url)), common = { ok: true, packagedVersion: "1.0.17", currentSourceFiles: 556, currentSourceInventorySha256: sourceInventorySha256,
    universalZipName: files[0].url, universalZipBytes: zip.length, universalZipSha256: digest(zip).slice(7) };
  const reports = [{ ...common, testedPlatform: "darwin", testedArch: "x64" }, { ...common, testedPlatform: "darwin", testedArch: "arm64" },
    { ...common, kind: "resolution-case-mac-release-same-universal-native-acceptance", sameUniversalPackageBothArchitecturesVerified: true }];
  native.combined = reports[2]; reportNames.forEach((name, index) => fs.writeFileSync(path.join(directory, name), JSON.stringify(reports[index]))); return directory;
}
describe("real Mac-only payload bytes and update-manifest validation", () => {
  it("provides explicit UTF-8 byte Content-Length for metadata and the body-only JSON PATCH", () => {
    for (const method of ["POST", "PATCH"]) {
      const bytes = Buffer.from(JSON.stringify({ body: "已验证的 Mac 补发说明" }));
      const plan = githubRequestPlan(method, "fixed-github-endpoint", { descriptor: { bytes, size: bytes.byteLength, contentType: "application/json" } });
      expect(plan.args).toContain(`Content-Length: ${bytes.byteLength}`); expect(plan.args.slice(-2)).toEqual(["--input", "-"]);
      expect(plan.timeoutMs).toBe(method === "POST" ? 1_200_000 : 120_000);
    }
  });
  it("provides actual ordinary-file length and rejects a size change before upload", () => {
    const directory = payloadDirectory(), file = path.join(directory, macInstallNames[0]), size = fs.statSync(file).size;
    expect(githubRequestPlan("POST", "fixed-github-endpoint", { descriptor: { file, size } }).args).toContain(`Content-Length: ${size}`);
    expect(() => githubRequestPlan("POST", "fixed-github-endpoint", { descriptor: { file, size: size + 1 } })).toThrow("size changed");
    expect(() => githubRequestPlan("POST", "fixed-github-endpoint", { descriptor: { bytes: Buffer.from("原字节"), size: 3 } })).toThrow("size changed");
  });
  it("bounds GET and metadata DELETE to two minutes without any implicit retry option", () => {
    for (const method of ["GET", "DELETE"]) { const plan = githubRequestPlan(method, "fixed-github-endpoint"); expect(plan.timeoutMs).toBe(120_000); expect(plan.args).not.toContain("--retry"); }
  });
  it("checks actual ZIP/DMG sha512, all blockmaps and all three same-ZIP reports without inventing a Windows file", async () => {
    const directory = payloadDirectory(); expect((await readMacPayload(directory)).files).toHaveLength(7); expect(fs.existsSync(path.join(directory, "latest.yml"))).toBe(false);
  });
  it.each(["size", "sha512", "path", "version", "extra", "missing-blockmap", "wrong-zip-report", "different-combined"])("rejects %s drift before any GitHub write", async issue => {
    const directory = payloadDirectory(), file = path.join(directory, "latest-mac.yml"), metadata: any = yaml.load(fs.readFileSync(file, "utf8"));
    if (issue === "size") metadata.files[0].size++;
    if (issue === "sha512") metadata.files[0].sha512 = "invalid";
    if (issue === "path") metadata.path = "../unsafe.zip";
    if (issue === "version") metadata.version = "1.0.18";
    if (issue === "extra") metadata.files.push({ url: "unexpected" });
    if (issue === "missing-blockmap") fs.unlinkSync(path.join(directory, macInstallNames[1]));
    if (issue === "wrong-zip-report") { const report = JSON.parse(fs.readFileSync(path.join(directory, reportNames[0]), "utf8")); report.universalZipSha256 = "0".repeat(64); fs.writeFileSync(path.join(directory, reportNames[0]), JSON.stringify(report)); }
    if (issue === "different-combined") fs.writeFileSync(path.join(directory, reportNames[2]), JSON.stringify({ ...native.combined, altered: true }));
    fs.writeFileSync(file, yaml.dump(metadata)); await expect(readMacPayload(directory)).rejects.toThrow();
  });
});

describe("manual-only Mac supplement workflow", () => {
  const workflow: any = yaml.load(fs.readFileSync(".github/workflows/release-macos.yml", "utf8"));
  const commands = (name: string) => workflow.jobs[name].steps.map((step: any) => step.run ?? "").join("\n");
  it("requires explicit dispatch and all verification jobs before a narrowly privileged publication", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]); expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.publish.permissions).toEqual({ contents: "write" }); expect(workflow.jobs.publish.needs).toEqual(["prepare", "verify", "macos-intel", "macos-arm64"]);
    expect(commands("prepare")).toContain('test "$CURRENT_MAIN" = "$GITHUB_SHA"'); expect(commands("publish")).toContain('"$GITHUB_SHA"');
  });
  it("executes each real native architecture from a fresh extraction of the same original universal ZIP", () => {
    expect(workflow.jobs["macos-intel"]["runs-on"]).toBe("macos-15-intel"); expect(workflow.jobs["macos-arm64"]["runs-on"]).toBe("macos-15");
    for (const [job, arch] of [["macos-intel", "x64"], ["macos-arm64", "arm64"]]) {
      const text = commands(job); expect(text).toContain(`equal(process.arch, '${arch}')`); expect(text).toContain('APP="$VERIFY_ROOT/心影Pro.app"');
      expect(text.indexOf("mktemp -d")).toBeLessThan(text.indexOf("ditto -x -k")); expect(text.indexOf("ditto -x -k")).toBeLessThan(text.indexOf("codesign --verify"));
      expect(text).toContain("--universal-zip"); expect(text).toContain("Xinying-Pro-1.0.17-mac-universal.zip");
      expect(text).not.toContain('APP="release/mac-universal');
    }
    expect(commands("macos-arm64")).not.toContain("electron-builder"); expect(commands("publish")).toContain("--combine-mac");
  });
});
