import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { GenerationBatchRequests } from "../src/core/generation-batch-requests";

describe("durable keyed generation batch receipts", () => {
  let directory: string, database: XinyingDatabase, service: XinyingService, paths: ReturnType<typeof createAppPaths>, projectId: string;
  const key = "one-explicit-user-intent", ledgerKey = "generation_batch_request_v1:" + crypto.createHash("sha256").update(key).digest("hex");
  const reopen = () => { database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths); };
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-batch-requests-")); paths = createAppPaths(path.join(directory, "data"));
    database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
    projectId = service.createProject({ name: "测试", prompt: "不可丢失", mode: "text-to-video", platformProjectId: "catalog", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }).id;
  });
  afterEach(() => {
    vi.restoreAllMocks(); database.close(); expect(path.dirname(directory)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(directory)).toMatch(/^xinying-batch-requests-/); fs.rmSync(directory, { recursive: true, force: true });
  });
  it("survives process-style SQLite reopen and draft changes without creating another batch", () => {
    const first = service.submitGenerationBatch(projectId, 2, key); reopen(); service.updateProject(projectId, { prompt: "后来编辑" });
    const second = service.submitGenerationBatch(projectId, 2, key);
    expect(second).toMatchObject({ batchId: first.batchId, deduplicated: true }); expect(second.jobs.map(job => job.id)).toEqual(first.jobs.map(job => job.id));
    expect(service.submitGenerationBatch(projectId, 2, "explicitly-new-batch").batchId).not.toBe(first.batchId);
  });
  it.each(["one-member", "all-members", "project", "corrupt", "extra-member"])("fails closed after %s damage", damage => {
    const first = service.submitGenerationBatch(projectId, 2, key);
    if (damage === "one-member") database.db.prepare("DELETE FROM jobs WHERE id=?").run(first.jobs[0].id);
    if (damage === "all-members") database.db.prepare("DELETE FROM jobs WHERE project_id=?").run(projectId);
    if (damage === "project") database.db.prepare("DELETE FROM projects WHERE id=?").run(projectId);
    if (damage === "corrupt") database.db.prepare("UPDATE settings SET value_json='broken' WHERE key=?").run(ledgerKey);
    if (damage === "extra-member") {
      const extra = service.submitGeneration(projectId);
      database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...extra.parameters, batchId: first.batchId }), extra.id);
    }
    const count = service.listJobs().length; reopen();
    expect(() => service.submitGenerationBatch(projectId, 2, key)).toThrow(/原生成批次记录不完整/);
    expect(service.listJobs()).toHaveLength(count); expect(database.db.prepare("SELECT 1 FROM settings WHERE key=?").get(ledgerKey)).toBeTruthy();
  });
  it("rolls queue and snapshots back if durable receipt insertion fails", () => {
    database.db.exec(`CREATE TRIGGER fail_keyed_receipt BEFORE INSERT ON settings WHEN NEW.key LIKE 'generation_batch_request_v1:%' BEGIN SELECT RAISE(ABORT, 'receipt write failed'); END`);
    expect(() => service.submitGenerationBatch(projectId, 2, key)).toThrow("receipt write failed");
    expect(service.listJobs()).toHaveLength(0); expect(new GenerationBatchRequests(database).read(key)).toBeNull();
  });
  it("uses request and batch indexes instead of scanning prompt/media JSON for recovery", () => {
    for (const [field, expected] of [["directorRunKey", "idx_generation_request_key"], ["batchId", "idx_generation_batch_key"]]) {
      const plan = database.db.prepare(`EXPLAIN QUERY PLAN SELECT * FROM jobs WHERE kind='generation' AND json_valid(parameters_json)
        AND json_extract(parameters_json,'$.${field}')=? ORDER BY CAST(json_extract(parameters_json,'$.takeNumber') AS INTEGER), created_at`).all("one") as { detail: string }[];
      expect(plan.map(row => row.detail).join(" ")).toContain(`USING INDEX ${expected}`);
      expect(plan.map(row => row.detail).join(" ")).not.toContain("SCAN jobs");
    }
  });
  it("captures complete legacy batches before later deletion and tombstones incomplete legacy batches", () => {
    const complete = service.submitGenerationBatch(projectId, 2, key);
    database.db.prepare("DELETE FROM settings WHERE key=?").run(ledgerKey); reopen();
    database.db.prepare("DELETE FROM jobs WHERE project_id=?").run(projectId);
    expect(() => service.submitGenerationBatch(projectId, 2, key)).toThrow(/原生成批次记录不完整/);
    const broken = service.submitGenerationBatch(projectId, 2, "legacy-broken");
    database.db.prepare("DELETE FROM settings WHERE key=?").run("generation_batch_request_v1:" + crypto.createHash("sha256").update("legacy-broken").digest("hex"));
    database.db.prepare("DELETE FROM jobs WHERE id=?").run(broken.jobs[0].id); reopen();
    expect(() => service.submitGenerationBatch(projectId, 1, "legacy-broken")).toThrow(/原生成批次记录不完整/);
    expect(complete.jobs).toHaveLength(2);
  });
  it("rechecks inside the queue transaction after a second SQLite connection wins during file copy", () => {
    const file = path.join(directory, "image.png"); fs.writeFileSync(file, "test-image"); service.updateProject(projectId, { mode: "reference-to-video", prompt: "@图1" }); service.addReferences(projectId, [file]);
    const otherDb = new XinyingDatabase(paths.databasePath), other = new XinyingService(otherDb, paths), copy = fs.copyFileSync;
    let won = false, winner: ReturnType<XinyingService["submitGenerationBatch"]>;
    try {
      vi.spyOn(fs, "copyFileSync").mockImplementation((...args) => { copy(...args); if (!won) { won = true; winner = other.submitGenerationBatch(projectId, 2, key); } });
      const recovered = service.submitGenerationBatch(projectId, 2, key);
      expect(recovered).toMatchObject({ batchId: winner!.batchId, deduplicated: true }); expect(service.listJobs()).toHaveLength(2);
      expect(fs.readdirSync(paths.jobSnapshotsDir).sort()).toEqual(winner!.jobs.map(job => job.id).sort());
    } finally { otherDb.close(); }
  });
  it("retains a pre-queue content binding without treating it as an accepted batch", () => {
    const input = { projectId, count: 2, inputDigest: "a".repeat(64) };
    new GenerationBatchRequests(database).bindDirectorIntent(key, input);
    expect(service.generationBatchForRequest(key)).toBeNull(); reopen();
    new GenerationBatchRequests(database).bindDirectorIntent(key, input);
    for (const change of [{ count: 1 }, { projectId: crypto.randomUUID() }, { inputDigest: "b".repeat(64) }]) {
      expect(() => new GenerationBatchRequests(database).bindDirectorIntent(key, { ...input, ...change })).toThrow(/已绑定原始生成方案/);
    }
    expect(service.listJobs()).toHaveLength(0); expect(service.generationBatchForRequest(key)).toBeNull();
  });
  it.each(["broken", "missing-field", "extra-field"])("does not overwrite a %s pre-queue identity", damage => {
    const input = { projectId, count: 2, inputDigest: "a".repeat(64) }, ledger = new GenerationBatchRequests(database);
    ledger.bindDirectorIntent(key, input);
    const intentKey = "generation_director_intent_v1:" + crypto.createHash("sha256").update(key).digest("hex");
    const row = database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(intentKey) as { value_json: string };
    const value = JSON.parse(row.value_json); if (damage === "missing-field") delete value.inputDigest; if (damage === "extra-field") value.unexpected = true;
    const damaged = damage === "broken" ? "broken" : JSON.stringify(value);
    database.db.prepare("UPDATE settings SET value_json=? WHERE key=?").run(damaged, intentKey); reopen();
    expect(() => new GenerationBatchRequests(database).bindDirectorIntent(key, input)).toThrow(/原凭据损坏/);
    expect(database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(intentKey)).toEqual({ value_json: damaged });
    expect(service.listJobs()).toHaveLength(0);
  });
});
