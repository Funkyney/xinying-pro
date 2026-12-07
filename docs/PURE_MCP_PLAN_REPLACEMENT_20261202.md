# 纯 MCP：生成方案的人像替换与素材类型一致性

日期：2026-12-02。版本保持 1.0.0；只改本地源码与隔离验收，不读取正式版凭据，不重启用户体验版，不提交新的真实付费任务，也不推送发布。

## 发现与修正

- AI 生成方案原来只对 `kind:file` 显示“替换素材”；`platform-portrait` 虽可移动、移除，却不能原位替换。现在两类素材都有同一替换入口，仍调用受工作区权限限制的单文件原生选择器。
- 替换官方人像只改变当前本地方案，不删除云端人像。新文件只保留位置；原素材为本地文件时保留其显式用途，不继承任何原人像编号、人物检查、哈希或授权。替换为视频后重新显示“尚未检查”，不能冒充原人像已授权；图片仍遵守原自动审核开关。
- 不支持的文件扩展名过去被 UI 默认标成图片，且 WebM 被 UI 当作视频而本地导入器并不支持。现在与原生选择器、主进程验证共用 `referenceMediaKindForPath`；未知类型不占用猜测的图片编号，也不能自动同步提示词编号。没有增加官方支持的格式承诺。
- 工作台仍显示旧网页模式的“V 角色由心影排序／无法手动控制／读取网页顺序改写”的说明。已改为官方 MCP 的明确素材映射说明；没有用更改文案冒充后端能力，混排保持依据仍由生产计划器与正式回执核验负责。

## 回归证据

先加入用例后运行：95 项中 84 通过、11 失败，`test-results/pure-mcp-plan-replacement-before.json`。11 个失败分别暴露缺少人像替换入口、未知格式被猜为图片及旧网页排序说明。

修复后：

- 上述 95 项全部通过，`pure-mcp-plan-replacement-targeted.json`。
- 七文件相关集成回归 **281 项通过、0 失败**，`pure-mcp-plan-replacement-integration.json`。其中生产 AI 方案服务、共享导演执行器、队列 worker 和官方服务的测试替身覆盖：旧官方人像替换为本地新文件，再重排三图，自动审核保持开启，三项上传只发生一次，连续两条请求使用相同明确素材顺序，原云端人像缓存不变。
- `npm run typecheck` 与 `npm run build` 通过；只有已有 Vite chunk 体积提示。
- 最终完整回归 **6,243 通过、0 失败、7 原有跳过**（326 文件、6,250 项，177.57 秒），`test-results/pure-mcp-plan-replacement-full.json`。运行句柄 39579 已返回 exit 0 后才启动打包／Electron 原生依赖重建；没有同时运行回归和重建，也未放宽断言、超时或跳过。

## 隔离窗口联调

命令：`node scripts/verify-pure-mcp-plan-replacement.mjs`。

使用生产 renderer／preload／可信 IPC／AI 方案服务／共享执行器／官方服务／SQLite，但 OAuth、Runtime 上传、平台返回、原生文件选择与费用确认响应明确使用隔离测试替身。它不是用户 App 自有授权、真实原生选择器、真实模型创作或真实付费提交验收。

实际窗口操作：把第三项前移两次 → 替换原授权人像 → 再次移动 → 编辑提示词 → 保存 → 重载 renderer → 核对顺序与原文 → 取消生成 → 验证零上传零创建 → 明确模拟批准 → 两条独立测试回执。最后关闭隔离 App、重开 SQLite，核对原云端人像仍在，任务不包含已替换的旧人像，素材顺序与方案一致。

- 最终顺序：`marker.png`、`replacement.png`、`scene.png`。
- 两次创建的明确 `image` 编号均为 8101／8102／8103；这些是**测试编号，不是真实官方任务或素材**。
- 原自动审核为 true，实际两次请求仍为 true。
- 网络、网页操作、引擎／Runtime 子进程均为 0。三项合成上传复用于两次独立合成回执，不等待成片。
- 报告：`test-results/pure-mcp-plan-replacement-ui.json`。浅／深色截图为 `pure-mcp-plan-replacement-light.png`／`...-dark.png`，已人工看图核对。

最初三个探针失败均发生在准备或 fixture 初始化：缺少人像 fixture 的 `platformAssetId`、Electron evaluate 中没有 `require`、evaluate 不支持动态 import callback。已改正测试数据和序列化边界；未因此改动生产权限、原生确认或平台验证，也没有真实上传／生成。

## 本地包与包内验收

新目录包：`test-results/pure-mcp-preview-20261202-plan-materials/win-unpacked/心影Pro MCP 体验版.exe`，版本仍为 **1.0.0**。没有安装、启动用户 profile、关闭运行中的前阶段体验版或发布。

- EXE SHA-256：`793af5148202859fdb4a52bee44c15c48a49562423220397659c451ad2f53bdb`。
- ASAR SHA-256：`b960a431e9084a1a44f96b670f4ff9cb2d5fb5d64854f3c232c2ba4d20fd2104`。
- `verify-pure-mcp-package.mjs` 逐字节核对 484 个编译文件、3 个随包 Skill；独立 appId／profile、禁用更新和外部 Codex 配置写入的策略保持。worker 浏览器调用 0，测试证据／docs／环境目录未装入 ASAR。
- `verify-pure-mcp-preview-startup.mjs` 的真实包 EXE／生产 main／renderer／preload／IPC／SQLite，在临时 AppData bootstrap 中完成双启动、原生正常退出、包内 CLI／MCP 和手动／导演批次只读恢复。报告 `test-results/pure-mcp-preview-startup.json` 绑定本包指纹；不是未经包装的用户双击或 OAuth 实连证明。
- 包内媒体 8.1.3、Python 3.14.10 独立探针通过。只运行本地合成素材／脚本，没有执行全局 Seedance20 原件脚本。
- 真实包内私有引擎＋合成提供方／Skill／平台的创作流程通过，attempt `25ef9f77-cbc7-47db-81e7-79ec712cd1c6`。报告保存在 `test-results/ai-packaged-conversation-25ef9f77-cbc7-47db-81e7-79ec712cd1c6/report.json`。模型和平台是测试替身，不是实际 API／完整 Seedance20 创作质量／付费生成证明。

包内探针只启动本次自己的隔离进程并正常结束；用户仍运行 `preparation-concurrency` 包（主进程 33596），没有重启或热改。

## 仍待验收

只读公开状态再次确认：用户运行的独立体验版已连接官方 MCP／Runtime，空闲且原绑定仍在；但 AI 未配置 API、Skill 数 0。证据 `pure-mcp-preview-20261202-preparation-concurrency/pure-mcp-live-readiness-1796208821425.json`。没有复制正式版密钥或全局 Skill 来掩盖这一条件。

本次继续从该实例的公开 IPC 只读复核模型选项，未改变项目／会话、草稿或生成任务。报告 `pure-mcp-preview-20261202-preparation-concurrency/pure-mcp-live-readiness-1796209691470.json`：联网开启和智能均衡关闭的有效请求映射仍为 `unconfirmed`；没有据目录支持就宣称请求参数已经有效，也没有新增真实任务或重放已受理任务。

本阶段不证明真实 AI＋完整 Seedance20 创作、实际原生选择器／费用确认、所有入口的断网／授权过期恢复、旧云端完整会话功能、未核实高级参数或 macOS 实机验收。之前已取得的真实正式回执继续有效且未重放；完整目标保持进行中。
