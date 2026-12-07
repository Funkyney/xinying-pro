# 纯 MCP Windows本地目录包及边界

以下“前阶段”均为历史记录。根目录共享的 `test-results/pure-mcp-preview-startup.json` 和 `ai-packaged-conversation.json` 只指向最近一次验证，不能用其当前内容证明旧包。新阶段以各包目录的静态报告、独占引擎 attempt 及本阶段探针汇总中的实际指纹为准。

## 最新备好目录包：model-queue-final（未切换）

2026-12-03：`test-results/pure-mcp-preview-20261203-model-queue-final/win-unpacked/心影Pro MCP 体验版.exe`。版本1.0.0；模型选项读取现在有界等待及同模式合并，保留身份／会话隔离、原设置和提交引擎。全量6,576通过／0失败／7原有跳过，494编译文件＋3 Skill一致。

EXE SHA-256 `6b6f3d935adfc4c5a7ebcb414fd450c1dae590e66803b6a1df2bead05159b6b4`；ASAR SHA-256 `356eb28024cdaa0e22e1c5841f17cd5607e06f62f6d4fbe83de11818981aadf9`。实际包选项／历史界面、外部MCP／CLI、四次生产main隔离启动恢复、私有引擎合成工作流及拖拽／上传源哈希／请求摘要链路通过，固定`verification-evidence.json`列出8份报告。详见[本轮证据与边界](PURE_MCP_MODEL_READ_QUEUE_20261203.md)。

当前用户仍运行下方已安全切入的plan-drag-final，本轮未关闭、重载、热改或切换。新包没有本人OAuth／真实新生成或Mac实机证据；没有提交、推送或发布，完整目标未完成。

## 当前运行目录包：plan-drag-final（已安全切换）

2026-12-03：`test-results/pure-mcp-preview-20261203-plan-drag-final/win-unpacked/心影Pro MCP 体验版.exe`，版本1.0.0。补齐真实鼠标任意重排、手柄上下键直接排序及跨修订手势保护；保留旧上移／下移、提示词引用预览和替换。最终全量6,560通过／0失败／7原有跳过，494编译文件＋3 Skill逐字节一致。

EXE SHA-256 `3ac0429b6347c3068bc334c8c892f2d6ed41279fb500e8bf8b41ff07653e4688`；ASAR SHA-256 `7e6f5678a534b1110e5ef4d1906ea40ec97807ae60b3be2c46a598702b803337`。实际包拖拽／取消／键盘／替换→上传源哈希→请求摘要、历史界面、四次隔离启动恢复、合成AI／Skill、四类授权故障及媒体／Python探针通过。固定汇总在包上一级`verification-evidence.json`，详见[本阶段报告](PURE_MCP_PLAN_DRAG_ORDER_20261203.md)。

2026-12-03 10:28收到本轮新的退出确认后，已正常退出旧体验版、离线校验备份并启动此包。原授权／API／Skill、6项目／8任务保留；真实模型连接、3条指定会话历史、386项结果列表及2263369受理快照／顺序／摘要保留核对通过。没有新生成或重新OAuth本人流程验收；不把旧回执保留冒充新回执。正式版未动，未安装、提交、推送或发布，完整目标未完成。详见[换包与实测](PURE_MCP_PLAN_DRAG_LIVE_SWITCH_20261203.md)。以下“当前用户窗口／未切换”均是此前阶段的历史时点。

## 先前目录包：history-queue-final（未切换）

2026-12-03：`test-results/pure-mcp-preview-20261203-history-queue-final/win-unpacked/心影Pro MCP 体验版.exe`，版本1.0.0。新增生成记录通道有界等待／相同在途读取合并；不更改官方参数或业务路由。全量6,551通过／0失败／7原有跳过，494编译文件＋3随包Skill一致。

EXE SHA-256 `80f02230532f736a541bc06e6357f867649666be6b619eff43796fc98df8b190`；ASAR SHA-256 `e391e07774f5655201579b3e46821f12efbe327bdc79b396f834a8a5de3a4155`。固定汇总 `verification-evidence.json` 与启动证据在包上一级；实际包历史界面、方案替换／按钮重排到请求摘要、私有引擎合成工作流、四次隔离生产main启动恢复、媒体／Python探针通过。合成平台／模型／文件选择不计作本人OAuth、真实付费生成、拖拽或Mac验收。

当前用户窗口仍为下方profile-consistency-final。未重复使用旧退出确认关闭它，未安装、推送或发布。首次DLL占用失败目录不作为交付。完整证据及边界见[历史查询并发阶段报告](PURE_MCP_HISTORY_READ_QUEUE_20261203.md)。

同包追加验收：实际OAuth过期检查／HTTP传输、worker和四个诊断界面的合成故障注入通过，109项相关测试通过；未发送的请求不残留虚假发送状态，可能已发送的原请求恢复不重投。包内 `auth-fault-verification-evidence.json` 固定报告；二进制不变，不为验收脚本重复打包。不是实际远端撤销授权／真实网络断线或Mac验收，见[本阶段证据](PURE_MCP_PACKAGED_AUTH_FAULTS_20261203.md)。

## 此前用户窗口：profile-consistency-final（当时已安全切换）

2026-12-03 02:55：用户明确退出后已离线备份体验版SQLite，启动 `test-results/pure-mcp-preview-20261203-profile-consistency-final/win-unpacked/心影Pro MCP 体验版.exe`。版本1.0.0，494编译文件＋3随包Skill仍逐字节一致。下方“尚未切换”属于此前历史时点。

App自身授权／Runtime、原项目会话、API配置、完整Seedance20和本地项目任务保留；新包实际gpt-6.1-sol连接验证通过，原2263369受理证据、素材顺序与快照摘要保持，未重提。官方原生工具16项真实发现通过。证据、备份路径与未完成范围见[当前验收状态](PURE_MCP_CURRENT_BLOCKERS_20261203.md)。没有覆盖正式版、正式安装、提交、推送或发布；这次换包不代表最新包新增生成场景或Mac验收已通过。

## 最新运行证据与源码增量（未更换用户窗口）

2026-12-03追加：用户批准原生生成确认后，原双图方案已取得正式任务 **2263369**，单次提交、顺序／参数／自动图片审核及原执行目标匹配；客户端分段合计1,625ms，素材为此前确认上传的复用。见[真实完整链路报告](PURE_MCP_AI_PLAN_ACCEPTED_20261203.md)。下方“尚无回执”均为该原生确认前的历史时点。新增 AI 活动信号与素材引用别名同步已进入以下新本地目录包，但不曾热改／重启当前 native-tools 用户实例。

在同一运行实例追加真实 Seedance20 独立文本创作，14.433 秒产出英文提示词。用户随后批准独立两图目录的真实原生权限；实际 gpt-6.1-sol＋完整 Skill 完成两图读取、官方选项／目标核实和可编辑方案保存，53.941 秒、11 个请求全部完成。revision 1 的场景／人物顺序及原参数逐项校验通过。只请求一次原生“确认上传并生成”，代理不代点，尚无该方案正式受理回执。固定执行证据见[实际API与Skill报告](PURE_MCP_AI_CONNECTION_AND_QUEUE_20261202.md)。

用户已在 native-tools 体验版配置自身 API，公开 IPC 的真实连接验证通过，没有复制其他客户端身份。独立工作区许可已由用户批准并由公开 IPC 读回；不是代理代填许可。两图到正式回执仍未全通过。另完成官方通道忙时新任务保留排队的修复，358相关及全量6,489通过／0失败／7原有跳过；新包已完成，未装入当前窗口。详见[实际API与排队阶段报告](PURE_MCP_AI_CONNECTION_AND_QUEUE_20261202.md)。下方先前“API未配置”是对应历史时点，不再代表当前状态。

## 最新目录包（数据目录一致性，尚未切换）

后续同包增补：实际包内方案界面的人像替换／按钮重排、保存重载、三次合成上传到两条合成回执通过；逐项核对源SHA、实际上传字节、请求素材编号及不可变快照摘要。独占attempt `d76b7451-91a6-44c3-995e-b2f4c49e7b55`；37项门禁通过，包指纹未变，没有新增云端生成或切换用户实例。见[包内方案界面报告](PURE_MCP_PACKAGED_PLAN_GESTURES_20261203.md)。

2026-12-03：`test-results/pure-mcp-preview-20261203-profile-consistency-final/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。包含此前修复及 MCP 与主程序共用数据目录解析；保留旧默认路径，不迁移用户数据。同时修正 Mac 验收子进程的 HOME／appData 隔离，未声称 Mac 实机通过。

全量 **6,533通过／0失败／7原有跳过**；494编译文件＋3 Skill一致；本包实际生产main临时AppData四次启动退出／防重恢复通过，媒体、Python及私有AI引擎合成探针通过。

EXE SHA-256 `ceb1c905030954f6aeced1cc5d78d5fe7272fc12fbc58bac95e44cdf05df5dc0`；ASAR SHA-256 `64442a6af2159b7df0a73c630cc750c21c16b958257b6178f389f26aa45f7207`。包目录上一级保留本包固定启动与汇总证据。

首次独立目录打包出现Python DLL `EBUSY`，按失败保留，未交付；之后换新目录成功。没有重建原生依赖、切换用户窗口、安装、提交、推送或发布。详见[本阶段报告](PURE_MCP_PROFILE_CONSISTENCY_20261203.md)。

## 前阶段目录包（AI 活动信号＋素材别名顺序，尚未切换）

目录：`test-results/pure-mcp-preview-20261203-ai-plan-alias/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。含此前迁移与本轮修复。全量 **6,517 通过／0 失败／7 原有跳过**，类型检查／构建及标准编号／别名两个独立 GUI 方案同步探针通过，具体边界见[本轮报告](PURE_MCP_AI_PLAN_ACCEPTED_20261203.md)。

- EXE SHA-256：`9fd8530cbb4eb008c2b5679109cdb86fdd5725bb924e2907bbbc1256946a98c2`；ASAR SHA-256：`3f9de61b54eab0e4829b93405f494c17c3b8057f0e44a2c28411bcdcc917cacf`。
- 包目录上一级 `pure-mcp-package-audit.json` 核对 494 编译文件＋3 Skill 一致；后续跨平台工具重核增加平台字段，固定 `cross-platform-static-evidence.json` SHA-256 `733556cc8896adc3fd38c23a8bfa00b681b4bdeace7d48b7cc7305b2ef804158`，二进制不变。
- 同目录独占固定报告 `startup-accepted-restart-evidence.json`：SHA-256 `e6ffc12d8f971282b5a25182914589e7b51545aa55c16ff24599d5d4cdcc7799`。实际包生产 main 在临时 AppData 四次正常启动退出、CLI／MCP、批次去重和受理／未知／取消恢复通过，网络／外部 profile 访问／浏览器自动化加载均为 0。
- `npmRebuild:false`、`publish:never`；不重建原生依赖。没有切换当前用户窗口、安装、提交、推送或发布。不把隔离探针当作此新包真实 AI／OAuth／付费生成或 Mac 验收。

后续仅验收工具改动：补齐Mac包路径／隔离原生宿主复制，22项定向和本同包Windows四次启动通过。固定 `cross-platform-windows-final-evidence.json` SHA-256 `4dfb5e3acb834b777adad5a209936166511141496dabc5640326806088d87c48`；当前没有Mac包或原生Mac通过声明，详见[跨平台工具报告](PURE_MCP_CROSS_PLATFORM_VERIFICATION_20261203.md)。

## 前阶段目录包（通道排队＋上传原子确认，未切换）

目录：`test-results/pure-mcp-preview-20261202-queue-admission/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。包含上传原子确认及官方通道占用时队列等待修复。358 项相关、全量 **6,489 通过／0 失败／7 原有跳过**，类型检查及构建通过。

- EXE SHA-256：`94edd0e41d2cfb54399cd6b228d360e784568f4d789add9197681a501d5927a0`；ASAR SHA-256：`2cc75dde929019c5034dda2ad85d44a0472d49b216c5db57e23a4178e13d2912`。
- 包目录上一级 `pure-mcp-package-audit.json` 核对 494 编译文件＋3 随包 Skill 字节一致，独立身份／profile、不含凭据、禁用更新及外部 Codex 写入。
- 同目录 `pure-mcp-preview-startup-frozen.json` 固定本包真实生产 main 在合成临时 AppData 四次正常启动退出、包内 CLI／MCP 和已受理／未知／取消恢复检查，网络、外部 profile 访问和浏览器自动化加载均为 0。报告 SHA-256：`da6c2482a2a66c059ad215611baa837fd1085865a88404797fd42bdc969d437f`。
- 明确 `npmRebuild:false`、`--publish never`；不重建原生依赖。未切换用户运行实例、不安装、不推送或发布，不将探针当作本包自身真实 AI／OAuth／付费生成或 macOS 验收。详细边界见[阶段报告](PURE_MCP_AI_CONNECTION_AND_QUEUE_20261202.md)。

## 前阶段目录包（上传原子确认，未切换）

目录：`test-results/pure-mcp-preview-20261202-upload-atomic/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。修复普通生成／独立审核上传缓存与 pending 分两次保存的中断窗口；334项相关、全量 **6,485通过／0失败／7原有跳过**、类型检查和构建通过。494编译文件＋3随包Skill一致，实际生产main临时AppData四次正常启动退出、CLI／MCP及重启恢复探针通过。不重建原生依赖、不发布。

EXE SHA-256 `c92a67f2c68790fe447205b769dbbe2c8068cab61e9154e5fb19f33a93b7a746`；ASAR SHA-256 `c80307d29fc43d760458b6b0456196105483657954d8c3bf4bf38358faac4dc3`。没有退出、重启、热改或替换用户仍运行的 native-tools 体验版。详细范围、证据和未完成项见[本阶段报告](PURE_MCP_UPLOAD_ATOMIC_20261202.md)。

## 当前用户体验版（原生工具目录，已实际切换）

目录：`test-results/pure-mcp-preview-20261202-native-tools/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；本次用户保存退出确认后，旧体验版正常退出并仅备份其 SQLite，再实际启动新 EXE。原 App 自有官方授权、Runtime、五草稿、七任务和完整 Seedance20 保留；正式版未改。

- EXE SHA-256：`32f96c4793664b51386a1c5b4b63124c07dff410ed0d0293360b54b7172c5a66`。
- ASAR SHA-256：`c5880bca2e549e65a78e1a67377314f29a0697c6c29c68e62c2fabc95906cb66`。
- 补齐 MCP `tools/list` 原生协议发现，完整分页，固定元数据脱敏，禁止隐式执行。127 项相关、全量 **6,472 通过／0 失败／7 原有跳过**，类型检查／构建及源码隔离 UI 通过。
- 494 编译文件＋3 随包 Skill 一致，包内实际生产 main 在临时 AppData bootstrap 四次正常启动退出，旧浏览器自动化加载、网络、外部 profile 访问为 0；CLI／MCP 与已受理／未知／取消的持久恢复通过。明确不重建原生依赖、不发布。
- 实连读到 16 项原生工具；结果库界面显示“我的生成6”“项目素材库378”，首批120卡可继续加载。三条已知生成记录的原参数、有序素材和不可变重新编辑绑定完整。完整旧会话和收藏映射仍未完成。
- AI 公开状态仍为未配置；完整 Seedance20 启用、202 文件、缺引用0。真实AI／Skill创作需要在此体验版“更多 → AI 导演 → API 设置”配置自身API，未复制其他应用的密钥。

备份、首轮安全中止原因、固定包／切换／实连证据、缩略图加载观察边界及未验收项见[本阶段报告](PURE_MCP_NATIVE_TOOLS_20261202.md)。之后未重启或热改当前实例，完整目标仍未完成。

## 前阶段隔离体验包（生产入口纯 MCP，已实际切换）

目录：`test-results/pure-mcp-preview-20261202-production-composition/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**，已在用户本次保存退出确认后启动；原 App 自有官方授权／Runtime／项目与会话保留，正式版未动。

- EXE SHA-256：`541bdb388c57f58479fa8dfad3b7c9972934dec7392173b13e91558473770f0f`。
- ASAR SHA-256：`d50d5145a72e622b09b50476902dc8a299c7165738ad5b105362d026ed6e9a02`。
- 删除生产 main／IPC／worker 对旧浏览器适配器的运行时依赖；手动原网页 WebView 保留。423 项相关、全量 **6,443 通过／0 失败／7 原有跳过**，类型检查／构建通过。
- 492 编译文件＋3 随包 Skill 一致，包内实际生产 main 四次启动／正常退出，旧浏览器自动化加载尝试为 0；持久恢复、媒体／Python／真实私有引擎配合合成提供方探针通过。不重建原生依赖、不推送发布。
- 完整 Seedance20 6.6.0 已通过真实原生文件夹选择导入此用户体验版，202 文件／48 目录与原件完全一致，启用且无缺引用。未运行其中脚本，原件未改。
- 新版实连只读同步到 384 条历史结果，三条已知生成记录的原参数／素材顺序／重新编辑绑定完整。完整旧会话和收藏映射仍待核实。
- 体验版 AI API 仍未配置，不能把技能导入或合成引擎探针当作真实 AI／Seedance20 创作验收；用户配置入口是“更多 → AI 导演 → API 设置”。没有复制其他应用或聊天中的密钥。

切换前仅备份体验版 SQLite，之后未重启／热改当前实例。固定启动证据、原件摘要、实际只读结果与全部未验收范围见[本阶段报告](PURE_MCP_PRODUCTION_COMPOSITION_20261202.md)。完整目标仍未完成。

## 前阶段隔离体验包（正式回执原子提交与重启恢复）

目录：`test-results/pure-mcp-preview-20261202-accepted-restart-final/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**，保留前阶段全部迁移，修复已保存正式回执但尚未切换running时退出造成的错误人工状态；旧数据只恢复已完整核实的原回执，不重新入队或CREATE。

- EXE SHA-256：`43f3eb8b1885e24e5948faef77ea63b4a9269da51c8452de029bdf4e7a150fff`。
- ASAR SHA-256：`a2ff5e078fde9a79cbcb42f946107418327958b8a61e40551db620b20a3a4430`。
- 382项相关、全量 **6,440通过／0失败／7原有跳过**（331文件、6,447项、104.03秒），类型检查／完整构建通过。
- 490编译文件＋3随包Skill一致、隔离身份／profile、禁用更新与外部Codex写入、worker零浏览器调用通过。明确不重建原生依赖；首次包的ffprobe复制EBUSY未冒充成功，独立final目录及后续探针通过。
- 生产main临时AppData bootstrap四次启动／正常退出、renderer／preload／IPC／SQLite、包内CLI／MCP及已受理／未知／取消记录的重启恢复通过。包内媒体8.1.3、Python3.14.10、真实私有引擎＋合成提供方／Skill／平台通过；引擎attempt `8b9b7bf9-c10b-41f7-8d88-fc803db2e11d`。

未安装或更换用户实例，未推送发布；不是实际AI／完整Seedance20、官方故障或Mac验收。范围与固定证据见[本阶段报告](PURE_MCP_ACCEPTED_RESTART_20261202.md)。

## 前阶段隔离体验包（目录、会话与收藏声明的只读发现）

目录：`test-results/pure-mcp-preview-20261202-navigation/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**，保留全部前阶段改动，增加独立的有界声明观察，避免把严格投影失败误当作嵌套会话／收藏字段不存在。它不改变任何执行映射或正式契约校验。

- EXE SHA-256：`7abd1e5c4e589684f4da874a541fdd593b6bd7e8d751f188eadcdcdf78e40d43`。
- ASAR SHA-256：`cfe06caa9a596a9944d9aab75a4c1796862543cb237c6ea903c9ac7f8389d6ab`。
- 相关96项、全量 **6,408通过／0失败／7原有跳过**（330文件、6,415项、178.52秒），类型检查／完整构建通过。测试句柄87686与打包42653均exit0，明确不重建原生依赖。
- 488编译文件＋3随包Skill一致、隔离身份／profile、禁用更新和全局Codex写入、worker零浏览器调用通过。
- 临时AppData中真实生产main双启动／正常退出、renderer／preload／IPC／SQLite、包内CLI／MCP及持久批次恢复通过。媒体8.1.3、Python3.14.10、真实私有引擎＋合成提供方／Skill／平台通过；引擎attempt `61abe394-fd34-4a1c-8bd9-5a1a41a54016`。固定汇总 `test-results/pure-mcp-navigation-package-probes.json`。

没有关闭或更换用户仍在运行的preparation-concurrency版；没有真实AI／完整Seedance20创作或Mac实机验收。通过既有公开导入入口打开的真实原生选择器返回取消，Skill仍0，原件哈希不变；没有绕过选择器、改数据库或重试导入。完整官网会话／收藏写入仍待实连核实，详见[本阶段报告](PURE_MCP_NAVIGATION_DISCOVERY_20261202.md)。

## 前阶段隔离体验包（会话选择异步作用域隔离）

目录：`test-results/pure-mcp-preview-20261202-conversation-scope/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**，保留前阶段全部迁移，修复切项目／草稿／会话后的旧保存续发、迟到结果覆盖及 busy 归属；精确已核实会话查询不再依赖显示窗口。仅本地目录包，未安装、未更换用户实例、未推送发布。

- EXE SHA-256：`18a6e5af2c9a37dde58f36c7eaa9c551381e28e66e4270a336c1ad688fb0388e`。
- ASAR SHA-256：`f60be4ea41401f68ff70cbfcb01428ef7f28c539268780f835376b2b0fe092fe`。
- 137 项相关、全量 **6,385 通过／0 失败／7 原有跳过**（329 文件、6,392 项、107.74 秒），类型检查／构建通过。全量句柄 69162 已 exit 0；目录包 94085 已 exit 0，明确关闭 npm 原生依赖重建。
- 486 编译文件＋3 Skill、独立 profile／appId、禁用更新与外部 Codex 写入、worker 零浏览器调用的静态核对通过。
- 实际生产 main 临时 AppData bootstrap 双启动、renderer／preload／IPC／SQLite、包内 CLI／MCP、手动／导演持久恢复及原生退出通过。媒体 8.1.3、Python 3.14.10、真实私有引擎＋合成提供方／Skill／平台探针均 exit 0；引擎 attempt `3e1e1303-e737-483f-8d37-90b88ecd18f7`。固定结果见 `test-results/pure-mcp-conversation-scope-package-probes.json`。

用户仍运行 `preparation-concurrency` 包。公开状态确认其官方连接／Runtime 就绪且空闲，但 AI 未配置、Skill 为 0；未复制其他应用密钥或改动其窗口。完整官网会话映射仍在核实，不以缓存精确选择修复冒充完整目录。真实 AI／完整 Seedance20、各入口实连故障及 Mac 实机仍待验，见[阶段报告](PURE_MCP_CONVERSATION_SCOPE_20261202.md)。

## 前阶段隔离体验包（授权恢复／业务发送边界）

目录：`test-results/pure-mcp-preview-20261202-auth-dispatch/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**，保留前阶段全部迁移，补齐 OAuth 响应安全、明确撤销提示和生成／人像注册“发送前失败”与“发送后未知”的区分。只打本地目录包，未安装、未切换用户运行实例、未推送发布。

- EXE SHA-256：`7aab191c05d2a118372a0522e7a5e5be7b13b904812a2bf139c163e500b2f18e`。
- ASAR SHA-256：`24b8c5fae30f8967ed7cf88c2f7543edc56acf25def8bc10b77277cb9ca6b95b`。
- 486 编译文件＋3 Skill 逐字节核对通过；独立身份／profile、禁用更新／外部 Codex 配置写入、worker 零浏览器调用保持。
- 相关 291 项，全量 **6,358 通过／0 失败／7 原有跳过**（328 文件、6,365 项、180.567 秒）；类型检查／构建通过。全量句柄 75630 exit 0 后才开始原生重建，打包句柄 94106 已 exit 0。
- 本包实际生产 main 的临时 AppData bootstrap 双启动、真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、正常原生退出及手动／导演持久恢复通过；`test-results/pure-mcp-preview-startup.json` 的指纹绑定本包。不是用户 profile 或普通双击／实际 OAuth 验收。
- 媒体 8.1.3、Python 3.14.10、真实私有引擎＋合成提供方／Skill／平台探针全部通过且子进程 exit 0；引擎 attempt `6c8dd022-fe3a-47e4-aff1-f705aa7d98b3`。探针不能替代真实 API、完整 Seedance20、实际平台故障恢复或 Mac 实机验收。汇总记录 `test-results/pure-mcp-auth-dispatch-package-probes.json`。

用户仍运行下方 `preparation-concurrency` 包。公开只读检查确认官方连接／Runtime 就绪且空闲，但 AI 未配置、Skill 数 0；未复制其他应用的密钥或热改用户实例。阶段失败前证据、精确恢复边界和全部未验收项见[授权与发送边界报告](PURE_MCP_AUTH_DISPATCH_20261202.md)，完整目标仍未完成。

## 前阶段隔离体验包（生成回显／普通素材顺序一致性）

目录：`test-results/pure-mcp-preview-20261202-generation-readback/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；保留前阶段功能，补齐普通图片／视频有序回显、CREATE 同名参数检查和矛盾优先分类。仅本地目录包，未安装、未切换用户运行实例、未推送发布。

- EXE SHA-256：`7a28319fdf81a1454ea0c3e7a788337368f40b8626475099ad82808cb324c3ff`。
- ASAR SHA-256：`9916687c7e5900f2303f62ddf8ad4f02c0af87e47c8d24f1296e10d2bc59c14e`。
- 486 编译文件＋3 随包 Skill 逐字节核对通过；独立 appId／profile、禁用更新及外部 Codex 配置写入、worker 零浏览器调用保持。静态报告位于目录包上一级 `pure-mcp-package-audit.json`。
- 相关 412 项，全量 **6,328 通过／0 失败／7 原有跳过**（328 文件、6,335 项、176.29 秒）；类型检查／完整构建通过。全量句柄 97132 已 exit 0 后才启动原生重建，打包句柄 84004 已 exit 0，没有测试／重建重叠。
- 实际生产 main 的临时 AppData bootstrap 双启动、真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、正常原生退出和手动／导演持久批次恢复通过。`test-results/pure-mcp-preview-startup.json` 指纹绑定本包；不是用户 profile、普通双击或真实 OAuth 验收。
- 媒体 8.1.3、Python 3.14.10、真实包内私有引擎＋合成提供方／Skill／平台探针通过，全部子进程 exit 0。引擎 attempt `e90b5c77-cc13-41db-9ef7-c216aa9a3c5d`，独占报告 `test-results/ai-packaged-conversation-e90b5c77-cc13-41db-9ef7-c216aa9a3c5d/report.json`；实际 API、完整 Seedance20 和真实生成未由该探针验证。
- 四条既有真实回执的当前生产解析器离线重放通过，未新上传、CREATE 或轮询；智能均衡未确认任务 2256651 不因此变成已验证。详见[生成回显报告](PURE_MCP_GENERATION_READBACK_20261202.md)。

用户仍运行 `preparation-concurrency` 包；未关闭、重启、热改或复制正式版密钥。该实例最近公开只读状态为官方 OAuth／Runtime 可用、绑定且空闲，AI 未配置、Skill 数 0。真实 AI／完整 Skill→正式回执、全入口故障／授权恢复及 macOS 实机仍待验，完整目标未完成。

## 前阶段隔离体验包（新建会话确认／目标一致性）

目录：`test-results/pure-mcp-preview-20261202-conversation-confirmation/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；包含前阶段人像替换、排序、下载等迁移，并增加两个设置页新建入口的共享防重复、确认前目标固定和退出取消。仅本地目录包，未安装、未切换用户运行实例、未推送发布。

- EXE SHA-256：`1b8207f697a5b0c44456c7cd99406bc11b1ed3a0619ef933206baecd7b17b55d`。
- ASAR SHA-256：`08fbd5f4e0440d4e4a45b36b14a0689a3b10c79e19ffe03f40509ea739727327`。
- 486 编译文件＋3 随包 Skill 逐字节核对通过；独立身份／profile、禁用更新／外部 Codex 配置写入及 worker 零浏览器调用保持。
- 定向 61、相关 349、全量 **6,276 通过／0 失败／7 原有跳过**（327 文件、6,283 项、177.62 秒）；类型检查／完整构建通过。全量句柄 33120 已结束 exit 0 后才启动原生重建／打包。
- 生产 preload／可信 IPC／服务／SQLite 的独立探针，验证两个入口防重复、旧确认不覆盖新稿及真实 Windows 尚未批准 native dialog 随退出冻结取消。平台及批准响应合成，没有新建真实会话；报告和首轮 URL 断言失败边界见[本阶段报告](PURE_MCP_CONVERSATION_CONFIRMATION_20261202.md)。
- 本包实际生产 main 的临时 AppData bootstrap 双启动、正常原生退出、包内 CLI／MCP 及手动／导演持久恢复通过，`test-results/pure-mcp-preview-startup.json` 绑定本包指纹。不是用户未经包装双击或真实 OAuth 验收。
- 媒体 8.1.3、Python 3.14.10、真实包内私有引擎＋合成提供方／Skill／平台探针通过；引擎 attempt `718972f5-af91-4a4b-8a48-a9d25f5f14e1`。不能据此宣称实际 API、完整 Seedance20 质量或真实生成已验收。

用户仍运行 `preparation-concurrency` 包，本轮未关闭、重启或热改。用该实例自己的 OAuth 只读检查当前目录／九项声明，尚未找到可确认的收藏写入或完整旧会话映射；投影解析不足不当作官方缺少能力，不猜参数或借网页补齐。真实 AI、全入口故障／授权恢复及 Mac 实机仍在完整目标内，目标未完成。

## 前阶段隔离体验包（生成方案人像替换／素材类型一致性）

目录：`test-results/pure-mcp-preview-20261202-plan-materials/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；保留此前全部迁移修正，增加 AI 方案中官方人像原位替换、媒体类型共用验证和正确 MCP 排序说明。只打本地目录包，未安装、未切换用户运行实例、未推送发布。

- EXE SHA-256：`793af5148202859fdb4a52bee44c15c48a49562423220397659c451ad2f53bdb`。
- ASAR SHA-256：`b960a431e9084a1a44f96b670f4ff9cb2d5fb5d64854f3c232c2ba4d20fd2104`。
- 484 个编译文件＋3 个随包 Skill 逐字节核对通过；独立 appId／profile、禁用更新及外部 Codex 集成写入保持，worker 浏览器调用 0。静态报告在新目录包上一级的 `pure-mcp-package-audit.json`。
- 类型检查、完整构建通过；最终完整回归 **6,243 通过／0 失败／7 原有跳过**（326 文件、6,250 项、177.57 秒），`test-results/pure-mcp-plan-replacement-full.json`。句柄 39579 已结束 exit 0 后才重建原生依赖／打包，没有回归与重建重叠。
- 真实 renderer／preload／IPC／共享官方执行器的隔离窗口，完成人像替换、混排、保存并重载、取消不提交及两条合成回执。不是真实原生文件选择／付费确认或真实平台提交；详见[本阶段报告](PURE_MCP_PLAN_REPLACEMENT_20261202.md)。
- 包内实际生产 main 的临时 AppData bootstrap 双启动、正常原生退出、真实包内 CLI／MCP、手动／导演持久批次只读恢复通过。`test-results/pure-mcp-preview-startup.json` 绑定上述指纹；不是未经包装的用户双击／OAuth 实连验收。
- 媒体 8.1.3、Python 3.14.10，以及真实包内私有引擎＋合成提供方／Skill／平台创作回归通过。引擎 attempt `25ef9f77-cbc7-47db-81e7-79ec712cd1c6`，独占报告位于 `test-results/ai-packaged-conversation-25ef9f77-cbc7-47db-81e7-79ec712cd1c6/report.json`；不是实际 API、完整 Seedance20 质量或真实付费生成证据。

用户继续运行下方 `preparation-concurrency` 包；本轮没有关闭、重启或热改。该实例自己的 OAuth／Runtime 保持连接；AI 公开状态仍未配置 API、Skill 数 0，未复制正式版密钥／全局 Skill。最新公开能力只读报告 `pure-mcp-live-readiness-1796209691470.json` 仍将联网开启／智能均衡关闭标为未确认，未改变项目／会话或重投任务。真实 AI／完整 Skill、全入口故障及 Mac 实机仍待验，完整目标未完成。

## 前阶段隔离体验包（原件／批量下载完整性）

目录：`test-results/pure-mcp-preview-20261202-original-download/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；包含前阶段历史分页、全部入口持久批次和准备并发修正，并增加共享流式原件校验、缓存／导出保护和打点发布前来源复查。仅本地目录包，未安装、未关闭用户窗口、未推送发布。

- EXE SHA-256：`988724095ce426653e45c1a8673d34dbfa3de448a7b4e04d8e9111ebbea4c5d3`。
- ASAR SHA-256：`a362e8980540086875155d12ff2a38d9ffd21ae8bf57ada731ba77eb8b11e59c`。
- 静态核对484个编译文件＋3个随包Skill逐字节一致，worker浏览器调用0；独立appId／profile、禁止更新及外部Codex配置写入不变。
- 类型检查／完整构建通过；最终完整回归 **6,231通过／0失败／7原有跳过**（326文件、6,238项、181.44秒），`test-results/pure-mcp-original-download-final-full.json`。没有放宽断言、超时或增加跳过。首轮两个占位媒体测试失败的原报告保留，已改用正确域和媒体字节。
- 全量exit0后才开始打包原生依赖重建，无测试／重建重叠。实际生产main隔离双启动、包内CLI／MCP、手动与导演持久恢复、动态browser身份及原生退出通过；`test-results/pure-mcp-preview-startup.json`绑定本包指纹。这不是用户profile或普通双击／OAuth验收。
- 包内媒体8.1.3、Python3.14.10及真实私有引擎＋合成模型／Skill／平台回归通过；引擎attempt `597ba4fd-4c20-4c77-9f96-b777f6a173ac`。未把合成提供方当作真实API、Seedance20创作质量或真实付费生成。
- 当前编译的生产preload／IPC／core在隔离host中，对已有自有2视频＋1图片完成真实原件单个／批量下载，全部导出与缓存SHA-256一致，打点回读及音视频packet不变。不是完整产品GUI或包内真实网络验收；详见[下载阶段报告](PURE_MCP_ORIGINAL_DOWNLOAD_20261202.md)。

用户继续运行下方`preparation-concurrency`包，本次没有重启或热改。只读公开AI状态显示该隔离体验版尚未配置API、Skill数0；没有复制正式版密钥或全局Skill。真实AI／完整Seedance20场景仍未验收，报告`pure-mcp-live-readiness-1796208340719.json`。Mac、全入口故障及未核实高级参数仍在原目标内，整体未完成。

## 当前运行的前阶段包（准备／审核队列跨进程原子性）

目录：`test-results/pure-mcp-preview-20261202-preparation-concurrency/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；包含前阶段全部历史分页／持久批次／启动占用修正，以及本阶段本地writer-reserved准备／审核入队、导演与CLI写锁内原批次复查、外层回滚保护。用户确认退出后已备份隔离数据库并启动本包；没有安装覆盖正式版、强退用户进程、推送或发布。

- EXE SHA-256：`6415459680f6ee0cad2c0aab6005dea9d4772b4dc3e97112579833a72114d566`。
- ASAR SHA-256：`d7166903779e38a2edde6aaf4ffa4cbe8d37b34e4830d3b386fe35e0fe3063cd`。
- 482个编译文件＋3个随包Skill逐字节一致，worker浏览器调用0；独立appId／profile、禁用更新及外部Codex配置写入不变。
- 类型检查／完整构建通过；266项定向、8个独立准备进程及16次独立CLI调用通过，覆盖真实双进程复制边界交错及检查后另一入口入队的注入场景。详细失败前证据和范围见[准备并发报告](PURE_MCP_PREPARATION_CONCURRENCY_20261202.md)。
- 最终独立全量 **6,204通过／0失败／7跳过**（324文件、6,211项、180.47秒），`test-results/pure-mcp-preparation-race-cli-final-full.json`。全量exit0后才启动打包原生依赖重建，无重叠。
- 本包实际生产main的隔离双启动、真实renderer／preload／IPC／SQLite、包内CLI／MCP、原生退出、手动及导演批次恢复、未入队身份跨重启保留均通过。报告 `test-results/pure-mcp-preview-startup.json`绑定本包指纹，不是普通双击或App自身OAuth证明。
- 媒体8.1.3、Python3.14.10、本包真实私有引擎＋合成模型／Skill／平台创作探针通过，attempt `ef53d0f3-c1d5-4a11-a5a2-d9d9bd56c395`。未读取用户profile，不算真实API、完整Seedance20质量或付费生成／云端下载验收。

用户确认退出后，18:19已切至本包并保留原授权／Runtime／项目／会话。真实云端读取当前对话5条视频（630ms）、当前项目377项历史素材（225视频＋152图片，4,939ms），实际结果库显示377项；所有草稿／任务未变、没有新生成。证据和收藏／下载未验收边界见[真实历史库复核](PURE_MCP_LIBRARY_LIVE_20261202.md)。AI／Skill全链路、全入口故障、未核实高级参数和Mac实机仍待验，整个纯MCP目标未完成。以下保留前阶段包证据，不代表当前最新包。

## 前阶段隔离体验包（准备阶段内容身份／启动占用修正）

目录：`test-results/pure-mcp-preview-20261202-director-intent-final/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；包含历史结果分页／超限缩页、手动及导演持久批次、入队前固定清单身份和批准输入副本，并修正隔离体验版 Chromium 端口文件短暂占用导致的启动失败。仅本地目录包，未安装、未关闭或重启用户窗口、未推送发布。

- EXE SHA-256：`0b813a8d4b675a542ef6db1d5a0786dce9c647c052d1420b0588a9f89fbf2816`。
- ASAR SHA-256：`3b9f1d249b22d6194943c26a2c081afa649a3ee878e67e496c07190d9e50a1b8`。
- 482 个编译文件＋3 个随包 Skill 逐字节一致。独立 appId／profile、禁用更新和外部 Codex 配置写入不变；worker 浏览器调用0。
- 类型检查／完整构建通过。新增端口边界五文件114项通过；独立完整回归 **6,194通过／0失败／7跳过**（323文件、6,201项、203.10秒），`test-results/pure-mcp-preview-port-clean-full.json`。首轮一项既有文件搜索超时保留原报告，独立26项通过，再以两文件worker完整复核，不放宽超时／断言／跳过。全量完成后才开始打包原生重建。
- 本包实际生产 main 的隔离双启动、动态 browser UUID、原生退出、真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、手动恢复、导演原批次复用及未入队内容绑定跨重启保留通过。`test-results/pure-mcp-preview-startup.json` 绑定本包指纹，临时环境 `xinying-preview-startup-XsTVxQ`；不是普通双击或用户 OAuth 验收。
- 媒体8.1.3、Python3.14.10、本包真实私有引擎＋合成模型／Skill／平台探针通过，引擎 attempt `3605060f-eb21-4039-9a19-f9f95b47c20b`。不算实际 API、完整Seedance20质量或真实生成／下载证明。
- 结果库隔离UI探针重新通过：超8MiB后同cursor缩页，34项历史合成素材读全；后续读取失败保留缓存／收藏／原片URL及SQLite持久性。用户本次“项目素材库（全员）”补图与此前结果库均是旧包响应超限，不能解释为历史素材已删除。

首个 `director-intent` 候选包的隔离第二次启动曾遇EBUSY，现场与回归均保留，不能用其静态通过冒充启动通过。最终范围、前置失败与修正见[准备阶段报告](PURE_MCP_DIRECTOR_INTENT_20261202.md)和[启动占用报告](PURE_MCP_PREVIEW_STARTUP_LOCK_20261202.md)。用户仍运行旧 `runtime-confirmation` 包；未读取正式版或用户交互体验版profile。真实云端历史分页恢复、全入口故障实连、完整AI／Skill和macOS实机仍待验，目标未完成。

## 前阶段隔离体验包（AI／Skill／MCP／CLI 持久批次阶段）

目录：`test-results/pure-mcp-preview-20261202-durable-entries/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；包含历史结果分页、手动批次凭据，以及本阶段导演／结果重编持久批次、CLI 固定请求编号、准备后方案复查和 AI 缺失任务反馈。仅本地目录包，没有安装、启动用户 profile、关闭旧窗口或发布。

- EXE SHA-256：`bdcdf8dd639456d3166e05b7b87a57a2d82a96514463eb09cf2606a5d48e26af`。
- ASAR SHA-256：`8aacfaf8ef3690066229921ee338c0d3ed3918e000e3ad15784062f3df1705a6`。
- 482 个编译文件＋3 个随包 Skill 逐字节一致。实际生产 main 的隔离双启动，包内手动恢复、导演 CLI／IPC 原批次复用及重启后草稿保留通过；`test-results/pure-mcp-preview-startup.json` 绑定本包指纹。
- 媒体 8.1.3、Python 3.14.10、真实私有引擎＋合成模型／Skill／平台探针通过。引擎 attempt `f3ca6de1-3539-4efc-8085-323b12d33771`，不算真实 API 或 Seedance20 创作质量证明。

用户仍运行旧 `runtime-confirmation` 包，新包真实云端历史恢复、全入口实连／故障和 Mac 仍待验。详细实现、首轮失败和后续全量证据见[持久入口报告](PURE_MCP_DURABLE_ENTRIES_20261202.md)。以下保留前阶段包证据，不应当作当前最新版。

## 前阶段隔离体验包（手动提交持久批次／重启恢复阶段）

目录：`test-results/pure-mcp-preview-20261202-manual-idempotence-final/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**；包含历史结果分页、历史状态修正、本阶段固定手动请求身份及同一方案读取修正。仅本地目录包，未安装、未启动用户 profile、未关闭旧体验版或正式版、未发布。

- EXE SHA-256：`7f8f670a6cfb5b6acee2b48f82cca8537e9eaefd22d45940719dfb4f0f53d3f9`
- ASAR SHA-256：`8c81144d4ddc2733ae309b3c177e391f6cb396cd282e9fbed43efb82f37dd029`
- 静态逐字节核对 478 个编译文件＋3 个随包 Skill；独立 appId／profile、禁用更新及外部 Codex 配置写入的策略不变，worker 浏览器调用为零。
- 类型检查、完整构建通过；最终全量 **6,159 通过／7 跳过／0 失败**（6,166 项／321 文件），`test-results/pure-mcp-manual-submission-final-regression.json`。没有以定向测试替代全量回归。
- 真实 renderer／preload／IPC／SQLite 故障注入：提交后丢回执、快速重复点击、两个隔离 Electron 进程的真实退出重启只读恢复、原批次精确复用、持久取消阻止晚到请求；另有9次独立 CLI 进程验证，详见[本阶段报告](PURE_MCP_MANUAL_SUBMISSION_20261202.md)。平台网络／Runtime／付费 CREATE 均为零，不是新付费任务验收。
- 最终包实际生产 main 的隔离 bootstrap 双启动、包内手动队列去重及 SQLite 重启恢复、动态 endpoint、原生退出和包内 CLI／MCP 通过；`test-results/pure-mcp-preview-startup.json` 绑定上述指纹。没有读取用户 profile、真实 OAuth 或启动未经包装的用户实例。
- 本包媒体 8.1.3、Python 3.14.10 探针通过。真实私有 Codex 引擎＋合成模型／Skill／平台创作探针通过，attempt `f7751432-29ba-445e-86e6-d41152821b09`，`test-results/ai-packaged-conversation.json`；不是完整 Seedance20／真实 API 验收。

用户仍运行旧 `runtime-confirmation` 包。新包真实云端历史分页、全入口故障验收及 macOS 实机仍未完成，不因此标记整个目标完成。下方保留前阶段包证据，不应当作当前最新版。

## 前阶段隔离体验包（历史重新编辑实连／状态修正阶段）

目录：`test-results/pure-mcp-preview-20261202-history-reedit/win-unpacked/心影Pro MCP 体验版.exe`。版本 **1.0.0**，包含前阶段结果库分页修复及本阶段历史状态大小写修正；仅本地目录包，未安装、未启动用户 profile、未关闭旧体验版、未改正式版或发布。

- EXE SHA-256：`a6b23401dac85d929b2febead5b6bb7c9d6698176d9138869a4fc07bddd01bd2`
- ASAR SHA-256：`0ae95af596b037b245f6c845aaf151090642572855d731111d31980f1d993399`
- 静态检查：472 个编译文件＋3 个 Skill 文件逐字节一致；共享 worker 浏览器调用为零。独立 appId／profile、不自动更新／不写外部 Codex 配置的策略保留。
- 类型检查、完整构建和 diff 空白检查通过；全量 **6,100 通过、7 跳过、0 失败**，报告 `test-results/pure-mcp-history-live-regression.json`。没有为通过测试修改跳过项。
- 本包真实生产 main 的隔离 AppData bootstrap 双启动、保存草稿、动态浏览器身份、包内 CLI／MCP、原生退出通过，`test-results/pure-mcp-preview-startup.json` 含本包指纹。这不是普通双击／用户 OAuth 证明。
- 包内媒体 8.1.3、Python 3.14.10 探针通过。真实私有 Codex 引擎＋合成提供方／Skill／平台创作工作流通过，attempt `a5ef35c2-c17a-4a87-97d1-018aaeb63ee2`，`test-results/ai-packaged-conversation.json`。没有声称真实 AI API 或真实完整 Seedance Skill 质量已验收。
- 实际 renderer／preload／IPC／历史服务／SQLite 的替换→移动→保存→重载隔离探针通过，`test-results/pure-mcp-history-ui.json`；官网响应合成、付费创建和网页查询均为零。

用户仍运行 `runtime-confirmation` 旧包。该实例的第五条自有授权正式回执 **2259368** 证明公开手动提交 IPC 的历史替换／重排闭环，客户端分段合计 4,755 ms；不是新包云端分页或鼠标拖拽全链路的替代证据。详情及观察器首次失败／原任务续查记录见[历史实连报告](PURE_MCP_HISTORY_LIVE_20261202.md)。旧窗口、用户正式版和授权未受重启／安装影响。

## 前阶段隔离体验包（历史素材分页阶段）

目录：`test-results/pure-mcp-preview-20261202-library-pagination/win-unpacked/心影Pro MCP 体验版.exe`。版本仍为 **1.0.0**，仅本地目录包；未安装、未发布、未覆盖正式版，也未关闭用户正在运行的旧体验版。

- EXE SHA-256：`3bcd0e135647462676e3c7e1dc47b22fd98f101674aad2140ba41eee169f222c`
- ASAR SHA-256：`dfeb5dbb4b52b4c0a318fe12e46f2ae9327cc031a4e46d0520e089df7df7cbd3`
- 静态审计：472 个编译文件＋3 个 Skill 文件与包内逐字节一致；worker 浏览器调用为 0。
- 隔离策略：独立 appId `com.liambao.xinyingdirector.puremcp.localpreview`、profile `C:\Users\liam\AppData\Roaming\xinying-pro-pure-mcp-local-preview`，禁止自动更新及写入外部 Codex 集成。和前一隔离体验包共用该专属 profile，不共用正式版。
- 类型检查、构建通过；全量 **6,084 通过、7 跳过、0 失败**（6,091 项／318 文件，178.28 秒），`test-results/pure-mcp-library-regression.json`。已有 React act 与前端体积警告保留，没有为通过回归跳过测试。
- 最新生产 main 的隔离 bootstrap 双启动／保存草稿／动态 endpoint／实际包内 CLI、MCP／原生退出通过；报告 `test-results/pure-mcp-preview-startup.json` 持有上述指纹。此探针不是普通双击或用户真实 OAuth 验收。
- 最新包内媒体 8.1.3、Python 3.14.10 实际探针通过；私有真实 Codex 引擎＋合成模型／Skill／平台完整工作流通过，attempt `2059c47e-99ee-4538-b6b6-914824d84eea`。合成平台不算真实生成或真实模型创作证明。
- 分页修复的生产窗口／IPC／HTTP 解码器／SQLite 隔离联调读全 34 项历史合成素材，超限缩页及失败保留缓存均通过，见[分页阶段报告](PURE_MCP_LIBRARY_PAGINATION_20261202.md)。

用户正在使用的 `runtime-confirmation` 旧包已取得 App 自有 OAuth／Runtime 的四条真实生成回执，见[真实闭环报告](PURE_MCP_APP_LIVE_ACCEPTANCE_20261202.md)。**该事实不能替代新分页包的云端历史实测。** 当前没有强制重启／热改用户进程，真实历史是否已恢复尚未证明；Mac 实机、全部手动／AI 入口及故障恢复仍未完成。以下保留历史包证据，不应当作最新包状态。

## 前阶段隔离体验包（Runtime 确认／退出阶段）

该阶段包：`test-results/pure-mcp-preview-20261202-runtime-confirmation/win-unpacked/心影Pro MCP 体验版.exe`。版本仍为 **1.0.0**，不覆盖正式版，未发布；现已不是最新源码包。

472 个编译文件和 3 个随包 Skill 文件逐字节一致；构建、类型检查、全量 **6,065 通过／7 跳过／0 失败**、生产 main 的隔离双启动及包内媒体／Python探针通过。未经包装的真实 EXE 已验证 pending 安装确认的正常退出屏障，约278ms；**尚未取得原生确认弹窗可见性证据，失败报告保留**，不把这个时间当生成提速。

- EXE SHA-256：`8e72546761c56d1a136982f2c9a5fb146f94a1b1b8b4fe6beaa31ba21685313f`
- ASAR SHA-256：`926e5861659408d441e24c4c0bcd45eef39941163e0040bfafe8dff3f4b8bb3d`

当时仅验证 Runtime 版本／哈希，尚未验证自有 OAuth／真实生成；后续用户授权后已取得四条真实回执，见上方新报告。原阶段失败和限制仍保留在[本阶段报告](PURE_MCP_RUNTIME_CONFIRMATION_20261202.md)。

## 前阶段隔离体验包（能力查询一致性阶段）

该阶段包：`test-results/pure-mcp-preview-20261202-options-final/win-unpacked/心影Pro MCP 体验版.exe`。版本仍为 **1.0.0**；未安装、未发布，不覆盖正式版，现已不是最新包。

本包内置隔离策略：独立 appId `com.liambao.xinyingdirector.puremcp.localpreview` 和 profile `C:\Users\liam\AppData\Roaming\xinying-pro-pure-mcp-local-preview`，禁用自动更新和外部 Codex 集成写入。识别依据为包内 metadata，不是目录／EXE 名称；以下旧包的“不隔离”警告不适用于这个新包。

470 个当前编译文件和 3 个随包 Skill 文件逐字节核对通过；生产 main 的隔离 bootstrap 双启动／原生退出、包内 CLI／MCP、媒体、Python 和私有 Codex 引擎合成对话探针通过。

- EXE SHA-256：`805a4148301ab8abe953f49877effe31d049ca2039ea94cd3445653457e6cfc4`
- ASAR SHA-256：`3e1be17251878b53b08ca2df3afde56a75993679e8a3873c74b63283e349237a`

前阶段旧隔离包的未包装 EXE 首次启动与本包 bootstrap 验收严格区分；App 自身 OAuth／Runtime 实连、真实模型／生成及 Mac 均未由本阶段证明。完整证据及限制见[能力与隔离体验阶段记录](PURE_MCP_OPTIONS_AND_ISOLATION_20261202.md)。下文保留旧包历史证据，不代表当前最新包。

## 先前阶段目录包（不含最新历史补参）

`test-results/pure-mcp-preview-20261202-library/win-unpacked`

版本仍为 **1.0.0**。这是仓库内隔离构建的目录包，不是已安装更新，也不是NSIS安装器。没有推送、发布、退出或覆盖正在运行的正式版。

后续历史参数补全、样片核验及共享脱敏诊断已继续修改源码，本页目录包不包含这些新改动，不再代表最新源码。对应阶段见[历史参数与样片核验](PURE_MCP_HISTORY_PARAMETERS_20261202.md)和[共享诊断](PURE_MCP_DIAGNOSTICS_20261202.md)。

**不要把目录名称中的preview当作安全隔离开关，不要直接双击EXE试用。** 生产appId和默认用户目录仍与正式版相同；普通启动可能触及正式数据。本次仅运行有明确隔离profile且禁止production main的验收探针。真实交付前仍需专门隔离启动／数据保护和App自身OAuth实连验收。

此前 `pure-mcp-preview-20261202` 是先前阶段包，未包含后续人像库筛选与按需分页；不应把它当作最新包。

## 当前指纹

- ASAR SHA-256：`5640ba8726c497f3fd82de79f6b2b3811b769e5a72090d7df52f5d53a54460b2`
- EXE SHA-256：`78c98a9e7eb636f6913433f3ec0d48c06372527bcc04afbf2cd858a52d38c189`

`scripts/verify-pure-mcp-package.mjs` 逐字节核对460个当前编译输出文件与ASAR一致；确认worker不调用浏览器适配器，根测试证据、docs、Git和环境文件未打包。不读取安装版profile、不启动production main。

报告：`test-results/pure-mcp-preview-20261202-library/pure-mcp-package-audit.json`。

## 包内实际探针

全部使用此目录中的真实EXE及ASAR，但替换入口，并且明确隔离用户目录。

| 探针 | 已验证 | 未验证 |
| --- | --- | --- |
| `scripts/media/verify-packaged.mjs` | 媒体工具8.1.3、实际PNG、末帧、Sharp、ASAR、路径独立 | 官网视频播放、真实云端下载 |
| `scripts/python/verify-packaged.mjs` | Python3.14.10、标准库／原生模块、Unicode导入、取消防重 | 用户Seedance脚本执行、真实API |
| `scripts/verify-ai-packaged-conversation.mjs` | 实际bundled Codex engine、SQLite、合成Skill、文件／图片／三条生成方案、防重复、原件工作流 | 模型创作质量、真实上传／付费生成、原生对话UI全链路 |

最新AI探针attempt：`da36edff-66cd-4f34-96b5-fd377e35f72f`，报告 `test-results/ai-packaged-conversation.json`。同名目录保存历史attempt。

生产版版本号不属于旧预览版家族；因此preview-only updater验收明确记为 `notApplicable:true / verified:false`。没有执行生产更新器，不能据此声称自动更新已修好或已验证。

## 剩余交付事项

- App自身OAuth／Runtime的本地 MCP 真实提交已验证，仍需全部手动／AI／Skill／历史入口实连，不能用单入口替代。
- 联网等高级参数的官方有效请求核实；旧网页历史的完整来源与参数补全；海外资产路径等未验范围。
- 断网／重启／失效授权的实连以及客户端分段耗时对比。
- Windows本地安全体验交付，之后再决定安装或发布。
- macOS实际构建、原生依赖与实机运行单独验收；本报告不是Mac验收结果。
