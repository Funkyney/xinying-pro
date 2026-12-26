import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/core/errors";
import { formatAiGenerationSubmissionError } from "../src/main/ai/generation-submission-error";

describe("bounded AI submission preview reasons (pure formatting, no files or network)", () => {
  it("retains the error code, message and concrete preview reasons without mutating the error", () => {
    const details = Object.freeze({ warnings: Object.freeze(["提示词引用了不存在的编号：@图2", "首帧模式必须正好包含一张图片"]),
      unresolved: [{ sourceName: "C:\\private\\do-not-display.png" }], privateBody: "do-not-display" });
    const error = new AppError("DIRECTOR_NOT_READY", "导演任务尚未达到提交条件", details);
    const result = formatAiGenerationSubmissionError(error);
    expect(result).toContain("DIRECTOR_NOT_READY · 导演任务尚未达到提交条件");
    expect(result).toContain("提示词引用了不存在的编号：@图2");
    expect(result).toContain("首帧模式必须正好包含一张图片");
    expect(result).not.toContain("do-not-display");
    expect(error.code).toBe("DIRECTOR_NOT_READY"); expect(error.details).toBe(details);
  });

  it("redacts credentials, local paths, material names and remote addresses before displaying reasons", () => {
    const secrets = ["configured-api-secret"];
    const result = formatAiGenerationSubmissionError(new AppError("DIRECTOR_NOT_READY", "导演任务尚未达到提交条件", { warnings: [
      "检查失败 configured-api-secret Bearer fixture-bearer-token sk-fixture-secret-token password=private-password",
      "素材文件已丢失：private-name.png",
      "private-video.mp4：视频正在授权，完成后可生成",
      "原位置 C:\\private folder\\sensitive.png；原因不可直接展示",
      "地址 https://user:private-pass@example.test/private.png?token=private-query /Users/private/source.png",
    ] }), secrets);
    for (const value of ["configured-api-secret", "fixture-bearer-token", "sk-fixture-secret-token", "private-password", "private-name", "private-video", "private folder", "sensitive", "user:", "private-pass", "example.test", "private-query", "/Users/private"]) {
      expect(result).not.toContain(value);
    }
    expect(result).toContain("视频正在授权，完成后可生成");
    expect(result).toContain("素材文件已丢失，请重新添加该素材");
    expect(result).toContain("[本机路径已隐藏]");
  });

  it.each(["\\\\server\\private share\\secret.mov", "\\\\?\\C:\\private\\secret.mov", "D:/private folder/secret.png", "/home/private/secret.mp4", "../private/secret.mov", "~/private/secret.mov"])(
    "does not expose the local path %s", location => {
      const result = formatAiGenerationSubmissionError(new AppError("DIRECTOR_NOT_READY", "导演任务尚未达到提交条件", { warnings: [`检查失败：${location}`] }));
      expect(result).not.toContain("private"); expect(result).not.toContain("secret");
      expect(result).toContain("[本机路径已隐藏]");
    });

  it("limits warning count, individual length and total displayed text", () => {
    const result = formatAiGenerationSubmissionError(new AppError("DIRECTOR_NOT_READY", "导演任务尚未达到提交条件", {
      warnings: Array.from({ length: 50 }, (_, index) => `原因${index}：${"长".repeat(4000)}`),
    }));
    expect(result.match(/^• /gm)).toHaveLength(5);
    expect(result).toContain("原因4"); expect(result).not.toContain("原因5");
    for (const line of result.split("\n").filter(line => line.startsWith("• "))) expect(line.length).toBeLessThanOrEqual(242);
    expect(result.length).toBeLessThanOrEqual(1800);
  });

  it.each([undefined, null, [], { warnings: "not-an-array" }, { warnings: [null, 42, {}, "提示词为空", "提示词为空"] }])(
    "accepts only string warning entries and never stringifies metadata: %j", details => {
      const result = formatAiGenerationSubmissionError(new AppError("DIRECTOR_NOT_READY", "导演任务尚未达到提交条件", details));
      expect(result).not.toContain("[object Object]"); expect(result).not.toContain("not-an-array");
      expect((result.match(/提示词为空/g) ?? []).length).toBeLessThanOrEqual(1);
    });

  it("does not evaluate warning getters or disclose arbitrary error details", () => {
    const getter = vi.fn(() => ["private-value"]);
    const result = formatAiGenerationSubmissionError(new AppError("DIRECTOR_NOT_READY", "导演任务尚未达到提交条件", Object.defineProperty({}, "warnings", { get: getter })));
    expect(getter).not.toHaveBeenCalled(); expect(result).not.toContain("private-value");
    expect(formatAiGenerationSubmissionError(new AppError("OTHER_CODE", "原错误", { warnings: ["private-value"] }))).toBe("原错误");
    expect(formatAiGenerationSubmissionError(new Error("原错误 Bearer private-token"))).toBe("原错误 Bearer [已隐藏]");
  });
});
