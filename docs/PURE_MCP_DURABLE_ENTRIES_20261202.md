# AI／Skill／MCP／CLI：持久批次与重试身份

日期：2026-12-02。仅本地开发、隔离验证和目录打包。版本保持 1.0.0；没有安装、启动用户 profile、推送或发布，没有关闭现有窗口。

## 发现与实现

已有 AI 方案提交会先保存批准记录，已有工作台手动提交也有独立持久凭据，不能说它们完全没有防重复。本轮补强剩余链路：

- 旧导演／结果重编去重只依赖可删除的 jobs 行。新 `GenerationBatchRequests` 独立保存请求编号 SHA-256、项目／批次／原始成员编号和总数，与队列在同一个事务中提交。删除任务不清除凭据；缺失、损坏、额外成员或批次不一致均停止，不解释成未提交。
- 入队前和复制后事务内各核对一次。第二 SQLite 连接获胜时返回它的原批次，仅清理本调用尚未使用的快照。凭据写入失败则队列和副本一并回滚。新增测试在原实现上先失败。
- 启动迁移捕获现存旧批次，不完整的保留不可重建标记。升级前已经完全删除且没有痕迹的旧请求不能恢复；缺少原清单批准摘要的旧批次也不能假装已核实它与新清单相同，不重投。
- 导演原清单规范化摘要、准备后方案摘要、素材映射／授权摘要与队列一起保存。JSON 属性书写顺序不影响摘要；提示词、条数、素材数组顺序和参数变化会冲突。复制后再次核对方案，避免其他进程的工作台编辑混入提交。
- 相同导演请求先查原批次，再只观察原任务，不重新路由、准备、授权或覆盖后来草稿；重启、源文件删除不影响此路径。
- AI 按同一凭据核对成员。原成员缺失时保留最后已知回执／编号，显示 attention，关闭继续提交及回执恢复按钮，不补生成。
- 请求／批次查询增加有 JSON 有效性保护的部分索引，`EXPLAIN QUERY PLAN` 确认使用索引，避免恢复检查重复扫描大提示词／媒体 JSON。迁移仍受既有迁移前 SQLite 快照保护。

## 入口与 Skill

MCP schema、主进程 IPC、CLI `director run/submit` 均要求固定 requestId；IPC 要求真实布尔 `confirm: true` 和受信主 frame，后续突变前复查 frame。

```text
director submit --manifest <path> --request-id <fixed-id> --confirm
director run --manifest <path> --request-id <same-fixed-id> --confirm
```

同一次重试不换编号，明确新增一批才更换。按照 skill-creator 规范，仅修改项目随包 Skill 的 CLI 示例和编号保存／复用说明，未改全局 Skill。原验证器通过；缺失的 PyYAML 6.0.3 只装在临时目录，未修改系统 Python 包。

## 验证

- 定向覆盖 SQLite 重开、源文件消失、草稿变化、清单冲突、部分／全部任务删除、凭据损坏、旧记录迁移、事务失败、复制期间第二连接提交、视频重编及 AI 状态。
- `scripts/verify-pure-mcp-director-cli.mjs`：11 次独立编译后 CLI 进程；缺编号拒绝、submit/run 共用原批次、删源文件／改草稿、换清单拒绝、删成员禁止重建通过。报告 `test-results/pure-mcp-director-cli.json`；回执为合成数据，不是官方实连。
- 类型检查、main／renderer 构建、diff-check 和 Skill 校验通过；原有 bundle 大小警告保留。
- 首轮全量 6,181 通过／1 失败／7 跳过。失败为 511 兄弟目录文件搜索约 5.2 秒超时，单独 26 项通过；首轮报告 `test-results/pure-mcp-durable-entries-regression.json` 保留。
- 降为两文件 worker，不放宽超时，后续全量 **6,183 通过／7 跳过／0 失败**（6,190 项／323 文件）；`test-results/pure-mcp-durable-entries-final-regression.json`。该轮与打包原生依赖重建有重叠，不作为干净最终验收。
- 打包后的独立全量 `test-results/pure-mcp-durable-entries-clean-final-regression.json` 为 **6,181 通过／2 失败／7 跳过**。失败是实际私有 App Server 的文件重命名拒绝分支和整目录移动同意分支，均在回复最终状态断言失败；旧报告未保存实际工具输出，根因尚未确认，不能据此宣称产品失败或已修复。
- 随后原四个同意／拒绝场景定向重跑通过；补充仅合成 fixture 的最后消息、工具输出和 provider 异常诊断后，整个 `ai-engine.integration.test.ts` **29 项通过**，报告 `test-results/pure-mcp-engine-diagnostic-regression.json`。未改成功断言、超时或跳过项；仍需带诊断的完整独立回归。
- 带诊断的独立全量随后 **6,183 通过／0 失败／7 跳过**（323 文件／6,190 项，220.91 秒），`test-results/pure-mcp-durable-entries-diagnostic-full.json`；没有打包／原生依赖重建重叠。前述两项本轮未复现，根因仍未确认。其后补充的入队前内容绑定和批准输入副本见[准备阶段报告](PURE_MCP_DIRECTOR_INTENT_20261202.md)，不以本轮全绿替代新增源码的验证。

## 最新本地包

`test-results/pure-mcp-preview-20261202-durable-entries/win-unpacked/心影Pro MCP 体验版.exe`

- EXE SHA-256：`bdcdf8dd639456d3166e05b7b87a57a2d82a96514463eb09cf2606a5d48e26af`。
- ASAR SHA-256：`8aacfaf8ef3690066229921ee338c0d3ed3918e000e3ad15784062f3df1705a6`。
- 482 编译文件＋3 随包 Skill 逐字节一致；worker 浏览器调用 0。独立 appId／preview profile、关闭自动更新和外部 Codex 写入的策略保留。
- 实际生产 ASAR main＋真实 renderer/preload/IPC/SQLite 隔离双启动通过。包内 CLI 与 IPC 重试定位同一导演批次，重启后原批次及后来草稿保留；手动持久恢复也通过。`test-results/pure-mcp-preview-startup.json` 绑定本包指纹。
- 首次新增探针因 Electron 仅序列化 Error.message、不保留 code，观察断言失败；只修正观察器，以新临时 profile 通过，生产包未改。不是平台失败／补投。
- 包内媒体 8.1.3、Python 3.14.10 通过。真实私有引擎＋合成模型／Skill／平台通过，attempt `f3ca6de1-3539-4efc-8085-323b12d33771`，报告 `test-results/ai-packaged-conversation.json`。不算真实 API 或完整 Seedance20 创作质量证明。

## 边界

本阶段证明本地批次身份／恢复，不是官方服务端幂等承诺，也不是所有入口真实断网、扣费后丢回执实连验收。本轮官方网络／上传／CREATE 为 0，未重放已受理任务。

用户仍运行旧 `runtime-confirmation` 包，尚未切换本包；结果库分页虽已在本包，真实云端旧素材是否恢复仍待原绑定实测。未强退／热改用户窗口。

仍需真实 GUI 拖拽／替换→官方回执、真实 AI API＋完整 Seedance20、批量原片下载、未证实高级参数／完整旧云端记录、全入口故障实连和 macOS 实机。迁移目标保持 active。
