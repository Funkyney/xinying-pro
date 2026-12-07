# 本地 AI 体验版 .25：跨历史官网目标的本地采用

2026-11-30。仅本地开发，不提交、推送或发布。完整七阶段目标尚未完成。

## 修复边界

.24 真实安装后的只读记录发现同一本地项目历史上绑定过另一官网项目；27 条旧 needs-human 任务的官网 projectId/sessionId 完整且明确不同，仍误阻止用户采用已经选定的工作台目标。

.25 仅放宽**采用已选定工作台当前目标**的本地固定操作：可信 HTTPS 官网 URL 中唯一、非空、不带空白的 projectId 和 sessionId 共同确定历史目标；二元组明确不同时，不拦截本地采用。不访问网关、不改 Project、历史方案或旧任务。不豁免 queued/submitting、当前目标、缺失/重复/无效身份、待核对 AI 提交、活动 AI、并发修改或真正的远程切换/新建。

方案重新保存和原生付费确认仍然必须经过；不直接写生产数据库，不恢复或取消旧任务。此轮只有原陶瓷杯方案 1 条付费测试权限。

## 验证与真实验收

针对性 90 项测试通过；类型检查、构建通过。全量 236 文件 / 4,082 测试通过，0 失败、0 跳过。报告：`test-results/ai-client-r25-full-20261130.json`。

五项包内离线探针全部通过：`verification-1ArEqf/manifest.json`；模块与真实 loopback JSON/SSE 探针：`content-c54770f3-fdd9-4c54-95ec-97e5bbb0cece/report.json`；跨历史项目采用探针：`target-adoption.stdout.json`。均非官网生成成功的证明。

实际安装成功（退出 0），安装后 EXE/ASAR 与验证包一致。选定 776 受管文件前后哈希一致，业务行、草稿及原 34 条 running 任务保留。记录：`test-results/install-ai-preview-r25/installation-record.json`，三阶段只读数据检查：`ai-preview-r25-{closed,prelaunch,postlaunch}.json`。

安装器 SHA-256：`713ea526b8231798a8ac86013a43138b39b4253ce1e7a58f764766b06ae196fb`；EXE：`b27e89481143712daada40d8a43e456600c2bb97cf499fce869d12f6dc252fa0`；ASAR：`9775e5996950a3e8c4414f7f0c8d37ce1886e734ed6a72ba521780a13e345064`。Authenticode 实测 NotSigned。

增量备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-25-delta-20261130-121302-6524f150`，manifest SHA-256 `5759e12f0ef714f161c8237481a16032a9c58d442820295276bb778b23267c89`；依赖原 .18 基础备份，必须一同保留。不是完整浏览器/凭据配置备份，无一键恢复。

真实 UI 已通过采用当前会话及重存方案，陶瓷杯方案从 revision 4 变为 5，绑定 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`。备份数据库逐字段比较只发现 UI 重存补写 `imageBackground:default`，该字段不参与视频路由；其余字段（包括全部视频参数）、335 字提示词及有序原文件均相同。保留失败的原始全清单哈希检查记录，并以该唯一、明确无视频行为差异的默认值规范化重新严格校验：`ai-r25-manifest-diff.json`、`ai-r25-single-after-plan.json`。

已按本次用户批准的数量 1 通过原生上传生成确认，只启动一个执行。官方 MCP 无法等效传递联网搜索，明确标记转网页兼容并保留原设置。

2026-11-30 12:19（本地时间）真实 UI 已显示“已提交心影”“已达到生成中边界，自动执行结束”。同次只读核验见 `test-results/ai-r25-single-after-submission.json`：

- submission `6c9e6c16-3d77-4719-a322-85537d2cf39e`，requestId `ai-plan:6c9e6c16-3d77-4719-a322-85537d2cf39e`。
- 仅 1 个 submission、1 个 generation job，无独立授权任务；status `submitted`、stage `finished`、successBoundary `heart-generating`、error null。
- job `d133fcef-62ad-4d3d-a49d-615e0c6cdca4`，status `running`，receiptConfirmed true。
- 平台回执 `chat:eca5efb3719144159a1ac9baef612913:2e10b561-bae6-5a65-a9c3-73740e9e69b6:0`。回执中的 message 标识不是 sessionId，不据此改会话。
- plan、AI pin、workbench 均为批准的 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`；335 字提示词哈希、两张有序源文件及全部视频参数保持。
- engine `web`，routeReason 为“当前官方生成接口不能等效传递联网搜索设置”。没有宣称此轮为官方 MCP 直连生成，也未关闭联网或审核。

获得本次真实回执后停止，不等成片、不下载、不增加第 2 条、不取消或重跑旧任务。本轮验证的是两张合成无人图片的单条视频提交，不是人物审核、图片生成、macOS、外部 Codex 关闭后的最终三条场景或同条件提速对比。完整总目标仍未完成。
