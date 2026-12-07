# 纯 MCP：目录、会话与收藏声明的只读发现

日期：2026-12-02。版本保持 1.0.0。此阶段不切换身份、项目或会话，不关闭／重启用户体验版，不复制任何应用的凭据，不上传或提交生成，不推送发布。

## 为什么需要修正

前阶段真实文档调查已读到 `mproject_list`、`mproject_detail` 等接口，但现有检查器只展示无条件请求顶层名称和少量固定媒体路径。部分响应还有未支持的约束。不能据此把响应中的嵌套会话／收藏信息当作不存在，或断言官方没有相应能力。

新增 `navigation-declarations.ts`，在既有、原身份约束的 `inspectCapability` 返回中增加独立的 `navigationDeclarations`：

- 仅观察固定目录／会话／收藏词表中的字面属性路径、显式类型与布尔 schema，不导出值、说明、示例、默认值、原始 schema、动态属性名或凭据字段。
- 不编译 schema、正则或 format。某个不支持的约束不会隐藏其他字面声明；此观察结果也不能替代正式请求的严格校验，所有执行映射和准入逻辑保持不变。
- 在真实数据位置跟随有界本地引用，忽略未引用定义；拒绝把 examples/defaults 或任意 JSON 对象当作 schema。外部／坏引用、局部引用作用域、循环和动态属性保留明确的不完整原因，不联网追踪。
- 区分普通、嵌套、分支／局部和否定声明，不把分支或否定中的字段提升为无条件可用参数。
- 限制 512 KiB 文档、32 层访问深度、4096 次访问、512 个观察路径和128项组合／元组；超限不返回貌似完整的部分成功。
- 固定词表外的属性只计数，且不继续检查其子树。即使没有不完整原因和字段，依然不证明完整目录、收藏读写含义或能力不存在。

设置页沿用原来的只读检查入口，增加默认折叠的“目录、会话与收藏字段线索”。不增加业务调用，不自动执行发现的字段，也不改变生成参数。

## 验证

- 新测试红基线：18 失败／0 通过，`test-results/pure-mcp-navigation-before.json`。
- 包括后续注释引用保护的五文件定向回归：96 通过／0 失败，`test-results/pure-mcp-navigation-targeted.json`。
- 覆盖嵌套会话与收藏、严格投影失败但字面观察保留、隐私过滤、本地引用与假引用、未引用定义、循环、动态键、组合／否定／元组和资源限制。服务测试确认原 context_ref、调用次数、SQLite不变以及 Runtime 零上传／安装；UI 测试确认默认折叠、请求／响应分开、不提升为可执行映射。
- 类型检查与完整构建通过，保留原 Vite chunk 体积提示。首次类型检查发现循环局部变量的 TypeScript 闭包收窄问题，已修正为局部常量，不放宽类型检查或正式契约验证。

完整回归 **6,408 通过、0 失败、7 原有跳过**，共6,415项／330文件，178.52秒；`test-results/pure-mcp-navigation-full.json`。句柄87686已exit0。未放宽正式请求验证、断言或增加跳过。

## 本地目录包

`test-results/pure-mcp-preview-20261202-navigation/win-unpacked/心影Pro MCP 体验版.exe` 已完成，句柄42653已exit0。首次 electron-builder 命令行属性被解析成配置路径，构建前失败；随后通过其正式Node API传入配置，明确 `npmRebuild:false`，没有重建原生依赖。

- EXE SHA-256：`7abd1e5c4e589684f4da874a541fdd593b6bd7e8d751f188eadcdcdf78e40d43`。
- ASAR SHA-256：`cfe06caa9a596a9944d9aab75a4c1796862543cb237c6ea903c9ac7f8389d6ab`。
- 488编译文件＋3随包Skill字节一致，隔离appId／profile、禁用更新与外部Codex写入、worker零浏览器调用通过。
- 实际生产main的临时AppData bootstrap双启动、renderer／preload／IPC／SQLite、包内CLI／MCP、手动／导演持久恢复和正常原生退出通过；不是用户profile或未经包装双击／OAuth验收。
- 包内媒体8.1.3、Python3.14.10的本地夹具探针通过，未执行Seedance20脚本。真实私有引擎＋合成提供方／Skill／平台通过，独占attempt `61abe394-fd34-4a1c-8bd9-5a1a41a54016`，exit0；不能替代真实模型、Seedance20创作质量或付费平台验收。
- 固定汇总 `test-results/pure-mcp-navigation-package-probes.json`，包目录另保留本次startup副本，避免共享latest文件以后覆盖造成归错。

新目录包没有安装、启动到用户profile或替换当前运行实例，版本保持1.0.0。

## 当前用户实例与未完成项

公开状态只读记录：`test-results/pure-mcp-preview-20261202-preparation-concurrency/pure-mcp-live-readiness-1796214271343.json`。核实仍是旧 preparation-concurrency 体验版，官方连接／Runtime／原项目及会话正常且空闲；AI `configured:false`、模型未验证、Skill数0。没有读取或复制密钥，没有修改窗口或配置。

完整 Seedance20 6.6.0 的既有隔离导入报告记录202个文件、48个目录、28个子技能、资源引用无缺失，逐字节副本与原件一致；`installedIntoUserApp:false`、`scriptsExecuted:false`。不能把这份导入服务证据冒充用户 App 已导入。

本轮增加独占一次性的 `scripts/import-pure-mcp-approved-skill.mjs`，通过精确用户体验版的既有公开 `ai.importSkill(folder)` 打开真实原生选择器，没有伪造对话框或直接改数据库。依照Computer Use规范使用返回的唯一窗口及可访问元素；原窗口被还原显示，但没有退出、导航或重载。首次元素点击因缺少几何信息失败，刷新真实窗口截图后再操作，随后公开IPC返回null（原生取消），因此导入未完成，未自动重跑。不是成功导入或模型测试。

证据目录 `test-results/pure-mcp-app-skill-import-20261202/` 保留意图及失败结果。后续独立公开状态 `pure-mcp-live-readiness-1796214843732.json` 确认Skill仍0、AI未配置、官方原绑定且空闲；`source-readback.json` 重新哈希202个文件／48目录，源树SHA-256 `7da2e4ae160f1e74d32dc55c54eb3c9933dfef334496449c932331cfa752e714` 与导入前一致。没有执行Skill脚本、安装依赖、调用真实模型或生成。

新声明观察尚未在用户运行实例实连验证。需要用户保存退出后才能切换新体验包；真实 AI＋完整 Seedance20 创作还需体验版自己的 API 配置。完整官网旧会话目录、收藏写入和部分高级参数的有效映射、全入口真实故障恢复以及 macOS 实机仍未验收。没有重投任何既有 accepted／unknown 生成任务，完整目标保持未完成。
