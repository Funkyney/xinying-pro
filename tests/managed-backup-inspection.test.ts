import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createManagedDataBackup, inspectManagedDataBackupForReview } from "../src/main/managed-data-backup";
import { parseManagedInspectionReport } from "../src/main/managed-inspection-runner";
import { captureRendererRecovery } from "../src/shared/renderer-recovery";
import { MANAGED_RECOVERY_HOLD } from "../src/core/recovery-hold";

// All fixtures deliberately retained, including failed/mutated candidates.
async function fixture(drafts = true) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-inspection-unit-")), source = path.join(root, "source"), directory = path.join(root, "backup"); fs.mkdirSync(source);
  const db = new Sqlite(path.join(source, "xinying.sqlite3")); db.exec("CREATE TABLE private_fixture(value TEXT); INSERT INTO private_fixture VALUES ('SYNTHETIC_PRIVATE_PROMPT_NOT_FOR_REPORT')"); db.close();
  const files = ["assets/reference.txt", "ai-chat-attachments/one/image.txt", "ai-director/engine/skills/test/SKILL.md", "ai-director/skill-versions/test/one/SKILL.md",
    "ai-director/engine/sessions/year/thread.jsonl", "ai-director/engine/thread_history_1.sqlite", "ai-director/engine/state_5.sqlite", "ai-director/workspace/prompt.txt", "ai-file-history/one.txt"];
  for (const file of files) { const target = path.join(source, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, "SYNTHETIC_PRIVATE_PROMPT_NOT_FOR_REPORT"); }
  fs.mkdirSync(path.join(source, "outputs")); fs.writeFileSync(path.join(source, "unknown-private-name.txt"), "not included");
  const control = { assertIdle() {}, signal: new AbortController().signal, rendererRecovery: drafts ? captureRendererRecovery({ length: 0, key: () => null, getItem: () => null }) : undefined };
  await createManagedDataBackup(source, directory, control); return { root, source, directory, control };
}
function hashes(root: string): Record<string, string> {
  return Object.fromEntries(fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(root, entry.name); return entry.isDirectory() ? Object.entries(hashes(file)).map(([key, value]) => [`${entry.name}/${key}`, value])
      : [[entry.name, createHash("sha256").update(fs.readFileSync(file)).digest("hex")]];
  }));
}
describe("human-safe backup review projection", () => {
  it.each([true, false])("verifies the entire archive with drafts=%s, without reading its unavailable source or returning private contents", async drafts => {
    const { source, directory, control } = await fixture(drafts); fs.renameSync(source, `${source}-retained-offline`); const before = hashes(directory);
    const report = await inspectManagedDataBackupForReview(directory, control); expect(parseManagedInspectionReport(report, directory)).toEqual(report);
    expect(report.formatVersion).toBe(drafts ? 2 : 1); expect(report.unrecognizedCount).toBe(1); expect(report.permitsActivation).toBe(false);
    expect(report.coverage.find(item => item.kind === "history")).toMatchObject({ files: 3 }); expect(report.coverage.find(item => item.kind === "media")).toMatchObject({ present: true, files: 1, directories: 2 });
    const raw = JSON.stringify(report); for (const hidden of [source, "private_fixture", "SYNTHETIC_PRIVATE", "unknown-private-name"]) expect(raw).not.toContain(hidden);
    expect(hashes(directory)).toEqual(before); expect(fs.existsSync(path.join(directory, "payload", MANAGED_RECOVERY_HOLD))).toBe(true);
  });
  it.each(["changed", "missing", "extra", "wal-header"])("refuses %s contents even if a manifest exists", async mode => {
    const { directory, control } = await fixture(), file = path.join(directory, "payload/assets/reference.txt");
    if (mode === "changed") fs.writeFileSync(file, "changed");
    if (mode === "missing") fs.renameSync(file, path.join(path.dirname(directory), "retained-missing-reference.txt"));
    if (mode === "extra") fs.writeFileSync(path.join(directory, "payload/extra.txt"), "undeclared");
    if (mode === "wal-header") {
      const target = path.join(directory, "payload/xinying.sqlite3"), bytes = fs.readFileSync(target); bytes[18] = 2; bytes[19] = 2; fs.writeFileSync(target, bytes);
      const manifestFile = path.join(directory, "manifest.json"), manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
      manifest.entries.find((entry: any) => entry.path === "xinying.sqlite3").sha256 = createHash("sha256").update(bytes).digest("hex"); fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    }
    const before = hashes(directory); await expect(inspectManagedDataBackupForReview(directory, control)).rejects.toThrow(); expect(hashes(directory)).toEqual(before);
    expect(fs.existsSync(path.join(directory, "payload/xinying.sqlite3-wal"))).toBe(false); expect(fs.existsSync(path.join(directory, "payload/xinying.sqlite3-shm"))).toBe(false);
  });
  it("cancels between verification steps without modifying the archive", async () => {
    const { directory, control } = await fixture(), before = hashes(directory), controller = new AbortController(); let checks = 0;
    await expect(inspectManagedDataBackupForReview(directory, { ...control, signal: controller.signal, progress: () => { checks++; controller.abort(); } })).rejects.toThrow();
    expect(checks).toBe(1); expect(hashes(directory)).toEqual(before);
  });
});
