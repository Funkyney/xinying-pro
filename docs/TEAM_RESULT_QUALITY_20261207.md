# 全员结果库画质标注

## 原因与修复

全员素材有独立的官方素材记录，不能假定具备个人任务的 `jobId` 或生成参数。部分官方 `material_list` 记录的 `task_create_parmas` 为空，因此旧版将这些原片显示为“未标注”。

- 使用 IdeasWork Capability 的当前上下文只读查询，核实官方 `source_info.SourceInfo.Width/Height` 及同级 `VideoStreamMeta` 的真实响应结构。只消费确切原素材视频字段；不使用封面、转码、文件名或递归猜字段。
- 全员同步复用同次素材列表响应，按标准短边识别横版、竖版、方形视频的画质。没有本地任务也可显示 4K、1080P、720P、480P 等，分类计数与详情共用原画质逻辑；不添加逐卡请求，不改变生成提交路径。
- 实际原片尺寸优先于请求目标分辨率。样片仅采用明确的官方标记，或唯一关联的已接受本地任务标记；480P 不自动等于样片，样片也不误标为目标 4K。不完整、冲突或非标准尺寸不猜测。
- 对现有缓存，复用“相同项目／空间、有效接受回执、唯一任务、确切完整原片地址”的既有关联补齐缺失画质，立即修正自己原片在个人与全员中的差异。保留官方明确画质，且不附加 `jobId`、参数或参考图，不提升重新编辑的证据权限。
- 同一素材更换原文件时不继承旧样片或画质。画质随同步结果保存到 SQLite；其他成员的已有缓存需在新版同步后获得新字段。
- 不改变原片下载地址、排序、收藏、剪辑点、项目选择、MCP 绑定或生成计划。

## 验证

- 完整类型检查、生产构建通过。
- 17 个相关测试文件、671 项通过：原素材宽高、不同成员且无本地任务、横竖版、样片与升级、官方优先、异常输入、精确地址与跨项目隔离、SQLite 重启、原片及重新编辑回归。
- 使用真实只读响应的 10 条脱敏尺寸投影验证编译后的解析器：2 条 4K、4 条 1080P、4 条 480P。没有切换项目、上传、生成或读取登录凭据；该样本核对不等于对整个远端结果库完整同步。
- `scripts/verify-result-quality-ui.mjs`：真实编译 Renderer / Preload / IPC / SQLite，模拟其他成员的原素材列表，经过生产解析器入库后展示；无对应本地任务。画质标签、筛选计数、收藏组合筛选、详情、浅深模式及两种窗口宽度通过，SQLite 重开保留画质。全员两个列表请求、额外逐卡请求为 0，无真实联网或生成。
- `scripts/verify-result-order.mjs`：跨草稿与会话汇总、最新排序、分页、项目隔离、重新编辑、刷新重启通过，无生成。
- `scripts/verify-project-result-reedit.mjs`：全员素材重新编辑、参数与参考顺序恢复、原稿不变、重启持久化通过，无生成。
- `scripts/verify-draft-upgrade-ui.mjs`：样片升级的取消、排队、进度、完成、刷新与详情反馈回归通过；仅模拟一次创建，无真实生成或账户调用。
- 本地包静态检查 570 个编译产物与 3 个内置 Skill 文件一致；隔离的真实包启动、正常退出、重启、CLI / MCP 及已接受任务恢复通过。
- `docs/USER_GUIDE.md` 内容未改，SHA-256：`077DE5D4EC14E7AE9944253F36106A9855A8923EEF3B07BD524F5A6F414811D4`。

## 本地交付

- 独立体验包：`test-results/pure-mcp-preview-20261207-team-result-quality/win-unpacked`。
- 配置：`scripts/packaging/local-team-result-quality.cjs`，继承上一运行版，`publish: null`。
- ASAR SHA-256：`73c44a5c7b0cdbe03de4782ecd646427ee6fbfdf62cae319da2f8ea57f7c7216`。
- EXE SHA-256：`9af6147977ac4ee885c22159a9ab43e57ee108ad6f0346b365596472138bfe1b`。
- 用户随后明确要求“替换我看下”。已通过 APP 正常保存退出屏障、离线备份 SQLite，并启动本轮体验包；未强退、推送或发布，正式版未修改。
- 切换前后官方授权、MCP 项目／会话绑定、API configured、202 文件 Seedance Skill、11 个草稿及 62 个任务 ID 一致。
- 切换证据：包上层 `authorized-switch.json`。备份：包上层 `saved-preview-sqlite/xinying.sqlite3`，22,753,280 字节，SHA-256：`b6b9f39fcca8f229a3cfa49b4e6f60cb47b2f4d57b27b3a0a2002a183a910ce1`。
