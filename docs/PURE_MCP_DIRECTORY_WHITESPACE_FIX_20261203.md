# 项目显示名空格兼容修复与本地运行版更新

时间：2026-12-03 12:12–12:18（Asia/Shanghai）。用户明确要求“修改运行版，我手动排查”。版本保持1.0.0，仅更新独立MCP体验版，不安装或覆盖正式版，不提交、推送、发布。

## 修复范围

`project-directory.ts`仅对项目／组织／团队的显示名称规范化首尾空白，保留名称内部空格。检查原始字段长度和控制字符后才trim，必填项目名仍不能是纯空白。`context_ref`、项目／组织／团队ID、空间类型、重复项、分页、完整计数和原绑定检查均不放宽。不更名远端项目，不改原始响应对象，不合并同名项目。

修复前新增测试明确复现4项失败；修复后目录／服务／切换相关87项全部通过。包含124项目、两个带空格名称的完整目录保存场景，以及危险控制字符、过长名称、带空格身份字段、同显示名不同项目的保护。

类型检查、生产构建通过。全量结果为6,603项：6,595通过、1失败、7原有跳过；失败为未改动的`ai-file-search.test.ts`中511子目录搜索场景，耗时5,194.94ms。该文件独立复测26项全部通过。保留首次失败报告，不把单独重测合并冒称首次全量全绿，也未修改文件搜索实现或放宽测试超时。

## 本地包与换包

当前包：`test-results/pure-mcp-preview-20261203-directory-whitespace-final/win-unpacked/心影Pro MCP 体验版.exe`，主进程77380。

- 包静态核对494编译文件＋3 Skill与本次构建一致。
- 包内生产main／renderer／preload／SQLite、CLI／MCP及两次隔离启动／退出／恢复检查通过；隔离网络、外部profile访问、网页自动化加载均为0。这不等于新真实OAuth／云端提交验收。
- EXE SHA-256：`a9c4a6683b5b85be7de5358c3a7a836ea544fd9d1fea7cb5b3f2951ce287d5d2`。
- ASAR SHA-256：`c17d3269b1d84efad13b364b497b3c4a725fbd080cfbd738e1a268fc4840da1e`。
- 本轮授权是“更新运行版”，不是用户声称已保存退出。切换报告如实记录`userRequestedLocalUpdate:true`、`userSaveExitConfirmed:false`；通过APP真实保存草稿／正常退出屏障，失败就停止，没有代答原生确认或强退。
- 零进程时离线备份SQLite，3,674,112字节，SHA-256 `20d8d917c1cdbbe9d764160e4520e3596a068813636d2bf982ce25d91b22efaa`，再正常启动新包。原授权／API／202文件Skill、7草稿／8任务及官方项目／会话逐项保持。

固定报告位于该包上一级`authorized-switch.json`、`pure-mcp-package-audit.json`、`startup-evidence.json`；回归文件为`test-results/pure-mcp-directory-whitespace-full-20261203.json`和`pure-mcp-directory-whitespace-file-search-recheck-20261203.json`。没有读取或导出凭据。

## 手动验收边界

已通知用户可在新运行版点击“同步心影”自行验证。换包后没有代用户同步、选择项目／会话、重新授权、上传或生成；本次正式完整同步结果仍待用户手动检查。不把此前每页25的目录读取、合成124项目测试或包内启动冒称新运行版实际同步成功。

完整纯MCP目标原有官方会话／收藏／高级参数契约及Mac等缺口不因本修复解除；不将整体目标标记complete。用户指南文件未改。
