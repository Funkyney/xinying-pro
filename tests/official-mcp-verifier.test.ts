import fs from "node:fs";
import { describe, expect, it } from "vitest";

describe("official MCP native verifier evidence", () => {
  const source = fs.readFileSync("scripts/verify-official-mcp.mjs", "utf8");

  it("binds inputs before launching and checks them after actual host close", () => {
    const before = source.indexOf("const before = fileHashes(root, files)");
    const launch = source.indexOf("await electron.launch(");
    const closed = source.indexOf("nativeExit = await exited");
    const checked = source.indexOf("assertFileHashes(root, before)");
    const report = source.indexOf("archive.report(report)");
    expect(before).toBeGreaterThan(0);
    expect(launch).toBeGreaterThan(before);
    expect(closed).toBeGreaterThan(launch);
    expect(checked).toBeGreaterThan(closed);
    expect(report).toBeGreaterThan(checked);
    expect(source).toContain('once("close"');
    expect(source).toContain("hashes: before");
  });

  it("retains attempts, host output and all three uniquely named screenshot hashes", () => {
    expect(source).toContain('createAttemptArchive(root, "official-mcp-ui"');
    expect(source).toContain("host-stdout.log");
    expect(source).toContain("host-stderr.log");
    expect(source).toContain("screenshots.push(screenshot)");
    expect(source).toContain("screenshots.push(sidebarScreenshot)");
    expect(source).toContain("screenshots.push(pickerScreenshot)");
    expect(source).toContain("screenshotHashes: Object.fromEntries(screenshots.map(");
    expect(source).not.toMatch(/fs(?:\.promises)?\.(?:rm|rmdir)/);
    expect(source).not.toContain("...process.env");
    expect(source).toContain("Unknown receipt must not be replayed");
    expect(source).toContain("Not actual account, platform, upload or paid-generation acceptance.");
  });

  it("scopes submission runtime checks without suppressing legitimate settings reads", () => {
    expect(source).toContain('process.getBuiltinModule("node:async_hooks")');
    expect(source).toContain("submissionScope.run(true, () => actualSubmit.apply(this, args))");
    expect(source).toContain("submissionScope.getStore() === true ? state.runtimeChecks : state.statusRuntimeChecks");
    expect(source).toContain('assert.deepEqual(fixture.runtimeChecks, [0]');
    expect(source).toContain("fixture.statusRuntimeChecks.length > 0");
    expect(source).toContain("corruptCacheStopsBeforeUploadFallbackOrPaidReplay: true");
  });
});
