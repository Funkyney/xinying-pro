import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Job } from "../src/shared/contracts";
import { JobIdentityFacts, JobOriginBadge, JobType } from "../src/renderer/components/JobIdentity";
import { jobPresentationFromSnapshot } from "../src/shared/job-presentation";

const task = (parameters: Record<string, unknown>, count = 0): Job => ({ kind: "generation", parameters: {}, references: [],
  presentation: jobPresentationFromSnapshot("generation", parameters, count) } as Job);
describe("task list identity labels", () => {
  it("does not render an image task as video, even in an empty-parameter lightweight row", () => {
    const job = task({ mode: "image-generation", taskOrigin: "ai-director", modelName: "Nanobanana 2.1 稳定版" });
    const type = renderToStaticMarkup(createElement(JobType, { job }));
    expect(type).toContain("图片生成"); expect(type).toContain("文生图"); expect(type).not.toContain("视频");
    const facts = renderToStaticMarkup(createElement(JobIdentityFacts, { job }));
    expect(facts).toContain("任务来源"); expect(facts).toContain("AI导演"); expect(facts).toContain("Nanobanana 2.1 稳定版");
  });
  it.each([["ai-director", "AI导演"], ["workbench", "工作台"], ["reuse-edit", "复用编辑"], ["automation", "自动化"], ["unknown", "来源未记录"]])("renders source %s", (origin, label) => {
    expect(renderToStaticMarkup(createElement(JobOriginBadge, { job: task({ mode: "image-generation", taskOrigin: origin }) }))).toContain(label);
  });
  it("shows referenced images and video reference methods independently of origin", () => {
    expect(renderToStaticMarkup(createElement(JobType, { job: task({ mode: "image-generation", taskOrigin: "reuse-edit" }, 2) }))).toContain("参考图生图");
    expect(renderToStaticMarkup(createElement(JobType, { job: task({ mode: "reference-to-video", taskOrigin: "ai-director" }, 2) }))).toContain("全能参考");
  });
  it("never embeds private execution evidence in task identity", () => {
    const job = { ...task({}), parameters: { officialAttempt: { secret: "PRIVATE" } } };
    expect(renderToStaticMarkup(createElement(JobIdentityFacts, { job }))).not.toContain("PRIVATE");
  });
});
