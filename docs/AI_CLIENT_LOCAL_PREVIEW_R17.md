# 本地 AI 体验版 .17（已安装并启动，完整目标未完成）

## 2026-11-30 07:48 安装补记（北京时间）

- 用户明确回复“安装”后，检查实际 `.15` 和托管引擎均已退出；没有强退程序。先以只读 SQLite 核对 11 张业务／AI 表，完整性正常，0 活动 AI 执行、0 流式消息、0 排队／提交中任务，原 34 条平台 running 任务未触碰。
- 新备份位于 `C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-17-20261130-074432-433d4c76`，共 1,597 文件／15,033,893,965 字节（776 托管资料＋821 旧程序文件）。逐文件源／副本 SHA-256 匹配，备份完成时源清单未变；manifest SHA-256 `d997f2ce4cc9282e1616e793866f9b3e8f8da0c8ff68422d470c038e19751ae8`。选定托管范围含明确命名的私有引擎历史数据库，不含浏览器配置、凭据、外部原件等，不是完整 profile 备份或自动恢复验收。
- `test-results/install-ai-preview-r17.ps1` 先核对本页五组同包报告及安装器／EXE／ASAR 身份，再原位置静默安装，退出 0。实际 EXE FileVersion 为 `0.5.0-local.ai-client.17`，EXE／ASAR 与本页包内摘要一致。启动前 776 份托管资料逐文件字节不变，数据库摘要与 11 表内容均不变。
- 首次备份前门禁因 PowerShell 将 JSON 时间自动解析为 DateTime 后再次按本地字符串解析，误判证据已过期，安装器未运行、备份未开始。仅修正本次安装脚本使用保留时区的 DateTimeOffset 计算，未改产品源码／包或放宽空闲条件；原拒绝记录保留在工具输出。
- 使用 Windows Computer Use 打开实际安装版，并只读查看总览、AI 导演及 API 设置。更多菜单实际显示 `.17`；原聊天、陶瓷杯方案 v4、两素材顺序和原项目／对话 ID 保留，固定 `gpt-6.1-sol`、API 已配置、随包引擎 `0.172.0`、`seedance-20 v6.6.0` 启用均可见。初次启动短暂显示登录，随后自行恢复“心影已连接”；没有代登录、改权限或重新授权。
- 启动后再次只读核对 11 表：3 聊天／35 消息／18 执行／1 方案／0 生成提交；完整草稿和非结果表内容不变，结果仅 `last_seen_at` 观测元数据变化，原结果 payload 不变。`test-results/ai-preview-r17-{closed,prelaunch,postlaunch}.json` 为三阶段证据；最终报告 SHA-256 `cf165b91db2afa45a48439440bba2f8d2434886ac448fad868aab4679816cf75`。
- 安装记录 `test-results/install-ai-preview-r17/installation-record.json`，SHA-256 `0912ece045c4dae1808b00efc6eac8a7173c7adcdcabd1c949f7e4c44a293220`。没有重新构建／重跑全量、调用真实模型、主动检查或恢复官方上下文、上传、提交生成、提交 Git、推送或发布。Computer Use 只用于安装后实际窗口检查；这些证据不证明官方原对话已恢复或生成闭环通过。
- 本次只解除本地安装依赖。原上下文恢复／独立回读及接口权限、真实上传审核／等效参数／回执／结果、真实同条件速度／Token、完整恢复、Mac 实机及关闭外部 Codex 后的独立使用仍待完成；完整七阶段目标没有标记完成。

以下为 03:50 打包轮次原记录，当时尚未安装；“未安装”和实际 `.15` 状态仅描述该历史轮次。

2026-11-30 03:50。完整七阶段目标继续 active；本轮推进最新源码的本地交付，不关闭或覆盖实际运行的 `.15`，不提交、推送或发布。

## 包含的最新增量

- 包含 `.16` 的显式“恢复原对话…”及之前的 AI／Skill／文件工作区能力。
- 新增清楚区分“本地草稿”与官方项目／会话 ID，完整绑定信息默认收起，会话操作固定可见；旧方案及原批次分别展示自己的身份。详情见 [生成目标名称与绑定](AI_GENERATION_BINDING_LABELS.md)。
- 没有改写用户的绑定、方案、提示词、素材顺序、参数、任务或请求编号。名称说明不能代替官方活动会话检查，也不会自动恢复或新建对话。

## 本地安装包

`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r17\Xinying-Pro-0.5.0-local.ai-client.17-win-x64.exe`

安装器 317,304,041 字节，构建进程退出0。实际 Authenticode 为 **NotSigned**，builder 的 signing 日志不是已签名证明。仅本地体验；本地版本的正式渠道自动更新继续禁用，未上传 GitHub。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `11debafd9d5c8392e4d118caca2cb09b514947ffe2c24af990349c9c66b9a81e` |
| 包内 EXE | `4fcade5fb949cb5bdde5a0bf0a350fec84e5fcba6aef56decdb13e43b8f71ba0` |
| 包内 ASAR | `0d83bff47faabe44050c2f0e13e9813ff1f744fd55ce86dc466f9810c1016d2b` |

全部包内探针完成后再次核对上述三项，身份保持不变。未执行安装器或生产 main；没有读取实际安装 profile、密钥或外部认证。

## 构建前的证据门禁

`test-results/build-ai-preview-r17.cjs` 固定 `--publish never`、独立新目录及系统环境白名单，拒绝覆盖既有包，并验证：

- 沿用并精确核对最终全量 **233 文件／3,975项**、0失败／待定的报告 `ai-generation-binding-full-r2-20261130.json`，SHA-256 `601358715822bd873b085bcb233322c9564dc641522fd414da25cfe3c35c8dbd`。本轮没有宣称重新运行全量；没有改产品源码或测试。
- 新跑安装包校验器定向 **2 文件／37项**，0失败／待定：`ai-preview-r17-verifiers-20261130.json`，SHA-256 `6480617b327ed543ca6aa80f69ec6a7c829d416ab541772bb778a4e60f0e30db`。
- 原生 Runtime／HTTP reset 的既有证据源摘要仍匹配；不重复冒称新测。
- 刷新与最新源码匹配的私有引擎整理证据：`ai-context-compaction-e61cfafd-b678-49f7-b1da-c597b39877b4/report.json`，SHA-256 `5c3d0a29943e0c387f6574eca74b25d8966c71238454cc51772b82f0ca2547d3`。
- 刷新官方设置、原会话恢复、目录、工作台会话、批量提交及回执丢失的**隔离** UI 证据：`official-mcp-ui-2169cc94-bb51-468c-aeef-37a9e61e6be2/report.json`，SHA-256 `bb25cbdbfa7adf13c36f997668b17803945e72777c8b8679794ea16789a638fc`。实际宿主退出0，SQLite重开一致；OAuth／MCP／上传／原生确认均为替身。
- 刷新执行明细 UI／实际私有引擎／合成 Responses 证据：`ai-execution-ui-9b8159ff-a6b3-4fe8-a358-ecd26bcb748d/report.json`，SHA-256 `f91330b68664226eb0b39972dcf4b5d46b15dbd9cbdd3193a30bf50031ae541c`。不是实际 API 能力或动效质量验收。
- 最新目标目录 UI 的15项输入与截图摘要仍匹配，两个隔离宿主退出0，不复用旧编译资产作当前证明。

门禁保存 **1,040个源／测试／脚本／配置／编译输入**的摘要，构建结束后及同包检查时保持一致。包内另逐项核对全部 **363个 dist／dist-electron 文件**，包括封面、Logo、最新绑定帮助模块，均与本次构建字节一致。

`compiled-identity.json` SHA-256 `bdc22672d24d64ef30e74f79075da813e66a3baf2251f4fbe3e71e7b1bb737f6`；`build-gate.json` SHA-256 `3e3e843ad1d6178006c4e4150269d73caa617ea6020db9b878252852968900e4`。两个报告位于本包输出目录。

首次额外全文件核对脚本误将 `/` 传给 Windows `@electron/asar.extractFile`，报封面不存在；直接列出 ASAR 后确认封面实际存在。只修正验证器为原生路径查询，重跑363文件均通过，未修改安装包、产品代码或降低比较范围。失败命令保留在本轮工具记录；不能把它说成真实封面打包缺失后已修产品。

## 同一安装包的五组验证

以下相对路径均在 `test-results/ai-client-preview-20261130-r17/`。

1. `verification-6IWSr1/manifest.json`：媒体、Python、音频、导演、打包音频UI五个子探针退出均0。SHA-256 `da4543b6bbd4b0de7ba9f86474053c343d6a84f19b3e25dd4043288bc9f6d774`。保留8张明暗／尺寸截图，实际查看1120浅色导演页和1440深色设置页。使用同字节临时宿主＋原ASAR，不是安装后真实启动。
2. `content-5f9c2ad0-f969-4d3b-a6b8-0338f900b379/report.json`：实际EXE Node模式、28模块及renderer匹配，实际包内原会话恢复服务＋合成SQLite、国内外版上下文、数值统计、Runtime排空／退出和真实本地HTTP JSON／SSE reset通过。SHA-256 `b1f877a6d0b51478f19ab798925f468bbec51403a3827962aa986e7696ea86e1`。
3. `context-compaction-8ad69b63-ce9e-49b0-a431-b56077031dab/report.json`：实际ASAR／同包私有引擎，6次合成Responses；整理完成、provider入场后停止、原线程继续、完整合成Skill重载及本地数据保留通过。2个自有引擎进程结束，0遗留进程。SHA-256 `7e5bd810a04f13f3df881b3391fe593b560e72452a6d4674f668a04bfbea275b`。
4. `upload-7bc961bd-7277-4a51-9dfd-b5a87106d53d/report.json`：实际包内上传／适配器／核心模块和同字节隔离Chromium，真实CDP本地路径交接 **18图／134 MiB** 及单文件 **51 MiB**；顺序、字节、提示词保留。实际交接后回执丢失只派发一次、不重放；大文件原生交接不可用时不退回payload。宿主退出0、SQLite重开。SHA-256 `b0075e164608e2aff0cf2c44bb349ecfbec371ef1bb9a66123aac8aee2ad035c`。

大上传素材是填充测试文件，网页DOM／审核／参数确认／生成回执为替身，不能冒称真实媒体审核或官网接收。整轮0真实模型／官方／上传／付费生成请求。

5. **04:20旧功能补验**：`business-regression-2606ce0a-4ccb-4d58-ab4e-90558c4a17d9/report.json`，SHA-256 `bf9313c6685f19922c32f9abb1f27af5b44773d84d4cd04dac829298eef27933`。同字节隔离宿主＋原ASAR的结果原文件导出、独立收藏、拖选、重新编辑取消、竖屏图片／视频两尺寸／两主题、公共人像隐藏与排序／删除取消、混排草稿重载及SQLite重开通过；宿主退出0，8张最终截图保留并查看4张。真实服务／删除／生成均0，不是官网或实际安装验收。重新只读核对1,040输入与363包内编译文件未变；没有改产品源码、重打包或重跑全量。完整方法、失败记录和限制见 [同包旧功能回归补验](AI_PACKAGED_BUSINESS_REGRESSION_20261130.md)。

## 安装与剩余验收

- 当前实际安装仍为 `.15`。本轮没有退出、备份或覆盖它；用户“目录好了、看下”只用于核对工作区，不当成安装或切换官方会话的同意。
- 安装前仍需用户保存退出，再检查空闲、重新备份选定托管资料和旧程序、核对包身份。旧备份不是完整凭据／浏览器profile备份，不能承诺一键全量回退。
- 官方最后一次真实检查返回 `active_context:null`，没有证据证明已解决，也不能推定会话被删除或授权过期。新入口只在明确确认后尝试恢复原绑定，不按本地草稿标题改目标。
- 原项目／会话恢复与接口文档权限、真实上传／审核／等效参数／回执／结果、同条件速度和Token对照、完整恢复激活、Mac实机及关闭外部Codex后的独立真实使用仍待完成；不能用本轮隔离验证替代这些要求。

完整目标没有缩减，没有标记完成。本地包已就绪，但并不表示官方完整生成闭环已经验收通过。
