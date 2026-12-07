# 原 Pro 授权：任务与素材查询契约

2026-12-01 04:40—04:48（北京时间），使用已安装 `.44` 正常设置 UI 进行只读检查。本轮未改变产品源码、安装版本或正式路由，没有提交、推送或发布。

上一轮回执双字段修复已完成，属于 progress。本轮不是重复该测试：新核对四份此前未在 `.44` 实际检查的查询文档，确认当前官方契约与随附参考的差别。

## 身份与执行边界

使用 IdeasWork Capability 技能核对连接和当前文档要求。外部原生 MCP 的只读 `get_current_context` 显示 `active_context: null`、session `not_started`；没有初始化、切换工作区、新建会话、借用 Pro 的凭据或改用 CLI 身份。

随后使用 Pro 自己已有的 OAuth 和只读能力目录入口。全程保持项目 `eca5efb3719144159a1ac9baef612913`、会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`。该入口按原 Context 查询文档并在返回前核验范围，不触发接口执行。

## 实际观察

本次目录仍返回 101 个当前可见 API 标识，不是全平台目录。四份选中文档均显示查询操作，公开无条件请求字段已解析：

| 接口 | 本次实际显示的字段 |
| --- | --- |
| `t2v_session_task_query` | `after_event_id`, `around_event_id`, `avp_session_id`, `check_event_ids`, `event_id`, `only_show_success`, `project_id` |
| `task_detail` | `project_id`, `task_ids`, `task_type` |
| `task_status` | `project_id`, `task_id` |
| `material_detail` | `material_id` |

这纠正了一个会影响后续实现判断的前提：插件随附参考警告会话查询 schema 可能为空，但当前原授权实际返回的声明包含精确项目、会话及事件筛选。现有 `verifyOfficialCreateReceipt` 的精确回读路径具有当前字段名依据，不应因为旧参考警告就改用一般任务状态代替原会话证明。

这里只观察字段名与有限操作分类。没有读取响应 schema、完整默认值或字段描述，也没有执行这四个业务查询；不能声称已经验证返回记录、权限、`task_type` 的默认语义，或所有请求值的类型。素材详情只有单个 `material_id` 的根入口，本轮没有猜批量参数或使用任何素材编号调用它。

## 对尚未完成部分的影响

- 创建回执双字段源码修复与原会话校验保留；本轮没有降低验证条件。
- 创建接口的审核、联网、视频格式正式映射仍未确认。本轮没有重新读取创建文档，不将上一轮 23 个字段的观察冒充本次刷新。
- 随附参考要求的 `prompt + text`、素材 `cdn_url` 和人像 `source_asset_id` 仍需与当前创建及素材条目契约核对，不能从查询根字段推导映射。
- 任务详情或一般任务状态即使能查到任务，也不能单独证明它属于原批准会话。
- 原批准会话在网页编辑器中的访问／保真问题没有由此恢复；本轮没有再次打开网页编辑器或重提原任务。

## 数据与安装保全

复用已检查的受限只读审计逻辑，但以新的唯一文件名前后执行，没有覆写或重跑历史 before/after 文件对。包装器绑定原审计脚本 SHA-256，只替换证据文件名，原脚本不变。两次实际安装 EXE 的 RunAsNode 子进程均退出 0。

11 张业务表、三份对话草稿、原工作区权限、26 份指定原件及 EXE／ASAR 摘要前后一致。审计仅对上述内容计算摘要；不读取设置值、凭据或枚举浏览器 profile。结果观测时间继续按原规则不计作业务内容变更。

- 前审计：`test-results/official-live-r44-additional-docs-before.json`，SHA-256 `74ae4676f0de08a40f7a47258b72492a8dff6fd23860d9eca4d0dda16e90bfc3`。
- 后审计：`test-results/official-live-r44-additional-docs-after.json`，SHA-256 `541a5f893f11f5d1ce9fe991be69b069016ea93928b880e52d275f8ccc1f9782`。
- 有限人工原生界面观察：`test-results/official-live-r44-additional-docs-observation.json`，不是原始网络抓包。

使用 Computer Use 技能进行原生界面观察。一次导航点击因输入几何信息缺失被拒绝；重新观察后才输入，没有重复未知业务请求。检查后回到原陶瓷杯导演对话，实际确认方案版本 6、参考素材 2 项。

新增真实模型、上传、Runtime lease、业务查询执行和生成均为零。当前正式安装仍 `.44`；后续源码保护尚未打包。本轮没有宣称提速倍数或提高约 70% 的完整真实验收估计。最终独立流程、原会话、全部参数等效直连、Mac 实机等门槛继续保留。
