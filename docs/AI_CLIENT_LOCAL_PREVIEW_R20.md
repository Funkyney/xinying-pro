# 本地 AI 体验版 .20：官方目标差异诊断

2026-11-30。基于 `.19` 保留现有产品功能，仅增加官方检查失败后的预期／实际项目、会话和模式展示；不是自动换绑或生成修复。实现与测试范围见 [只读诊断](OFFICIAL_CONTEXT_DIAGNOSTICS.md)。完整七阶段目标仍未完成，不提交、不推送、不发布。

## 包身份

版本：`0.5.0-local.ai-client.20`。

安装器：`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r20\Xinying-Pro-0.5.0-local.ai-client.20-win-x64.exe`，317,305,247 字节。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `2a3f7814e852178b67fc937bb31ff600a9092610b05433128f09086f5fef0280` |
| EXE | `3040b3ffe824705bd6bc0bf5a6907a9170a6cb8c5e2da7b98e37d981ca7701ec` |
| ASAR | `3e0faf0cc8d202016ad14d293b010e19431758b976937e3af1513a7ac88ab53e` |

安装器和 EXE 实际 Authenticode 均为 **NotSigned**。构建退出 0，`packaged-and-content-verified`，使用 `--publish never`、环境白名单、冻结输入及编译产物与 ASAR 比对。构建门禁 `build-gate.json` SHA-256 `83a2295b3d72c75fd7e2b4ec812aafc78dc65b514013aaf40c56f760bef9e756`。

## 验证

- 全量 233 文件／4,000 项通过，0 失败／待定；`test-results/ai-client-r20-full-20261130.json` SHA-256 `03a61ea7553098ed1cda75a642f8754a109b9234d5f9c18ed426c3782690d4b6`。
- 定向 7 文件／233 项、最终类型检查及完整编译通过。实际 renderer／preload／IPC／服务／worker／SQLite 的隔离桌面回归通过，远端及确认选择为替身，不是官网验收，详见诊断文档。
- 使用本包真实 EXE／ASAR 运行内容与本地 JSON／SSE reset 检查通过，旧请求未重放；`content-f5e7d608-24f4-4fff-9f36-96ce3a5b398c/report.json` SHA-256 `34f3b62afa634f3e4b8c75dedecb325ed450bf3b47b6999e9405eea9d6966fcb`。未用这些检查启动生产 main，不读取实际安装 profile／凭据，不调用真实模型、官方或付费生成。

同包 media、Python、audio、director、audio UI 五项检查均通过，报告 `verification-ix3fzp/manifest.json` SHA-256 `671e52efd39548f8c3a7c253d4035e9a1b1ef9d570f4994839d03e90ff9a43cd`。仍是实际包组件配合合成服务的离线检查，0 真实服务调用；不把它当作真实模型、官方或安装验收。本机安装与真实只读核对的结果另行追加。

## 未完成边界

原官方绑定仍是项目 `eca5efb3719144159a1ac9baef612913`、会话 `0f7f4228-0055-46f0-be8d-f39afc0fe89f`。不会猜造 opaque 引用、借用外部身份、静默改项目／会话或重放生成。真实上传审核、参数等效、付费回执和结果、同条件速度／Token 对照、Mac 实机、关闭外部 Codex 后的完整独立真实验收仍待完成。

## 本机安装：成功；窗口核验：未通过

安装器进程于 `2026-11-30T01:05:47.8747450Z` 明确退出 0。实际安装目录为 `C:\Users\liam\AppData\Local\Programs\xinying-director`，EXE／ASAR SHA-256 与上表完全一致。安装记录 `test-results/install-ai-preview-r20/installation-record.json` SHA-256 为 `5b44e82c80d9d965259c9f68124c8dc2368326ffa3ed0bcbafecac5f2540d7d7`。没有强退、Git 提交、推送或发布。

增量备份为 `C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-20-delta-20261130-090432-8b234d1e`，清单 SHA-256 为 `1732d6437860a718dce3f63b16e55e4f36579c09ff9d069752121e939ae4eba1`。引用已核验的 `.18` 基础备份，另外保存变化文件及 `.19` 回退安装器；本次新增 371,351,068 字节。两个目录必须共同保留，不是完整浏览器／凭据 profile 备份，也没有宣称自动恢复已验收。

首次启动前，776 个选定业务文件 SHA-256 与关闭态一致。独立只读数据库检查确认完整性 `ok`、11 张指定业务／AI 表的计数与载荷一致、草稿逐字保留。启动后再次检查，除结果库 `last_seen_at` 观察时间变化外，业务载荷仍一致；没有 queued/running AI 执行、streaming 消息或 queued/submitting 任务。原有 34 条平台 running 任务保留，未重新提交。

证据为 `test-results/ai-preview-r20-{closed,prelaunch,postlaunch}.json`，SHA-256 依次为 `5bdbc97c57ca1a2afbe87c6a7549f3fcd2cafbeeab32e09a6b0f6ae4b5cf4da3`、`7dab7bc5c8375afd2f4993a78e4ee8462313935b006bc54b07c86a021e01eba1`、`d62ad7f9893f56d6a4c29de4e05d431b753b6ea1b20b11c5996270dc1ec7a91a`。

启动使用了 `Start-Process -WindowStyle Hidden`；随后 Computer Use 的 `list_windows`／`list_apps` 均没有发现心影Pro可操作窗口，已安装 EXE 的五个进程仍在运行，`MainWindowHandle` 为 0。通过预装应用的正常 launch 入口尝试显示一次，返回 `launched app did not expose a targetable window: com.liambao.xinyingdirector`。这与隐藏启动方式可能有关，但尚未证明根因，不能归因于官方登录失效或产品数据库损坏。未使用坐标、生产 CDP、直接 Win32 UI 注入或强退来规避这个状态，也未反复重装。

因此本次尚未通过实际 UI 核对版本／设置，也没有点击“检查连接与接口”，没有获得新的真实官方项目／会话差异、发送模型消息、上传或发起付费生成。仅数据库与安装文件核验通过，不将其标为完整启动或官方闭环验收。下一步必须先取得已安装版可操作窗口，再做一次 Pro 自身授权的只读官方检查。
