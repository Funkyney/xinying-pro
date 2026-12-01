import { describe, expect, it } from "vitest";
import { generationRequestIdentity, generationTargetIdentity } from "../src/shared/generation-receipt-target";
import { invalidOfficialTargets, validOfficialTargets } from "./official-target-fixture";

describe("shared exact and new-conversation request identities", () => {
  it.each(invalidOfficialTargets)("never normalizes an invalid $name into a target", ({ url }) => {
    expect(generationRequestIdentity(url)).toBeNull();
    expect(generationTargetIdentity(url)).toBeNull();
  });
  it.each(validOfficialTargets)("accepts the unchanged exact official destination %s", url => {
    expect(generationRequestIdentity(url)).toEqual({ projectId: "remote-project", sessionId: "remote-session" });
    expect(generationTargetIdentity(url)).toEqual({ projectId: "remote-project", sessionId: "remote-session" });
  });
  it.each([undefined, null, 123, {}, "not a url", "https://other.example/?projectId=a&sessionId=b",
    "http://blueaivideo.com/avpAgent?projectId=a&sessionId=b", "https://blueaivideo.com/avpAgent?sessionId=b",
    `https://blueaivideo.com/avpAgent?projectId=${"a".repeat(513)}&sessionId=b`])("rejects missing or invalid identities %#", value => {
    expect(generationRequestIdentity(value)).toBeNull(); expect(generationTargetIdentity(value)).toBeNull();
  });
  it("distinguishes absent, empty and uninitialized session IDs", () => {
    const base = "https://blueaivideo.com/agentlab?projectId=new-project";
    expect(generationRequestIdentity(base)).toEqual({ projectId: "new-project", sessionId: null });
    expect(generationTargetIdentity(base)).toBeNull();
    for (const suffix of ["&sessionId=", "&sessionId=uninitialized", "&sessionId=a&sessionId=b"]) {
      expect(generationRequestIdentity(base + suffix)).toBeNull();
    }
  });
});
