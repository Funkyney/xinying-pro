# 图片原始尺寸与导演对话分组树

## 交付范围

- 结果库图片卡片和详情页显示实际 `宽 × 高` 像素尺寸，沿用视频“样片 / 4K”的角标样式。
- 官方任务返回原图尺寸时，按精确原图 URL 匹配对应产物，支持同一任务多张不同尺寸图片。
- 旧图片复用卡片原本已经加载的原图解码尺寸，不额外请求原图；不使用缩略图、目标 2K/4K 参数或同批其他图片的尺寸推算。
- 无法核实原图时不虚构尺寸；原文件下载、视频画质分类与生成提交方式不变。
- 导演左侧采用“分组文件夹 → 对话”的父子关系，支持独立展开/收起、缩进和层级线。
- 搜索位于“导演对话”标题正下方，支持切换搜索“对话”或“分组”。标题搜索覆盖完整本机历史，而非仅筛选最近一页。
- 分组展开后按需读取，每次最多 50 条，每个分组独立分页；不提前遍历全部历史，不调用模型或官方 MCP。
- 保留分组/对话置顶、命名、内部拖拽、颜色/状态标记、单个与批量删除/恢复、当前对话及草稿。
- 刷新后丢弃旧分组请求回执；读取失败提供重试，不把失败误报为空分组。

## 验证

- `npm run build`、`npm run typecheck`：通过。
- 20 个相关测试文件、586 项测试：全部通过。
- 新增/扩展回归覆盖：多图片产物尺寸匹配、非法尺寸、原图徽标、分组/对话搜索切换、分组独立分页、旧分组回执隔离、失败重试、拖拽、草稿保持。
- `scripts/verify-result-quality-ui.mjs`：实际编译后的 Electron renderer / preload / IPC / SQLite，验证原图实际解码像素、详情尺寸、视频画质筛选、日夜模式及 1440/1120 宽度。仅合成数据，不使用真实账号或付费生成。
- `scripts/verify-ai-director-organization.mjs`：实际编译界面中验证分组层级、搜索位置和范围切换、展开/收起、标记、方案更新与删除恢复。SQLite 复查完整，外网请求和生成任务均为 0。
- `scripts/verify-ai-conversation-management-ui.mjs`：单个/批量删除、恢复、草稿、焦点/Escape、日夜模式及 1440×900 / 1024×720 / 1280×600 操作区域通过。
- 包内静态核对：548 个当前编译文件、3 个随包技能文件与源码构建一致。
- 真实打包入口的隔离启动/退出/重启、preload/IPC/SQLite、CLI/MCP 与本地请求去重检查通过；未读取安装版数据、未访问外网、未进行真实付费生成。

证据目录：

- `test-results/result-quality-ui-1796571004028/`
- `test-results/ai-director-organization-1796571004025/`
- `test-results/ai-conversation-management-20261204/verification.json`
- `test-results/pure-mcp-preview-startup.json`（内含本次包的精确哈希）

## 本地体验包

配置：`scripts/packaging/local-result-dimensions-tree.cjs`，继承上一版本的模型锁定、任务来源标记与“再生成一批”功能。

目录：`test-results/pure-mcp-preview-20261206-result-dimensions-tree/win-unpacked/`

- ASAR SHA-256：`771af64bca8620ff580784bcdef5540e367137b479718d315855508cf3efb9cc`
- EXE SHA-256：`78aa68988be8696157d9c325e19cda046351879b63917bb7d819f0f024044200`

仅准备本地体验包，未替换正在运行的体验版，未改动正式版，未推送或发布。`docs/USER_GUIDE.md` 保持不变。
