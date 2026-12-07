# 本地 AI 体验版 .14（已安装，局部实机验收通过）

2026-11-30 02:00（北京时间）更新。`0.5.0-local.ai-client.14` 已原位置安装并启动，实际 EXE FileVersion、安装摘要和界面版本均已核对；保留 Runtime 子进程归属／安全退出保护、请求统计／按需方案上下文及 MCP 重连隔离。没有强退、提交、推送或发布。以下包内测试为此前打包时记录，新增安装和真实模型证据单列，不混为一次测试。

## 包内变化

- MCP reset 中断旧 JSON／SSE 连接，初始化／令牌／响应异步边界核对连接代际；入队时绑定连接，迟到响应和旧队列不能串入新 session。
- 不自动重放上传或付费生成；回执未知仍保留提交意图，不能把断线当作服务端没有执行。
- 固定模型仍为 `gpt-6.1-sol`，不更改项目、会话、素材顺序、参数、审核或原生费用确认。
- 不声称已修复真实官方 `active_context:null`。本轮仅复核当前官方工具描述与源码，`get_current_context` 继续原样传入保存的引用；没有调用外部 IdeasWork 身份或任何真实官方接口。

源码与红绿测试详见 [MCP重连请求隔离](OFFICIAL_MCP_RESET_SAFETY.md) 和 [Runtime生命周期](OFFICIAL_RUNTIME_LIFECYCLE.md)。

## 本地安装包

`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r14\Xinying-Pro-0.5.0-local.ai-client.14-win-x64.exe`

317,297,748字节，实际 Authenticode 为 `NotSigned`。构建固定 `--publish never`，未关闭或绕过系统安全功能；builder 的“signing”进度不是已签名证据。正式版本字段未改。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `fe109cbce5aca4b226d3d0b11e2cf928e88b6cbbf4617f692169ce1131912be0` |
| 包内EXE | `eeb409b727f1cc9abdc70b3f57b199f419ef2080e7bfaf406b66d7dfa1d67ee8` |
| 包内ASAR | `e1069320ecc0a9b42551e4818a74f2db5172180c0fe4db4adc33b318d8f56e8c` |

## 实际验证

1. 生产源码在打包前已通过225文件／3,836项全量、类型检查与构建；本轮没有新增生产修改或冒称重新运行整套测试。构建脚本 `test-results/build-ai-preview-r14.cjs` 核对该全量报告摘要、所需用例及 Runtime／传输原生探针源码和编译摘要后才运行，只继承必要系统环境。
2. 五组同包探针全部通过：媒体、Python、音频、导演和打包音频UI；实际私有引擎、媒体／Python及原生模块在隔离目录执行，不使用安装账号。证据 `test-results/ai-client-preview-20261130-r14/verification-vaTVhS/manifest.json`，SHA-256 `8d50f29bcc51072d3b0dcb2a88666bd87521d610819dfd6916ea8409a91c9def`。保留8张明暗／两尺寸截图，其中两张实际查看，布局正常；设置截图使用合成API配置。
3. 新通用探针 `scripts/verify-ai-preview-content.mjs` 直接调用**本包 EXE 的 Node 模式与本包 ASAR 模块**，核对17个编译模块和2个renderer资产；实际执行纯数值投影／固定模型、宿主显式exit、UTF-8分段、Runtime超时排空与退出协调，合成下层PID消失后才返回，不先释放子进程。
4. 同一探针另由本包 EXE 加载本包 transport，在真实本地HTTP JSON／SSE半包上验证reset关闭旧socket、后续显式请求使用新session，旧／新各一次调用，无应急放行和自动重放。不是仅检查模块包含某段文字。
5. 内容报告 `test-results/ai-client-preview-20261130-r14/content-16f3e4c2-c112-4cba-8232-340faef36a42/report.json`，SHA-256 `a068e161d282cde248fc957b5bcaa8a0e730e56b8c249f6bf3bf0ea368478a1b`。两组验证前后安装器、EXE、ASAR身份相同，没有启动生产main或读取安装profile／凭据，真实模型／官方／付费调用均为0。

首次内容探针因新通用夹具的临时目录前缀不符合既有子夹具的明确保护断言而失败，记录保留于 `content-209976fc-8e88-4bec-badd-748d732d91ce/attempt.json`。仅修正新夹具使用既有允许前缀，没有删除保护、改变产品代码或重打安装器；再运行实际同包检查通过。不能将首次失败描述为产品已修复的故障。

## 实际安装与数据保留

确认输入为空、回复完成、0条活动AI执行／流式消息／排队提交后，通过正常窗口关闭退出`.11`，确认进程消失，没有强退。先备份并核对，再安装，安装器退出码0；安装后启动`.14`，冷启动短暂连接状态随后自动恢复为“心影已连接”，没有操作登录或权限。

- 备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-14-20261130-015131-cf6da0cf`。1,595文件／15,032,852,285字节，源／副本逐文件摘要一致、备份完成时源清单未变。这是关闭程序后的选定托管数据和旧程序备份，不是完整profile／浏览器凭据备份，也没有承诺自动恢复。
- 安装后启动前774份托管文件摘要及数据库摘要不变。启动后和只读界面检查后，11张范围表的行数／数据、其他草稿及原有34条running记录保留；结果表只排除正常更新的`last_seen_at`观测字段，实际内容摘要相同。
- 安装记录：`test-results/install-ai-preview-r14/installation-record.json`；保留证据：`test-results/ai-preview-r14-{preclose,closed,postlaunch,after-inspection}.json`。
- 实际界面确认完整Seedance20自动选择、原陶瓷杯对话、方案v4／两张图顺序／国内版菜单／6秒／4:3／1080p／MP4／数量1保留；文件面板正确指向本机验收目录，显示项目读写和已允许云端分析，没有改变权限。

## 安装后一次真实模型只读采样

在原陶瓷杯AI对话追加一次明确限定的本地只读请求，固定`gpt-6.1-sol`。仅一次`get_generation_context({includeWorkbenchDraft:false})`，真实工具返回完整已存manifest／原目标／v4，且`workbenchDraftIncluded=false`、project仅含id；没有文件内容读取、技能读取、图片查看、脚本、官方查询、方案修改、填入工作台、上传或生成。2条`generation-plan-source`记录是既有来源权限／路径／stat核对，不是重新读取图片给模型。

实际完成11,557ms，模型请求2次／工具1次（工具8ms）；服务返回累计输入133,102 Token，其中缓存65,666，输出217。请求结构观测2次，累计648,310字节、峰值327,320；其中指令82,562、消息249,116、工具声明63,090、历史工具返回206,164、其他输入44,283字节。字节不是Token；缓存是输入子集；这是已有长历史真实采样，不是同条件新旧基准或账单核验，不能宣称已实现整体省Token／提速。

只读数据库和该Pro线程新增记录检查通过：原消息／执行完整保留，仅新增本轮2消息／1执行；方案、工作台、来源文件摘要、其他对话、任务和AI生成提交不变。`test-results/ai-context-live-r14-after.json` SHA-256：`23ba686ffecfa742b009507a706b2a1a18df879fa7932d21c10188fd3e0e8b1a`。首次新检查器错误要求权限审计行数不变而失败，原因及修正保留于`ai-context-live-r14-inspector-initial-observation.json`；随后要求逐项准确匹配两张来源的既有权限核对，未重发模型请求或改变产品保护。

本轮还发现表达缺口：UI按现有模型名映射为国内版，真实AI回复却称返回未明确国内／海外；尚未把该问题当作修复完成，后续应显式暴露既有版本映射，不依靠模型猜测，也不改变实际模型。

## 未完成边界

旧`.12`／`.13`包及证据保留。本轮没有新的生产代码修改或重打包，没有再次全量回归。备份／安装／本地只读采样不等于所有七阶段实机验收完成。

真实官方会话／文档权限仍待确认，上传、审核、等效参数、任务回执及结果闭环、真实新旧同条件效率基准、完整恢复激活、macOS实机、外部Codex关闭时的独立运行等完整七阶段缺口均保留，目标未完成。安装包是Windows本地体验版，不是正式发布或Mac安装包。
