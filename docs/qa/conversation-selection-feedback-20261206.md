# MCP 会话选择反馈（2026-12-06）

后续更新：显式续接代码已接入，但真实旧会话仍被官方拒绝。失败后的本地绑定不再被当作远端未改变的证明，后续源码撤下确认勾选并提示核实目标，原目标的再次点击也不再直接 no-op。本文下面“当前仍使用”的描述仅是此前只读核验版本的历史记录。最新实际包与源码边界见 [真实续接验收](mcp-conversation-resume-20261206.md)。

## 问题与边界

点击已保存 MCP 会话时，客户端通过 `get_current_context` 精确核验服务器签发的 context_ref。截图中的拒绝发生在该只读核验阶段，不足以证明 MCP 一律无法实时切换，也不能推断登录过期或旧会话被删除。已保存记录不是持续可用性承诺。

本次不改变官方协议、不猜测 context_ref、不调用 switch_context 兜底、不自动重试、不新建替代会话、不上传或生成。官方未接受的历史会话无法仅靠客户端界面变更恢复。本次没有进行真实旧会话续接验收。

## 修复

- 仅工作台中再次点击已确认绑定的当前目标时直接反馈，不重复保存或核验。项目选择器仍传递所选目标给父页面；实际绑定不一致时仍须核验。
- 已保存的候选项标明“已保存／点击核实使用”；失败项标明“暂未核实”，不谎报已过期或永久不可用。
- 切换结果与目录读取、草稿保存错误分离：中性切换提示、折叠技术详情、对所选 ID 的显式“重新核实”。匹配官网历史时还提供只读历史入口。
- IPC 拒绝后只读回查本地实际绑定。仅确认仍匹配原选中目标时才说“当前仍使用”；回查失败或绑定已变化时显示待确认，不维持虚假的当前目标勾选。
- 后端已返回精确目标但界面回调失败时，重试只重新同步界面，不重复创建或选择会话，也不把旧工作台草稿写回。
- 新建响应不确定时只允许刷新列表确认，避免自动重复新建。
- 保留原草稿、素材、排序及历史，保留作用域变更、异步迟到和 busy 释放保护。

## 验证

- `npm run typecheck`
- `npx vitest run tests/project-conversations.test.ts tests/conversation-list.test.ts tests/official-directory-service.test.ts tests/project-target-picker.test.ts tests/official-conversations.test.ts tests/official-context-recovery.test.ts tests/official-context-adoption-ipc.test.ts`：190 项通过。
- `npm run build`
- `node scripts/verify-conversation-selection-feedback.mjs`：实际编译渲染器、生产 preload/IPC、隔离 SQLite、模拟官方拒绝；验证浅色／深色反馈、保留当前选择、相同 ID 显式重试、无自动新建／生成／网络或子进程、草稿及素材顺序保留。
- 补充历史记录界面、封面、官网历史界面回归后共 10 个测试文件、230 项通过。
- 本地打包到 `test-results/pure-mcp-preview-20261206-conversation-feedback/win-unpacked`；不覆盖当前运行版，不推送、不发布。隔离打包启动、CLI/MCP、重启保留草稿验证通过，报告见输出目录 `startup-verification.json`。
- 包 ASAR SHA256：`dae26548ef83bf31354ef21843d059a1525fb5f557e39446a4cdc8a5a7ff98b9`。

以上自动化验证是客户端行为验证，不是对官方允许恢复任意旧 MCP 会话的保证。
