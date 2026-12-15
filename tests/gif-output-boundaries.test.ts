import { describe, expect, it, vi } from "vitest";
import { XinyingService } from "../src/core/service";
import { imageResultReferenceIssue } from "../src/shared/image-result-reference";
import { resultMediaExtension } from "../src/shared/platform-results";
import { parseOfficialCreationSnapshot } from "../src/main/official-mcp/conversation-history";

const image = { mediaKind: "image" as const, name: "output", outputUrl: "https://example.invalid/output", previewUrl: null };
describe("GIF outputs without implicit GIF-reference or flattening support", () => {
  it("retains GIF suffixes for originals/download names, never signed URL rewriting", () => {
    const outputUrl = "https://example.invalid/original.GIF?signature=do-not-change";
    expect(resultMediaExtension({ ...image, outputUrl })).toBe(".gif");
    expect(imageResultReferenceIssue({ ...image, outputUrl })).toContain("GIF 可查看和下载");
    expect(outputUrl).toBe("https://example.invalid/original.GIF?signature=do-not-change");
    expect(imageResultReferenceIssue({ ...image, parameters: { imageOutputFormat: "gif" } })).toContain("不会自动提取首帧");
    expect(imageResultReferenceIssue({ ...image, outputUrl: "https://example.invalid/original.png", previewUrl: "https://example.invalid/preview.gif" })).toBeNull();
    expect(imageResultReferenceIssue({ ...image, mediaKind: "video", outputUrl: "https://example.invalid/original.gif" })).toBeNull();
  });
  it("rejects direct GIF reference import before download, staging or upload", async () => {
    const service = Object.create(XinyingService.prototype);
    service.resultEditScope = vi.fn(() => ({}));
    service.getResult = vi.fn(() => ({ ...image, available: true, outputUrl: "https://example.invalid/original.gif" }));
    const assertAllowed = vi.fn();
    await expect(service.importResultEditImage("target", "synthetic-request", "source", assertAllowed, true))
      .rejects.toMatchObject({ code: "RESULT_EDIT_REFERENCE_FORMAT_UNSUPPORTED" });
    expect(assertAllowed).not.toHaveBeenCalled();
  });
  it("keeps unknown explicit image formats uneditable rather than defaulting them to PNG", () => {
    const settings = { model_name: "GPT Image 2.6 Flare", model_variant: "gpt-image-2.6-flare:txt2img", prompt: "x", aspect: "1:1", resolution: "2K", output_format: "unmapped-format",
      tools: [], auto_portrait_audit: false, prompt_optimizer: false, is_draft: false, enhance_video_hd: false, image_generation_numbers: 1, inspiration: {} };
    expect(parseOfficialCreationSnapshot(settings, "image").editUnavailableReason).toContain("尚未适配");
    expect(parseOfficialCreationSnapshot({ ...settings, output_format: "gif" }, "image").settings.imageOutputFormat).toBe("gif");
  });
});
