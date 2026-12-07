# 纯 MCP：原生工具发现与用户体验版切换

日期：2026-12-02。版本保持 **1.0.0**；仅本地体验版，没有提交、推送、发布或覆盖正式版。此为阶段报告，完整目标尚未完成。

## 本次实现

此前只查询 `blue_list_apis` 业务目录，本次补齐真正的 MCP 协议 `tools/list`，避免遗漏业务目录之外的原生工具。它不是 `tools/call`，不会调用发现的工具。

- 共用原传输初始化、协议协商、串行队列、连接重置和禁止自动重放边界。
- 完整读取有界分页；重复名称／游标、无效结构、越界及中途原身份／会话变化均停止，不把不完整结果当作官方不支持。
- 公共 IPC 仅返回工具名、安全输入字段名及固定结构观察；不返回原始 schema、说明、示例、默认值、注解、游标或上下文凭据。不把只读注解解释成执行权限。
- 原生目录入口位于既有折叠诊断区，必须显式读取；不会在启动或普通状态查询时自动探测，列出的工具没有执行按钮。

## 源码与本地包验证

- 首次红基线保存在 `test-results/pure-mcp-native-tool-discovery-before.json`，未把缺实现的失败记作通过。
- 定向 **47** 项，相关 **127** 项通过；全量 **6,472 通过／0 失败／7 原有跳过**，333 文件、6,479 项。全量进程 12672 最终 exit 0，报告 `test-results/pure-mcp-native-tool-discovery-full.json`。
- 类型检查、完整构建、范围内 diff 检查通过；既有构建体积提示不冒充错误。
- 隔离 UI 使用真实 renderer／preload／IPC／service 和合成 OAuth／MCP。两页读取、重复第二次读取整体拒绝、无执行按钮、原草稿任务不变、SQLite 重开和正常退出通过，真实网络／子进程／外部浏览器均为 0。
- UI 首轮失败来自原设置页已有的一次 `browse_contexts` 读取，后续独立夹具明确区分设置初始化与工具发现；没有放宽“发现时不得执行业务或目录工具”的断言。旧失败证据保留；通过报告 `test-results/pure-mcp-native-tools-ui-9d185628-30ea-4c74-9260-b85b5a944bcc/report.json`。

目录包：`test-results/pure-mcp-preview-20261202-native-tools/win-unpacked/心影Pro MCP 体验版.exe`。明确 `npmRebuild:false`、`--publish never`，未重建原生依赖。

- EXE SHA-256：`32f96c4793664b51386a1c5b4b63124c07dff410ed0d0293360b54b7172c5a66`。
- ASAR SHA-256：`c5880bca2e549e65a78e1a67377314f29a0697c6c29c68e62c2fabc95906cb66`。
- 494 编译文件与 3 随包 Skill 文件逐字节一致；独立身份／profile、禁用自动更新及外部 Codex 配置写入保持。
- 实际包生产 main 在临时 AppData bootstrap 中四次正常启动退出，renderer／preload／IPC／SQLite、包内 CLI／MCP、已受理恢复、未知不重投和取消不复活通过；浏览器自动化加载、网络／外部 profile 访问均为 0。不是正式 OAuth、真实 AI 或 macOS 验收。
- 固定启动报告为包上一级 `pure-mcp-preview-startup-frozen.json`，SHA-256 `959df083e7dd73bdc128338305f855ba55d7e662f68246165851c78f7466aa3f`。

## 本次用户确认后的切换

用户本次回复“已退出”，但只读进程核对仍见旧体验版。通过精确归属的原体验版公开生命周期入口正常退出，确认所有旧体验版进程结束后，仅备份体验版 SQLite。没有强制终止、热改或读取其他应用凭据。

首次切换的路径检查因 PowerShell 默认输出编码无法保留中文而安全中止，未执行退出或启动。修正子进程的 UTF-8 输出后，独立 attempt 正常完成；原失败报告保留。

- 实际成功凭据：包上一级 `authorized-switch-6a32f23a-3bd2-4aa7-b4df-b831b92b8086.json`。
- 备份：包上一级 `saved-preview-sqlite/xinying.sqlite3`，3,575,808 字节；SHA-256 `9a75468aa75e13247b8765bb8e59e2969a8514ad565ca93c9f3927cb8e846ac2`。当时无 WAL／SHM；未复制浏览器 profile。
- 新 EXE 实际启动，原 App 自有官方 OAuth、Runtime、项目 `eca5efb3719144159a1ac9baef612913`、会话 `cdd0879e-5a3e-4098-8bae-63d7b3ecd234` 保留。五个草稿、七个本地任务与完整 Seedance20（启用、202 文件）保留。
- 之后没有再次退出、重启、重载或热改用户实例。任何后续切换仍需新的保存退出确认。

## 新版自身授权的真实只读检查

以下文件均在最新包目录上一级，没有上传、创建会话、切换官方绑定或重新生成：

- `pure-mcp-live-readiness-1796217815340.json`：实际协议目录返回 **16** 项原生工具，完整读取成功。未发现额外的专用会话／收藏工具，但业务 API 文档和映射仍需核实，不能由工具名或目录数量判断整个平台不支持。
- `pure-mcp-live-readiness-1796217839167.json`：三条已知已受理任务 2258535／2258539／2259368 可读且 completed，原提示词、参数、三项有序素材与不可变重新编辑绑定完整。不是所有官网旧对话已同步的证明。
- `pure-mcp-live-readiness-1796217879824.json`：结果库界面读到“我的生成 6”“项目素材库（全员）378”，缓存合计 **384**；首批渲染 120 卡，可继续加载。无错误横幅。截图时 38 个 image 元素中 10 个已载入、0 个已失败，其余未完成；不声称所有缩略图加载完成或媒体已逐个播放。原草稿、任务及官方会话不变。
- `pure-mcp-live-readiness-1796217840998.json`：官方连接与 Runtime 就绪、空闲；AI `configured:false`、`modelVerified:false`，模型 `gpt-6.1-sol`。完整 Seedance20 启用、202 文件、缺引用数 0。配置入口为“更多 → AI 导演 → API 设置”，未从正式版、其他应用或聊天复制密钥。

## 完整目标仍待验

真实 AI API＋完整 Seedance20 → 可编辑方案 → 正式 MCP 回执；完整官网会话和收藏映射；联网开启／智能均衡关闭的有效参数；全入口实连断网／重启／授权过期；macOS 实机验收。此前真实任务不重复提交，已导入 Skill 或合成提供方通过不等于真实 AI 创作完成。

`docs/USER_GUIDE.md` 原有改动保留，SHA-256 仍为 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。
