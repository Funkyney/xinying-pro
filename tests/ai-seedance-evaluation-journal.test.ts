import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { SeedanceEvaluationJournal } from "../src/main/ai/seedance-evaluation-journal";
import { MAX_SEEDANCE_EVALUATION_RECORD_BYTES } from "../src/main/ai/seedance-evaluation-record";
import { seedanceEvaluationReport as evaluationReport } from "./fixtures/seedance-evaluation";

const connections: XinyingDatabase[] = [];
afterEach(() => { for (const value of connections.splice(0)) if (value.db.open) value.close(); });
function setup() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-seedance-journal-")), file = path.join(root, "xinying.sqlite3");
  const open = () => { const database = new XinyingDatabase(file); connections.push(database); return { database, journal: new SeedanceEvaluationJournal(database) }; };
  return { root, open, ...open() };
}
describe("durable Seedance20 evaluation intent and results in the existing application database", () => {
  it("retains exact Unicode/CRLF partial responses, independent identities and counters after actual close/reopen", () => {
    const fixture = setup(), report = evaluationReport({ status: "running", requests: 3, inputTokens: 120, outputTokens: 33, usageRequests: 2 });
    report.results[0] = { ...report.results[0], status: "completed", response: "\ufeffImage1\r\n已完成  ", verdict: { score: 3, judgePassed: true, passed: true, notes: "fixture",
      assertions: [], forbidden: [], sections: [], dimensions: [] } };
    report.results[1] = { ...report.results[1], status: "judging", response: "第二条待评审" };
    fixture.journal.create(report); fixture.database.close();
    const reopened = fixture.open(); expect(reopened.journal.get(report.id)?.report).toEqual(report);
    const recovered = reopened.journal.recoverInterrupted()!;
    expect(recovered).toMatchObject({ id: report.id, status: "interrupted", requests: 3, usageRequests: 2, aggregate: null, recoveredAt: expect.any(String), revision: 1 });
    expect(recovered.results[0]).toEqual(report.results[0]); expect(recovered.results[1]).toMatchObject({ status: "interrupted", response: "第二条待评审" });
    expect(recovered.finishedAt).toBeUndefined(); expect(recovered.note).toContain("费用和缺失回执需人工核对");
    expect(reopened.journal.recoverInterrupted()).toEqual(recovered);
    expect(reopened.database.db.pragma("integrity_check", { simple: true })).toBe("ok");
  });
  it("retains cancelled and failed runs and chooses creation order, not caller timestamps", () => {
    const fixture = setup(), first = evaluationReport({ status: "cancelled", startedAt: "2026-11-29T01:00:00Z" }), second = evaluationReport({ status: "failed", startedAt: "2026-11-28T01:00:00Z" });
    fixture.journal.create(first); fixture.journal.create(second); expect(fixture.journal.recoverInterrupted()).toEqual(second);
    expect(fixture.journal.get(first.id)?.report).toEqual(first);
    expect(() => fixture.journal.create(first)).toThrow();
    expect(fixture.database.db.prepare("SELECT count(*) AS count FROM ai_seedance_evaluations").get()).toEqual({ count: 2 });
  });
  it("turns an unapproved interrupted intent into a terminal record without fabricating usage or sending work", () => {
    const fixture = setup(), report = evaluationReport(); fixture.journal.create(report);
    const result = fixture.journal.recoverInterrupted()!;
    expect(result).toMatchObject({ status: "interrupted", requests: 0, inputTokens: null, outputTokens: null }); expect(result.results.every(item => item.status === "skipped")).toBe(true);
  });
  it.each(["revision", "selection", "time"] as const)("refuses a stale or foreign %s update without overwriting", kind => {
    const fixture = setup(), report = evaluationReport(); fixture.journal.create(report); const changed = structuredClone(report);
    changed.revision = kind === "revision" ? 0 : 1;
    if (kind === "selection") changed.results[0].id = "foreign";
    if (kind === "time") changed.startedAt = "2020-01-01T00:00:00Z";
    expect(() => fixture.journal.save(changed)).toThrow("版本或身份"); expect(fixture.journal.get(report.id)?.report).toEqual(report);
  });
  it("requires a standalone commit before any paid intent can be used", () => {
    const fixture = setup(), report = evaluationReport();
    expect(() => fixture.database.transaction(() => fixture.journal.create(report))).toThrow("独立提交"); expect(fixture.journal.get(report.id)).toBeNull();
  });
  it.each(["json", "identity", "signature", "model", "budget", "duplicate-case"] as const)("fails closed on corrupt %s records instead of dropping a paid ID", kind => {
    const fixture = setup(), report = evaluationReport(); fixture.journal.create(report);
    if (kind === "json") fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET data_json = ?").run("{private broken JSON");
    else if (kind === "identity") fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET id = ?").run(randomUUID());
    else if (kind === "signature") fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET signature = ?").run("wrong");
    else {
      if (kind === "model") report.model = "not-the-selected-model";
      if (kind === "budget") report.requests = 5;
      if (kind === "duplicate-case") report.results[1].id = report.results[0].id;
      fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET data_json = ?").run(JSON.stringify(report));
    }
    expect(() => fixture.journal.latest()).toThrow();
  });
  it("checks stored byte lengths before parsing an oversized record", () => {
    const fixture = setup(), report = evaluationReport(); fixture.journal.create(report);
    fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET data_json = ?").run(" ".repeat(MAX_SEEDANCE_EVALUATION_RECORD_BYTES + 1));
    expect(() => fixture.journal.latest()).toThrow("读取上限");
  });
  it("validates every unfinished record before writing any recovery result", () => {
    const fixture = setup(), first = evaluationReport(), second = evaluationReport(); fixture.journal.create(first); fixture.journal.create(second);
    fixture.database.db.prepare("UPDATE ai_seedance_evaluations SET signature = ? WHERE id = ?").run("foreign", second.id);
    expect(() => fixture.journal.recoverInterrupted()).toThrow("身份不一致");
    expect(fixture.journal.get(first.id)?.report).toEqual(first);
  });
});
