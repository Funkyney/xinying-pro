import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";

describe("immutable original intent with append-only portrait upload copies", () => {
  let temporary: string, database: XinyingDatabase, service: XinyingService;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-portrait-checkpoint-"));
    const paths = createAppPaths(temporary); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
  });
  afterEach(() => {
    database.close(); const target = path.resolve(temporary);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-portrait-checkpoint-")) throw Error("Unexpected fixture cleanup");
    fs.rmSync(target, { recursive: true, force: true });
  });
  function fixture() {
    const project = service.createProject({ name: "copy checkpoint", prompt: "original intent", platformWorkspaceId: "team", platformProjectId: "project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=project&sessionId=session" });
    for (const [name, bytes] of [["one.png", "original-one"], ["two.png", "original-two"]]) {
      const file = path.join(temporary, name); fs.writeFileSync(file, bytes); service.addReferences(project.id, [file]);
    }
    const job = service.updateJob(service.submitGeneration(project.id).id, { status: "submitting" });
    const copies = job.references.map((reference, index) => ({ referenceId: reference.id, recipe: "portrait-image-v1", sourceSha256: reference.sha256,
      uploadSha256: String(index + 1).repeat(64), sourceWidth: 6200, sourceHeight: 400, width: 6000, height: 387 }));
    return { job, copies };
  }
  it("appends copy records without changing the approved prompt, settings or references", () => {
    const { job, copies } = fixture();
    service.recordJobExecutionState(job.id, { officialImageUploadCopies: [copies[0]] });
    const saved = service.recordJobExecutionState(job.id, { officialImageUploadCopies: copies });
    expect(saved.parameters).toEqual({ ...job.parameters, officialImageUploadCopies: copies });
    expect(saved.promptSnapshot).toBe(job.promptSnapshot); expect(saved.references).toEqual(job.references);
    expect(service.getProject(job.projectId!).prompt).toBe(job.promptSnapshot);
  });
  it.each([null, undefined, [], "invalid"])("rejects invalid copy metadata %# without modifying the job", value => {
    const { job } = fixture();
    expect(() => service.recordJobExecutionState(job.id, { officialImageUploadCopies: value })).toThrow(expect.objectContaining({ code: "INVALID_EXECUTION_CHECKPOINT" }));
    expect(service.getJob(job.id)).toEqual(job);
  });
  it.each([
    { sourceSha256: "9".repeat(64) }, { referenceId: "another-reference" }, { recipe: "different" },
    { uploadSha256: "bad" }, { sourceWidth: 6000 }, { width: 6001 }, { height: 299 }, { width: 5999.5 },
    { localPath: "not-allowed" },
  ])("rejects mismatched or unbounded copy fields %# transactionally", patch => {
    const { job, copies } = fixture();
    expect(() => service.recordJobExecutionState(job.id, { officialImageUploadCopies: [{ ...copies[0], ...patch }] })).toThrow(expect.objectContaining({ code: "INVALID_EXECUTION_CHECKPOINT" }));
    expect(service.getJob(job.id)).toEqual(job);
  });
  it.each(["duplicate", "remove", "replace", "same-sha"])("does not permit %s copy history", failure => {
    const { job, copies } = fixture();
    service.recordJobExecutionState(job.id, { officialImageUploadCopies: copies }); const saved = service.getJob(job.id);
    const changed = failure === "duplicate" ? [copies[0], copies[0]] : failure === "remove" ? [copies[0]]
      : failure === "replace" ? [copies[0], { ...copies[1], uploadSha256: "4".repeat(64) }]
      : [copies[0], { ...copies[1], uploadSha256: copies[1].sourceSha256 }];
    expect(() => service.recordJobExecutionState(job.id, { officialImageUploadCopies: changed })).toThrow(expect.objectContaining({ code: "INVALID_EXECUTION_CHECKPOINT" }));
    expect(service.getJob(job.id)).toEqual(saved);
  });
  it.each(["queued", "running", "generation-sent", "portrait-sent", "upload-pending"])("stops metadata changes after %s", phase => {
    const { job, copies } = fixture();
    if (phase === "queued" || phase === "running") service.updateJob(job.id, { status: phase });
    else service.recordJobExecutionState(job.id, phase === "generation-sent" ? { officialAttempt: { state: "sending" } }
      : phase === "portrait-sent" ? { officialPortraitAttempt: { state: "sending" } } : { officialUploadPending: { sha256: copies[0].uploadSha256 } });
    const saved = service.getJob(job.id);
    expect(() => service.recordJobExecutionState(job.id, { officialImageUploadCopies: copies })).toThrow(expect.objectContaining({ code: "INVALID_EXECUTION_CHECKPOINT" }));
    expect(service.getJob(job.id)).toEqual(saved);
  });
});
