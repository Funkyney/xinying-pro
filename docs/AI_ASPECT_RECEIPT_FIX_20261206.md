# 图片比例回显与旧任务阻塞修复

## 实机排查证据

- 当前用户请求的 Agent 已选中 `Nanobanana 2.1 稳定版`，并保存 21:9、2K、无参考素材的图片方案。失败发生在 `request_generation`，没有创建新任务。
- 阻塞项是旧任务 `53be9a21-8eec-46c9-b28b-40fb1e62c4ef`，官方任务号 `2286845`，旧模型为 Seedream 5.5，并非当前 Banana 请求。
- 通过正在运行的 Pro 的公开 `jobs.refreshReceipts([原本地任务ID])`，复用其原 OAuth 与项目／上下文，只读查询原任务。未使用 Codex 另一套 IdeasWork 身份，未切换绑定、上传或重新生成。
- 官方原任务详情状态 `SUCCESS`；同名输入字段仅发现 `aspect` 的 `21:9` 与 `3136x1344` 差异。两者可用整数交叉相乘证明比例完全一致。选项与素材顺序诊断均未显示冲突。
- 旧版没有完整保存原 CREATE 冲突字段，所以该详情不等于完整恢复旧 CREATE 证据，也不能因此清除旧 `receiptRejected` 或自动认领结果。
- 实机证据：`test-results/pure-mcp-preview-20261206-agent-models/original-receipt-inspection-1796566866933.json`。

## 修复规则

1. 仅针对 `aspect` 字段，接受已提交整数比例与官方返回像素尺寸的**严格等比**表达。没有误差容忍、四舍五入、默认值推测或数字类型转换；尺寸界限内的整数交叉相乘，不改变发送请求。
2. 提示词、模型、分辨率、素材编号与顺序等仍沿用原比较规则。非等比、横竖颠倒、空值、错误类型照常停止。
3. 原方案版本重试仍只返回原批次，不重新弹付费确认或产生 CREATE。模型自行改方案版本、直接执行 `start` 均不能解除旧批次保护。
4. 仅当旧批次**每条**都已按原任务号只读查到终态，且没有运行中的执行器、未发送条目或待处理授权时，可以在新请求的原生确认中明确“新增一批（额外扣费）”。旧记录、旧状态及拒收证据完全保留，不重跑或自动认领旧结果。
5. 原生确认顶部列出旧官方任务号和实际状态，默认取消。取消无副作用；确认期间旧证据发生变化则失效，不能用旧确认创建新任务。新提交保存该次确认的证据指纹与旧任务号。
6. 任何未查到终态、原任务号矛盾、缺失回执证据或不完整批次仍拦截；已知拦截在费用弹窗之前检查。

## 验证

- `npm run typecheck` 通过。
- `npm run build` 通过（保留现有 bundle 体积警告）。
- 最终 9 个相关测试文件共 564 项离线回归全部通过，含图片执行器 70 项。
- 覆盖新建图片 CREATE 接收严格等比尺寸、错误比例／空值继续拦截、没有额外 CREATE、旧拒收证据不可被后续详情抹去，以及新批次原生确认的取消、重复点击、证据变化、原任务版本幂等。
- `node scripts/verify-ai-agent-models.mjs` 通过：生产 renderer、preload、受信 IPC、SQLite 的隔离深浅主题／窄窗口／模型持久化验证，无外部网络、模型调用、任务创建或费用确认。报告 `test-results/ai-agent-models-eb2b5d94-35c9-4f0f-8c1c-a6bd8f51fd3c/report.json`。
- 新包目录配置：`scripts/packaging/local-aspect-receipt.cjs`；仅本地隔离体验包，不推送或发布。
- 体验包已完成：`test-results/pure-mcp-preview-20261206-aspect-receipt/win-unpacked`。包内 544 个编译文件与当前构建一致；打包真实主进程／preload／SQLite／CLI／MCP／重启／正常退出的隔离检查通过，无外部网络或用户配置访问。
- ASAR SHA-256：`b738c8aa9fee3f20176fbdd778076e9fc385e6f3dce94d840aa2ed47f70bd1df`；EXE SHA-256：`33debf842ebc8af1d1934646b3d94ccf04eb269f4edd814124da494975c9a23e`。
- 本轮真实官方动作仅为原任务一次只读查询，未新增付费生成。修复后的真实 Banana 生成尚未验收。
- 修复开发阶段未替换用户体验版；随后用户明确要求本地替换，执行情况见下节。正式安装版未改动。`docs/USER_GUIDE.md` SHA-256 保持原值。

IdeasWork Capability 用于限定查询身份和上下文，不切换账号／项目，也不使用其他认证入口绕过原任务校验。

## 用户授权本地替换

- 用户要求“替换我看下”后，已于 `2026-12-06T14:29:57.623Z` 完成本地隔离体验版切换。通过 APP 正常退出屏障保存草稿并停止驻留进程，未强制终止进程。
- 切换证据：`test-results/pure-mcp-preview-20261206-aspect-receipt/authorized-switch.json`，`ok: true`、`normalQuitCompleted: true`、`forceTerminate: false`。未声称用户已事先手动退出。
- 离线数据库备份：`test-results/pure-mcp-preview-20261206-aspect-receipt/saved-preview-sqlite/xinying.sqlite3`，11821056 字节，SHA-256 `6bea87f89838a43a14a52fd9d737e7bd50525c45af66e8af1beec6b3e82bf91c`。
- API 配置、官方授权与原项目／会话绑定、启用的 Seedance20 技能（202 个文件）、9 个本地项目与 19 条任务记录均保留。未切换身份或生成目标，未重新提交旧任务。
- 运行界面核对通过：`test-results/pure-mcp-preview-20261206-aspect-receipt/agent-models-live-ui.json`。单 Agent、默认 Banana 2.1／Seedance 2.5、完全访问入口正常，无横向溢出；`gpt-6.1-sol` 配置与 Skill 启用状态保留。
- 核对时 AI 导演已打开，验证脚本改为仅在未打开时点击入口，避免关闭用户当前界面。
- 本次仅替换本地体验版，没有新增付费生成、推送、发布或修改正式安装版。真实生成效果待用户继续测试。
