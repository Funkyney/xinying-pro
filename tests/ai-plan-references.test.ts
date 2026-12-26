import { describe, expect, it } from "vitest";
import type { AiGenerationPlanInput } from "../src/shared/ai-contracts";
import type { DirectorMaterialInput } from "../src/shared/contracts";
import { pendingPlanReferenceReview, planMaterialKind, planMaterialOrderChanged, previewPlanReferenceSync } from "../src/shared/ai-plan-references";
import { assignMediaLabels } from "../src/shared/media";
import { planFixture } from "./ai-generation-plan-fixture";

const file = (path: string): DirectorMaterialInput => ({ kind: "file", path });
const input = (plan = planFixture()): AiGenerationPlanInput => ({ prompt: plan.manifest.prompt, count: plan.manifest.count, materials: [...plan.manifest.materials].reverse(), settings: plan.manifest.settings });
const ready = (plan = planFixture(), value = input(plan)) => {
  const result = previewPlanReferenceSync(plan, value);
  if (result.status !== "ready") throw Error(result.reason);
  return result;
};

describe("saved reference identity review", () => {
  it("does not request review when removing an unreferenced second image leaves @图1 unchanged", () => {
    const plan = planFixture(); plan.manifest.prompt = "仅以 @图1 为首帧";
    const value = { ...input(plan), materials: [plan.manifest.materials[0]] };
    expect(previewPlanReferenceSync(plan, value).status).toBe("unchanged");
    expect(pendingPlanReferenceReview(plan, value)).toBeUndefined();
  });
  it("allows new prose that drops @图2 when every remaining reference still names its exact old source", () => {
    const plan = planFixture();
    expect(pendingPlanReferenceReview(plan, { ...input(plan), prompt: "仅用 @图1 作为首帧，保持镜头稳定。", materials: [plan.manifest.materials[0]] })).toBeUndefined();
  });
  it("can clear an old pending review with mechanically unchanged current references, not an AI approval flag", () => {
    const baseline = planFixture(), plan = { ...baseline, revision: 14, referenceReview: {
      prompt: baseline.manifest.prompt, materials: baseline.manifest.materials, materialLabels: baseline.materialLabels,
    }, manifest: { ...baseline.manifest, materials: [baseline.manifest.materials[0]], prompt: "仅用 @图1" }, materialLabels: ["@图1"] };
    expect(pendingPlanReferenceReview(plan, { ...input(plan), prompt: "@图1 仅作首帧，缓慢推进。" })).toBeUndefined();
  });
  it("validates image/video/audio numbering independently when unreferenced sources are removed or reordered", () => {
    const plan = planFixture(); plan.manifest.materials = [file("a.png"), file("a.mp4"), file("a.wav"), file("b.png"), file("c.png")];
    plan.materialLabels = ["@图1", "@视频1", "@音频1", "@图2", "@图3"]; plan.manifest.prompt = "@图1 @视频1 @音频1 @图2";
    expect(pendingPlanReferenceReview(plan, { ...input(plan), prompt: "@Image1 与 @Video1 保持一致，@Audio1 作配乐", materials: [plan.manifest.materials[2], plan.manifest.materials[0], plan.manifest.materials[1], plan.manifest.materials[4]] })).toBeUndefined();
  });
  it.each(["replacement", "case", "relative", "renumber", "duplicate", "unknown-kind", "old-labels"])("retains review for %s even when new prose mentions only @图1", change => {
    const plan = planFixture(), value = { ...input(plan), prompt: "@图1 仅作首帧，已核对。", materials: [plan.manifest.materials[0]] };
    if (change === "renumber") value.materials = [plan.manifest.materials[1]];
    else if (change === "duplicate") value.materials.push(plan.manifest.materials[0]);
    else if (change === "unknown-kind") value.materials.push(file("archive.zip"));
    else if (change === "old-labels") { plan.materialLabels = ["@图2", "@图1"]; }
    else value.materials = [file(change === "case" ? "C:\\FIXTURE\\second.png" : change === "relative" ? "C:\\fixture\\.\\second.png" : "D:\\replacement\\second.png")];
    expect(pendingPlanReferenceReview(plan, value)).toBeDefined();
  });
  it.each(["@图2", "@图一", "＠图１", "@图1-2", "@Image01"])("does not clear an unresolved review for ambiguous or missing reference %s", prompt => {
    const plan = planFixture();
    expect(pendingPlanReferenceReview(plan, { ...input(plan), prompt, materials: [plan.manifest.materials[0]] })).toBeDefined();
  });
  it.each(["replace-tail", "append-tail"])("does not extend the unchanged-label exception to an unreferenced %s source", change => {
    const plan = planFixture();
    const materials = change === "replace-tail" ? [plan.manifest.materials[0], file("new.png")] : [...plan.manifest.materials, file("new.png")];
    expect(pendingPlanReferenceReview(plan, { ...input(plan), prompt: "仅使用 @图1", materials })).toBeDefined();
  });
});

describe("explicit local generation-plan reference preview", () => {
  it("remaps image aliases without normalizing spelling, prose or whitespace", () => {
    const plan = planFixture(); plan.manifest.prompt = "\ufeffUse @图片1 only for the scene.\r\nUse @Image2 and @IMAGE2 for identity; @图1 remains scene.  ";
    expect(ready(plan).prompt).toBe("\ufeffUse @图片2 only for the scene.\r\nUse @Image1 and @IMAGE1 for identity; @图2 remains scene.  ");
  });
  it("remaps mixed media aliases independently and in one pass", () => {
    const plan = planFixture();
    plan.manifest.materials = [file("a.png"), file("a.mp4"), file("a.wav"), file("b.png"), file("b.mp4"), file("b.wav")];
    plan.materialLabels = ["@图1", "@视频1", "@音频1", "@图2", "@视频2", "@音频2"];
    plan.manifest.prompt = "@图片1 @Video1 @Audio1 @Image2 @VIDEO2 @audio2";
    expect(ready(plan).prompt).toBe("@图片2 @Video2 @Audio2 @Image1 @VIDEO1 @audio1");
  });
  it("preserves alias filenames and escaped tags while remapping real references", () => {
    const plan = planFixture(); plan.manifest.prompt = "C:\\素材\\@图片1.png /tmp/@Image2.png @Image1.jpg take_@图片1 \\@Image1 @@图片2 @图片1中文 @Image2.";
    expect(ready(plan).prompt).toBe("C:\\素材\\@图片1.png /tmp/@Image2.png @Image1.jpg take_@图片1 \\@Image1 @@图片2 @图片2中文 @Image1.");
  });
  it.each(["@图片1-2", "@Image1 — @Image2", "@图片1至2"])("does not silently remap alias range %s", prompt => {
    const plan = planFixture(); plan.manifest.prompt = prompt;
    expect(previewPlanReferenceSync(plan, input(plan))).toMatchObject({ status: "blocked", reason: expect.stringContaining("引用范围") });
  });
  it.each(["@图片0", "@Image3", "@Video1", "@Audio1", "@图片01", "@Image 1"])("does not silently ignore invalid or unavailable alias %s", prompt => {
    const plan = planFixture(); plan.manifest.prompt = prompt;
    expect(previewPlanReferenceSync(plan, input(plan)).status).toBe("blocked");
  });
  it.each(["", "movie.webm", "sound.m4a", "archive.zip", "picture.png.exe"])("does not invent an image slot for unsupported path %s", path => {
    const plan = planFixture(), material = file(path);
    expect(planMaterialKind(material, plan)).toBe("unknown");
    expect(previewPlanReferenceSync(plan, { ...input(plan), materials: [material, ...plan.manifest.materials] }).status).toBe("blocked");
  });
  it("swaps in one pass and preserves BOM, CRLF, spacing, punctuation and repeated references exactly", () => {
    const plan = planFixture(); plan.manifest.prompt = "\ufeff  @图1 产品\r\n\t@图2 场景；@图1走来。  \r\n";
    const original = JSON.stringify(plan), value = input(plan), source = JSON.stringify(value), result = ready(plan, value);
    expect(result.prompt).toBe("\ufeff  @图2 产品\r\n\t@图1 场景；@图2走来。  \r\n");
    expect(result.changes).toEqual([{ from: "@图1", to: "@图2", material: "C:\\fixture\\second.png", occurrences: 2 }, { from: "@图2", to: "@图1", material: "C:\\fixture\\first.png", occurrences: 1 }]);
    expect(JSON.stringify(plan)).toBe(original); expect(JSON.stringify(value)).toBe(source);
  });
  it("handles a three-way cycle without cascading substitutions", () => {
    const plan = planFixture(); plan.manifest.materials = [file("a.png"), file("b.png"), file("c.png")]; plan.materialLabels = ["@图1", "@图2", "@图3"]; plan.manifest.prompt = "@图1 @图2 @图3";
    expect(ready(plan, { ...input(plan), materials: [plan.manifest.materials[2], ...plan.manifest.materials.slice(0, 2)] }).prompt).toBe("@图2 @图3 @图1");
  });
  it("does not confuse one-digit and multidigit indices", () => {
    const plan = planFixture(); plan.manifest.materials = Array.from({ length: 12 }, (_, index) => file(`${index}.png`)); plan.materialLabels = assignMediaLabels(Array(12).fill("image")); plan.manifest.prompt = "@图1 @图10 @图12 @图11";
    expect(ready(plan).prompt).toBe("@图12 @图3 @图1 @图2");
  });
  it("numbers images, videos and audio independently, including saved image/video portraits", () => {
    const plan = planFixture(); plan.manifest.materials = [file("a.png"), file("v1.MP4"), file("a1.wav"), { kind: "platform-portrait", portraitId: "person-image" }, file("b.png"), file("v2.mov"), file("a2.MP3"), { kind: "platform-portrait", portraitId: "person-video" }];
    plan.materialLabels = ["@图1", "@视频1", "@音频1", "@图2", "@图3", "@视频2", "@音频2", "@视频3"]; plan.manifest.prompt = plan.materialLabels.join("、");
    const result = ready(plan);
    expect(result.prompt).toBe("@图3、@视频3、@音频2、@图2、@图1、@视频2、@音频1、@视频1");
    expect(result.changes.find(item => item.from === "@视频3")?.material).toBe("已授权人像 · person-video");
    expect(planMaterialKind(plan.manifest.materials[3], plan)).toBe("image"); expect(planMaterialKind(plan.manifest.materials[7], plan)).toBe("video");
  });
  it("distinguishes identical basenames in different directories", () => {
    const plan = planFixture(); plan.manifest.materials = [file("C:\\a\\same.png"), file("C:\\b\\same.png")];
    expect(ready(plan).changes.map(item => item.material)).toEqual(["C:\\a\\same.png", "C:\\b\\same.png"]);
  });
  it("can remove an unreferenced image and renumber the surviving referenced identity", () => {
    const plan = planFixture(); plan.manifest.prompt = "仅用 @图2";
    expect(ready(plan, { ...input(plan), materials: [plan.manifest.materials[1]] }).prompt).toBe("仅用 @图1");
  });
  it("can insert a distinct new material without guessing any old identity", () => {
    const plan = planFixture();
    expect(ready(plan, { ...input(plan), materials: [file("new.png"), ...plan.manifest.materials] }).prompt).toBe("  @图2 产品\n@图3 场景\n");
  });
  it.each(["remove", "replace", "case", "relative"])("refuses a referenced source that was changed by %s", change => {
    const plan = planFixture(), value = input(plan);
    value.materials = change === "remove" ? [plan.manifest.materials[1]] : [file(change === "case" ? "C:\\FIXTURE\\second.png" : change === "relative" ? "C:\\fixture\\.\\second.png" : "D:\\replacement\\second.png"), plan.manifest.materials[1]];
    expect(previewPlanReferenceSync(plan, value)).toMatchObject({ status: "blocked", reason: expect.stringContaining("移除或替换") });
  });
  it.each(["before", "after"])("refuses duplicate identities in the %s snapshot", side => {
    const plan = planFixture(), value = input(plan);
    if (side === "before") plan.manifest.materials[1] = plan.manifest.materials[0]; else value.materials[1] = value.materials[0];
    expect(previewPlanReferenceSync(plan, value)).toMatchObject({ status: "blocked", reason: expect.stringContaining("重复出现") });
  });
  it("refuses duplicate portrait IDs instead of matching their occurrence order", () => {
    const plan = planFixture(); plan.manifest.materials = [{ kind: "platform-portrait", portraitId: "same" }, { kind: "platform-portrait", portraitId: "same" }];
    expect(previewPlanReferenceSync(plan, input(plan)).status).toBe("blocked");
  });
  it.each(["@图0", "@图3", "@图100", "@视频1", "@音频1"])("refuses nonexistent saved reference %s", prompt => {
    const plan = planFixture(); plan.manifest.prompt = prompt;
    expect(previewPlanReferenceSync(plan, input(plan))).toMatchObject({ status: "blocked", reason: expect.stringContaining("不在已保存素材") });
  });
  it.each(["@图一", "＠图１", "参考图1", "@ 图 2", "@图01", "@图1 和参考图二"])("does not partially rewrite noncanonical syntax %s", prompt => {
    const plan = planFixture(); plan.manifest.prompt = prompt;
    expect(previewPlanReferenceSync(plan, input(plan))).toMatchObject({ status: "blocked", reason: expect.stringContaining("非标准素材编号") });
  });
  it.each(["@图1-2", "@图1 — @图2", "@图1～图2", "@图1至2", "@图1到@图2"])("does not invert or shrink a reference range %s by remapping only its endpoints", prompt => {
    const plan = planFixture(); plan.manifest.prompt = prompt;
    expect(previewPlanReferenceSync(plan, input(plan))).toMatchObject({ status: "blocked", reason: expect.stringContaining("引用范围") });
  });
  it("does not rewrite filenames, paths, identifiers or escaped references", () => {
    const plan = planFixture(); plan.manifest.prompt = "C:\\素材\\@图1.png /tmp/@图2.png @图1.jpg Image1 take_@图1 \\@图1 @@图2 @图1中文 @图2";
    expect(ready(plan).prompt).toBe("C:\\素材\\@图1.png /tmp/@图2.png @图1.jpg Image1 take_@图1 \\@图1 @@图2 @图2中文 @图1");
  });
  it("treats a sentence period as punctuation, not a filename extension", () => {
    const plan = planFixture(); plan.manifest.prompt = "Use @图1. Then @图2...\n保留 @图1.png @图2.5";
    expect(ready(plan).prompt).toBe("Use @图2. Then @图1...\n保留 @图1.png @图2.5");
  });
  it("requires manual review after any prompt edit or a previously applied preview", () => {
    const plan = planFixture(), value = input(plan), result = ready(plan, value);
    for (const prompt of [value.prompt + " ", result.prompt, "@图2 产品\n@图1 场景"]) expect(previewPlanReferenceSync(plan, { ...value, prompt })).toMatchObject({ status: "blocked", reason: expect.stringContaining("已保存版本不同") });
  });
  it("starts a new baseline only after saving the synchronized material order and prompt", () => {
    const plan = planFixture(), value = input(plan), result = ready(plan, value);
    const saved = { ...plan, revision: 2, manifest: { ...plan.manifest, ...value, prompt: result.prompt } };
    expect(previewPlanReferenceSync(saved, { ...value, prompt: result.prompt }).status).toBe("unchanged");
    expect(ready(saved, { ...value, prompt: result.prompt, materials: plan.manifest.materials }).prompt).toBe(plan.manifest.prompt);
  });
  it("does not treat role, person-review, settings or count edits as an order change", () => {
    const plan = planFixture(), value = { ...input(plan), materials: plan.manifest.materials.map(item => ({ ...item, role: "character" as const, containsPerson: false })), count: 4, settings: { duration: 12 } };
    expect(planMaterialOrderChanged(plan, value)).toBe(false); expect(previewPlanReferenceSync(plan, value).status).toBe("unchanged");
    expect(planMaterialOrderChanged(plan, input(plan))).toBe(true);
  });
  it.each(["no-tags", "unchanged-tags"])("leaves %s untouched", mode => {
    const plan = planFixture(); if (mode === "no-tags") plan.manifest.prompt = "Image1 拍摄资料，不自动添加引用。";
    expect(previewPlanReferenceSync(plan, mode === "no-tags" ? input(plan) : { ...input(plan), materials: plan.manifest.materials }).status).toBe("unchanged");
  });
  it("refuses unconfirmed portrait media and inconsistent saved labels", () => {
    const plan = planFixture();
    expect(previewPlanReferenceSync(plan, { ...input(plan), materials: [{ kind: "platform-portrait", portraitId: "unknown" }, ...plan.manifest.materials] })).toMatchObject({ status: "blocked", reason: expect.stringContaining("媒体类型") });
    plan.materialLabels = ["@图2", "@图1"];
    expect(previewPlanReferenceSync(plan, input(plan))).toMatchObject({ status: "blocked", reason: expect.stringContaining("不一致") });
  });
  it("does not process an oversized recovered material list", () => {
    expect(previewPlanReferenceSync(planFixture(), { ...input(), materials: Array.from({ length: 51 }, (_, index) => file(`${index}.png`)) }).status).toBe("blocked");
  });
});
