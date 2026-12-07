import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve("codex-skills", "xinying-pro-generate", "SKILL.md"), "utf8");

describe("xinying-pro-generate completion policy", () => {
  it("treats confirmed generating jobs as the default success boundary", () => {
    expect(source).toContain("全部任务均为 `running` 或 `completed`");
    expect(source).toContain("立即结束 Codex 流程");
    expect(source).toContain("结果由用户稍后人工查看");
  });

  it("uses one compact MCP call with a CLI fallback instead of repeated polling commands", () => {
    expect(source).toContain("首选只调用一次心影Pro MCP `generate`");
    expect(source).toContain('{"manifestPath":"<absolute-manifest-path>","requestId":"<stable-id-for-this-user-request>","confirm":true}');
    expect(source).toContain("同一次用户生成指令必须始终复用相同的 `requestId`");
    expect(source).toContain("当前 Codex 会话没有心影Pro MCP 时，才执行");
    expect(source).toContain('director run --manifest "<absolute-manifest-path>" --request-id "<stable-id-for-this-user-request>" --confirm');
    expect(source).toContain("不要另开 `job status`");
    expect(source).toContain("media cache --file");
    expect(source).toContain("SHA-256");
  });

  it("does not monitor or download results unless separately requested", () => {
    expect(source).toContain("不要默认运行 `job events`、`results sync`、`results list` 或下载命令");
    expect(source).toContain("另行明确要求“继续监控 / 查结果 / 下载”");
  });

  it("distinguishes official image review from independent video authorization", () => {
    expect(source).toContain("官网 `autoPortraitAudit: true`");
    expect(source).toContain("不要重复创建图片虚拟人像授权任务");
    expect(source).toContain("视频的任意帧包含人物时仍须虚拟人像授权");
    expect(source).toContain("结论不稳时不要猜布尔值");
    expect(source).toContain("JEV 不读取媒体文件");
    expect(source).toContain("视频检查首帧、尾帧和覆盖全片的关键帧");
    expect(source).toContain("含人图片保留在 `preview.references` 是正确路径");
    expect(source).toContain("不能关闭审核兜底");
  });

  it("lets Heart review multi-person and imperfect portrait assets instead of pre-rejecting them", () => {
    expect(source).toContain("不要在 Codex 侧预判审核失败");
    expect(source).toContain("仍交官网相应审核流程");
    expect(source).toContain("只有官网实际拒绝才报告原因");
    expect(source).not.toContain("暂停并请用户提供可审核的单人素材");
  });

  it("keeps unknown official receipts non-replayable instead of repairing website forms", () => {
    expect(source).toContain("OFFICIAL_UPLOAD_UNKNOWN/OFFICIAL_SUBMISSION_UNKNOWN");
    expect(source).toContain("不执行 `job resume` 重放旧提交");
    expect(source).toContain("不让用户删除重传、改提示词或进入网页补操作");
    expect(source).toContain("已经收到正式回执的任务不能因此重投");
  });

  it("carries Seedance 2.5 MOV and network settings through the manifest", () => {
    expect(source).toContain('videoFormat: "mp4"');
    expect(source).toContain("networkEnabled: true");
    expect(source).toContain("optionTransmission");
  });

  it("avoids per-image approvals and repeated discovery but retains a manual video entry", () => {
    expect(source).toContain("不例行调用 `status/catalog/conversations/select/portraits`");
    expect(source).toContain("不需要人工点授权、单独上传角色库或等待角色库同步");
    expect(source).toContain("视频保留 APP 卡片上的手动授权入口");
    expect(source).toContain("由 APP 在后台自动执行");
    expect(source).toContain("不把图片转成 Base64 放进 MCP");
  });
});
