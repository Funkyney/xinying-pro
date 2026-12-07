# 实际 API 验证与官方通道排队修复（2026-12-02）

## 当前运行实例的真实证据

用户在 native-tools 本地体验版内配置自己的 API 后，通过该实例公开 `window.xinying.ai.test()` 验证，不读取配置密钥，也不使用其他客户端身份。

- 实际模型：`gpt-6.1-sol`，`modelVerified:true`。
- 一次模型请求，实际回复“连接正常。”，总耗时 5,593 ms；执行记录 5,583 ms。
- 原官方项目与会话绑定、原工作台草稿及任务保持不变。没有上传或提交生成。
- 连接验证有 13,903 个输入 token、7 个输出 token，包含本地引擎指令与工具声明；不是视频生成性能，也不代表后续 Skill 的实际用量。
- 公共 `AiStatus.running` 表示引擎进程存在，不表示回复仍在执行；验收脚本用消息状态检查活动轮次。

固定证据：`test-results/pure-mcp-preview-20261202-native-tools/live-ai-acceptance/test-1796219063233.json`。

随后在当前同一实例完成独立的真实 Skill 创作测试：公开 `ai.send` 显式选择 Pro 已安装的完整 `seedance-20` 包，使用其短提示词路由写原创陶瓷球镜头。对话 `fb652036-9684-4b63-9b8f-1605c877813b`，执行 `10bc6b18-6ed6-42dd-9ac4-0b12d1d041af` 实际完成；`read_file` 2 次均成功，模型请求 3 次均完成，无失败／未知，耗时 **14,433 ms**。实际产出英文提示词，不仅是模型连接回声。执行记录只记录工具名称和次数，不能据此逐个断言所有 202 个技能文件都被阅读，也不能把模型自述当作资料路径证据。测试未授权工作区、未绑定项目、没有生成方案／提交，也没有文件访问审计或其他工具调用。

固定证据：`test-results/pure-mcp-preview-20261202-native-tools/live-ai-acceptance/text-observation-1796219584280.json`。请求累计报告输入 50,056 token（其中报告缓存 31,583），输出 214 token；这是三个请求的累计值，不能当作一次上下文长度或心影生成耗时。独立文本测试不代替两图的分析、素材方案、上传、审核与受理回执验收。

两图端到端验收的独立草稿与 AI 对话已创建。用户随后完成真实原生工作区确认，公开 `ai.conversation` 读回精确目录的 `mode:read-only`、`cloudAnalysis:true`、`platformUpload:true`；不包含文件修改、脚本执行或项目切换权限。未代填原生确认、未直接写授权记录、未绕过生成费用确认。

在用户确认前，Computer Use 的实际应用枚举和唯一归属窗口只读观察确认 native-tools 体验版中确实存在“确认工作区权限”原生弹窗，内容对应上述独立测试目录，按钮为“取消／确认授权”。不是仅凭 renderer 标记推断弹窗可见。代理未点击、还原、关闭或批准该弹窗；当时公开 `ai.conversation` 仍显示 workspace 为 null，消息、方案、提交与文件审计为空。这是历史等待状态，不再代表用户授权后的状态。先前一次窗口目录未包含体验版，不能据此认定窗口或权限弹窗缺失，也尚无证据将其归因为应用隐藏问题。

验收工作区：`test-results/pure-mcp-ai-live-20261202`，仅复制已有两张验收图片，原件不变。真实授权后只执行一次 `verify-pure-mcp-live-ai.mjs ... skill`，独占发送意图在 dispatch 前落盘，没有重发模型轮次。准备与执行证据位于前述 `live-ai-acceptance` 目录。

### 真实双图＋完整 Skill → 可编辑方案（已通过）

- 对话 `4817f7e7-d463-4f3d-8a54-27257df36a26`，独立本地草稿 `ba0172da-1387-4816-a26c-55fb4306bcb9`。官方原项目 `eca5efb3719144159a1ac9baef612913` 与原会话 `cdd0879e-5a3e-4098-8bae-63d7b3ecd234` 未变。
- 显式使用已导入的完整 `seedance-20`。实际 `gpt-6.1-sol` 执行 `2a8576d5-87d6-4607-8be2-a858f94f1515` 成功完成，**53,941 ms**，11 个实际模型请求全部完成，无失败／中断／未知／待定。
- 成功工具调用：`get_generation_options` 1 次、`get_generation_context` 1 次、`read_file` 5 次、`view_image` 2 次、`save_generation_plan` 1 次。50 条文件审计均获许可。不能仅凭工具计数或模型自述断言五个精确 Skill 文件路径，也不宣称读完所有 202 个包文件。
- 方案 `4d102a00-b703-4abc-9828-a4a5cb841424`、revision 1；素材顺序为灰色场景原图、原创成年合成人物原图，角色分别 scene／character，标签 `@图1`／`@图2`，英文提示词保留 `@图片1`／`@图片2` 引用。
- 独立测试参数：Seedance 2.5 全能参考、reference-to-video、9:16、4 秒、480p、MP4、静音、自动图片审核开启、联网关闭、智能均衡开启、优化与样片关闭。它们是测试的明确选择，没有修改其他用户方案。联网关闭／均衡开启的查询依据为 `declared-default`，不是联网开启／均衡关闭的实测证明。
- `authorizeAsPortrait:false` 为既有清单解析器默认值，不代表关闭 `autoPortraitAudit:true`；`authorizationCount:0` 对自动图片审核路径是正常状态。
- 11 请求累计输入 282,824 token（报告缓存 250,421）、输出 897 token，不能当作单次上下文或视频提交耗时。主要时间为 AI 推理，不是 MCP 上传／受理延迟。

固定证据：`observation-1796221517304.json`；提交前严格复核为 `plan-review-1796221629881.json`，源文件 SHA-256、顺序、角色、全部设置、原项目／会话、单条数量均通过。

### 原生付费确认（历史等待；随后已获正式回执）

只执行一次公开 `ai.submitGenerationPlan(id, revision, true)` 打开 App 自有“确认心影生成（可能扣费）”原生确认，不代点“确认上传并生成”。`plan-submit-intent.json` 在 dispatch 前独占写入，`plan-submit-native-requested.json` 记录公开请求返回；取消、失败或结果未知均不自动重放。当前不把打开确认弹窗算作素材已上传或官方已受理。下一步仅观察同一提交，取得 accepted／generating 回执即停止，不等待成片。

后续用户本人批准后，原方案单次提交取得正式任务 **2263369**，`heart-generating`、顺序／参数／原审核匹配；客户端预检／已上传素材复用／回执合计1,625ms。已停止远端结果观察，不重复提交。上述“下一步”是批准前的历史状态。固定原任务和独立摘要复核见[真实完整链路报告](PURE_MCP_AI_PLAN_ACCEPTED_20261203.md)。

## 官方通道占用的源码修复

问题：结果库同步、连接检查等公开官方操作可以在 worker 之外占用通道。旧队列仍将新任务置为 submitting，再收到本地 `OFFICIAL_BUSY`，被保守错误处理转成人工状态，虽然尚未发出上传或生成。

- 官方服务提供同步、纯本地 `isBusy()` 提示，不触发 OAuth、Runtime 或网络。
- 队列在取得自己的 processing 锁之前检查通道；占用时完整保留 queued 快照，不记录提交、不增加 retryCount、不创建人工恢复。
- 保留既有 2 秒 reconciliation，在空闲后正常提交；不在 finally 内忙等，不泛化重试 `OFFICIAL_BUSY`。
- 实际服务检查占用测试验证未上传、未 CREATE，释放后只提交一次。
- 假时钟验证等待不自旋、三条批次按序继续，以及停止／取消后不复活。
- 已发送、未知上传／提交、授权失效等原有保护不放宽；后台监测逻辑本轮未改。

验证：

- 相关 358 项通过：`test-results/pure-mcp-queue-admission-related-green.json`。首轮新增测试在精确 6 秒边界仍有一个待执行 immediate；补测到 6,001 ms 后检查稳定状态，未为通过测试放宽生产门禁。
- 全量 **6,489 通过／0 失败／7 原有跳过**，333 个文件、6,496 项，100.249 秒：`test-results/pure-mcp-queue-admission-full.json`，进程正常 exit 0。
- 类型检查、完整构建、`git diff --check` 通过。
- `docs/USER_GUIDE.md` 保持原 SHA-256 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。

## 已完成的新本地包（尚未切换）

目录：`test-results/pure-mcp-preview-20261202-queue-admission/win-unpacked/心影Pro MCP 体验版.exe`。保留上传原子确认修复，并包含本阶段官方通道占用时排队的修复。版本 **1.0.0**，明确 `npmRebuild:false`、`--publish never`，打包进程正常 exit 0；没有重建原生依赖。

- EXE SHA-256：`94edd0e41d2cfb54399cd6b228d360e784568f4d789add9197681a501d5927a0`。
- ASAR SHA-256：`2cc75dde929019c5034dda2ad85d44a0472d49b216c5db57e23a4178e13d2912`。
- `pure-mcp-package-audit.json`：494 编译文件＋3 随包 Skill 字节一致；独立身份／profile、禁用更新及外部 Codex 配置写入，不含凭据、测试或文档。
- `pure-mcp-preview-startup-frozen.json`：复制本包 EXE／ASAR 的真实生产 main 在合成临时 AppData 中四次正常启动退出，实际 renderer／preload／IPC／SQLite、包内 CLI／MCP、已受理恢复／未知不重投／取消不复活通过；网络、外部 profile 访问及旧浏览器自动化加载为 0。
- 固定启动报告 SHA-256：`da6c2482a2a66c059ad215611baa837fd1085865a88404797fd42bdc969d437f`。该探针不是普通双击、自有 OAuth／真实 AI／付费生成、用户 GUI 或 macOS 的验收。

## 交付边界

新包未安装、未切换到用户 profile，未退出、重启、重载或热改用户实例；当前仍是原 native-tools 包。不可称为排队修复已在用户窗口生效。不提交、不推送、不发布；后续更换用户实例仍需要新的保存退出确认。

真实模型连接、独立 Seedance20 文本创作，以及真实 AI＋完整 Skill＋双图方案到官方正式回执现均已通过，任务2263369，不等于成片完成或官网会话卡片映射通过。完整官网会话／收藏映射、高级参数语义、真实故障恢复及 macOS 实机验收仍未通过。完整目标保持未完成。
