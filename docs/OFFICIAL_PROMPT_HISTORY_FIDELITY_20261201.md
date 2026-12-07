# 官方直连：提示词与官网历史回显一致性

2026-12-01 05:19，北京时间。**源码修复和隔离验证完成，未打包、安装或发布。实际安装仍 `.44`，此前 `.45` 制品未改变。** 完整七阶段目标继续 active，约70%的真实验收估计不变。

上一轮只回答进度，属于 no progress。本轮重新读取完整目标、AGENTS.md、IdeasWork Capability 技能及 NPM_BINDING，继续已开始的实际修复，没有缩小总目标。

## 官方依据与修复范围

官方随附 `AI_INFRA/TEXT2VIDEO.md` 明确：生成端使用 `prompt`，官网历史回显使用 `text`，必须同时发送且完全相同；不得改写已批准提示词。按技能要求，补充参考不能代替当前完整请求 schema 或成为猜测字段的依据。

此前视频及图片规划器只构造 `prompt`。现在两条规划路径均携带相同的原始 `promptSnapshot` 到 `prompt`、`text`，不 trim、不统一换行、不做 Unicode normalization，不插入默认提示词，不使用废弃 `input`。

- 只有无条件根入口明确声明两项字段时才规划直连。支持现有安全投影解析出的根 allOf／本地引用；不把可选分支、嵌套字段、继承属性或 permissive additionalProperties 当作声明。
- 字段声明为对象 schema 或 boolean true 可继续，但完整原始 schema 仍在上传前预检、上传后最终校验。声明缺失／损坏、text 类型／const／长度约束不符时不上传或创建。
- 上传后声明变化则保留已确认上传记录，停止生成，不写一个假的“已发送待回执”付费检查点。
- 已锁定官方通道或图片任务按现有机制停止；未锁定的视频沿用明确的兼容通道规则，不新增自动重提或身份／会话替换。
- 仅把 `text` 加入现有有限诊断的公开字段名集合，没有放松 schema 校验，没有记录用户提示词内容到诊断错误。

相关产品文件：`src/main/official-mcp/{prompt-contract,plan,image-plan,request-contract}.ts`。成功路径单测和三个既有编译夹具明确标记新增 text 声明为 **synthetic**，不是新取得的线上能力证据。

## 先失败、后验证

所有失败及合成 SQLite 原现场保留，没有改写历史报告：

1. 原始28项新增单测全失败：`test-results/official-prompt-history-red-20261201.json`。
2. 首次编译服务探针先被夹具未显式关闭的联网设置拦截，不能作为 text 缺失反例。已只读检查其合成数据库，错误为“不能等效传递联网搜索设置”。原记录：`test-results/official-prompt-history-8d268831-8eca-45d2-be9c-7e6be3da8add/report.json`。
3. 仅修正夹具，显式设置 networkEnabled=false 等合成任务选项；旧编译模块于是确实发出一次合成创建请求，但 `body.text` 为 undefined，准确击中目标断言。有效编译反例：`test-results/official-prompt-history-ac5bcacd-f540-424b-a2f1-9e42b2b73323/report.json`。这不是官网真实创建。
4. 源码修复后首轮定向5文件／300项有2项旧预期请求体遗漏 text，补齐预期；一次后续快速命令实际只匹配4文件／270项，均通过，不把它写成5文件。最终下列全量包含全部相关测试。
5. 补入根引用、boolean true、可选分支、宽松未声明字段及继承属性用例，新增单测最终共38项。

## 最终验证

入口：`node scripts/verify-prompt-history-regression.mjs`。

- 三项类型检查、三项编译、全量回归及四组原生服务探针，共11步实际退出0。
- **267个文件／5,064项单测通过，0失败、pending及todo。** renderer 大块体积警告保留，没有调高阈值。
- 冻结766项源码／测试／脚本／配置输入；编译后冻结399项输出；各步及结束独立复核相同。没有用旧 `.45` build gate 对新源码冒充一致。
- 新8场景：图片／视频各自 accepted、missing text、受限 text、上传后 text 声明消失。使用实际编译 OfficialMcpService、共享 JobWorker 和真实隔离 SQLite；任务原文、目标、参数、素材快照及测试原件保留；每个场景关库重开，原已接收任务不会再次调用远端，待人工任务不重放。
- accepted 两项各一次合成上传、一次合成创建；missing／restricted 四项零上传、零 lease、零创建；changed 两项各一次合成上传、零创建。
- 原请求契约探针、32种创建回执和6种上传内容保护场景重新执行通过。所有原生探针明确阻断真实网络和子进程，远端模型／OAuth／lease／上传／回执均为合成替身，不是 Runtime Core 真实上传或官网生成验收。

首轮完整 gate 已通过，但验证器 JSON 对象的同名 `installed` 状态覆盖了用于报告的安装摘要字段（运行中的摘要比较仍实际执行）。只把报告字段改为 `installedHashes`，保留首次报告，**重新执行全部11步**，不继承旧成功标记。产品源码未因该记录修正而改变。

最终证据：

| 记录 | 路径 | SHA-256 |
| --- | --- | --- |
| 完整 gate | `test-results/prompt-history-regression-ab38b3b5-5ada-4bf1-bc77-bbb8410be209/report.json` | `16b56cab3001ff54e9c3090b779c212f1a605f7283995cc201adbe0778e0f70f` |
| 全量单测 | 同目录 `full-regression.json` | `599854fa85c80011bc032cfa1c1c37080bce441113e7c92050384937f310c55d` |
| 结束独立复核 | 同目录 `final-verification.json` | `169f59436af35abd18a53c6a0de3da50be272822518cf65cf0026b0f0d4f2be6` |
| 新8场景 | `test-results/official-prompt-history-cbdc7a47-b3e1-459e-8c78-dd0ffef21721/report.json` | `889659babc008be3f2e972742c11fd16a316c253eb79ec1cf1f73f47af897b71` |

独立复核脚本 `test-results/prompt-history-finalizer-20261201.mjs`（其摘要亦绑定在复核记录内）重新检查全部输入／编译文件、11步日志退出与摘要、全量数量、四份唯一原生探针报告、安装摘要及旧 `.45` 的三项制品。不是仅看 manifest 上的 passed。

## 安装、数据及真实验收边界

安装版 EXE／ASAR 摘要仍分别为 `0c696daa6db346cabb9671e07045a76b8989a9cb59548715f0e34e5a18cfc836`、`50bae2a02fd346a99f6f635624138be622ddb764da22313200e5216d1c9f48a4`，对应原 `.44`。D盘 `.45` 安装器／EXE／ASAR与既有交付摘要一致；它们**不包含本次新修复**。

未启动生产 main、强退APP、安装、访问生产浏览器 profile／凭据、新建安装备份或重新审计生产业务表；不能声称生产数据库本轮逐表核对通过。未发起新的真实模型调用、上传、Runtime lease、业务查询或付费生成。没有提交、推送、发布、切换项目／会话、重绑历史任务或更改用户参数。最后C盘余量21,132,152,832字节，高于4GiB保留线，未删除旧证据、包或测试现场。

**本修复不证明线上现在已声明 text，也不证明官网历史卡片已真实显示正确。** 最近一次线上有限字段观察尚未确认该入口；本轮没有新的线上 metadata 读取，更没有以宽松 schema 或补充参考直接拼未声明字段。

后续仍需当前完整创建／素材条目契约与 `material_id + cdn_url`、人像 `source_asset_id + cdn_url`、音频播放信息等映射一致。目前 Runtime 包装仍只返回数字 materialId，服务仍构造数字素材条目，这个缺口未在本轮冒称修复。原选定项目 `eca5efb3719144159a1ac9baef612913`／会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 的真实保真仍0／3。

等效官方直连、人物图／视频审核、生图、关闭外部Codex后的完整独立流程、同条件速度／Token测量、Mac实机与签名公证及最终用户验收仍未全部完成。继续原七阶段目标，不因增加测试或预览版本提高真实验收百分比。
