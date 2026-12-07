# 本地 AI 体验版 .15（已安装，实机只读检查通过）

2026-11-30 02:50 后续真实验收：国内版识别、原线程显式整理正式完成、无工具创作记忆与完整Seedance20入口重载通过；6次固定模型请求，无官方上传／生成。相同只读问题输入下降而整理另有成本，不称整体提速／账单节省，见`AI_COMPACTION_LIVE_SMOKE_20261130.md`。下面02:40及02:33保留为各自安装／打包轮次记录；真实整理中止、复杂创作质量及完整七阶段目标仍未完成。

2026-11-30 02:40（北京时间）更新：已正常退出空闲的 `.14`、完成新备份、原位置安装并启动 `0.5.0-local.ai-client.15`。实际窗口确认原对话、完整 Seedance20 选择、陶瓷杯方案 v4 和素材顺序保留；新整理入口的原生确认打开／取消检查通过。没有确认整理、调用真实模型、主动调用官方接口、上传或付费生成，也未提交、推送或发布。七阶段完整目标未完成。

02:33 为此前打包轮次：只完成新包及同包验证，当时未安装；以下打包和回归证据属于该轮，不冒称安装轮次重新跑完全量。

## 本次交付

- 显式“整理上下文”：用户主动发起并原生确认，使用原线程的原生整理完成事件，不以接受回执冒充完成；可停止且不自动重发。完整本机聊天、草稿、附件、方案、素材顺序、参数及官方目标保留。下一次创作重载完整选定 Skill 入口，子资料仍按需读取。
- AI 上下文明示实际模型选择来源及 Seedance 2.5 国内／海外版；与现有精确模型映射一致，未知不猜，查询另一菜单不改变保存的版本。
- 固定 `gpt-6.1-sol`；未迁移业务架构、改变生成参数／审核或重放付费任务。

源码及风险说明见 [显式整理上下文](AI_CONTEXT_COMPACTION.md)。整理本身消耗 API、摘要可能省略细节；没有实测长对话前不承诺节省比例。

## 安装包与身份

`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r15\Xinying-Pro-0.5.0-local.ai-client.15-win-x64.exe`

317,301,841 字节；实际 Authenticode 为 `NotSigned`。构建固定 `--publish never`，只继承必要系统环境，不继承模型、平台或发布凭据。没有绕过系统安全屏障；builder 输出的 signing 阶段不等于签名成功。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `8bfc637321815af289a6b31f22a49d75f24f145fb9f0f989a39e61068bec6920` |
| 包内 EXE | `0c5f6619aebe55ee06ea79884b8c6321e915a5baee6615830e6f1e46dba908d3` |
| 包内 ASAR | `15562c3b93b1a37ad8b44530f8b65f1380fcda9a213baf5c1146b8a9002d4471` |

## 实际验证范围

1. 这次重新跑完全量：228 文件／3,892 项，0 失败／跳过；`test-results/ai-preview-r15-full-20261130.json`，SHA-256 `de54518bd9765333ecf2b671844324805d028e92893d278f8301ec120ba23771`。其中新增4项拒绝不安全／歧义包路径的校验器测试。定向5文件／102项、typecheck、完整构建通过。既有 668.86 kB renderer 单块警告保留。
2. 构建脚本 `test-results/build-ai-preview-r15.cjs` 核对最终全量报告、专用整理／Runtime／MCP传输探针及相关源／编译摘要后才构建；原 `.14` 包和证据未改。
3. 五组同包探针全部通过：媒体、Python、音频、导演、打包音频UI。`verification-usVc36/manifest.json` SHA-256 `c8ac162cf2b3804131e4e3cf54ac43f20712f17419525a7e1239def6ae02a521`。保留8张两尺寸／明暗截图，实际查看1120浅色导演页及1440深色设置页，未见溢出；新整理按钮可见但本组没有点击它，不冒称完整整理UI实机验收。
4. `node scripts/verify-ai-preview-content.mjs test-results/ai-client-preview-20261130-r15`：直接运行本包 EXE Node 模式及本包 ASAR，22个指定编译模块与2个renderer资产匹配当前构建；实际执行国内／海外版本上下文映射及原数值投影。实际运行包内Runtime宿主／退出协调和真实本地HTTP JSON／SSE reset，两类旧socket关闭、新session可用、0自动重放。报告 `content-b46528a5-fd94-4043-b636-dcdb15682850/report.json` SHA-256 `171db8f54151b288a5edd3ddf8033cde6059a9815de25830e620c8cf88cb9bcb`。
5. 新 `node scripts/verify-ai-packaged-context-compaction.mjs test-results/ai-client-preview-20261130-r15`：**实际本包EXE + 本包ASAR服务／桥／SQLite + 同包私有App Server**，不是仓库模块替代。夹具拒绝加载生产main或回退仓库编译模块／依赖，并确认引擎路径来自同包unpacked目录。每个实际加载的编译模块摘要另与当前构建逐一核对。
6. 同包整理探针有六次合成provider调用：warm、reuse、compact、after、compact-abort、recover；一次取得原生完成事件，一次provider进入后显式停止。两个自有引擎进程退出、0活动进程／实际工具调用／意外外网／真实模型／官方请求／付费生成。原消息、草稿／附件、完整方案保存不变，SQLite重开相同，整理后完整合成Skill入口重载，停止后原线程可继续。没有运行完整202文件Seedance20或证明真实摘要质量。
7. 整理报告 `context-compaction-fa24107d-a584-4252-ab61-52566a0f8ecf/report.json` SHA-256 `16eb8aaf2d33b2903d4bb06c07382e15d9f3d6fa2abcb0513bb978598cd69282`。三个同包校验器均核对验证前后安装器／EXE／ASAR身份相同，没有启动生产main或读取安装profile／实际凭据。

以上相对报告均在 `test-results/ai-client-preview-20261130-r15/`。更新的源构建整理探针另保留 attempt `34fd4ac4-096d-4547-9f60-fedf28e79742`，`test-results/ai-context-compaction.json` SHA-256 `bd30d3028eb6fac0c81b3ad089ce25f61c8c7b2699915eef9b908d93ae5319f1`。旧专用探针原始attempt目录保留，不把旧摘要冒称最新文件。

## 安装与回退边界

02:35—02:40 实际安装与检查：

- UI 确认当前输入为空、回复完成；受限只读 SQLite 检查为 0 活动 AI 执行、0 流式消息、0 排队／提交中任务。另一聊天的36字符未发草稿保留，原34条平台 running 任务未触碰。
- 只用正常 Alt+F4 退出，确认实际进程结束，没有强制终止。闭合状态再次核对11张业务／AI表和草稿。
- 新备份目录 `C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-15-20261130-023539-849c69cd`：1,595文件／15,032,931,299字节，逐文件摘要匹配且源清单未变。manifest SHA-256 `b40ee3f38c30032097c3dc6c08055a3056195f0b93e477fb7ba211c83f088e65`。范围是选定托管资料和旧程序，不是完整浏览器profile／凭据备份，没有一键完整还原承诺。
- `test-results/install-ai-preview-r15.ps1` 检查包身份和三份验证记录后安装，退出0；实际安装EXE FileVersion为 `.15`，EXE／ASAR摘要与上表相同，774份托管文件逐字匹配，启动前数据库摘要相同。
- 启动后心影由短暂未连接自动恢复连接，没有代登录或更改权限；实际 AI 导演页显示原3聊天、自动使用 Seedance20、原陶瓷杯v4／两素材及国内版参数。没有更改项目／官方会话或填充工作台。
- 新“整理上下文”仅打开原生提示：核对固定模型、服务地址、API用量和摘要细节风险、保留本机记录说明。第一次按无障碍索引点取消失败，重观察确认框仍在后用 Escape 取消成功；没有再次点整理或接受执行。返回后入口恢复可用、发送仍因空输入禁用，没有残留操作锁。
- 最终只读 `test-results/inspect-ai-preview-r15.cjs after-inspection` 退出0：11张范围表行数、全部非结果表内容、完整草稿及结果payload与安装前相同；结果只发生 `last_seen_at` 观测元数据变化。3聊天／28消息／14执行／1方案／0生成提交，0活动AI／流式／排队提交，34原running不变。未读取settings或凭据内容。

安装记录 `test-results/install-ai-preview-r15/installation-record.json` SHA-256 `e0e7572287d427505dd2a3854fb3c34f1b449c4ced0f9fc4b990c27d5476da09`；四阶段报告 `test-results/ai-preview-r15-{preclose,closed,postlaunch,after-inspection}.json`。最终报告 SHA-256 `0eeaf2cf7586a6307aaaaf3cadbcc3cf2aed66d0315c58c1eae8fcdc93c6066d`。本轮没有修改产品源码、重新打包或重跑全量。

这只是 Windows 未签名本地体验包。真实长对话整理及其完成／停止、摘要连续性／同条件耗时和Token对比、真实官方上传／审核／等效参数／回执与结果闭环、完整恢复、Mac实机和外部Codex关闭时的独立运行仍未完成。生产原生确认仅实际打开／取消，不等于接受后真实整理通过。既有官方空活动上下文和文档拒绝没有新证据证明解除；未擅自新建／切换官方会话、借用外部身份或重复提交。
