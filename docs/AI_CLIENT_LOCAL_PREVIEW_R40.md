# 本地体验版 .40：已安装，定位到画面比例的多分支声明

2026-12-01（北京时间）。实际安装版本为 `0.5.0-local.ai-client.40`。本记录取代旧索引中“.40 正在打包”的当前状态，历史记录保留。未提交、推送或发布，完整目标仍未完成。

## 包内检查、安装与保全

- 同包全量为 258 文件 / 4,789 项，类型检查及完整构建通过；1,147 项冻结输入、395 个编译文件与 ASAR 核对一致。
- 四组实际子进程检查退出 0，包含运行时 / 本机传输、请求契约 / 回执 / 上传、实际 ASAR renderer / preload / 可信 IPC / worker / SQLite。外部 OAuth、上传、模型和回执为合成替身，不是官网真实生成。
- 16 张官方界面截图有合成帧同步检查，共 24 张截图绑定摘要；仅实际查看新增 `official-contract-opaque-field.png` 一张，不声称全部已视觉验收。
- 保留两次失败的包装器检查、日志与文件；最终第三次通过。独立包汇总绑定唯一 UI 报告，不依赖会被后续探针覆盖的报告别名；不在源码继续变化后重跑历史包的冻结检查。
- 安装前确认无活动 AI 执行、流式回复或待提交意图，正常 File → Exit，未强退或取消任务。
- 备份 800 项选定受管文件（25 delta / 775 base），独立核对全部已存备份摘要。安装器实际退出 0。
- 关闭后、安装后未启动、正常可见启动后三阶段，11 张业务表及三份草稿保留；结果只有观测时间元数据变化，业务载荷一致。不是整个浏览器 profile 备份或一键还原证明。
- `.40` 安装脚本首次以旧 Windows PowerShell 5 的只读 ReviewOnly 调用时，中文 JSON 路径被错误解码，未开始备份或安装；之后使用当前 shell 正确预检并安装。记录不把此失败当作产品故障或忽略。

制品：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r40`。

备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-40-delta-20261201-012229-7b508791`。

必须保留 base：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-18-20261130-082032-82760e34`，manifest SHA-256 为 `1d9cc739e7aea9f94ceb3f629d1baf2594d023ae410804abc21c31033212f98f`。保留 `.39` 回退安装器，SHA-256 为 `57162707a1b6deb299bf63f93e68bfa46135046f3c029d741b7b26508a41df3a`。安装器仍未签名。

## 原授权下的真实只读检查

01:26:48，安装 `.40` 使用 Pro 自己的原授权、原项目 `eca5efb3719144159a1ac9baef612913`、原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`，一次有效“检查连接与接口”返回：

```json
{"status":"unresolved","issue":{"reason":"opaque-property","field":"aspect","construct":"anyOf-cardinality"}}
```

- 已定位首个失败公开字段是 `aspect`（画面比例），构造为 `anyOf` 多分支声明；**尚不知道真实分支的形状或取值**。不能据此证明它是唯一缺口。
- 字面顶层六项仍仅 `is_draft`，其他项不能解释为不支持；完整投影尚未成功。
- 首次视野外点击被工具在输入前拒绝，滚动后重新观察稳定视野，只有上述一次有效检查。没有换身份、项目、会话、重绑或恢复。
- 已返回原 AI 导演，3 个对话、v6 两图方案、数量 3 与 0/3 回执目标不一致保护保留。
- 前后只读审计实际退出 0：11 表业务、三草稿、工作区权限、26 份既定原件及安装摘要一致；未读取凭据或浏览器存储。
- 新增模型调用、上传、lease、付费生成均为 0。不能把诊断或隔离测试计作官方直连验收。

## 证据摘要

| 文件 | SHA-256 |
| --- | --- |
| D 盘 `.40/local-preview-final-verification.json` | `a73816bf6d0119e6f8d07be87e797906e5b330da6e5883fe77eea6b06bc42262` |
| `test-results/install-ai-preview-r40/final-verification.json` | `8deac2108325a564fff7d929da8fecb2ccc26cbaf43ea1643c857204cad8156c` |
| `.40` 备份 `manifest.json` | `6e5910db871f587874d4d5f65c4431f07a856a61b62bceacd99fe87541720922` |
| `test-results/official-live-r40-refresh-before.json` | `c7382e27d5fdff3507eca6c3dacaca90d279b2333dc5ece232c666e0fb596056` |
| `test-results/official-live-r40-refresh-after.json` | `70e5b011415a8de9004ef00841497c874f34e3623021479d03da39bd18bcb586` |
| `test-results/official-live-r40-observation.json`（有限人工转录，非原始 schema） | `c8c88d53cd04ae1d395dd55ee84a4c44d35874c6854d7709de03c2b0a53f9a83` |
| 唯一包内 UI `official-mcp-ui-3cf2b788-f190-47d6-8142-d2fc32653a97/report.json` | `dd53ff93a481e3c961e0085728482beda86ca3d050d5a258678efb20df23f27f` |

安装器 SHA-256 `f1c32618ac5bcd016340e82f4862a9c2e09c4cd6f0ed85bb559059851340ab8f`；实际 EXE `27632c19ad014715ea560d33d13e8f9bf954c9284c21640d862e482b5b903c07`；ASAR `c08de1539c291cdab8ec3dc54612126f22bebe5b907bbbb4ea3d121ce34d0af2`。

## 下一步与门槛

新增保留完整分支语义的标量 union 投影，而不是猜一个分支、丢弃原约束或改变用户设置。源码、编译提交链路、完整回归及隔离界面通过后，再决定本地包验证；该源码修复不在本 `.40` 安装包内。

原会话权限 / 结果归属、真实等效官方直连、外部 Codex 关闭后的完整独立流程、人物审核 / 生图、权限 / 恢复、同条件性能 / Token 对照、Mac 实机及最终用户验收仍未完成。完整真实验收估计约 70%，不因版本或测试数量上调。
