# 项目统一会话入口与原会话续创边界

日期：2026-12-03。版本保持 1.0.0，仅本地体验制品。本轮没有切换用户当前项目／会话、上传、生成、重启用户实例、安装正式版或发布。

## 本轮实现

- 空间／项目选择器与工作台侧栏均自动读取官网新侧栏、旧生成会话目录和 Pro 已核实 MCP 会话的并集，不再要求从另一个入口找旧对话。
- 官网读取和已核实 MCP 列表独立完成；官网慢或需要登录时，原 MCP 会话仍可使用。保留官网顺序、置顶、标题；按精确项目和会话 ID 去重，其他项目的同名行不能混入。
- 点击官网行打开它自己的历史，不先切换生成目标。若所选 ID 已从最新目录消失，不偷偷打开第一行。支持搜索、刷新、历史分页、悬停和查看。
- 有官方已签发、Pro 已记住的精确会话引用时，显示续创入口，服务端读回相同项目／会话和 capability 模式后才能绑定。补齐项目尚无本地草稿时选择已有已核实会话的路径；不调用新建、上传或生成。
- 对没有已核实引用的官网旧会话，仅可看历史；不把官网 session ID 拼成 context_ref，不把复制到别的会话包装成原会话续创。
- 工作台按需优先读取当前绑定会话的官网历史，官网不可读时明确标注仅显示 MCP 已核实记录。此读侧逻辑不在生成提交链路上，不增加网页上传／点击提交。
- 从新入口重新编辑需要相同原会话。preload／IPC 传递 `requireOriginalSession: true`，主进程独立验证当前 MCP 目标等于原会话，不依赖界面禁用按钮。范围变化时不登记复用凭证或覆盖别的草稿。
- 保存、打开、刷新和重新编辑的迟到结果仍受项目／草稿／会话范围保护。未保存草稿先保存；只有明确点“＋”才会进入原有新建会话流程。

## 尚未打通：任意官网旧会话的纯 MCP 原会话续创

这仍不是完整需求完成。官网目录可提供 `avp_session_id`，但本轮实际检查到的目录行没有可用于 MCP 的 `context_ref`。`session_context` 字段名为 `workspace_id`、`workspace_mode`、`workspace_name`、`workspace_status`、`session_cwd`，不能把这些运行工作区元数据当成 MCP 会话凭证；未导出其值。

通过用户正在运行的体验版**自己的官方连接**重新读取原生工具元数据，仍为16项。已有官方工具说明要求使用服务端签发的 context_ref；工作区引用与带会话的引用并不等价。没有把两个 ID 拼接、修改签名引用或将工作区默认会话当作选中的官网旧会话。

该观察**不证明官方永远不支持**此能力。当前缺少可验证的“官网既有 project_id + avp_session_id → 官方签发的 session context_ref”的获取／绑定协议。要让任意官网旧会话都可纯 MCP 续创，仍需官方开放或说明这个映射；拿到后再接入精确读回与真实续创验收。

只读证据：

- `scripts/inspect-website-conversation-binding.mjs`：在体验版自己的已登录官网内调用固定只读目录端点，仅导出受限字段类型、不导出引用／凭据。此次22条合并前目录行，前后 MCP 目标、所有草稿和任务未变。
- `test-results/pure-mcp-preview-20261203-website-history-login-fix/pure-mcp-live-readiness-1796279504036.json`：原生工具目录，未调用发现的工具；原目标、草稿、任务不变。

## 验证与本地制品

- 类型检查、完整构建通过。保留已有 Vite 大 chunk 提示。
- 七文件定向测试165项全部通过：`test-results/unified-conversation-targeted.json`。
- 源码与包内 renderer／preload／IPC／官网读服务／复用凭证和排序、保存、重载通过：`test-results/website-history-ui-e5acde24-5c7b-4459-9cf8-828ba146637f/` 和 `test-results/website-history-ui-966ef63e-e734-4c40-9656-4a3069a881ad/`。响应为合成，不能冒充真实旧会话续创成功。
- 首次完整回归6666通过、1失败、7原有跳过，共6674项。唯一失败为未改动的 `ai-file-search` 宽目录测试，耗时5198ms；单文件26项重跑全部通过。没有放宽断言、超时或增加跳过。
- 最终完整低并发复跑 **6667通过、0失败、7原有跳过**，共6674项，exit0：`test-results/unified-conversation-regression-final.json`。没有测试／构建句柄仍在后台。
- 首个构建目录曾报告 ffprobe 复制 EBUSY，未交付；重新使用独立 `-final` 目录构建完成，无此错误。

交付目录：`test-results/pure-mcp-preview-20261203-unified-conversations-final/win-unpacked`。

- EXE SHA-256：`ad67e708a21ab80a2afc30c25f9e60bb809d585e5c58ef8394a42bd8b035aa83`。
- ASAR SHA-256：`8e0d454c50422cc0b55bda0fd5d37eef1b4d15b261980328d5dfda5fe4c797fb`。
- 498个编译文件与3个随包 Skill 文件逐字节匹配；隔离 appId／profile、禁用自动更新及外部 Codex 写入策略不变。
- 实际包的临时 AppData 启动、renderer／preload／IPC／SQLite、CLI／MCP、队列恢复及正常退出通过；没有访问用户 profile、真实 OAuth、上传或生成。
- 实际随包媒体工具8.1.3探针通过。

未替换仍在运行的用户体验版；正式版未改动，未提交／推送／发布。`docs/USER_GUIDE.md` 未改动，SHA-256仍为 `077DE5D4EC14E7AE9944253F36106A9855A8923EEF3B07BD524F5A6F414811D4`。

## 后续：用户授权替换运行版

2026-12-03 14:43–14:44（Asia/Shanghai），用户要求“替换运行版”，已完成上述 `-final` 制品的本地切换并启动。

- 通过 APP 自己的保存／正常退出屏障关闭旧体验版，没有强制结束进程。
- 退出后备份并校验 SQLite，备份位于制品父目录的 `saved-preview-sqlite/xinying.sqlite3`，共3731456字节。
- 新旧实例公共状态对比一致：官方 MCP 已连接、原项目和会话未变，API 配置仍在；Seedance20 保持启用，202个文件；7个本地草稿、8个任务的 ID 均保留。
- 新实例只读检查通过：精确制品路径一致、Runtime 可用、连接空闲、项目／会话已绑定；Seedance20 缺失引用为0。未调用模型，`modelVerified: false` 不能当作真实模型验收通过。
- 切换证据：`test-results/pure-mcp-preview-20261203-unified-conversations-final/authorized-switch.json`。
- 后续只读状态证据：同目录 `pure-mcp-live-readiness-1796280249653.json`。
- 没有上传、生成、另启授权、改变生成目标、修改正式版或提交／推送／发布。上文关于任意官网旧会话仍缺官方 MCP 引用映射的边界不变。
