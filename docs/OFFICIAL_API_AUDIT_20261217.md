# 官方 MCP 接口兼容审计 · 2026-12-17

## 范围与证据边界

本报告核对 PRO 实际依赖的 13 个业务接口，使用主代理保存的公共声明：
`artifacts/official-contracts-20261217/live-api-docs.json`。该文件含当前目录及 40+ 份文档；不含授权凭据。

- 本审计子代理仅在内存导入现有 TypeScript 检查器，对声明和合成数据运行隔离检查，未调用官方业务接口。
- 主代理另行执行的真实只读查询与本地合成结果分开记录；未把文档可读取、请求通过 schema 或合成解析通过表述为真实生成成功。
- 未执行生成、上传、人像注册、删除或项目创建；未以收费创建操作解锁查询依赖。
- `status=deprecated` 表示迁移标记，不是停用证据。仍可读到旧接口文档，部分旧只读接口实际返回 `code:0`；不得仅凭该标记改投新写接口。

## 结论摘要

1. **P0，已确认：素材详情声明层和返回封装层不一致。** 当前 `material_detail` 文档描述根层业务 payload，PRO 旧检查器要求 `data.material_id/data.material_type`，因此上传前误拦。主代理实际只读取得的是标准 `{code,status,message,data:{...}}` 封装；修复必须区分声明 payload 与 MCP 成功封装，不全局修改 transport。
2. **P1，已确认：团队人像删除多传了 `team_id`。** 当前 active `portrait_delete` 只接受 `portrait_ids` 且 `additionalProperties:false`；PRO 原请求仍会附加 `team_id`，本地完整请求验证确定拒绝。文档明确团队维度由入口中间件注入。应保留原项目／团队／人像归属独立核实，再按声明构造删除 body；不能因此弱化归属校验，也不自动重放未知删除。
3. **P1，已确认的能力限制：会话历史查询有创建依赖门。** 新的诊断 MCP Context 查询 `t2v_session_task_query` 被 `API_DEPENDENCY_UNMET` 拒绝；其文档明确依赖同 Context 成功执行 `t2v_session_task_create`。这不能靠重试、换项目或提交一次收费任务兜底。原生成成功的同 Context 通常具备前置证据，但不能据此保证新／其他 Context 可以查询。
4. 旧生成请求仍声明 `model_variant` 与 `auto_portrait_audit`，现有规划器能解析；没有证据要求本次改投 `generation_submit`。新接口模型键、任务回执与审核入口并不与旧接口等效，直接改名会破坏收费提交和回执保护。

## 逐接口结果

| 接口 | 当前状态 | 现有检查器与请求声明 | 响应／现场核对 | 结论 |
|---|---|---|---|---|
| `t2v_session_task_create` | deprecated | 完整请求投影成功；`officialCreatePlanningContract` 返回可用；单图 Seedance 请求及原任务 4K 升级 body 合成验证通过 | `response_schema` 是 `example/hint` 说明，不是严格 JSON Schema；旧回执仍固定从原 CREATE 读取 `data.data.base_task_id` | 保留旧收费路径。未真实生成，不能声称端到端通过 |
| `model_list` | deprecated | `$defs` 分类枚举正常解析；图片／参考生视频分类请求均通过 | 主代理真实只读查询两分类 `code:0`；响应包含 `data.model_config_list` 下各分类配置 | 当前可继续使用；不要仅因 deprecated 改写模型身份或自动换模型 |
| `t2v_session_task_query` | deprecated | 会话及游标请求均通过；LIVE 文档 + 合成空历史完整验证及解析通过 | 主代理在全新诊断 Context 实际查询被创建依赖门拒绝，不是真实历史查询成功 | 保持精确依赖错误与原上下文，不为读历史创建收费任务 |
| `task_detail` | deprecated | `project_id + task_ids` 请求通过；响应声明仍为标准 envelope + `data[]` | 主代理真实只读 `code:0` | 原任务 ID／项目核对路径仍有入口；不得把空列表当已完成 |
| `portrait_list` | deprecated | 私有 team/user 与公共库筛选／游标请求均通过 | LIVE 声明 + 现有 `portraitWindow` 合成 fixture 完整验证并解析成功；主代理真实只读 `code:0` | 旧列表可保留；继续只认明确 active、归属一致的人像 |
| `portrait_create` | deprecated | 原 `items/material_id + application_scope_list + agreement_confirmed` 请求通过 | 当前响应仍声明 `data.project_id/items`，其中 item 有 `portrait_id/base_task_id/liveness_status/application_scope` | 未真实注册；不要改投要求额外显式属性的新注册入口 |
| `portrait_query` | deprecated | 原 `task_ids` 请求通过；`response_schema:null` 是既存文档边界 | 文档依赖 `portrait_create`；未新增审核任务验证 | 继续只读原审核编号；无 schema 不是接受任意回执的理由 |
| `portrait_delete` | active | `{portrait_ids,team_id}` **拒绝**，`{portrait_ids}` 通过 | 文档明确 team_id 不放 body；未执行删除 | 本轮应修已声明字段构造，同时保留独立归属与删除后精确回读 |
| `project_list` | deprecated | 精确 `project_id/team_id/group_id` 查询通过 | 响应 schema 为 null；主代理真实只读 `code:0` | 保持精确 ID 过滤，不能因可能忽略筛选就选第一条 |
| `project_create` | deprecated | PRO 人类授权的 `project_name/app_domain/group_id/team_id` 请求通过 | 响应 schema 为 null；未创建项目 | 不迁移、不新增／重建；保留原创建意图与独立回读机制 |
| `material_upload_proxy` | deprecated | multipart 声明含 `contentType`／binary，通用 JSON-schema 投影拒绝是预期边界；实际由官方 Runtime 处理 | 声明仍给 `success/material_id/cdn_url/task_id`；本次未上传 | 不能把通用 JSON 投影失败误报成上传接口不可用，不能盲改 `material_upload` 新入口 |
| `material_list` | active | 新页码请求及根 payload 协议已由现有 `inspectOfficialMaterialPageProtocol` 识别 | 现有 `readOfficialMaterialPage` 已显式支持根 payload 声明 + 标准 MCP `data` 成功封装 | 不应全局再包一层；保留会话精确归属及分页完整性保护 |
| `material_detail` | active | 根 `material_id` 请求可解析；旧响应 `data.*` 假设与 LIVE 根 payload 不符 | 主代理实际只读返回标准封装；字段含明确 ID、类型、CDN 与平铺规格；原 `source_info` 不再透传 | 本轮核心修复，所有消费者必须共用身份核对后的统一素材 row |

## 隔离实验记录（不是官方业务执行）

通过 Node 内存 TypeScript 转译载入现有检查器，没有更改源码或夹具来获得结果。

### 请求 schema：15 项

14 项通过、1 项失败，失败项即团队人像删除：

- `model_list`：图片与参考生视频，共 2 项通过。
- `t2v_session_task_query`：默认与 event 游标，共 2 项通过。
- `task_detail`：精确项目及任务编号，1 项通过。
- `portrait_list`：私有与公共筛选／游标，共 2 项通过。
- `portrait_create`、`portrait_query`：各 1 项通过。
- `portrait_delete`：不带 team_id 的 1 项通过；带 team_id 的 1 项拒绝。
- `project_list`、`project_create`：各 1 项通过。
- `t2v_session_task_create`：单图参考视频（含 `auto_portrait_audit:true`）与按原任务 4K 升级，共 2 项通过。

### 响应 parser：2 个既有合成 fixture

- LIVE `portrait_list` 声明 + 原 `portraitWindow`：完整响应验证通过，`parseOfficialPortraitWindow` 成功。
- LIVE `t2v_session_task_query` 声明 + 原空 `historyPage`：完整响应验证通过，`parseOfficialHistoryPage` 成功。

第二项不覆盖平台依赖门；真实全新 Context 查询确实被拒绝，不能将合成解析成功冒充真实历史读取通过。

## 素材消费者统一范围

不要全局改变 `OfficialMcpTransport.toolData`。素材接口内部应在原始声明上下文选择唯一合法位置、验证原完整 schema 与明确成功封装，再验证精确 ID 和媒体类型，只投影 `{material_id}` 给生成。

- `service.ts` 的快捷改图、上传前预检、复用云素材、上传后详情核对、独立人像注册、结果库重新编辑共用该入口。
- `readResultHistoryEvidence` 必须使用已验证 row 读取 `is_ai_generated/task_create_parmas/cdn_url`，不继续硬读 `detail.data`。
- `fromOfficialMaterialDetailMetadata` 必须消费同一 row。新平铺规格支持需按声明核实；缺失的文件大小／帧率不能从 URL、文件名或预览编造。
- 上传后参考预览和原图链接也必须来自同一已验证 row，不能为显示缩略图采用另一套宽松解包。
- `material_detail` 文档不兼容时可在原 Context 只读刷新一次；不重传、不重注册、不重放 CREATE。真实身份矛盾仍停止。

## 安全回归入口

以下是应运行的测试入口，不代表本子代理已运行整套测试：

- `tests/official-uploaded-material.test.ts`：新旧声明、根引用、完整验证、ID／媒体类型／封装歧义拒绝。
- `tests/official-material-metadata.test.ts`、`tests/native-material-constraints.test.ts`：新旧规格来源、冲突与缺失规格不猜测。
- `tests/official-mcp-service.test.ts`：上传复用、详情查询失败后 SQLite 重开、不重传、原意图及一次 CREATE。
- `tests/official-mcp-image.test.ts`：快捷改图和图片生成也走统一检查。
- `tests/official-portrait-review.test.ts`：独立图片／视频审核编号与不可重放边界。
- `tests/official-portrait-service.test.ts`、`tests/official-portrait-generation.test.ts`：团队删除新旧声明、独立归属、公共／审核中拒绝、失联删除只回读不重发。
- `tests/result-history-edit.test.ts`：全员图片／视频原方案还原，不取当前参数冒充历史。
- `tests/material-list-protocol.test.ts`、`tests/official-library-service-current.test.ts`：标准封装、分页、当前会话精确归属、依赖门下的本机回执降级。
- `tests/official-dependency-rejection.test.ts`：不会为解锁查询执行前置生成或审核。
- `tests/official-create-receipt.test.ts`、`tests/official-create-receipt-check.test.ts`、`tests/official-mcp-results.test.ts`：旧收费回执与原件结果不被素材解包改动破坏。

## 不应顺带迁移的接口

`generation_submit` 使用 `model` 而非 `model_variant`，返回新任务结构，当前没有等效 `auto_portrait_audit` 声明；新 `portrait_register` 要求显式人口属性，和旧自动标注路径不同。`portrait_search` 的 `portrait_ids` 模式文档明确会同步远端审核状态，并非可随意重试的无副作用读。

因此本轮优先修复已证实的兼容断点；要迁移这些入口，应另立明确协议与审核／任务回执验收，不能把改 API 名称当成等效接入。

## 未验证项

- 没有真实收费生成、上传、人像注册、删除或新建项目测试。
- 没有 Mac 交互运行、同事电脑数据库或跨账号实际验收。
- 官方未来新增任意接口或字段不可能无条件保证兼容；应保持显式诊断、有限只读刷新、原任务／上传编号保留与不自动重放的安全边界。

## 本轮实施结果

- 已修复旧 `data.*` 与当前根业务声明的差异；实际 MCP 成功封装仍独立核对，不改通用 transport。固定路径解析保留原 Schema 根，支持合法本地引用，原始完整声明继续参与真实响应验证。
- 素材编号和媒体类型仍必须精确对应；双位置身份、缺字段、错误 ID／类型、失败状态、递归或猜测封装均停止。
- AI 导演、工作台、快捷改图、历史云素材、结果库重新编辑和独立人像注册共用统一素材 payload。图片、视频和音频均纳入隔离用例。
- 新平铺 `duration/width/height/format` 仅在同一原声明明确提供时采用，并与旧 SourceInfo 作冲突检查；缺失的字节数、帧率和页数不编造。需要这些规格而官方未提供时，应使用可核实的本地原件，不能把预览或文件名当作规格证明。
- 不兼容的素材文档仅在原身份／项目／会话只读刷新一次；新增上传前请求预检，不会为官方新增必填参数采用默认值、伪造素材编号或先上传再猜参数。内部用于校验的占位值绝不返回或发送。
- 团队人像删除仅在官方声明允许时发送 `team_id`；独立项目／团队／目标人像归属检查、公共和审核中禁止删除、删除后精确回读、不明回执不重放均保留。本轮没有实际删除任何人像。
- 停止提示改为中性说明，不再对上传前失败笼统显示“已有任务可能仍在生成”或作费用断言；未改变任务恢复／再次生成权限。
- 独立修复证明覆盖完整 542 个生产源文件，只允许本轮五文件差异；所有旧证明和官方历史声明的固定字节保持原样。新证明不继承旧发布权限，不授权本机替换、安装或推送发布。

### 现场只读核对

共核对 41 份当前官方文档、30 项当前公开 API 目录标识及 PRO 实际依赖的 13 个接口。真实素材列表、详情、两类模型目录、项目列表、人像列表及已有任务详情返回成功；新诊断会话的历史查询被官方依赖门拒绝，未提交收费生成解锁。仅保存公共接口声明与脱敏结构证据，未保存原素材 URL、名称、凭据或用户业务行。

对本次读到的 30 个生图／参考视频模型做只读兼容检查：29 项通过，PixVerse V7 因存在当前时长控件不能准确表达的选项仍标记待适配，没有伪装成可用或擅自转换参数。这不是 30 个型号真实生成成功的证明。

本机正式应用、API 配置、项目／会话绑定和历史数据未替换或迁移；没有收费生成、素材上传、审核注册、删除、项目创建、GitHub 推送或发布。

### 验证记录

- 主工作区首轮未排除文件的完整测试：554 文件，10,279 项通过，25 项断言失败，9 项原条件跳过。失败集中在旧源码版本证明、本机历史验收 artifacts 对应的旧 UI 基线及开发依赖偏差（如 tar 7.5.24／旧 node-gyp／Electron 43.4.1）；原始报告保留，未删除失败测试或旧证据。
- 隔离验收环境的 Vite 8.4.2、Vitest 4.1.12、tar 8.1.3、node-gyp 13.2.0、Electron 43.9.2 与同一锁文件一致；没有安装或替换主工作区依赖。
- 类型检查与生产构建通过；构建仍有既有大 chunk 提示，未顺带更改打包策略。
- 独立修复／历史包与构建依赖检查 6 文件、193 项通过；上传前请求预检加共享执行器 2 文件、48 项通过（其中新预检 29 项）。
- 最终完整隔离回归：556 文件，554 通过、2 个原条件跳过；10,484 项断言通过、0 失败、82 项原条件跳过，耗时 372.43 秒。运行没有按文件或用例排除测试；跳过项沿用原条件，不将它们计为通过。报告：`artifacts/official-contracts-20261217/vitest-final-isolated.json`。
- 最终主工作区与隔离验收树本轮 24 个修改／新增文件逐字节一致；完整生产源码 542 文件清单摘要为 `1866b196b95b76698cb5464f0795e16dfe57047d30c5752683e04d01d7875a6f`。新修复证明 `--verify` 通过，所有旧证明、旧版本和历史固定字节未变。
- 源码修复完成，但当前已安装 1.0.9 尚未替换，版本号未升级，未提交或推送 GitHub、未打包发布。实际安装包验收、Mac 交互与真实收费任务不能用本轮本地／只读结果冒充。
