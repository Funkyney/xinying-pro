import { describe, expect, it } from "vitest";
import {
  downloadTimestamp,
  namingMinute,
  projectDownloadName,
  promptNamePrefix,
  resultDisplayName,
  resultDownloadName,
  resultMediaExtension,
  safeDownloadBaseName,
} from "../src/shared/download-naming";

describe("download naming", () => {
  it("keeps the project name while removing characters illegal on Windows", () => {
    expect(safeDownloadBaseName('汽车广告: A/B * 终版. ')).toBe("汽车广告- A-B - 终版");
    expect(safeDownloadBaseName("CON")).toBe("心影作品");
  });

  it("uses a stable Shanghai timestamp", () => {
    expect(downloadTimestamp("2026-08-25T18:03:04.000Z")).toBe("20260826-020304");
    expect(namingMinute("2026-08-25T18:03:04.000Z")).toBe("202608260203");
    expect(namingMinute(null)).toBe("时间未知");
  });

  it("builds single and batch names from the project name", () => {
    expect(projectDownloadName("新品宣传片", ".MP4", { createdAt: "2026-08-25T18:03:04.000Z" }))
      .toBe("新品宣传片-20260826-020304.mp4");
    expect(projectDownloadName("新品宣传片", "jpg", { createdAt: "2026-08-25T18:03:04.000Z", index: 2 }))
      .toBe("新品宣传片-20260826-020304-002.jpg");
  });

  it("matches Heart official 20-character prompt prefix rule", () => {
    // Same as Heart's "核心视觉：三个不同场景中的人物，依次通过_Seedance2.5_reference2video_1.mp4"
    expect(promptNamePrefix("核心视觉：三个不同场景中的人物，依次通过自己的方式进入画面"))
      .toBe("核心视觉：三个不同场景中的人物，依次通过");
    // Strips CR/LF newlines like Heart does
    expect(promptNamePrefix("整体影像设定\n- 16:9，约30秒，Seedance 2.5"))
      .toBe("整体影像设定- 16-9，约30秒，S");
    // Falls back to Heart material_name prefix when prompt is empty (strips _Seedance... / _diffusion_0)
    expect(promptNamePrefix("", "16:9画幅，7秒，ARRI Alexa_Seedance2.5_reference2video_1.mp4"))
      .toBe("16-9画幅，7秒，ARRI Alexa");
    expect(promptNamePrefix("", "严格基于图1进行4K高清局部修正：完全保_diffusion_0.png"))
      .toBe("严格基于图1进行4K高清局部修正：完全保");
  });

  it("formats resultDisplayName as 提示词开头_生成时间 and resultDownloadName as 提示词开头_生成时间_下载时间", () => {
    const result = {
      prompt: "一只毛茸茸的灰白小猫坐在窗边的奶油色软垫上，微微歪头",
      name: "fallback.png",
      createdAt: "2026-12-10T01:46:33.700Z",
    };
    expect(resultDisplayName(result)).toBe("一只毛茸茸的灰白小猫坐在窗边的奶油色软垫_202612100946");
    expect(resultDownloadName(result, ".png", "2026-12-10T02:15:00.000Z"))
      .toBe("一只毛茸茸的灰白小猫坐在窗边的奶油色软垫_202612100946_202612101015.png");
    expect(resultMediaExtension({ name: "a.mov", mediaKind: "video", outputPath: null, outputUrl: null }))
      .toBe(".mov");
  });
});
