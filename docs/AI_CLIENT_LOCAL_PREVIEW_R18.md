# 本地 AI 体验版 .18：原对话恢复快照修复（已本机安装）

2026-11-30 08:13（北京时间）。完整七阶段目标继续 active，未标记完成。本轮在实际 `.17` 新错误的基础上推进源码修复，不重新接受用户确认、不重试官方调用、不覆盖运行中的安装版。

## 修复与边界

`.17` 实际设置页新鲜观察显示原生确认已关闭，出现“原官方绑定已变化，请重新确认；未覆盖新的项目或对话”。本轮未读取 opaque 绑定、凭据或外部认证来确认／绕过此问题，也不能仅凭该报错断言实机远端请求是否派发。

源码中的确定缺陷是：准备恢复时冻结经过解析、重排和白名单过滤的对象，恢复时却与原始存储比较。因此旧存储即使没有变化，也可能因字段顺序或附加元数据导致恢复立即拒绝。新增两份全合成旧绑定测试，在修复前均复现同一错误；两例都在派发远端请求前拒绝。

`src/main/official-mcp/service.ts` 现分别保留原存储快照和用于目标验证的解析对象，用原存储表示进行前后比较。远端只接收固定允许的恢复字段。真实存储变化（包括旧附加字段）、连接版本变化、十分钟过期、重复确认、并发、错误目标、权限拒绝和回执未知的保护不变；独立精确回读仍然必需。没有自动恢复、新建会话、换身份或重放生成。

## 本轮验证

- 先红：恢复服务 24 项中新增的两份未变旧存储用例失败，22 项通过；错误与实际界面相同。源码修复后该组通过。
- 定向 7 文件／149 项全通过，0 失败／待定。报告 `test-results/official-recovery-r18-targeted.json`，SHA-256 `07107b59312dd715cbbcff0496243daebfadc4a0a54166c0972f1a96361c42e2`。
- `npm test` 全量 233 文件／3,978 项通过，退出 0，耗时 130.14 秒。本次使用终端 reporter，未冒称有新的全量 JSON 报告。
- `npm run typecheck`、`npm run build` 通过。renderer 670.74 kB 单块提示仍保留，未作为本修复范围消除。
- `node scripts/verify-official-mcp.mjs` 的新隔离桌面接线、恢复取消、目标不符、原会话精确回读、批次及未知回执不重放回归通过，宿主退出 0，SQLite 关闭重开一致。不可变报告 `test-results/official-mcp-ui-6ff8d5bf-fe2e-4564-9cfc-62603249b4ec/report.json`，SHA-256 `2af838ee605955fed4331eddeff2124648d35a92e8091e1cb2632a1e2f7628c5`。OAuth、远端 MCP、上传和原生确认响应为替身，整组四条任务为合成任务，0 真实生成；不能当作原会话实机恢复或审核通过。

## 本地安装包

`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r18\Xinying-Pro-0.5.0-local.ai-client.18-win-x64.exe`

317,304,103 字节，构建退出 0，实际 Authenticode 为 **NotSigned**。`test-results/build-ai-preview-r18.cjs` 使用独立新输出目录及环境白名单，固定 `--publish never`；未执行安装器或生产 main。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `22a563fb95ce86cb4a73901f538395536728ec56e8b32c0181c03b227824d0d6` |
| 包内 EXE | `12c8b478a72dc25c021adf0a584a13dbb9c2ba79bac83474577b9b89577ff765` |
| 包内 ASAR | `bbc7283239e4aa3140db13f75a0f1c1a151a59eba1d468ee8fd23c90c49ddd5c` |

构建完成后核对门禁源／测试／脚本／配置输入未变，并逐文件核对全部 363 个当前 dist／dist-electron 编译产物与 ASAR 一致。`build-gate.json` SHA-256 `1c972138cd580fad29297c504be953e0aaac3405c35e785d033c5fd589ba224e`。全量控制台结论在门禁中明确标注为人工观察的命令结果，不伪装成独立 JSON 测试报告。

使用本包实际 EXE 的 Node 模式与实际 ASAR 运行 `verify-ai-preview-content.mjs`，28 模块和 renderer 对应、原对话恢复服务＋合成 SQLite、国内／海外版模型上下文、固定模型、Runtime 排空与退出、真实本地 HTTP JSON／SSE reset 均通过，旧请求不自动重放，自有后代进程已结束。没有启动生产 main、读取安装 profile／凭据、调用官方服务、模型或付费生成。

同包报告 `test-results/ai-client-preview-20261130-r18/content-5528852f-d1c9-4d32-a8ca-4452103d7650/report.json`，SHA-256 `d6da163fb9dcaebe24a60ab4b8f614824d75f2f356e90485481b901a4392bd3c`。检查后安装器、EXE、ASAR 身份均不变。`.17` 的其他五组同包报告仍只属于 `.17`，没有冒称已在 `.18` 全部重跑。

## 下一步与未完成项

当前实际安装仍为 `.17`，没有强退、另一次安装、提交 Git、推送或发布。需要用户保存退出并明确批准安装此修复版，然后检查空闲、保留数据及备份，再做实际安装验证。此前 `.17` 备份继续保留，不能把它称为完整凭据／浏览器 profile 或自动恢复证明。

安装后仍要显式取得／核对原官方对话恢复同意，确认原项目和会话的独立回读，重新检查实际文档权限；之后才能推进真实上传审核、等效参数、正式回执／结果等闭环。不根据本轮合成测试推断官方权限或速度。

真实同条件耗时／工具次数／Token 对照、完整恢复激活、Mac 实机及关闭外部 Codex 后的独立真实使用仍未完成。完整目标未缩减，未标记 complete；本轮无模型测试、上传或真实生成。

## 追加：2026-11-30 本机安装与启动验收

用户再次明确要求“安装”后，本轮只执行获准的本地安装，不据此恢复／完成完整七阶段目标，也不推送或发布。安装前实际版本为 `.17`，Pro 与其托管引擎均已退出，未强退任何程序。只读数据库完整性为 `ok`，本地 queued/running AI 执行、streaming 消息和 queued/submitting 任务均为 0；既有 34 条平台 running 任务保持原样。

同一 `.18` 安装包新增运行五项离线冒烟检查（media、Python、audio、director、audio UI），全部通过，0 真实服务调用、未启动生产 main。报告 `test-results/ai-client-preview-20261130-r18/verification-fyrz2i/manifest.json`，SHA-256 `d138d1767f25bc4a4ab3771eafd28b8f4a27d1b387143af734decb07628f0dfd`；不得将这组替身验证等同真实模型／平台验收。

安装前新备份：

`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-18-20261130-082032-82760e34`

包括 776 个选定业务数据文件及 821 个旧程序文件，共 1,597 个、15,033,913,862 字节；每个源文件与副本 SHA-256 相符，完成时源清单未变化。备份清单 SHA-256 `1d9cc739e7aea9f94ceb3f629d1baf2594d023ae410804abc21c31033212f98f`。这不是完整浏览器／凭据 profile 备份或自动还原实测；此前 `.17` 备份未删除。

安装器退出 0，实际安装目录保持 `C:\Users\liam\AppData\Local\Programs\xinying-director`。安装后 EXE／ASAR 的 SHA-256 与本页 `.18` 包内身份完全相同；首次启动前 776 个纳入备份的业务文件全部 hash 未变，数据库字节 hash 未变。`test-results/install-ai-preview-r18/installation-record.json` 留存过程和精确身份。

实际安装版由 Computer Use 启动并检查（非 Playwright/CDP）：

- “更多”菜单显示 `v0.5.0-local.ai-client.18` 开发版本；本地体验版不连接正式更新渠道。
- AI 导演显示既有 3 个对话、陶瓷杯历史及版本 4 方案，两张素材顺序和原绑定仍在。
- 设置显示 API“已配置”、固定 GPT‑6.1 Sol、系统加密存储可用、随包官方引擎 `0.172.0`。
- 技能库显示启用的 `seedance-20 v6.6.0`，202 文件；没有重新导入、更新或执行技能脚本。
- 官方 MCP 显示“已保存授权”、上传组件已就绪；显示原 `多机位test` 及会话 `0f7f4228-0055-46f0-be8d-f39afc0fe89f`。仅核对界面保存状态，未点击连接检查／恢复／新建／换绑，不能据此声称远端 active context、接口权限或恢复已验收。

启动后的只读 SQLite 核对通过：11 张指定业务／AI 表计数一致，除 `platform_results.last_seen_at` 的观察时间外原行内容一致；结果实际载荷、聊天草稿及平台 running 数均未变。仍为 13 项目、210 任务、20 参考、144 共享素材、29 人像、5,108 结果、3 AI 对话、35 消息、18 执行、1 方案、0 生成提交。记录为 `test-results/ai-preview-r18-{closed,prelaunch,postlaunch}.json`。本轮没有真实模型调用、上传或付费生成；原对话恢复及其后官方闭环仍未验收。
