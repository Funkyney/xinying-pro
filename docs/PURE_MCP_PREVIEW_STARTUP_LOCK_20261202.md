# 隔离体验版启动端口文件短暂占用

日期：2026-12-02。仅本地开发；不安装、不关闭用户窗口、不切换官方上下文、不推送发布。

## 真实包探针发现

`pure-mcp-preview-20261202-director-intent` 包静态核对、媒体、Python、私有引擎合成创作探针通过。但实际生产 main 的隔离双启动探针在第二次启动时失败：Chromium 写入独立 `electron-profile/DevToolsActivePort` 时，`readFileSync` 抛出 `EBUSY`，原代码把该短暂占用当作启动失败。

保留失败现场：`C:\Users\liam\AppData\Local\Temp\xinying-preview-startup-1lmUvk`。没有重新运行付费任务，探针中的导演等待超时是合成任务的既有预期路径，不是本次失败根因。该候选包不能标为通过完整启动验收。

## 修正范围

- 只在读取本体验版所属的精确 Chromium 端口文件时，把 `EBUSY`／读前后替换造成的 `ENOENT` 视为尚未写好，沿用既有 25 ms 间隔和 5 秒截止时间。
- 不放宽文件类型、权限或内容校验；`EACCES`、符号链接、错误端口及错误 browser UUID 仍停止。
- 不使用旧端口、固定端口、环境端口或正式版目录兜底；超时不发布任何 endpoint。
- 不涉及正式版启动分支、官方 OAuth、业务项目或会话。

## 回归证据

- 新增四项测试：短暂 EBUSY、读时 ENOENT、持续占用截止、权限错误不重试。修正前前三项失败，权限边界项通过，报告 `test-results/pure-mcp-preview-port-before.json`。
- 修正后包含历史素材分页／服务／传输／UI 的五文件 **114 项通过**，`test-results/pure-mcp-preview-port-targeted.json`。
- 类型检查和完整构建通过；保留既有前端 chunk 大小警告。
- 首轮完整回归 **6,193 通过／1 失败／7 跳过**（6,201 项），`test-results/pure-mcp-preview-port-full.json`。失败是既有 511 兄弟目录文件搜索用例约 5.20 秒超时；未改该模块或测试。随后该整文件26项独立通过，问题用例约4.81秒，`test-results/pure-mcp-preview-port-search-diagnostic.json`。不把一次重跑通过解释为根因已修复。
- 随后以两文件 worker 独立全量 **6,194 通过／0 失败／7 跳过**（323 文件、6,201 项、203.10 秒），`test-results/pure-mcp-preview-port-clean-full.json`；不增加超时、不改断言、不新增跳过。此会话以 exit 0 完成后才启动新包的原生依赖重建，无测试／重建重叠。
- 新包 `test-results/pure-mcp-preview-20261202-director-intent-final/win-unpacked` 已打好，482 个编译文件＋3个随包 Skill 字节一致。实际包生产 main 的隔离双启动、renderer／preload／IPC／SQLite、原生退出、包内 CLI／MCP、手动及导演批次恢复、未入队身份跨重启保留均通过。报告 `test-results/pure-mcp-preview-startup.json`，临时环境 `xinying-preview-startup-XsTVxQ`，两次启动均无原生错误、外网或用户 profile 访问；不是普通双击或用户 OAuth 实测。
- EXE SHA-256：`0b813a8d4b675a542ef6db1d5a0786dce9c647c052d1420b0588a9f89fbf2816`；ASAR：`3b9f1d249b22d6194943c26a2c081afa649a3ee878e67e496c07190d9e50a1b8`。
- 本包媒体8.1.3、Python3.14.10，以及真实私有 Codex 引擎＋合成模型／Skill／平台创作探针通过；引擎 attempt `3605060f-eb21-4039-9a19-f9f95b47c20b`。没有实际 AI API、完整 Seedance20 创作质量、真实下载或新付费生成证明。

## 用户截图对应的问题

用户补充的“项目素材库（全员）”截图与此前结果库均显示 `官方 MCP 响应超过安全大小限制`。它是用户仍运行的旧体验版未含分页缩页修复的表现，不是历史素材已经丢失的证据。

本轮重新运行真实 renderer／preload／IPC／服务／HTTP 解码器／SQLite 的隔离素材库探针：合成 34 项历史素材，超过 8 MiB 后在相同 cursor 从 25 缩到 12，完整读取；后续失败保留全部缓存、原片 URL、收藏并可重开 SQLite。报告 `test-results/pure-mcp-library-ui.json`。真实网络与付费 CREATE 均为零，新包在 App 原绑定上的实际云端素材恢复仍待验证。
