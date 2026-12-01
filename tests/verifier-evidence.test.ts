import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertFileHashes, createAttemptArchive, fileHashes, sha256 } from "../scripts/lib/verifier-evidence.mjs";

describe("native verifier evidence", () => {
  it("archives previous pass and failure without deleting or modifying either", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-verifier-evidence-test-"));
    const evidence = path.join(root, "test-results"); fs.mkdirSync(evidence);
    const reportFile = path.join(evidence, "fixture.json"), attemptFile = path.join(evidence, "fixture-attempt.json");
    fs.writeFileSync(reportFile, "previous pass\r\n"); fs.writeFileSync(attemptFile, "previous failed attempt\n");
    const archive = createAttemptArchive(root, "fixture", { attemptId: "attempt-one", startedAt: "synthetic", temporary: root });
    expect(fs.readFileSync(reportFile, "utf8")).toBe("previous pass\r\n");
    expect(fs.readFileSync(path.join(archive.directory, "previous-report.json"), "utf8")).toBe("previous pass\r\n");
    expect(fs.readFileSync(path.join(archive.directory, "previous-attempt.json"), "utf8")).toBe("previous failed attempt\n");
    archive.attempt({ status: "failed" });
    expect(fs.readFileSync(reportFile, "utf8")).toBe("previous pass\r\n");
    expect(fs.readFileSync(attemptFile)).toEqual(fs.readFileSync(path.join(archive.directory, "attempt.json")));
    const digest = archive.report({ passed: true });
    expect(digest).toBe(sha256(fs.readFileSync(reportFile)));
    expect(fs.readFileSync(reportFile)).toEqual(fs.readFileSync(path.join(archive.directory, "report.json")));
    expect(() => createAttemptArchive(root, "fixture", { attemptId: "attempt-one" })).toThrow();
  });

  it("rejects changed, removed or newly missing bound files", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-verifier-binding-test-"));
    const file = path.join(root, "source.txt"); fs.writeFileSync(file, "before");
    const before = fileHashes(root, ["source.txt"]); expect(() => assertFileHashes(root, before)).not.toThrow();
    fs.writeFileSync(file, "after!"); expect(() => assertFileHashes(root, before)).toThrow("Verifier inputs changed");
    expect(() => fileHashes(root, ["missing.txt"])).toThrow();
  });

  it.each([["../outside", "attempt"], ["fixture", "../outside"], ["fixture", ""]])("rejects unsafe archive names", (name, attemptId) => {
    expect(() => createAttemptArchive("not-created", name, { attemptId })).toThrow(TypeError);
  });

  it("requires isolated hosts, a minimal environment and tracked close in the repaired verifiers", () => {
    for (const name of ["ai-api-diagnostics-ui", "ai-project-media", "ai-plan-concurrency"]) {
      const source = fs.readFileSync(`scripts/verify-${name}.mjs`, "utf8");
      expect(source).not.toContain("...process.env"); expect(source).not.toMatch(/fs(?:\.promises)?\.(?:rm|rmdir)/);
      expect(source).toContain('once("close"'); expect(source).toContain("createAttemptArchive");
      expect(source).toContain("assertFileHashes"); expect(source).not.toContain('electron.launch({ args: [root]');
    }
    const official = fs.readFileSync("scripts/verify-official-mcp.mjs", "utf8");
    expect(official).toContain("scripts/fixtures/official-mcp-ui.cjs"); expect(official).not.toContain("...process.env");
    expect(fs.readFileSync("scripts/fixtures/official-mcp-ui.cjs", "utf8")).toContain("Production main");
  });
});
