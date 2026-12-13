import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/packaging/replace-local-models-covers.ps1"), "utf8");
describe("user-authorized local models/cover replacement boundary", () => {
  it("pins the original install and a normal, reviewed, two-program-file candidate only", () => {
    expect(source).toContain("C:\\Users\\liam\\AppData\\Local\\Programs\\xinying-director");
    expect(source).toContain("test-results\\local-models-covers-replacement-20261214\\win-unpacked");
    expect(source).toContain("$targets = @('心影Pro.exe', 'resources\\app.asar')");
    expect(source).toContain("-not $manifest.normalUserDataProfile -or $manifest.previewBootstrap");
    expect(source).toContain("$manifest.main -ne 'dist-electron/main/main.js'");
    expect(source).not.toMatch(/Stop-Process|taskkill|Remove-Item|rmSync|git push|Start-Process/i);
  });
  it("adds only the fixed explicit model-adaptation candidate, never an isolated acceptance profile or caller-supplied path", () => {
    expect(source).toContain("param([switch]$Execute, [switch]$ModelsAdaptation)");
    expect(source).toContain("if ($ModelsAdaptation) {");
    expect(source).toContain("test-results\\local-models-adaptation-replacement-20261214\\win-unpacked");
    expect(source).toContain("$raw = & node $auditScript --verify --models-adaptation");
    expect(source).toContain("Assert-Child $artifactParent $evidenceRoot");
    expect(source).not.toContain("models-adaptation-20261214\\win-unpacked");
  });
  it("binds fresh audits to the exact manifest, retains a dry-run, and makes verified backup before writes", () => {
    expect(source).toContain("$raw = & node $auditScript --verify");
    expect(source).toContain("$report.manifestSha256 -ne $manifestHash");
    expect(source).toContain("$report.sourceRoot -ne $sourceRoot -or $report.installRoot -ne $installRoot");
    expect(source).toContain("if (-not $Execute)");
    expect(source.indexOf("if (-not $Execute)")).toBeLessThan(source.indexOf("$backupRoot = Join-Path"));
    expect(source.indexOf("$deployment.state = 'backup-verified'")).toBeLessThan(source.indexOf("$finalAudit = Fresh-Audit"));
    expect(source.indexOf("$finalAudit = Fresh-Audit")).toBeLessThan(source.indexOf("$deployment.state = 'copying'"));
    expect(source).toContain("$postAudit = Fresh-Audit");
  });
  it("restores even an in-progress target only while closed, checking regular files and old hashes", () => {
    expect(source.indexOf("$copied += $change")).toBeLessThan(source.indexOf("Copy-Item -LiteralPath $source -Destination $destination -Force"));
    expect(source).toContain("Assert-Ordinary $destination $false");
    expect(source).toContain("foreach ($change in $copied) {\n      Assert-Closed");
    expect(source).toContain("if ((Hash $backup) -ne $change.previousSha256)");
    expect(source).toContain("if ((Hash $destination) -ne $change.previousSha256)");
    expect(source).toContain("rolled-back-and-hash-verified");
    expect(source).toContain("rollback-needs-review");
    expect(source).toContain("profileReadOrCopied = $false");
  });
});
