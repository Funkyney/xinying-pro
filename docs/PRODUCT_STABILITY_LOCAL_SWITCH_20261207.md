# 产品稳定性修复：本地体验版切换

用户本轮要求：“替换我试试”。已完成本地 MCP 体验版切换；版本保持 1.0.0，正式安装版未改动，没有推送或发布。

## 已运行的新包

- 路径：`test-results/pure-mcp-preview-20261207-stability-fixes/win-unpacked/心影Pro MCP 体验版.exe`。
- 本轮标记：`xinyingProductStability = ordered-reuse-archived-snapshots-markdown-resizable-v1`。
- ASAR SHA-256：`a0cb64830b288619d78471efdcf453f36b0e2cc88c75321acb19d54c90572e08`。
- EXE SHA-256：`f22881191391f97a3ffb57d60372396a0c0bd07cb710356ac5a47b979e93a33a`。
- 构建配置：`scripts/packaging/local-stability-fixes.cjs`；独立预览标记、数据目录与禁用更新器策略保持不变。

## 切换与保留

使用 `scripts/switch-pure-mcp-local-preview.mjs --user-requested-local-update`，先确认无进行中的官方／AI 操作，再经 APP 的真实保存退出屏障正常退出；没有强杀或直接重载。

退出后复制并核对 SQLite 摘要，备份位于 `test-results/pure-mcp-preview-20261207-stability-fixes/saved-preview-sqlite/xinying.sqlite3`，原运行包完整保留在 `test-results/pure-mcp-preview-20261207-dock-tab-close/win-unpacked`。

新进程启动后的公开状态与退出前对比通过：官方连接及原项目／会话绑定、API 已配置状态、Seedance20 启用状态及 202 个技能文件、9 个本地项目与 30 条任务 ID 均保持。未读取或导出凭据，没有提交真实生成。

切换证据：`test-results/pure-mcp-preview-20261207-stability-fixes/authorized-switch.json`，`ok: true`，完成时间 `2026-12-07T00:29:09.429Z`。

## 本轮安装包与运行核对

- `npm run build` 通过；保留单块前端资源超过 500 kB 的构建提示。
- electron-builder Windows x64 目录包成功；未生成或发布正式安装器。
- `verify-pure-mcp-package.mjs`：554 个当前编译文件、3 个内置技能文件逐字节匹配。
- 包内依赖版本：`tar 8.1.3`、`react-markdown 10.1.0`、`remark-gfm 4.0.1`，避免只替换编译文件而漏依赖。
- `verify-pure-mcp-preview-startup.mjs`：隔离配置下，实际包内 main／renderer／preload／SQLite／CLI／MCP 与正常退出及重启保留检查通过；无外部请求。这不是用户真实生成验收。
- 切换后的真实运行进程，`verify-director-entry-running.mjs` 与 `verify-ai-agent-models-running.mjs` 均通过：AI 导演可打开，单 Agent、完全访问入口和模型选择可见、无输入区横向溢出；API 已配置、思考模型 `gpt-6.1-sol`、Seedance20 启用。保留用户当前选择，不重置为默认生成模型。
- 实测记录：新包目录上一级的 `pure-mcp-package-audit.json`、`director-entry-live.json`、`agent-models-live-ui.json`。
- `docs/USER_GUIDE.md` SHA-256 仍为 `077DE5D4EC14E7AE9944253F36106A9855A8923EEF3B07BD524F5A6F414811D4`。

源码修复、全量单测与剩余限制见 `docs/PRODUCT_STABILITY_FIXES_20261207.md`。本轮没有真实付费端到端生成或 Mac 实机验收，等待用户本机体验反馈。
