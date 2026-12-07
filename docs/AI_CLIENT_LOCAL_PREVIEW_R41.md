# 本地体验版 .41：已安装，多分支适配尚未完成真实验收

2026-12-01（北京时间）。实际已安装 `0.5.0-local.ai-client.41`，不是旧索引中的“正在打包”。保留历史记录；未提交、推送或发布，完整目标未完成。

## 已核对的本地交付

- 三项类型检查、完整构建、259 文件 / 4,799 项测试通过；1,148 项冻结输入、395 个编译文件和 ASAR 核对一致。
- 四组包内子进程检查实际退出 0，覆盖运行时、传输、契约、上传、回执及 ASAR renderer / preload / 可信 IPC / worker / SQLite。远端模型、OAuth、上传和任务响应为替身，不是生产生成验收。
- 17 张官方界面截图及 8 张音频界面截图绑定摘要；仅实际查看新增 scalar-union 一张，不声称 25 张均已视觉验收。独立包汇总绑定唯一不可变 UI 报告。
- 安装前确认没有活动 AI 执行、流式回复或未结提交意图，正常退出 APP，未强退。选定受管文件 800 项（25 delta / 775 base）独立核对后，安装器退出 0。
- 关闭后 / 安装后未启动 / 正常可见启动后三阶段，11 张业务表、三份草稿保留；结果仅观测时间变化，业务载荷一致。备份不是完整浏览器 profile 或一键还原证明。
- 原 API 配置、Skill 和授权仍在；安装器和 EXE 仍未签名。安装完成记录 C: 可用 17,104,191,488 字节。

制品：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r41`。

备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-41-delta-20261201-014702-aa398a1c`。仍须保留 `.18` base 备份与 `.40` 回退安装器；本增量不能独立替代 base。

## 原授权下的新实际结果

01:50:11，Pro 原授权、原项目 `eca5efb3719144159a1ac9baef612913`、原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`，一次有效只读“检查连接与接口”返回：

```json
{"status":"unresolved","issue":{"reason":"opaque-property","field":"background_color","construct":"anyOf-cardinality"}}
```

首个拒绝点已从 `.40` 的 `aspect` 移到 `background_color`。尚不知道真实分支形状 / 取值，也不能断言这是唯一缺口。字面六项仍仅 `is_draft`；其余未字面声明不能解释为模型不支持。

前后只读审计均实际退出 0：11 表、三草稿、权限、26 份既定原件、安装 EXE / ASAR 摘要一致。未读取凭据或浏览器存储，未切换身份 / 项目 / 会话，新增真实模型、上传、lease、付费生成均 0。检查后已切回 AI 导演，但最后画面仍在读取本机对话；不把过渡画面计作稳定界面验收。

## 固定证据

| 文件 | SHA-256 |
| --- | --- |
| D 盘 `.41/local-preview-final-verification.json` | `29e81bb54dbe66fd104ceb4c9eab59fbf68c7f5e971b75b28d5d80247b934020` |
| `test-results/install-ai-preview-r41/final-verification.json` | `4bae3e54af3b2fd59d0594bde57e75e75efe3f4f0d20a74c80586371d6c24ac0` |
| `.41` 备份 `manifest.json` | `3a07a269ac93db23960f4a083454821ef6402def6e570b8db9e38a9c1ad98728` |
| `test-results/official-live-r41-refresh-before.json` | `fae9b9ed0da8fe10192ea103a4efdcd3dc02bccb767730bf4edeb5c57928777b` |
| `test-results/official-live-r41-refresh-after.json` | `74be7e8a4e33ad30839cf3a707be7189e175311fe7eb8484da82c430cb2ffaa6` |
| `test-results/official-live-r41-observation.json`（有限人工转录，非原始 schema） | `e83123ba9bd24f1b8a16024da5919fc1541fbca9581955561c5c448673fcc56a` |
| 唯一包内 UI `official-mcp-ui-9ffff21f-1e90-4f0b-a4b3-d0cb50abbf13/report.json` | `deeacfec1a4f98f673064ab960f92171ea615b688ad31dfb886072c9627f698c` |

安装器 `09d8aece621c70728c19f41b232e3b6f5e4d4aaaee66b1037db5a9b8755b4d2e`；EXE `96945706ef8c96018cd80858d16f7b11e077cc166f1f26bcae67714fe92d0ce3`；ASAR `a48615e54c8c7a0c7b9708c8c8002c00b7d72a288b3e10c5f1cc9ad85516f9d8`。

原会话权限 / 结果归属、真实等效直连、外部 Codex 关闭后的独立流程、人物审核 / 生图、权限 / 恢复、同条件性能 / Token 对照、Mac 实机及最终用户验收仍未完成。完整真实验收估计仍约 70%，不因版本或测试数量上调。
