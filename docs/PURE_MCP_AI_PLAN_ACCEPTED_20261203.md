# 真实 AI／完整 Seedance20／双图方案 → 官方受理

日期：2026-12-03。版本保持 **1.0.0**，仅本地开发。没有提交、推送、发布、安装、重启或热改用户当前体验版。

## 已完成的真实闭环

用户亲自完成 Pro 的工作区和生成费用原生确认。只使用该体验版自己配置的 API、官方 OAuth 和官方 Runtime；没有代点原生确认、读取外部应用凭据或重发原任务。

- AI 对话：`4817f7e7-d463-4f3d-8a54-27257df36a26`。
- 模型实际执行：`gpt-6.1-sol`，`2a8576d5-87d6-4607-8be2-a858f94f1515`，53,941 ms。完整 `seedance-20` 显式选中，11 个模型请求全部完成，实际读取两图及技能资料、核实选项／目标后保存方案。
- 可编辑方案：`4d102a00-b703-4abc-9828-a4a5cb841424`，revision 1。
- 唯一提交：`1e5bc76d-8ab0-40f0-a370-1cd647693e21`；本地任务 `cd5714bb-c1e7-4c9c-ab52-182c883ffc33`。
- 正式任务：**2263369**，`receiptConfirmed:true`，`successBoundary:heart-generating`。只确认官方已接收／排队生成，不等成片、不下载、不再次提交。
- 原项目 `eca5efb3719144159a1ac9baef612913` 和执行上下文会话 `cdd0879e-5a3e-4098-8bae-63d7b3ecd234` 匹配；关联为 **pro-local**。这不证明官网同名会话里存在对应卡片，也不代替完整官网旧会话同步验收。

原始本地文件、队列引用与正式请求的有序映射：

| 位置 | 原图 | SHA-256 | 角色 | 官方素材号 |
| --- | --- | --- | --- | --- |
| 1 | 01-gray-scene.png | fc49dfee6f1bc19b10f692cdc75653457a33311ac0f14363191b46cdcc7f8dd3 | scene | 2088240 |
| 2 | 02-original-adult.png | 4fc8fcc7b0a5dcb3fb12c23ecc243a07d9356f22cf45d0f635c5b2e62dc64a47 | character | 2088209 |

这些内容此前已经通过官方上传；本轮复用已确认素材，不把 286 ms 素材准备说成新文件上传速度。原图不变，全部方案设置与不可变队列快照匹配，提示词包括 `@图片1`／`@图片2` 原样保留，自动图片审核明确开启。回执匹配不代表已验证成片对引用的视觉遵循。

客户端分段：预检 **619 ms**、素材核实／复用 **286 ms**、提交至正式回执 **720 ms**，合计 **1,625 ms**。原生确认到本地提交状态完成约 1,669 ms。与 53.941 秒 AI 创作分开；不计用户确认等待、官方排队、云端审核或渲染为客户端提速。

## 固定证据与本地复核

位于 `test-results/pure-mcp-preview-20261202-native-tools/live-ai-acceptance/`：

- `observation-1796233721050.json`：公开 IPC 的真实提交、正式回执、诊断与执行记录。
- `accepted-evidence-1796234077675.json`：本地公开 IPC 再次核对源图哈希／角色／顺序、参数、提示词原文和付费请求 SHA-256 摘要；测试草稿只有一条生成任务。没有查询远端结果或再生成。
- `plan-submit-intent.json`：原生确认请求前独占写入，不自动重放。

只读复核命令：`node scripts/verify-pure-mcp-live-ai.mjs test-results/pure-mcp-preview-20261202-native-tools/win-unpacked accepted-evidence`。此模式不能提交、上传、批准、改身份或查询成片。早期复核脚本误把 pro-local 回执当官网 `sessionId`、并自行预期标签规范化；均依据既有正式契约和原文不改写规则修正，未改生产计划或放宽原目标、字节及摘要比较。

## 同期源码修复（未装入当前实例）

### 升级预检区分 AI 驻留与活动

`AiStatus.running` 仅表示引擎进程存在，不是活动推理。新增只读时点字段 `operationInProgress`，覆盖回复准备、启动、活动轮次及既有本地 AI 维护任务。它不授予退出权限，也不替代主进程正常退出的保存／取消／排空屏障。

本地切换助手不再对新版强制断言 `aiRunning:false`。活动或未知状态仍停止；旧包没有活动信号且引擎驻留时明确要求从 App 正常退出，不靠有限聊天列表猜空闲，不强退或跳过保存确认。

定向 57 通过；该阶段全量 **6,504 通过／0 失败／7 原有跳过**，`test-results/pure-mcp-ai-operation-full.json`；类型检查／构建通过。未实际执行切换助手关闭用户窗口。

### 素材引用别名重排

复核发现编号同步仅识别 `@图N`，会遗漏常见 `@图片N`／`@ImageN`／`@VideoN`／`@AudioN`。补齐共享标签识别和显式编号同步预览，按已保存素材的精确身份计算新位置，保留原拼写大小写、正文、空白、重复引用，一次替换防止交换串号。未知素材、被替换的原素材、不明确范围和非标准数字仍停止；不改写路径／文件名／转义文本，不自动修改已受理快照。

最终完整回归 **6,517 通过／0 失败／7 原有跳过**，`test-results/pure-mcp-reference-alias-full.json`；类型检查与完整构建通过。不是把先前 6,504 项计为该修复的完整结果。

编译 renderer／sandbox preload／可信 IPC／生产方案服务的隔离窗口已分别验证别名和原标准编号：

- 别名 attempt `6c38cff2-b20b-480b-8fda-d3ea6b656758`，固定报告 `test-results/ai-plan-reference-sync-6c38cff2-b20b-480b-8fda-d3ea6b656758/report.json`，SHA-256 `bd06b990ff7686391a2a85cf89114948d308842d429c3be0ddc3fcbda3dc873e`。
- 原标准编号 attempt `7c9d9dc2-8304-4c5b-8920-c6860151e74f`，固定报告 SHA-256 `7b02dfd6eb7d90020355cd71145e325c81245137dc76a0f7c6743edeaa8309be`。
- 两种模式均通过重排但不改原文、显式预览／取消／确认、保存、renderer 重载、SQLite 重开和新方案冲突保护。浅／深色截图已检查，确认按钮可滚动到固定底栏上方。各自两次保存，网络、生成、平台上传均为 0；只用合成素材与临时 AppData，不读取用户工作区或触碰运行实例。

## 新本地目录包（尚未安装／切换）

`test-results/pure-mcp-preview-20261203-ai-plan-alias/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。含此前排队／上传原子确认及本轮 AI 活动信号／素材别名修复。

- EXE SHA-256：`9fd8530cbb4eb008c2b5679109cdb86fdd5725bb924e2907bbbc1256946a98c2`。
- ASAR SHA-256：`3f9de61b54eab0e4829b93405f494c17c3b8057f0e44a2c28411bcdcc917cacf`。
- 静态核对 494 编译文件＋3 随包 Skill 与当前产物字节一致，包身份／profile 隔离、更新与外部 Codex 集成禁用。后续跨平台工具重核增加host／package平台字段，固定 `cross-platform-static-evidence.json` SHA-256 `733556cc8896adc3fd38c23a8bfa00b681b4bdeace7d48b7cc7305b2ef804158`；二进制不变。
- 实际包 EXE／ASAR 的生产 main 在隔离 bootstrap 临时 AppData 四次正常启动退出；包内 CLI／MCP、手动／导演批次去重、未知提交不重试、已受理恢复和取消不复活通过。四次网络、外部 profile 访问、浏览器自动化加载均为 0。
- 固定启动报告为包目录上一级 `startup-accepted-restart-evidence.json`，SHA-256 `e6ffc12d8f971282b5a25182914589e7b51545aa55c16ff24599d5d4cdcc7799`，不依赖之后会覆盖的共享 latest 报告。
- 明确 `npmRebuild:false`／`publish:never`，未重建原生依赖。未关闭、重启、热改当前用户体验版，不安装、不提交、不推送、不发布。隔离启动不是本新包的真实 OAuth／AI／生成或 macOS 实机验收。

## 当前能力与交付边界

App 自有官方目录本次返回 101 个 API。只读核对 `chameleon_collect_query`／`chameleon_collect_submit`、`mproject_detail`／`mproject_list`、`artwork_save`／`mix_artwork_update` 后，尚未取得可明确映射的完整官网旧会话索引或收藏写入；不能凭 collect 名称猜语义或发起创建。固定脱敏元数据为包上一级 `pure-mcp-live-readiness-1796233781198.json`。这不是官方明确不支持的证明。

完整目标仍未完成：完整旧会话／收藏、高级联网开启／均衡关闭的有效映射、全入口真实故障及 GUI 验收、macOS 实机仍欠证据。当前运行的仍是 native-tools 包；新源码没有进入该用户进程，不能把一次真实成功视为所有新修复已经生效。
