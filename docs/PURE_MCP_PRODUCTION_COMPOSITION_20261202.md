# 纯 MCP：生产入口去浏览器依赖与新版实际切换

日期：2026-12-02。版本保持 **1.0.0**，只交付本地体验版，不提交 Git、不推送或发布，不改正式版和外部 Codex 配置。此报告是阶段验收，不是完整目标完成声明。

## 生产入口

原 worker 的业务提交已经迁往官方服务，但生产 `main.ts` 仍加载并构造旧 Playwright 适配器。本阶段删除生产入口、IPC 注册、worker 构造器中这部分运行时依赖及已不可达的网页恢复回调。

- 生产 worker 只接收 core service、官方 MCP service 和提交准入守卫。
- `execution-outcome.ts` 承接共享执行结果类型，官方服务不再为类型依赖旧适配器模块。
- 原网页 WebView 保留供本人手动查看，不承担自动生成或恢复。
- 相关测试／夹具的构造调用同步迁移。历史网页专属脚本中的旧业务断言未冒充已通过，也未为迁就它们恢复网页兜底。
- 新 AST 测试从实际生产 main 跟踪运行时依赖；原生包启动夹具同时拦截旧自动化模块加载。不是仅检查某一条 `submit` 语句。

## 源码与包内验证

- 新测试红基线：2 失败／0 通过，`test-results/pure-mcp-production-composition-before.json`。
- 相关回归：423 通过／0 失败，`test-results/pure-mcp-production-composition-targeted.json`。
- 全量：**6,443 通过／0 失败／7 原有跳过**，332 文件、6,450 项，约 105.76 秒；`test-results/pure-mcp-production-composition-full.json`。类型检查、完整构建及范围内 diff 检查通过。
- 目录包：`test-results/pure-mcp-preview-20261202-production-composition/win-unpacked/心影Pro MCP 体验版.exe`，打包明确 `npmRebuild:false`、`--publish never`，未重建原生依赖。
- EXE SHA-256：`541bdb388c57f58479fa8dfad3b7c9972934dec7392173b13e91558473770f0f`。
- ASAR SHA-256：`d50d5145a72e622b09b50476902dc8a299c7165738ad5b105362d026ed6e9a02`。
- 492 编译文件＋3 随包生成 Skill 文件逐字节一致；隔离 profile／appId、禁用自动更新和外部 Codex 配置写入策略通过。
- 真实包 EXE／生产 main／renderer／preload／IPC／SQLite／CLI／MCP 在临时 AppData bootstrap 中四次正常启动退出，浏览器自动化模块加载次数、网络／子进程／外部 profile 访问均为零。合成已受理恢复、未知不重投、取消不复活通过。
- 固定启动报告：包目录上一级 `pure-mcp-preview-startup-frozen.json`，SHA-256 `8e4d76732f419a3b3167cab3a8634aba80c94873b8bfe79c5105dc90014399ee`；不是后续可覆盖的共享 latest 文件。临时夹具 `C:\Users\liam\AppData\Local\Temp\xinying-preview-startup-X8qWwr`。
- 真实包内私有引擎＋合成提供方／Skill／平台通过，独占 attempt `8e2599c6-1b75-466a-9f16-d3152b044abf`；`test-results/ai-packaged-conversation-8e2599c6-1b75-466a-9f16-d3152b044abf/report.json`。包内媒体 8.1.3、Python 3.14.10 本地探针通过。它们不是实际 AI API、完整 Seedance20 创作质量或 macOS 验收。

## 用户确认后的实际切换

用户本次回复“已退出”后，先确认无体验版进程，无需强退。仅备份体验版 SQLite：

`test-results/pure-mcp-preview-data-backup-20261202-production-composition/xinying.sqlite3`

3,575,808 字节，SHA-256 `1b65ed8093648e4e4127468704f7f468c7c09c8fb155713c521c11b1f6f41c6d`，当时无 WAL／SHM。没有备份／读取浏览器 profile、正式版或其他应用的凭据。

通过 Windows 界面工具启动上述新 EXE，实际窗口为“心影Pro · 纯 MCP 本地体验版”。公开状态确认原 App 自有官方连接、Runtime、项目 `eca5efb3719144159a1ac9baef612913`、会话 `cdd0879e-5a3e-4098-8bae-63d7b3ecd234` 均保留。之后未关闭、重启、重载或热改此实例。

## 完整 Seedance20 实际导入

通过新版公开 `ai.importSkill("folder")` 与真实原生目录选择器，选择此前用户批准的 `C:\Users\liam\.codex\skills\seedance-20`。本次独立 attempt 具有单独意图与结果，未覆盖上一次取消记录，没有伪造文件对话框、改数据库或绕过选择器。

- Seedance20 **6.6.0** 已启用，202 文件／48 目录／28 子技能，19,914,054 字节，资源引用缺失数为 0。
- 原目录及 Pro 内副本逐项哈希和空目录核对完全一致；源树 SHA-256 `7da2e4ae160f1e74d32dc55c54eb3c9933dfef334496449c932331cfa752e714`，原件未改。
- 安装目标仅在体验版自己的 `data/ai-director/engine/skills/seedance-20` 下；本机 MSIX 文件系统重定向后的绝对路径记录在报告中。
- 未安装技能依赖、运行其中脚本、调用模型、提交生成或改变官方绑定。
- 独占证据：`test-results/pure-mcp-app-skill-import-20261202-production-composition/report.json`。
- 再次通过公开状态确认：AI `configured:false`／`modelVerified:false`、模型 `gpt-6.1-sol`、Skill 数 1、Seedance20 启用且无缺引用。`pure-mcp-live-readiness-1796216871158.json`。

因此“已导入完整技能”和“已完成真实 AI 创作”必须区分。后者需要用户在此隔离体验版的“更多 → AI 导演 → API 设置”配置自己的 API；未从正式版、Codex、CLI 或聊天记录复制密钥。

## 新版 App 自有授权只读实测

下列文件均位于最新包目录上一级，调用前后核对原项目／会话，没有上传、创建新会话、修改草稿或重投生成：

- `pure-mcp-live-readiness-1796216562733.json`：101 项当前能力目录，八项聚焦声明查询成功。`chameleon_collect_*` 的名称及字段不能单独证明它就是结果收藏；部分 response schema 仍 unresolved，不当作官方没有能力的证据。
- `pure-mcp-live-readiness-1796216872010.json`：原测试草稿三条已知正式任务 2258535／2258539／2259368 均可读，状态 completed，提示词、原参数、三项素材顺序、原片与不可变重新编辑绑定完整。不是完整官网旧对话目录的证明。
- `pure-mcp-live-readiness-1796216883584.json`：我的生成同步约 716 ms，项目素材同步约 3,796 ms；最终本地缓存 **384 条**（154 图片／230 视频），最早 2026-09-09。均有原片与独立预览地址。保留既有记录及标记，草稿、任务和官方绑定不变。时间是本次只读同步耗时，不是生成渲染提速。
- 收藏读取本轮未获得明确远端标记，不能据此推断官网无收藏或收藏同步已完成。

## 仍未完成

真实 AI API＋完整 Seedance20 → 可编辑方案 → 官方正式回执；完整官网历史会话索引和收藏映射；联网开启／智能均衡关闭的有效参数；全入口实际断网、重启与授权过期；macOS 实机验收，均尚未完成。已经实测的 App 自有上传／审核／正式回执另见此前实连报告，不重放那些任务。

`docs/USER_GUIDE.md` 原有改动保留，SHA-256 仍为 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。未提交、推送、发布或覆盖正式安装。
