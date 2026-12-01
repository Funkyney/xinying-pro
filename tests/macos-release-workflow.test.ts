import fs from "node:fs";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";

const workflow = yaml.load(fs.readFileSync(".github/workflows/build-macos.yml", "utf8")) as any;
describe("isolated macOS candidate build", () => {
  it("is manual, read-only and never rebuilds or overwrites the Windows release", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
    expect(workflow.permissions.contents).toBe("read");
    expect(Object.keys(workflow.jobs)).toEqual(["build", "apple-silicon"]);
    const source = fs.readFileSync(".github/workflows/build-macos.yml", "utf8");
    expect(source).not.toMatch(/gh release (?:create|upload|edit)|--publish always|--win/);
    expect(source).toContain("--publish never");
    expect(source).toContain("ref: ${{ inputs.release_tag }}");
  });
  it("executes the same universal package on both native CPU architectures", () => {
    expect(workflow.jobs.build["runs-on"]).toBe("macos-15-intel");
    expect(workflow.jobs["apple-silicon"]["runs-on"]).toBe("macos-15");
    expect(workflow.jobs["apple-silicon"].needs).toBe("build");
    for (const job of Object.values(workflow.jobs) as any[]) {
      expect(job.steps.some((step: any) => step.run?.includes("scripts/macos/verify-packaged.mjs"))).toBe(true);
    }
  });
  it("validates the actual packaged engine and Python without live credentials or paid generation", () => {
    const probe = fs.readFileSync("scripts/macos/probe-packaged.cjs", "utf8");
    expect(probe).toContain('process.platform, "darwin"');
    expect(probe).toContain("await service.send("); expect(probe).toContain("await python.prepare(");
    expect(probe).toContain("providerCalls, 1"); expect(probe).toContain("https://fixture.invalid/v1");
    expect(probe).not.toMatch(/process\.env\.(?:OPENAI_API_KEY|GH_TOKEN)|xattr|spctl|disable.*gatekeeper/i);
  });
});
