import { describe, expect, it } from "vitest";
import { hasConfirmedGenerationReceipt, waitForDirectorGenerationReceipts } from "../src/cli/director-run";
import type { Job } from "../src/shared/contracts";
import type { XinyingService } from "../src/core/service";
import { inspectGenerationReceiptTarget } from "../src/shared/generation-receipt-target";

const platformUrl = "https://blueaivideo.com/agentlab?projectId=approved-project&sessionId=approved-session";
const webJob = (session: string): Job => ({
  status: "running", platformTaskId: `chat:approved-project:${session}:0`,
  parameters: { platformUrl, executionEngine: "web" },
} as Job);

describe("accepted receipt must not claim the approved destination when identities differ", () => {
  it("confirms a Pro-owned task-only receipt against execution context without inventing a website event", () => {
    const officialReceipt = { taskId: 123, projectId: "approved-project", contextSessionId: "approved-session", conversationScope: "pro-local",
      sessionId: "optional-server-web-session" };
    const job = { ...webJob("approved-session"), platformTaskId: "official:123", parameters: { platformUrl, executionEngine: "official-mcp", officialReceipt } };
    expect(hasConfirmedGenerationReceipt(job)).toBe(true);
    expect(inspectGenerationReceiptTarget(job.parameters.officialReceipt ? { platformTaskId: job.platformTaskId, officialReceipt } : job, platformUrl))
      .toMatchObject({ status: "matched", association: "pro-local", actual: { sessionId: "approved-session" } });
    expect(hasConfirmedGenerationReceipt({ ...job, parameters: { ...job.parameters, officialReceipt: { ...officialReceipt, contextSessionId: "other" } } })).toBe(false);
  });
  it("does not confirm a web receipt from another session", () => {
    expect(hasConfirmedGenerationReceipt(webJob("other-session"))).toBe(false);
  });
  it("does not fall through to generic running success after an official receipt target mismatch", () => {
    const job = { ...webJob("approved-session"), platformTaskId: "official:123", parameters: {
      platformUrl, executionEngine: "official-mcp",
      officialReceipt: { taskId: 123, eventId: 456, projectId: "approved-project", sessionId: "other-session" },
    } };
    expect(hasConfirmedGenerationReceipt(job)).toBe(false);
  });
  it("still confirms a same-session accepted web receipt", () => {
    expect(hasConfirmedGenerationReceipt(webJob("approved-session"))).toBe(true);
  });
  it.each(["event", "task", "session", "ambiguous-target"] as const)("never falls through after invalid official %s evidence", field => {
    const officialReceipt = { taskId: 123, eventId: 456, projectId: "approved-project", sessionId: "approved-session" };
    if (field === "event") officialReceipt.eventId = 0;
    if (field === "task") officialReceipt.taskId = 124;
    if (field === "session") officialReceipt.sessionId = "";
    const job = { ...webJob("approved-session"), platformTaskId: "official:123", parameters: {
      executionEngine: "official-mcp", platformUrl: field === "ambiguous-target" ? `${platformUrl}&sessionId=other` : platformUrl, officialReceipt,
    } };
    expect(hasConfirmedGenerationReceipt(job)).toBe(false);
  });
  it("stops the common director wait immediately without sleeping, querying or replaying", async () => {
    const job = webJob("other-session"); let sleeps = 0;
    const core = { getJob: () => job } as unknown as XinyingService;
    await expect(waitForDirectorGenerationReceipts(core, ["job"], { timeoutMs: 60_000, sleep: async () => { sleeps++; } }))
      .rejects.toMatchObject({ code: "DIRECTOR_RECEIPT_TARGET_MISMATCH" });
    expect(sleeps).toBe(0);
  });
  it.each([
    { name: "same destination", receipt: "chat:approved-project:approved-session:0", expected: "matched" },
    { name: "different project", receipt: "chat:other-project:approved-session:0", expected: "mismatched" },
    { name: "different session", receipt: "chat:approved-project:other-session:2", expected: "mismatched" },
    { name: "pending", receipt: "pending-chat:approved-project:other-session:0", expected: "unverified" },
    { name: "temporary session", receipt: "chat:approved-project:uninitialized:0", expected: "unverified" },
    { name: "negative index", receipt: "chat:approved-project:approved-session:-1", expected: "unverified" },
    { name: "unsafe index", receipt: "chat:approved-project:approved-session:9999999999999999", expected: "unverified" },
    { name: "unscoped legacy ID", receipt: "legacy-accepted", expected: "unverified" },
  ])("only classifies explicit identity evidence: $name", ({ receipt, expected }) => {
    expect(inspectGenerationReceiptTarget({ platformTaskId: receipt }, platformUrl).status).toBe(expected);
  });
  it.each([
    `${platformUrl}&sessionId=other-session`, `${platformUrl}&projectId=other-project`,
    platformUrl.replace("https:", "http:"), platformUrl.replace("blueaivideo.com", "blueaivideo.com.attacker.invalid"),
    platformUrl.replace("https://", "https://user:password@"), `${platformUrl}#fragment`,
    platformUrl.replace("approved-session", "uninitialized"), platformUrl.replace("&sessionId=approved-session", ""),
  ])("does not certify an ambiguous or invalid approved target %s", target => {
    expect(inspectGenerationReceiptTarget({ platformTaskId: "chat:approved-project:approved-session:0" }, target).status).toBe("unverified");
  });
  it("requires a matching formal official task/event identity and never adopts nested input data", () => {
    const receipt = { taskId: 123, eventId: 456, projectId: "approved-project", sessionId: "other-session" };
    expect(inspectGenerationReceiptTarget({ platformTaskId: "official:123", officialReceipt: receipt }, platformUrl)).toMatchObject({ status: "mismatched", actual: { projectId: "approved-project", sessionId: "other-session" } });
    for (const declared of [{ ...receipt, taskId: 124 }, { ...receipt, eventId: 0 }, { input: receipt }]) {
      expect(inspectGenerationReceiptTarget({ platformTaskId: "official:123", officialReceipt: declared }, platformUrl).status).toBe("unverified");
    }
    expect(receipt.sessionId).toBe("other-session");
  });
});
