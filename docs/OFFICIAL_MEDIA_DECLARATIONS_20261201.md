# 官方素材与历史字段：只读诊断，不是素材映射修复

2026-12-01 05:37，北京时间。源码、编译与隔离验证完成，实际安装仍 `.44`。本项没有访问生产 profile／凭据，没有新真实 MCP 元数据、模型调用、素材上传、Runtime lease 或付费生成；没有切换身份／项目／会话、提交、推送或发布。后续本地包状态以交付记录为准。

05:45补充：本项与前轮提示词一致性已纳入[本地`.46`包](AI_CLIENT_LOCAL_PREVIEW_R46.md)，同包核验完成但未安装。下述源码证据保持原时刻，不冒充实际安装版或线上验收。

上一轮只核对并答复进度，属于 no progress。本轮重读完整目标、AGENTS.md、IdeasWork Capability 技能及其 NPM_BINDING，补齐已开始的诊断实现及实际编译链路验证。完整七阶段目标继续 active，约70%的真实验收估计不变。

## 为什么先补诊断

官方随附 `AI_INFRA/TEXT2VIDEO.md` 要求普通图片携带 `material_id + cdn_url`，人像资产使用 `source_asset_id + cdn_url`，音频需要播放信息。仅有数字素材编号不能证明官网历史卡片可以回显。

目前 Pro 的 Runtime 包装仍只返回数字 materialId；已安装 npm 包与现有参考没有给出足以确认所有素材返回结构的新证据。不能凭示例、缩略图地址、嵌套同名字段或假定 data 包装就建立映射。本轮没有改 Runtime 上传、生成规划、素材缓存或提交逻辑，也没有宣称这部分已经修复。

新增只读观察让后续能通过 **Pro 自己的既有授权** 核对选中接口的请求及响应声明。仍需要真实声明与业务语义证据，不能拿隔离夹具当线上文档。

## 实现与边界

- `src/main/official-mcp/request-contract.ts` 新增独立的 `surveyOfficialMediaDeclarations`。沿用有限 schema 归一化及本地引用检查，限制8,192次观察访问；不载入远端引用，不展开原始文档给 renderer。
- 只允许固定路径：提示词 `prompt/text`，image／firstFrame／tailFrame／video／audio 的素材编号、CDN、人像资产、音频 SourceInfo 等。响应只观察固定的根／data／data.data及其有限数组形状；这些是观察范围，**不是新增响应解析别名**。
- 仅显示路径、根／嵌套／分支或局部／否定类别、显式类型和 boolean schema。不会推断必填性、有效类型交集、素材身份或模型支持。
- 区分文档没有提供 response schema、无法安全解析、未发现固定路径。前者不能解释成运行时不返回信息，后者不能解释成平台没有能力。
- 只遍历可达的 schema 位置；忽略 unused definitions、示例、默认值及 JSON 字面量。禁止用带点号或方括号的字面属性名冒充嵌套路径，不暴露私有容器名、默认值、地址或用户内容。
- `capability-inspection.ts` 把该有限投影加入既有只读返回类型。`OfficialCapabilityInspector.tsx` 新增默认折叠的“素材与历史字段声明”，请求与响应分区显示；展开／收起不发网络请求，不新增自动发现或业务执行。
- 既有 `officialRequestProperties`、上传前预检和完整提交契约门禁不变。相对上一轮冻结记录，service／runtime／plan／image-plan／create-receipt／boolean-options／material-contract／prompt-contract八个执行文件摘要全部相同。

## 测试与实际编译验证

1. 修改前18项新单测全部失败，反例原报告保留。后补两个字面属性路径碰撞测试，新增文件最终20项；界面新增3项，合计23项新测试。
2. 最终定向5文件／75项通过；三项类型检查、三项编译通过。renderer 仍有原大块体积警告，没有调高阈值。
3. 新入口 `node scripts/verify-media-declarations-regression.mjs` 全新执行12步：类型检查3、编译3、全量回归1、编译探针5。**268文件／5,087项全量通过，失败／pending／todo均0。** 不修改或套用旧提示词 gate 的267／5,064计数。
4. 实际编译 renderer → sandbox preload → 可信IPC → official service／共用worker → 真实隔离SQLite的界面探针通过。新增素材观察部分严格只有6次元数据工具调用：目录上下文＋目录，视频文档上下文＋文档，素材详情文档上下文＋文档；没有新增exec、上传、切换、草稿或任务变化。
5. 整个界面探针还跑完原上下文恢复／采用、批次、明确兼容及未知回执防重场景。OAuth、远端文档、Runtime上传和业务响应都是合成替身；宿主实际网络、子进程和外部浏览器计数均0，正常退出0，SQLite关闭重开保全。它不是生产安装版或官网实测。
6. 原提示词／历史8场景、请求契约、32种创建回执、6种上传内容保护重新执行通过。每条相关记录含真实隔离SQLite重开，不重放已接受或未知提交。
7. 冻结768项源码／测试／脚本／配置输入及399项编译输出；各步和结束独立复核相同。界面报告保留21张截图，**本轮实际查看新增请求声明和素材响应声明两张**，不声称人工检查全部截图。

界面验证脚本在运行前修正了嵌套 details 的 summary 定位，以及 HTML open 属性为空字符串时的判断；这是验证器适配，不是产品生成修复。

## 保留的一次独立复核失败

12步主 gate 已通过。首次独立 finalizer 错误地假定旧请求契约报告也有 `liveModelCalls` 字段，实际为 undefined，断言失败。该报告已有的 networkCalls、processStarts、livePlatformDispatches均为0。

保留失败脚本副本 `test-results/media-declarations-finalizer-20261201-attempt1.mjs`、失败说明JSON及原主gate。仅修正独立复核器的字段适用范围：四份探针检查共同实际计数，对确实有 liveModelCalls 的三份仍额外断言0。不补造字段、不改产品／测试／冻结源码。修正后的独立复核实际退出0。

## 证据

路径相对仓库：

| 记录 | 路径 | SHA-256 |
| --- | --- | --- |
| 修改前18项反例 | `test-results/official-media-declarations-red-20261201.json` | `a7ee1a4e9f77c3169dcae40b505e858ba8ef6e2181c6337e5e07a9ba3ccdcafa` |
| 定向75项 | `test-results/official-media-declarations-targeted-20261201.json` | `d964ff9146a34b080dbca2e9cde54dc0f1d43a4b73539cb2e0838707dca4b055` |
| 12步主gate | `test-results/media-declarations-regression-3df000e5-6501-4787-aa36-675ffd55b3d8/report.json` | `2710ae1705b5434bfeb2c800a6f2581b9b6c2c3bab8ca13e27c4682133645412` |
| 全量5,087项 | 同目录 `full-regression.json` | `a7cbca54220b7da6aeb06951ddd54ec2bc60c97fb87527786d35b6707104e692` |
| 独立复核 | 同目录 `final-verification.json` | `38468ecf05431513613172c984257ff9456809c17b4204becd72430c2940302f` |
| 实际隔离界面／IPC | `test-results/official-mcp-ui-c3ac7f76-ddfd-4d55-a97f-807ac2d31d3d/report.json` | `876354ed0d7983e41be88205ffc5d0adcca7fc781afcf3a7bcf0b469ea66ddd5` |

独立复核还核对实际安装EXE／ASAR以及旧 `.45` 安装器／EXE／ASAR摘要未变；没有访问生产业务表，不能说本轮重新逐表审计通过。结束独立复核C盘余量19,171,332,096字节，高于4GiB保留线；没有删除旧证据或测试现场。

## 尚未完成

这不是线上素材声明或上传返回结构的实查，更不是普通图CDN、人像资产及音频元数据映射修复。原项目 `eca5efb3719144159a1ac9baef612913`／原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 的真实生成保真仍0／3，不用另一会话中的三条完成任务抵扣。

等效官方直连、人物图／视频审核、生图、外部Codex关闭后的完整独立流程、同条件速度／Token、Mac实机／签名公证及最终用户体验仍有缺口。继续完整目标，不因诊断、测试或预览包数量增加提高真实验收百分比。
