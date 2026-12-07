# 纯 MCP：历史参数补全与样片模式核验

## 本阶段结果

历史记录缺少声音、规格、视频格式或高级开关时，可按原记录的精确官方任务号批量查询 `task_detail`，只补回实际存在、可验证的规范化参数。完整记录不增加查询；每批最多50个任务，不逐卡发请求。

已支持补充 `aspect`、`resolution`、`generate_audio`、`output_format`、`tools`、`auto_portrait_audit`、`prompt_optimizer`、`is_draft`、`enhance_video_hd`。这不是“任意旧记录都能重新编辑”：提示词、时长、模型和素材身份不从任务详情猜测；原记录缺少这些内容时仍保留不可编辑提示。

身份、项目、会话、任务、事件或模式冲突时不回填；原快照与详情已有非空值冲突时保留原数据，不任选其一。`tools:null` 不是联网关闭，未知工具、额外工具配置、重复工具不能降级成简单开关。读取过程中目标或身份改变则丢弃迟到结果，不注册可编辑素材绑定。

## 一次真实样片提交

- 官方任务：`2256175`，子任务：`864875`。
- 复用已确认图片素材 `2084391`，没有上传新文件。
- 返回明确包含 `is_draft:true`、`resolution:480p`、`output_format:mp4`、`generate_audio:false` 和 `auto_portrait_audit:true`。
- 有序图片回显仍为原素材编号；官方自动审核回显为开启，并复用已存在的人像 `portrait-befd06d24c5d`。**这是已有授权复用，不是本次又验证了一次新人物审核。**
- 取得正式任务号即结束提交验收，未等待成片、未下载、未重投。不能据此声称渲染成功、质量达标或“样片转正式片”已验收。

原始意图和回执保存在 `test-results/pure-mcp-draft-intent-20261202.json`、`test-results/pure-mcp-draft-create-20261202.json`。`scripts/verify-pure-mcp-draft-evidence.mjs` 离线重放真实文档、模型目录及回执，核对当前编译生产计划器会形成相同请求，并核对正式回执与有序素材。离线重放使用合成本地文件描述，不再次上传或付费。

最新 CREATE 文档的 `response_schema` 实际只有 `example` / `hint`，不是响应 JSON Schema。本阶段没有放宽通用校验器，也没有将示例文档冒充 schema 验收；正式受理依据为现有精确任务回执解析器。

## 仍未确认的高级参数

当前实时模型目录声明国内／海外 Seedance 2.5 支持联网及智能均衡，但 CREATE 文档没有对应请求入口。此前根 `web_search:true` 探测未生效，不能把 HTTP 成功当作联网开启。

当前生产计划器保持以下边界：

- 不猜 `tools` 等请求语法，不因界面有开关就宣称官方调用已支持。
- 不静默关闭联网，也不将本地 `smartBalance:false` 改成模型默认 `true`。
- 样片模式按官方声明强制 480p/mp4、关闭内嵌高清，只有原方案已选择这些规格时才提交，不偷改方案。
- 非样片任务的联网或智能均衡设置不能等效表达时，在上传／扣费前明确停止。这是兼容缺口，不是“官方模型不支持”的结论。

## 本阶段验证

- `npm run typecheck`、`npm run build`：通过。
- 最新全量：**5,945项，5,938通过，7跳过，0失败**；`test-results/pure-mcp-history-supplement-regression.json`。
- 历史相关65项：通过；`test-results/pure-mcp-history-supplement-stage.json`。
- 隔离 Electron：实际 renderer、preload、IPC、生产历史读取／补参／绑定、替换／排序、保存草稿和重载通过；`test-results/pure-mcp-history-ui.json`。OAuth和MCP为合成传输，真实网络、网页历史调用、上传、付费CREATE及子进程均0，不能冒充 App 自身授权实连验收。
- 真实回执离线重放：通过；`test-results/pure-mcp-draft-evidence-replay.json`。

源码版本仍为1.0.0。未安装、未启动生产入口、未读取安装版数据或授权、未推送发布。先前Windows目录包不包含本阶段新源码；仍不得直接双击当作安全隔离体验版。目标保持进行中。
