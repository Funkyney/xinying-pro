import { describe, expect, it } from "vitest";
import { assignMediaLabels, canonicalizePromptMaterialReferences, promptMaterialLabels, findAddedMediaLabel, findAddedMediaLabels, portraitMediaKindFromPreviewUrl } from "../src/shared/media";

describe("media helpers", () => {
  it("recognizes Chinese image and English media tags for the same ordered slots", () => {
    expect(canonicalizePromptMaterialReferences("@图片1 @Image2 @VIDEO3 @audio4 @图5"))
      .toBe("@图1 @图2 @视频3 @音频4 @图5");
    expect(promptMaterialLabels("@图片30 @Image2 @Video10 @Audio10"))
      .toEqual(["@图30", "@图2", "@视频10", "@音频10"]);
  });
  it("recognizes Heart video portrait snapshot URLs", () => {
    expect(portraitMediaKindFromPreviewUrl("https://cdn.example/portrait.mp4?x-tos-process=video/snapshot,t_0,f_jpg")).toBe("video");
    expect(portraitMediaKindFromPreviewUrl("https://cdn.example/portrait.jpg")).toBe("unknown");
  });

  it("numbers each media type independently", () => {
    expect(assignMediaLabels(["image", "video", "audio", "video", "image"]))
      .toEqual(["@图1", "@视频1", "@音频1", "@视频2", "@图2"]);
  });

  it("finds the newly assigned label even when Heart regroups media types", () => {
    expect(findAddedMediaLabel(["视频1"], ["图1", "视频1"])).toBe("图1");
    expect(findAddedMediaLabel(["图1", "视频1"], ["图1", "视频1", "视频2"])).toBe("视频2");
    expect(findAddedMediaLabels(["图1"], ["图1", "图2", "图3"])).toEqual(["图2", "图3"]);
  });
});
