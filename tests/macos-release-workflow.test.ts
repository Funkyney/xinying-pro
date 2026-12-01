import fs from "node:fs";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { createRequire } from "node:module";

const workflow = yaml.load(fs.readFileSync(".github/workflows/build-macos.yml", "utf8")) as any;
describe("isolated macOS candidate build", () => {
  it("is manual, read-only and never rebuilds or overwrites the Windows release", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
    expect(workflow.permissions.contents).toBe("read");
    expect(Object.keys(workflow.jobs)).toEqual(["build", "apple-silicon"]);
    const source = fs.readFileSync(".github/workflows/build-macos.yml", "utf8");
    expect(source).not.toMatch(/gh release (?:create|upload|edit)|--publish always|--win/);
    expect(source).toContain("--publish never");
    expect(source).toContain("ref: ${{ inputs.release_tag }}");
  });
  it("executes the same universal package on both native CPU architectures", () => {
    expect(workflow.jobs.build["runs-on"]).toBe("macos-15-intel");
    expect(workflow.jobs["apple-silicon"]["runs-on"]).toBe("macos-15");
    expect(workflow.jobs["apple-silicon"].needs).toBe("build");
    for (const job of Object.values(workflow.jobs) as any[]) {
      expect(job.steps.some((step: any) => step.run?.includes("scripts/macos/verify-packaged.mjs"))).toBe(true);
    }
  });
  it("validates the actual packaged engine and Python without live credentials or paid generation", () => {
    const probe = fs.readFileSync("scripts/macos/probe-packaged.cjs", "utf8");
    expect(probe).toContain('process.platform, "darwin"');
    expect(probe).toContain("await service.send("); expect(probe).toContain("await python.prepare(");
    expect(probe).toContain("providerCalls, 1"); expect(probe).toContain("https://fixture.invalid/v1");
    expect(probe).toContain("total_tokens: 2");
    expect(probe).toContain("fixtureFailure: finalMessage?.text");
    expect(probe).toContain("service.conversation(id).activity");
    expect(probe).not.toMatch(/process\.env\.(?:OPENAI_API_KEY|GH_TOKEN)|xattr|spctl|disable.*gatekeeper/i);
  });
  it("reuses only version-keyed media resources and always verifies them before saving", () => {
    const steps = workflow.jobs.build.steps;
    const restore = steps.findIndex((step: any) => step.uses === "actions/cache/restore@v4");
    const build = steps.findIndex((step: any) => step.run?.includes("if ! npm run build:media; then"));
    const verify = steps.findIndex((step: any) => step.run === "npm run verify:media-bundle");
    const save = steps.findIndex((step: any) => step.uses === "actions/cache/save@v4");
    expect(restore).toBeGreaterThan(-1); expect(build).toBeGreaterThan(restore);
    expect(verify).toBeGreaterThan(build); expect(save).toBeGreaterThan(verify);
    expect(steps[restore].with.key).toContain("hashFiles(");
    expect(steps[restore].with).not.toHaveProperty("restore-keys");
    expect(steps[build]).not.toHaveProperty("if"); expect(steps[verify]).not.toHaveProperty("if");
    const diagnostics = steps.find((step: any) => step.name === "Preserve isolated build failure diagnostics");
    expect(diagnostics.if).toBe("failure()");
    expect(diagnostics.with.path).not.toMatch(/userData|key|profile|\.env|\.codex/);
  });
  it("isolates source-download transport without changing release bytes or skipping provenance checks", () => {
    const transport = fs.readFileSync("scripts/macos/prepare-python-downloads.mjs", "utf8");
    expect(transport).toContain('"/usr/bin/curl", ["--disable"');
    expect(transport).toContain('"--proto-redir", "=https"');
    expect(transport).toContain("source.archiveBytes"); expect(transport).toContain("source.archiveSha256");
    expect(transport).toContain("await verify(partial, source)");
    expect(transport).not.toContain("process.env");
    const steps = workflow.jobs.build.steps;
    const transportStep = steps.findIndex((step: any) => step.run?.includes("prepare-python-downloads.mjs"));
    const provenance = steps.findIndex((step: any) => step.run === "npm run build:python-darwin-sources");
    const media = steps.findIndex((step: any) => step.name === "Build or verify pinned universal media tools");
    expect(transportStep).toBeGreaterThan(-1); expect(provenance).toBeGreaterThan(transportStep);
    expect(media).toBeGreaterThan(provenance);
  });
  it("ships locked image libraries for both architectures without broad universal-merge exclusions", () => {
    const rule = workflow.jobs.build.env.MAC_NATIVE_ARCH_FILES;
    expect(rule).toContain("@img/sharp-darwin-{x64,arm64}/lib/*.node");
    expect(rule).toContain("@img/sharp-libvips-darwin-{x64,arm64}/lib/*.dylib");
    expect(rule).toContain("@napi-rs/canvas-darwin-{x64,arm64}/*.node");
    expect(rule).not.toContain("node_modules/**/*");
    const prepare = fs.readFileSync("scripts/macos/prepare-native-images.mjs", "utf8");
    expect(prepare).toContain("source.integrity"); expect(prepare).toContain("nativeArchitectureVerified: true");
    expect(prepare).toContain("assert.deepEqual(inventory(target), expected");
    expect(prepare).toContain("Declared native Mac package set changed");
    const probe = fs.readFileSync("scripts/macos/probe-packaged.cjs", "utf8");
    expect(probe).toContain("app.asar/node_modules/@napi-rs/canvas");
    expect(probe).toContain('documentSurface.toBuffer("image/png")');
    expect(prepare).not.toMatch(/npm install|process\.env|--force/);
    for (const step of workflow.jobs.build.steps.filter((step: any) => step.name?.match(/^Build (?:un)?signed/))) {
      expect(step.run).toContain('--config.mac.x64ArchFiles="$MAC_NATIVE_ARCH_FILES"');
    }
  });
  it("gives unsigned distributions valid ad-hoc bundle integrity, not a claimed Apple identity", () => {
    const unsigned = workflow.jobs.build.steps.find((step: any) => step.name === "Build unsigned macOS candidate");
    expect(unsigned.run).toContain("--config.mac.identity=-");
    expect(unsigned.run).toContain("--config.mac.entitlements=.mac-release-tools/scripts/macos/entitlements-adhoc.plist");
    const entitlement = fs.readFileSync("scripts/macos/entitlements-adhoc.plist", "utf8");
    expect(entitlement).toContain("com.apple.security.cs.disable-library-validation");
    expect(entitlement).not.toMatch(/get-task-allow|application-groups|personal-information|files\./);
    for (const job of Object.values(workflow.jobs) as any[]) {
      expect(job.steps.some((step: any) => step.run?.includes("codesign --verify --deep --strict"))).toBe(true);
    }
  });
  it("signs native code, seals rather than mutates opaque resources, and verifies original bytes afterwards", () => {
    const require = createRequire(import.meta.url);
    const { isMachOHeader } = require("../scripts/macos/sign-native-only.cjs");
    for (const header of ["cffaedfe", "feedfacf", "cafebabe", "cafebabf"]) expect(isMachOHeader(Buffer.from(header, "hex"))).toBe(true);
    for (const header of ["1f8b0800", "fd377a58", "89504e47", "00000000", "", "cf"]) expect(isMachOHeader(Buffer.from(header, "hex"))).toBe(false);
    const source = fs.readFileSync("scripts/macos/sign-native-only.cjs", "utf8");
    expect(source).toContain("await signAsync({ ...options, ignore })");
    expect(source).not.toContain("ignore: [ignore]");
    expect(source).toContain("assert.deepEqual(opaqueResources(resources), before");
    expect(source).not.toMatch(/chmod|xattr|spctl|--deep.*--sign/);
    for (const step of workflow.jobs.build.steps.filter((step: any) => step.name?.match(/^Build (?:un)?signed/))) {
      expect(step.run).toContain("--config.mac.sign=.mac-release-tools/scripts/macos/sign-native-only.cjs");
    }
  });
  it("retains candidates before runtime probes, without treating artifact upload as release approval", () => {
    const steps = workflow.jobs.build.steps;
    expect(steps.findIndex((step: any) => step.uses === "actions/upload-artifact@v4"))
      .toBeLessThan(steps.findIndex((step: any) => step.name === "Execute actual packaged Intel components"));
    const source = fs.readFileSync(".github/workflows/verify-macos-candidate.yml", "utf8");
    const reusable = yaml.load(source) as any;
    expect(reusable.permissions.actions).toBe("read");
    expect(reusable.jobs.native.strategy.matrix.include.map((host: any) => host.arch)).toEqual(["x86_64", "arm64"]);
    expect(reusable.on.workflow_dispatch.inputs.apple_runner.options).toEqual(["macos-15", "macos-26"]);
    expect(source).toContain('test "$(uname -m)" = "$EXPECTED_ARCH"');
    expect(source).toContain("codesign --verify --deep --strict");
    expect(source).toContain("scripts/macos/verify-packaged.mjs");
    expect(source).toContain(".head_branch == \"main\"");
    expect(source).not.toMatch(/gh release|electron-builder|npm ci|--publish/);
  });
});
