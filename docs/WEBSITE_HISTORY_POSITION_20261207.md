# 官网历史入口位置 · 2026-12-07

- 项目对话侧栏顺序调整为：当前项目 → 搜索 → MCP 生成目标及会话列表 → 官网历史（登录状态、查看按钮、历史列表）。工作台与项目选择器共用该组件。
- 官网历史区域使用轻分隔线，与 MCP 生成目标分组区分。遵循 `emil-design-eng` 的清晰分组原则，不新增动画。
- MCP 折叠仅隐藏其目标列表；官网历史入口及登录状态不随之隐藏。未改动历史读取、授权、会话绑定或生成提交逻辑。
- 相关三个测试文件共 77 项通过，类型检查与生产构建通过；保留既有单 JS 资源大于 500 kB 的构建提示。
- 隔离 Electron 界面验证通过，检查实际布局顺序、折叠后入口可见性及既有登录状态行为。证据：`test-results/website-history-login-state-cebcf664-1389-4d5f-81cf-f5377083b5dc/report.json`。人工查看浅色侧栏和深色工作台截图，布局正常。
- 验证使用合成官网响应／原生事件，无外部请求、子进程或生成任务，保留原草稿、目标和素材顺序。不代表实际官网历史查询验收。
- 已按用户随后“替换”请求完成本地目录包切换；未推送或发布。`docs/USER_GUIDE.md` 未改动。

## 本地切换验收

- 新包：`test-results/pure-mcp-preview-20261207-website-history-position/win-unpacked`，版本保持 1.0.0；原包与正式安装版保持不变。
- 完整生产构建、554 个编译文件／3 个随包技能文件核对和隔离启动／保存退出／重启检查通过。
- 空闲状态核实后经应用保存退出屏障正常退出旧版，无强退；退出后备份并核对 SQLite 散列，再启动新包。切换记录：`test-results/pure-mcp-preview-20261207-website-history-position/authorized-switch.json`。
- 切换前后 MCP 连接、启用状态、项目／会话绑定、Runtime、API 已配置状态、Seedance20 的 202 个技能文件、9 个本地项目和 30 个任务 ID 均保持。
- 新运行包中打开当前工作台，直接只读核对搜索／MCP／官网历史的 DOM 顺序、历史入口所属分组及无横向溢出；没有选择或新建会话。前后公开状态确认官方绑定及任务列表未变，未发送或生成。记录：`test-results/pure-mcp-preview-20261207-website-history-position/history-position-live-ui.json`。
- 新包 ASAR SHA-256：`66a8d17a3373b9e7d69b159a2a9866f673fb127e4fe36b663f6f7be93547ad25`。
