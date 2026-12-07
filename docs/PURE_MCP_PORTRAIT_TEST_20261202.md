# 纯官方 MCP 人像自动审核实测（2026-12-02）

## 结论与边界

用户已授权真实人像兼容性及付费测试。使用仓库既有的成年合成人像测试图，在当前已授权官方 Context 内执行：官方 Runtime 上传一次，官方 MCP 分别提交国内版及海外版各一次。未操作网页，未先登记虚拟人像，未要求人工点击授权。

**两条任务均由官方自动审核通过并生成成功。** 因此，不能因为 agent request_schema 未列出自动审核字段，就判断官方 MCP 不支持此能力。Pro 原来的限制过严。

这些是官方接口真实调用证据，不等于安装版已升级，不等于整个 App 的纯 MCP 迁移完成，也不能据此推断其它模型或所有高级开关可用。

## 可核对证据

| 项目 | 国内版 | 海外版 |
| --- | --- | --- |
| 模型调用标识 | `doubao-seedance-2-5-260628:reference2video` | `dreamina-seedance-2-5-260628:reference2video` |
| 原始上传素材 | `2084391`（同一次上传） | `2084391`（复用，无重复上传） |
| 正式生成任务 | `2253120` | `2253280` |
| 自动审核任务 | `2253119` | `2253279` |
| 审核结果 | `SUCCESS` | `SUCCESS` |
| 生成终态 | `SUCCESS` | `SUCCESS` |
| 成片素材 | `2084483`，`.mp4` | `2084690`，`.mov` |
| 自动审核回显 | `input_params.auto_portrait_audit:true`；`auto_portrait_audit.enabled:true`，`audit_count:1` | 同左，scope 为 `seedance_overseas` |

共同参数：`9:16`、`480p`、4 秒、关闭生成音频。测试图：`test-results/virtual-portrait/synthetic-adult-portrait.png`。测试提示词仅要求成年合成人像自然眨眼、微微点头。

项目：`eca5efb3719144159a1ac9baef612913`；上下文会话：`56202331-262d-45ab-b19b-ccafc3768c43`。全程复用已确认的上下文，未切换账号、团队、项目或会话。

本地意图／正式回执：

- `test-results/pure-mcp-portrait-intent-20261202.json`
- `test-results/pure-mcp-portrait-receipt-20261202.json`
- `test-results/pure-mcp-portrait-overseas-intent-20261202.json`
- `test-results/pure-mcp-portrait-overseas-receipt-20261202.json`

意图文件是投单前记录；**不得因为意图仍写 prepared 而重新创建任务**。正式任务号和本报告才是后续只读查询依据。未保存 OAuth、Runtime lease 或供应商临时签名地址到此报告。

## 契约差异及处理

1. 实时文档要求单字段 `prompt`，不额外复制到 `text`／`input`。旧版 bundled 文档与此不一致，以实时声明和实际服务端结果为准。
2. 普通参考素材传 `{material_id}`，服务端补元数据。Pro 校验 `material_detail` 原完整响应、精确素材编号及媒体类型后，只投影 ID；不拼接 CDN、文件名或 SourceInfo。
3. 当前 agent schema 是开放但不完整的；模型目录声明自动审核能力，本次真实请求及规范化回显证明了字段可用。Pro 仅对上述精确模型／字段补充已验证映射，仍执行原完整 schema 校验；不覆盖显式禁止或限制。
4. 每次使用补充映射，都要求本次正式回执再次回显原选项。缺失回显保留原任务号，只允许原号只读恢复；明确矛盾保存拒绝证据，不能自动重投或用后续响应抹掉矛盾。
5. 海外版 `output_format:"mov"` 的规范化输入／模型结果回显和最终 `.mov` 产物已验证。官方 `artifacts.format`／媒体元数据仍标为 `MP4`，因此另对正式产物执行有界 Range 读取文件头（HTTP 206、`Content-Type:video/quicktime`、`ftyp` 的 major brand 为 `qt  `），确认实际是 QuickTime/MOV 容器，不只看后缀；未保存成片文件。没有据此推广到所有模型。
6. 海外探测中的根字段 `web_search:true` 未生效（回显 `tools:null`）；`enhance_video_hd:false` 也没有独立确认。**不得宣称联网搜索或智能均衡开关已被 MCP 正确传递。** 未将这两个字段加入已验证映射。
7. 正式 CREATE 可以只有 `base_task_id`，事件编号／官网对话卡片编号为空。Pro 保存本地创作历史和真实上下文，不伪造 `event_id` 或官网卡片位置。
8. `portrait_query` 对这类自动审核任务要求先调用 `portrait_create`。本轮遵守依赖，没有为查询而额外登记人像；改用已授权且文档确认适用的 `task_status` 查询真实审核任务编号。

## 回归与未验收项

源码已增加 prompt／素材编号契约、自动审核窄映射、选项回显、回执未知防重投、SQLite 重启恢复等回归。单元测试是合成输入验证，不替代上表真实调用。

本轮最终全量回归：5,569 通过、7 跳过、0 失败（共 5,576 项），类型检查及生产构建通过。报告：`test-results/pure-mcp-full-regression.json`。7 个跳过项没有计作通过，也不代表跨平台实机验收。

尚未做安装包端到端验收、Mac 实机验收；多人视频独立授权、其它模型、联网工具、官网历史与收藏等仍按迁移清单逐项核实，不能把两条成功的人像测试当作全产品验收。
