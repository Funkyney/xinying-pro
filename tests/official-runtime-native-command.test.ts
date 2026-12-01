import path from "node:path";
import { describe, expect, it } from "vitest";
import { officialRuntimeNativeCommandAllowed } from "../src/main/official-mcp/runtime-native-command";

const upload = ["material", "upload", path.resolve("synthetic-image.png"), "--runtime-endpoint", "https://www.blueaivideo.com/runtime", "--runtime-lease-stdin", "--json"];
describe("native official Runtime command policy", () => {
  it("only permits the two no-credential probes and exact explicit-lease upload", () => {
    for (const args of [["version", "--json"], ["material", "upload", "--help"], upload]) expect(officialRuntimeNativeCommandAllowed(args)).toBe(true);
  });
  it.each([["login"], ["context"], ["runtime", "python", "script.py"], ["skill", "push"], ["update"], ["--json", "login"],
    ["version", "--json", "extra"], ["material", "upload", "relative.png"], [...upload, "--task", "other"], upload.slice(0, -2)])("refuses CLI/auth/arbitrary commands or incomplete upload: %j", args => {
    expect(officialRuntimeNativeCommandAllowed(args)).toBe(false);
  });
  it.each(["http://www.blueaivideo.com/runtime", "https://blueaivideo.com/runtime", "https://www.blueaivideo.com.evil.invalid/runtime", "https://name:secret@www.blueaivideo.com/runtime", "https://www.blueaivideo.com/runtime#x", "not-a-url"])("rejects non-exact official endpoint %s", endpoint => {
    const args = [...upload]; args[4] = endpoint; expect(officialRuntimeNativeCommandAllowed(args)).toBe(false);
  });
  it("requires the lease on stdin, not an argument or inherited CLI identity", () => {
    const args = [...upload]; args[5] = "--runtime-lease=private"; expect(officialRuntimeNativeCommandAllowed(args)).toBe(false);
  });
});
