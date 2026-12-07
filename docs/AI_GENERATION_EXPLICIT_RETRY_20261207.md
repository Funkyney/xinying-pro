# 主动重新生成不再受旧任务拦截

## 行为

- 移除“此项目仍有待确认的生成提交，请先核对原任务”的新批次门槛。不再要求旧任务先查询到终态、补齐回执或作额外费用确认。
- 失败、部分提交、回执不明的方案可点击“重新生成”；已提交的方案可点击“再生成一批”。同项目其他创作对话的旧待确认任务也不阻止新的独立请求。
- 每次主动新增批次使用独立 requestId，保存当前方案的提示词、素材顺序、模型、参数和批准目标。原任务与回执不修改、不覆盖、不自动重提。
- 保留同一次点击的幂等保护：双击、IPC 回执丢失、重连或重启后的同一请求重传，均返回同一个新批次。
- 正在实际准备／提交的批次仍短暂串行处理，避免并发覆盖共享工作台；收到生成回执后即可再次生成，无需等待成片。查询原回执正在进行时需等该次查询结束。
- 保留普通原生上传／生成确认、素材权限、审核、目标和模型校验。不关闭这些检查来放行新任务。
- 旧任务可能仍在官方执行，因此用户主动新增批次可能再次计费；这是明确新增请求，不是自动重试。

## 验证

- `npm run typecheck`：通过。
- `npm run build`：通过；保留既有大体积 chunk 提示。
- 23 个相关测试文件，798 项通过，包括 SQLite 重开后的失败／未知回执重新生成、跨创作对话的新请求、取消、双击和回执重传。
- `node scripts/verify-ai-plan-repeat.mjs`：编译后的实际 renderer、preload、可信 IPC 与隔离 SQLite 验收通过。覆盖旧回执待确认后重载页面、点击重新生成、保留旧任务、独立新批次及防双击。
- Electron 验收证据：`test-results/ai-plan-repeat.json`。仅使用隔离合成回执，共 8 条合成任务；无网络、无模型进程、无真实付费生成。

开发验证阶段未替换运行版，未推送或发布。

## 用户要求替换后的本地交付

- 已使用 `scripts/packaging/local-explicit-generation-retry.cjs` 打包到独立目录，保留上一版本及同一隔离体验版配置目录。
- 包内 560 个编译文件、3 个随包 Skill 文件与当前产物逐一匹配；实际包的主进程、renderer、preload、IPC、SQLite、CLI/MCP 入口、正常退出和重启的隔离验收通过。
- 按用户本次“替换，我试试”要求，通过 APP 的正常保存／退出流程切换；无强退。退出后先离线备份 SQLite，再启动新版。
- 新旧公开状态核对一致：MCP 已连接、绑定项目／会话、Runtime、API 已配置、Seedance Skill（202 个文件）、9 个项目、33 条任务保留；未重新提交旧任务、未真实付费测试、未修改正式版、未推送发布。
- 当前运行入口：`test-results/pure-mcp-preview-20261207-explicit-generation-retry/win-unpacked/心影Pro MCP 体验版.exe`。
- 切换记录：`test-results/pure-mcp-preview-20261207-explicit-generation-retry/authorized-switch.json`；数据库备份位于同目录下 `saved-preview-sqlite/xinying.sqlite3`。
- ASAR SHA-256：`59e3c9b53b57aea83e3db8ad99922132b9f718e13d1bc931edf29b237840ca33`。
- EXE SHA-256：`69083cd59924cedeef6b8c4577ca22cee7dca5a24708ecb07da05eae48ffb444`。

新版已启动，真实生成效果由用户继续手动测试。
