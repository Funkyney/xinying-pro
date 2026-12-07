# 一体化客户端：原目标逐项交付审计

> 后续开发状态：用户已将最终单独使用留到开发完成后；G1 不再阻塞当前代码开发，但没有被记为通过。此审计下文的 .63 冻结摘要是历史候选证据。本轮另有 [Mac 双架构引擎打包修复](AI_MAC_ENGINE_DELIVERY_20261201.md)，源码与编译树已更新，不能用旧摘要覆盖新增代码；本机安装版仍为 .63，未推送或发布。

2026-12-01 19:52（北京时间）。原范围以用户的 `goal-objective.md` 为准，未删改目标。本文是证据与缺口索引，**不是最终验收通过声明**。完整目标仍未完成；不把自动化测试通过率或下表行数当完成百分比。

## 当前候选与本轮核对

- 本机仍为 `0.5.0-local.ai-client.63`。19:52 重新读取安装 EXE／ASAR 并计算 SHA-256，与原验证包一致；本地编译树 **425 项**与包内内容报告一致，传输探针涉及的 **5 项源／测试／脚本输入**也一致。
- [本地交付汇总](../test-results/r63-local-handoff.json)所引用的 **13 份证据摘要**重新核对一致。冻结回归仍为 **283 个实际文件、5,455 项通过、0 失败／待定**；本轮没有重新运行全量回归。
- 原生窗口只读观察仍为原陶瓷杯对话、v6、两张参考图和数量 3。其 `.46…` 目标与旧回执不一致的警告保留，**没有重试、改绑或把旧警告当新批次失败**。有效的新三条批次与人物批次是不同的本地创作记录。
- Windows 进程清单仍有外部 Codex；因此本轮不能证明“外部 Codex 完全关闭后”的最终场景。没有终止或操作外部 Codex。
- 后续恢复目标后的首轮补核：后台 `codex.exe` 只能证明进程存在，不能单独证明外部主窗口打开。改用 Computer Use 的只读窗口清单，实际返回 `OpenAI.Codex_2p2nqsd0c76g0!App`、窗口标题 `ChatGPT`，同时返回现有心影Pro窗口；因此当前确有外部宿主窗口，G1 仍未通过。未读取或操作该宿主窗口内容，未代为关闭；不把后台进程检查单独当作窗口状态证明。
- 首次只读检查器用正斜杠匹配 Windows 报告路径，取值为 undefined 后停止；改为路径分隔符正规化后完整复核通过。没有修改产品、安装包、既有报告或断言。
- 本轮无新增模型调用、素材上传、授权、生成、下载、安装、推送或发布；没有读取设置、密钥、Cookie 或浏览器配置。

证据等级：**实测**为记录中的 Windows 真实流程；**组件**为真实编译模块／引擎／SQLite 与隔离响应或确认替身；**实现**为当前源码所提供的行为。三者不能互相冒充。旧版实测只证明其记录范围；本轮同包摘要复核不等于把所有旧实测重新执行了一遍。

## 总体原则

| 原要求 | 当前实现与证据 | 判定边界 |
| --- | --- | --- |
| 保留架构、项目、会话、草稿和数据 | `src/core/service.ts`、`src/main/ai/generation-submission.ts`；[.63 保全汇总](../test-results/r63-local-handoff.json) | Windows 安装保全实测；826 项选定受管文件，不是完整浏览器备份 |
| 模型创作，程序处理上传／提交；内置、工作台、外部入口共用执行器 | `src/main/ai/generation-submission.ts`、`src/main/job-worker.ts`、`src/cli/director-run.ts`；`tests/ai-generation-submission.test.ts`、`tests/job-worker.test.ts` | 实现／组件；真实批次使用该链路 |
| 官方 MCP 优先，缺参数才明确网页兼容 | `src/main/official-mcp/service.ts`、`src/main/job-worker.ts`；[三条真实回执](../test-results/r58-video-continue-after-natural-completion.json) | 视频当前仍有兼容路径；不静默丢弃审核／联网等设置 |
| 不暗改模型、顺序、参数或审核 | `src/main/web-generation-request.ts`、`src/shared/generation-receipt-target.ts`；上述真实批次实际 POST 核对 | 实测范围为已记录的素材与设置，不扩大为全部模型组合 |
| 保留现有苹果风界面，不重做业务 | `src/renderer/AiDirectorPage.tsx`、`src/renderer/ai-director.css`、`src/renderer/App.tsx` | 本轮未改 UI |
| 先本地交付，批准后才发布 | [体验说明](AI_CLIENT_QUICKSTART.md)、[安装记录](../test-results/install-ai-preview-r63/installation-record.json) | 已安装本地候选；未签名，未推送／发布 |

## 第一阶段：私有 Codex 引擎与 API

| 原要求 | 可核对的实现／证据 | 状态 |
| --- | --- | --- |
| Pro 管理 App Server 启停、连接、异常恢复；不嵌外部窗口 | `src/main/ai/runtime.ts`、`rpc.ts`、`service.ts`；[真实停止与续聊](AI_INTERRUPTION_LIVE_SMOKE_20261129.md) | 实现、组件、Windows 实测；独立最终场景见 G1 |
| Key、地址、连接测试、模型状态及实际能力驱动的推理强度 | `src/renderer/AiSettings.tsx`、`src/main/ai/ipc.ts`、`api-diagnostics.ts`、`service.ts` | 实现／组件；真实 API 诊断已执行 |
| 固定 `gpt-6.1-sol`，无权限明确失败，不静默换模型 | `src/shared/ai-contracts.ts`、`src/main/ai/api-bridge.ts`；[真实 API](AI_API_LIVE_SMOKE_20261129.md) | 固定请求与服务模型声明实测；不能鉴定兼容服务实际权重 |
| 分别验证流式、多轮、图片、工具及模型回执 | [真实 API 五项检查](AI_API_LIVE_SMOKE_20261129.md) | 五项实测通过；保留初轮失败，不以“连接成功”代替 |
| 系统安全存储、日志脱敏，不入源码／包／聊天 | `src/main/main.ts`、`src/main/ai/store.ts`、`security.ts`；`tests/ai-store.test.ts`、`tests/ai-security.test.ts` | 实现／组件；本轮不提取或展示真实凭据 |
| 独立数据、配置、Skill、依赖；不改外部 Codex | `runtime.ts`、`security.ts`；包内私有引擎生命周期与编译内容报告 | 隔离与随包依赖已验证；外部应用关闭验收未做 |
| 外部 Codex 关闭时仍能多轮、流式、中断和错误处理 | 上述局部实测、私有引擎隔离证据不能替代该场景 | **G1 未验收** |

## 第二阶段：本地文件与完全访问

| 原要求 | 可核对的实现／证据 | 状态 |
| --- | --- | --- |
| 选目录、粘贴路径、拖文件／目录 | `src/renderer/AiWorkspacePanel.tsx`、`AiWorkspaceDropTarget.tsx`；[目录拖放](AI_WORKSPACE_DROP_20261130.md) | 实现／组件；指定目录真实授权另有实测 |
| 目录浏览、文件搜索、文本和脚本读取 | `src/main/ai/workspace.ts`、`file-search.ts`、`content-search.ts`；[真实文件](AI_REAL_WORKSPACE_ACCEPTANCE.md) | 实现／组件；简报与参考图实测 |
| PDF／Word／Excel，区分加密、损坏、不支持 | `documents.ts`、`document-window.ts`；[安装版文档](AI_INSTALLED_DOCUMENT_ACCEPTANCE_20261130.md)、[真实加密样本](AI_INSTALLED_ENCRYPTED_DOCUMENT_ACCEPTANCE_20261130.md) | DOCX／XLSX／PDF 短样本实测；不支持旧 DOC／XLS，不含扫描件 OCR，不声称任意文档可解析 |
| 看图、音视频规格、抽帧、辅助转写 | `media.ts`、`audio-transcription.ts`、`workspace.ts`；[媒体运行时](MEDIA_RUNTIME.md)、[转写边界](AUDIO_TRANSCRIPTION.md) | 实现／组件；两图实际模型分析已有实测；转写为独立能力／费用，不能凭规格声称听过声音 |
| 新建、编辑、复制、移动、重命名、导出 | `workspace.ts`、`workspace-files.ts`、`workspace-folders.ts`；[跨盘单项](AI_FILE_VOLUME_COMPATIBILITY_20261130.md)、[安装版目录](AI_INSTALLED_FOLDER_VOLUMES_20261130.md) | 新提示词保存实测；更多文件操作有隔离原生文件系统验证 |
| 运行必要本地脚本 | `workspace-scripts.ts`、`script-tools.ts`、`python-runtime.ts`；[运行约束](SKILL_RUNTIME.md) | 受控 Node／Python 实现与组件验证；不是任意 Shell，不自动执行每个 Skill 脚本 |
| 只读、项目读写、完全访问三档 | `permissions.ts`、`workspace.ts`、`ipc.ts`；`tests/ai-workspace.test.ts` | 实现／组件；实际用户许可保持，不替用户开启 |
| 本地读、云端分析、心影上传分别授权且可撤销 | 同上；[真实工作区许可后的流程](AI_REAL_WORKSPACE_ACCEPTANCE.md) | 实现／组件与指定工作区实测 |
| 不扫全盘、不自动上传整目录、排除敏感凭据位置 | `workspace.ts`、`file-search.ts`、`security.ts`、`runtime.ts` | 实现／拒绝用例；不把完全访问解释为系统权限绕过 |
| 删除优先回收、重要覆盖确认、访问／修改审计 | `workspace-files.ts`、`workspace-folders.ts`、`text-approval.ts`；[原生目录操作](AI_INSTALLED_NATIVE_FOLDER_VOLUMES_20261130.md) | 原生回收等为新合成样本、确认替身；未验回收站还原，后者不新增为原目标门槛 |
| 大目录按需搜索，不每轮全量读；能列明使用文件 | `directory-read-session.ts`、`file-search.ts`、`content-search.ts`；[文件搜索](AI_FILE_SEARCH.md)、真实文件记录 | 实现／组件；简报、两图、素材清单及提示词保存实测 |

## 第三阶段：完整 Skill

| 原要求 | 可核对的实现／证据 | 状态 |
| --- | --- | --- |
| 文件夹／ZIP 导入、选中 Codex Skill 复制，不改原件 | `src/main/ai/skills.ts`；[管理说明](SKILL_MANAGEMENT.md)、[Seedance 实测](AI_SEEDANCE_LIVE_SMOKE_20261129.md) | 完整 Seedance20 已导入；ZIP／错误恢复等有组件验证 |
| 列表、说明、开关、更新、卸载、版本回退 | `skills.ts`、`src/renderer/AiSkillsSettings.tsx`；`tests/ai-skills.test.ts` | 实现／组件；不是自动从网上更新任意技能 |
| 保留主／子技能、参考、脚本、资源、相对路径 | `skills.ts`、`skill-resources.ts`；安装保全与完整导入记录 | 完整树保留；不是压成一段模板 |
| 缺失文件、依赖、工具检测 | `skill-resources.ts`、`skill-manifests.ts`、`skill-dependency-resolution.ts`；管理说明 | 静态声明／版本／定位分开报告；不以存在元数据冒充脚本可运行 |
| 下拉／`$技能名` 显式选择，默认 Seedance20 | `service.ts`、`skill-invocation.ts`、`AiDirectorPage.tsx` | 实现／组件；根和摄影子技能实测 |
| 按需资料、创作连续性，不每轮整包注入 | `service.ts`、`creative-context.ts`；[重复上下文修复](AI_SKILL_CONTEXT_REUSE.md)、[真实子技能](AI_SUBSKILL_LIVE_ACCEPTANCE_20261130.md) | 完整正文复用组件验证，真实子技能与连续改稿实测；不承诺固定省 Token 比例 |
| 安装不等于脚本／网络授权；保留来源、版本、许可证 | `skills.ts`、`workspace-scripts.ts`、`permissions.ts`；管理说明 | 实现／组件；不要求为验收任意执行所有子技能脚本 |

## 第四阶段：AI 导演

| 原要求 | 可核对的实现／证据 | 状态 |
| --- | --- | --- |
| 新建、历史、重命名、附件、停止、失败重试 | `AiDirectorPage.tsx`、`AiConversationHistory.tsx`、`AiConversationRename.tsx`；`src/main/ai/service.ts`、`store.ts`、`attachments.ts` | 实现／组件；多轮、停止／重启续聊实测 |
| 对话、草稿、提示词切页／重启不丢 | `store.ts`、`src/renderer/quit-drafts.ts`；真实停止记录及 .63 安装保全 | Windows 实测，非整个数据库逐字相同 |
| 引用目录、素材、结果与项目 | `project-media.ts`、`attachments.ts`、`generation-target.ts`；[项目媒体](AI_PROJECT_MEDIA.md) | 实现／组件；本地两图、项目关联已有实测 |
| 创作、素材整理、参数、存文件、填工作台 | `workspace.ts`、`generation-plan.ts`、`generation-workbench.ts` | 创作／保存实测，工作台共享策略与冲突有组件验证 |
| 可编辑方案包含原文、素材顺序编号、项目会话、国内外模型参数、数量 | `src/renderer/AiGenerationPlanPanel.tsx`、`src/main/ai/generation-plan.ts` | 实际面板与真实请求核对；不是只读模型自述 |
| AI 对话与官方执行上下文分别持久化、不混 ID、不擅开会话 | `generation-target.ts`、`web-compatibility-session.ts`；[当前体验说明](AI_CLIENT_QUICKSTART.md) | 按用户已确认边界，新批次明确专用网页执行会话，Pro 管创作记录；旧方案不自动改绑 |
| 明确生成后内部自动执行，范围／数量／费用不扩大 | `generation-submission.ts`、`src/main/job-worker.ts`、`ipc.ts`；三条批次和人物批次 | 原生费用确认保留，上传和轮询不每步调用模型；不能代人确认 |
| 进度、实际 Token、原因，区分模型和心影费用 | `execution.ts`、`AiExecutionDetails.tsx`、`AiGenerationSubmissionStatus.tsx` | 实现和真实统计；缺失用量不能记零，字节不冒充 Token／账单 |

## 第五阶段：官方 MCP 与生成闭环

| 原要求 | 可核对的实现／证据 | 状态 |
| --- | --- | --- |
| Pro 自有 OAuth、官方上传组件、已开放的生图／视频／查询 | `src/main/official-mcp/`；[运行组件](OFFICIAL_MANAGED_RUNTIME_20261201.md)、[生图编辑实测](../test-results/r55-result-ui-acceptance.json) | 自有连接与真实生图已有证据；不能把已开放的一部分等同全参数视频直连 |
| 不读外部 Codex 凭据 | `runtime.ts`、`src/main/official-mcp/service.ts` | 实现与隔离；无借用外部身份 |
| 项目／上下文／素材身份／顺序／参数保真 | `web-generation-request.ts`、`portrait-card-identity.ts`、`portrait-upload.ts`；三条实际 POST 和人物记录 | 已记录真实批次实测；最新 .63 上传保护另经同包组件验证 |
| Seedance 2.5 国内／海外及适用设置 | `src/shared/model-profiles.ts`、`generation-options.ts`、`src/renderer/components/StudioParameters.tsx` | 实现／组件；真实批次核对国内版，不冒充所有海外组合实测 |
| 已有素材优先复用；账号、项目、内容隔离缓存 | `src/main/official-mcp/upload-*.ts`（实际文件见该目录）、`service.ts`；[上传缓存](OFFICIAL_UPLOAD_CACHE_RUNTIME_20261201.md) | 实现／组件；新任务仍校验可失效详情，不把缓存 ID 当审核成功 |
| 官方自动图片审核有效，视频独立授权保留，不伪造人物身份 | `src/main/playwright-adapter.ts`、`portrait-upload.ts`、`src/core/director-manifest.ts`；[人物批次](../test-results/r61-person-continuation.json) | 图片自动开关、视频独立授权与真实回执 `2249642`；无须重复已完成授权 |
| 不能等效传参数时明示兼容与原因 | `src/main/official-mcp/service.ts`、`job-worker.ts`；三条实际记录 | 已按保留审核／联网等设置执行网页兼容，不为直连改设置 |
| 先记意图、未知回执先核查、部分批次不重跑成功项 | `generation-submission.ts`、`web-submission-recovery.ts`、`src/main/job-worker.ts` | 组件与真实首条回执补认／仅继续两条未发送项实测；旧失败未回写成成功 |
| 真实提交／排队／生成中即结束 AI，结果后台入库，下载另行触发 | 三条 `2244972 / 2246447 / 2246450` 与人物 `2249642`；[结果原片](../test-results/r58-video-result-original-readonly.json)、[重编辑](../test-results/r58-video-reedit-readonly.json)、[批量原片](../test-results/r58-batch-original-readonly.json) | 真实回执、后台入库、原片播放／重编辑／三条导出实测；不把成片质量称为已人工验收 |

## 第六阶段：性能与恢复

| 原要求 | 可核对的实现／证据 | 状态 |
| --- | --- | --- |
| 完成提示词直接执行，不额外模型改写 | `src/cli/director-run.ts`、`src/main/ai/generation-submission.ts`、共用 worker | 实现／组件；最终执行是确定性流程 |
| 缓存官方能力、目录、素材并有失效条件 | `src/main/official-mcp/service.ts`、`runtime.ts`、`src/main/ai/` 缓存实现 | 实现／组件；不是永不过期缓存 |
| 减少固定等候、重复导航／上传／整页判断，状态驱动 | `src/main/job-worker.ts`、`portrait-upload.ts`、`reference-upload.ts`；[队列](QUEUE_DISPATCH.md) | 实现／组件；不把模拟旧等待的 fixture 称为实际旧版基准 |
| 区分网络、登录、参数、审核、额度、未知；仅安全有限重试 | `src/main/recovery-engine.ts`、`src/main/ai/security.ts`、`api-bridge.ts`、`web-submission-recovery.ts` | 拒绝／取消／回执丢失／部分批次等组件验证；真实故障仅在各记录范围内成立 |
| 阶段耗时、Token、工具次数可见 | `src/main/ai/execution.ts`、`request-payload.ts`、`src/renderer/AiExecutionDetails.tsx` | 实测统计已存在；缓存输入是输入子集，不重复相加 |
| 同条件比较旧／新全流程时间、请求、上传复用和实际 Token | [已有采样及限制](AI_REQUEST_EFFICIENCY.md) | **G2 未完成**；整理前后样本、12.341 秒两条提交片段都不是完整对照，不报提速倍数或账单节省 |

## 第七阶段与最终场景

| 原要求 | 证据与结论 |
| --- | --- |
| 现有草稿、顺序、库、会话、重编辑、收藏、预览、原件、批量回归 | 283 文件／5,455 项包含对应业务用例；真实结果播放／原片导出与重新编辑另有范围明确的证据。不是每个用例都做了真实账号端到端重放 |
| 大批量上传，避免单次 50 MB 传输限制 | [134 MiB／18 图真实 CDP 交接](AI_PACKAGED_LARGE_UPLOAD_20261130.md)与后续同包检查。有效本机路径交接，不证明所有大媒体都通过官网审核 |
| 断网、引擎退出、授权失败、重启、部分批次、回执丢失 | 对应 bridge／engine／worker／IPC／SQLite 测试与包内探针；真实停止重开、未知回执补认及部分继续另有实测。未声称所有外部故障组合都已实机制造 |
| Windows 与 macOS 路径、依赖、系统存储、进程和安装 | Windows 候选与保全已有证据；[Mac 准备](MAC_PYTHON_CANDIDATE.md)不是运行证明，**G3 未完成** |
| 保留数据授权、必要备份与回退方案 | .63 安装保全，C: NTFS 增量＋基础备份及 .61 回退包。选定受管文件，不是完整浏览器／凭据备份，无自动恢复。原目标不要求另造一键全 App 恢复功能 |
| 同事独立 API 与心影账号，不打包开发者密钥 | Pro 系统安全存储、自有 OAuth 和独立数据目录；本地包隔离检查。未做 Mac 同事设备验收 |
| 本地包、配置说明、验收／已知限制／回退方式 | [.63 交付](AI_CLIENT_COMPLETION_PLAN.md)、[快速说明](AI_CLIENT_QUICKSTART.md)、本文；仍为未签名本地体验，不是正式发布 |
| 外部 Codex 关闭、仅 Pro：读宣传片文件→Seedance→方案→存文件／素材→三条国内版→真实回执→结果与下载 | 所有主要分段已有记录，但**同一最终场景尚未在外部 Codex 关闭条件下完整执行，G1 未完成**。不拼接旧记录冒充该次场景已发生 |
| 批准后才推送／发布 | 未推送、未触发发布，也未用当前正式更新通道下发体验包 |

## 真正剩余的三项门槛

1. **G1：Pro-only 最终场景。** 由用户正常关闭外部 Codex，再在 Pro 内完成原最终场景；保留真实权限／费用确认。代理不代关 Codex、不自动重播上述已完成批次。本轮外部 Codex 实际仍运行，故未通过。
2. **G2：同条件完整效率对照。** 必须固定模型、创意、素材字节／顺序、参数、数量、账号项目、成功边界和缓存冷暖范围，分别记录旧／新真实执行时间、模型请求、工具数、上传／复用及实际 Token。API 计费回执缺失如实标未知，不能由字节或相邻历史样本推算。没有可用的受控旧流程结果前，不能给节省百分比。
3. **G3：Mac 实机。** 需可用的 Mac 环境完成包构建／安装、运行时、系统存储、路径与进程验收；分发签名／公证状态单独说明。当前只有 Windows 执行环境，不用静态归档检查代替实机结果，也不擅自推送 CI 或发布。

C: 约 5.09 GB 可用，继续保持 4 GiB 保留线。现有完整选定数据约 13.89 GB，不能为了额外恢复演练在 C: 复制整套，也不能把私密资料搬到 exFAT D:。这不新增为“自动全量恢复产品”需求。

下一步应消除上述真实验收门槛，而不是继续增加预览版、重复连接测试、付费重跑旧任务或不断扩大验收功能。未满足前不标记完整目标完成。
