import fs from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { load } = require("js-yaml") as { load(source: string): any };
const workflow = load(fs.readFileSync(".github/workflows/release.yml", "utf8"));

describe("Verified dual-platform release", () => {
  it("checks the current 1.0.17 Windows source and release stages before publishing, preserving historical checks through their verified chain", () => {
    const commands = workflow.jobs.verify.steps.map((step: any) => step.run).filter(Boolean);
    expect(commands).toContain("node scripts/qa/release-resolution-case-version-transition-20261226.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/release-model-switch-version-transition-20261225.mjs --verify");
    expect(fs.existsSync("scripts/qa/release-model-switch-version-transition-20261225.mjs")).toBe(true);
    expect(commands).not.toContain("node scripts/qa/release-official-model-update-version-transition-20261224.mjs --verify");
    expect(fs.existsSync("scripts/qa/release-official-model-update-version-transition-20261224.mjs")).toBe(true);
    expect(commands).not.toContain("node scripts/qa/release-video-authorization-legacy-version-transition-20261220.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/release-model-display-name-version-transition-20261220.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/material-detail-transition-20261217.mjs --verify");
    expect(commands.some((command: string) => command.includes("node scripts/qa/release-resolution-case-security-guard-20261226.mjs --audit-file"))).toBe(true);
    expect(commands.some((command: string) => command.includes("node scripts/qa/release-model-switch-security-guard-20261225.mjs --audit-file"))).toBe(false);
    expect(commands.some((command: string) => command.includes("node scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs --audit-file"))).toBe(false);
    expect(commands).toContain("npm test");
    expect(commands).toContain("node scripts/media/prepare-downloads.mjs");
    expect(workflow.jobs.release.needs).toContain("verify");
    expect(fs.readFileSync(".gitattributes", "utf8")).toContain("/tests/fixtures/project-entry-workspace-before-20261216.json -text");
    expect(workflow.jobs.windows.steps.some((step: any) => step.run === "node scripts/verify-resolution-case-release-20261226.mjs release/win-unpacked")).toBe(true);
    expect(workflow.jobs.windows.steps.some((step: any) => step.run === "node scripts/verify-model-switch-release-20261225.mjs release/win-unpacked")).toBe(false);
    expect(workflow.jobs.windows.steps.some((step: any) => step.run?.includes("node scripts/verify-video-authorization-legacy-release-20261220.mjs"))).toBe(false);
    for (const name of ["macos", "macos-apple-silicon"]) {
      expect(workflow.jobs[name].steps.some((step: any) => step.run?.includes("node scripts/verify-model-switch-release-20261225.mjs"))).toBe(true);
      expect(workflow.jobs[name].steps.some((step: any) => step.run?.includes("node scripts/verify-video-authorization-legacy-release-20261220.mjs"))).toBe(false);
      expect(workflow.jobs[name].steps.some((step: any) => step.run?.includes("node scripts/verify-current-packaged-material-library.mjs"))).toBe(false);
      expect(workflow.jobs[name].steps.some((step: any) => step.run?.includes("node scripts/verify-packaged-material-library.mjs"))).toBe(false);
    }
    expect(workflow.jobs.verify.steps.findIndex((step: any) => step.run === "node scripts/media/prepare-downloads.mjs"))
      .toBeLessThan(workflow.jobs.verify.steps.findIndex((step: any) => step.name === "Build media runtime with public failure diagnostics"));
  });

  it("uses the same exact source, version and risk policy on branch CI before a main release", () => {
    const ci = load(fs.readFileSync(".github/workflows/ci.yml", "utf8"));
    const commands = ci.jobs.verify.steps.map((step: any) => step.run).filter(Boolean);
    expect(commands).toContain("node scripts/qa/release-resolution-case-version-transition-20261226.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/release-model-switch-version-transition-20261225.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/release-official-model-update-version-transition-20261224.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/release-video-authorization-legacy-version-transition-20261220.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/release-model-display-name-version-transition-20261220.mjs --verify");
    expect(commands).not.toContain("node scripts/qa/material-detail-transition-20261217.mjs --verify");
    expect(commands.some((command: string) => command.includes("node scripts/qa/release-resolution-case-security-guard-20261226.mjs --audit-file"))).toBe(true);
    expect(commands.some((command: string) => command.includes("node scripts/qa/release-model-switch-security-guard-20261225.mjs --audit-file"))).toBe(false);
    expect(commands.some((command: string) => command.includes("node scripts/qa/release-video-authorization-legacy-security-guard-20261220.mjs --audit-file"))).toBe(false);
  });

  it("fetches fixed Git-before test history only for verify jobs, without changing any packaging checkout", () => {
    const ci = load(fs.readFileSync(".github/workflows/ci.yml", "utf8"));
    for (const document of [ci, workflow]) {
      for (const [name, job] of Object.entries(document.jobs) as Array<[string, any]>) {
        const checkouts = job.steps.filter((step: any) => step.uses === "actions/checkout@v6");
        expect(checkouts).toHaveLength(1);
        expect(checkouts[0]).toEqual(name === "verify"
          ? { uses: "actions/checkout@v6", with: { "fetch-depth": 0 } }
          : { uses: "actions/checkout@v6" });
      }
    }
  });

  it("executes clean-profile bundled skills and actual official Runtime setup on all released architectures", () => {
    expect(workflow.jobs.windows.steps.some((step: any) => step.run === "node scripts/verify-first-run.mjs release/win-unpacked")).toBe(true);
    expect(workflow.jobs.macos.steps.find((step: any) => step.name === "Execute actual packaged Intel components").run).toContain("node scripts/verify-first-run.mjs");
    expect(workflow.jobs["macos-apple-silicon"].steps.find((step: any) => step.name === "Execute the same release artifact on native Apple Silicon").run).toContain("node scripts/verify-first-run.mjs");
  });
  it("prevents delayed older pushes from cancelling or publishing over current main", () => {
    expect(workflow.concurrency.group).toBe("xinying-pro-release-${{ github.sha }}");
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
    const guard = workflow.jobs.prepare.steps.find((step: any) => step.name === "Reject delayed or obsolete source events");
    expect(guard.run).toContain("git ls-remote origin refs/heads/main");
    expect(guard.run).toContain('test "$CURRENT_MAIN" = "$GITHUB_SHA"');
    const publish = workflow.jobs.release.steps.at(-1).run;
    expect(publish.indexOf('test "$CURRENT_MAIN" = "$GITHUB_SHA"')).toBeLessThan(publish.indexOf("gh release create"));
  });
  it("uses the exact committed semantic version instead of turning 1.0.0 into a workflow-run-number version", () => {
    const prepare = workflow.jobs.prepare.steps.find((step: any) => step.id === "version").run;
    expect(prepare).toContain("require('./package.json').version");
    expect(prepare).not.toContain("GITHUB_RUN_NUMBER");
    expect(prepare).not.toContain("split('.').slice");
    for (const platform of ["windows", "macos"]) expect(workflow.jobs[platform].steps.find((step: any) => step.run?.startsWith("npm version")).run).toContain("--allow-same-version");
  });
  it("defaults push and manual releases to both platforms, with an explicit Windows-only option", () => {
    expect(workflow.on.push.branches).toEqual(["main"]);
    expect(workflow.on.workflow_dispatch.inputs.platforms.default).toBe("all");
    expect(workflow.on.workflow_dispatch.inputs.platforms.options).toEqual(["windows", "all"]);
    expect(workflow.jobs.macos.if).toBe("github.event_name == 'push' || inputs.platforms == 'all'");
  });

  it("never publishes after a failed/cancelled build, but allows an intentionally skipped Mac build", () => {
    const gate = workflow.jobs.release.if;
    expect(gate).toContain("!cancelled()");
    expect(gate).toContain("needs.prepare.result == 'success'");
    expect(gate).toContain("needs.verify.result == 'success'");
    expect(gate).toContain("needs.windows.result == 'success'");
    expect(gate).toContain("needs.macos.result == 'success' && needs.macos-apple-silicon.result == 'success'");
    expect(gate).toContain("needs.macos.result == 'skipped' && needs.macos-apple-silicon.result == 'skipped'");
    expect(workflow.jobs.windows.needs).toBe("prepare");
    expect(workflow.jobs.release.needs).toEqual(["prepare", "verify", "windows", "macos", "macos-apple-silicon"]);
  });

  it("requires the real Chromium out-of-order upload fixture before publishing", () => {
    expect(workflow.jobs.verify.steps.some((step: any) => step.run === "npx playwright-core install --with-deps chromium")).toBe(true);
    expect(workflow.jobs.verify.steps.some((step: any) => step.run === "node scripts/verify-web-material-order.mjs")).toBe(true);
  });

  it("compiles only a byte-comparison reference on Apple Silicon without rebuilding the downloaded app", () => {
    const steps = workflow.jobs["macos-apple-silicon"].steps;
    const install = steps.findIndex((step: any) => step.run === "npm ci --ignore-scripts");
    const compile = steps.findIndex((step: any) => step.name === "Compile the same source only for package byte comparison");
    const download = steps.findIndex((step: any) => step.uses === "actions/download-artifact@v4");
    const verify = steps.findIndex((step: any) => step.name === "Execute the same release artifact on native Apple Silicon");
    expect(install).toBeGreaterThan(-1); expect(compile).toBeGreaterThan(install); expect(download).toBeGreaterThan(compile); expect(verify).toBeGreaterThan(download);
    expect(steps[compile].run).toBe("npm run build");
    expect(steps[verify].run).toContain("codesign --verify --deep --strict");
    expect(steps[verify].run).toContain("scripts/macos/verify-packaged.mjs");
    expect(steps.filter((step: any) => step.run === "npm run build")).toHaveLength(1);
    expect(steps.some((step: any) => /electron-builder|npm (?:run )?rebuild|build:media|build:python|install-app-deps/.test(step.run ?? ""))).toBe(false);
  });

  it("preserves old Mac binaries and their metadata together, not a dangling latest-mac.yml", () => {
    const carry = workflow.jobs.release.steps.find((step: any) => step.name === "Preserve the existing Mac update channel unchanged");
    expect(carry.if).toBe("needs.macos.result == 'skipped'");
    for (const pattern of ["latest-mac.yml", "*-mac-*.dmg", "*-mac-*.dmg.blockmap", "*-mac-*.zip", "*-mac-*.zip.blockmap"]) {
      expect(carry.run).toContain(`--pattern '${pattern}'`);
    }
    expect(carry.run).toContain("set -euo pipefail");
    expect(carry.run).not.toMatch(/sed |npm version|--clobber/);
    expect(carry.run).toContain("test -s artifacts/latest-mac.yml");
  });

  it("uploads the complete draft before making the stable update visible", () => {
    const publish = workflow.jobs.release.steps.at(-1).run as string;
    expect(publish).toContain("--draft");
    expect(publish).toContain('--notes-file "docs/releases/v${RELEASE_VERSION}.md"');
    expect(publish).toContain("--draft=false --latest");
    expect(publish.indexOf("gh release edit")).toBeGreaterThan(publish.indexOf("gh release create"));
    expect(fs.existsSync("docs/releases/v1.0.1.md")).toBe(true);
    const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
    expect(fs.existsSync(`docs/releases/v${version}.md`)).toBe(true);
  });
});
