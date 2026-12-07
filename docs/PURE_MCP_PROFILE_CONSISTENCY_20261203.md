# 纯 MCP：数据目录一致性与本地包复核

日期：2026-12-03。版本保持 **1.0.0**。本阶段没有安装、切换或重启用户体验窗口，没有提交代码、推送、发布、生成或重复原任务。

## 应用修复

`src/mcp/server.mts` 改用主程序、CLI 共用的 `resolveDataDir()`，不再单独裁剪 `XINYING_DATA_DIR`。此前只有 MCP 裁剪覆盖路径两端空白，可能连接到不同目录中的自动化端口。

**没有改变默认数据目录，也没有迁移用户数据。** 主程序与 MCP 在非 Windows 环境原本就沿用同一旧默认位置；不能仅因目录外观像 Windows 就改默认值，导致旧授权、任务或草稿看似消失。

## Mac 验收工具的隔离修正

新增 `scripts/fixtures/pure-mcp-isolation-paths.cjs`，供启动验证器、bootstrap 与已受理恢复夹具共用：

- Mac 子进程的 HOME 单独指向本次临时目录；Electron appData、包内 CLI 和 MCP 由此指向同一个隔离 profile。
- 原来只重定向 Electron appData，Mac 包内 CLI／MCP 仍可能从真实 HOME 查找体验版；现不再依赖父进程的真实 HOME。
- 真实宿主 home／appData 显式传给保护门，保护 `.codex`、`.agents`、正式版、体验版及旧默认路径，不把合成 HOME 误作真实保护对象。
- 只构造夹具子进程的白名单环境，不修改父进程／系统环境，不继承 API 密钥、代理或 Node 启动注入项。Windows 的既有隔离目录保持不变。

这些是 **Mac 执行前发现并修正的验收工具问题**。Windows 上的惰性路径／环境测试不构成 Mac 实机通过证明。

## 本轮验证

- 类型检查、完整构建和三项脚本语法检查通过，未重建原生依赖。
- 64 项相关测试通过，0 失败、0 跳过：`test-results/pure-mcp-mac-profile-targeted.json`。
- 全量 **6,533 通过、0 失败、7 原有跳过**，共 6,540 项，约 179.60 秒：`test-results/pure-mcp-profile-consistency-full.json`。没有新增跳过或降低断言。
- 改后的启动验证器首先在旧 alias 包上四次运行通过；这只验证工具兼容性，不把旧包冒充包含本轮应用修复。
- 首次打包在复制 `python314.dll` 时出现 `EBUSY`。外层进程虽报告 exit 0，仍按失败处理，原目录保留 `packaging-failure.json`，不作为可交付包。未终止用户进程，也未覆盖失败目录。
- 回归结束后在新的 `profile-consistency-final` 目录重打成功，明确 `npmRebuild:false`、`publish:"never"`。

## 最新本地包

`test-results/pure-mcp-preview-20261203-profile-consistency-final/win-unpacked/心影Pro MCP 体验版.exe`

- EXE SHA-256：`ceb1c905030954f6aeced1cc5d78d5fe7272fc12fbc58bac95e44cdf05df5dc0`。
- ASAR SHA-256：`64442a6af2159b7df0a73c630cc750c21c16b958257b6178f389f26aa45f7207`。
- 静态逐字节核对 494 个当前编译文件及 3 个随包 Skill，worker 无浏览器提交调用。
- 该包真实 EXE／生产 main 在临时 AppData 四次正常启动退出；真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、草稿恢复、手动／导演批次防重及已受理恢复通过。未知提交不重投，已取消任务不复活，第二次恢复不再改写原记录。
- 四次远端网络、外部 profile 访问、浏览器自动化加载均为 0。是隔离 bootstrap 验收，不是未经包装双击、本人 OAuth 或此新包的付费生成验收。
- 包内媒体 8.1.3、Python 3.14.10 探针通过；Python DLL 及标准库／原生模块实际可用。未运行用户 Seedance20 脚本。
- 包内真实私有 AI 引擎＋合成模型／Skill／平台的创作、防重及项目原件流程通过，独占 attempt `95483134-8ceb-4a04-89a8-9fecb4fa4c2f`。模型与平台是合成夹具，不算此新包真实 API 或付费生成证明。

包目录上一级保留 `pure-mcp-package-audit.json`、`startup-accepted-restart-evidence.json` 及 `verification-evidence.json`，固定对应上述包指纹，避免共享 latest 报告被后续运行覆盖后归错。AI 详细报告位于 `test-results/ai-packaged-conversation-95483134-8ceb-4a04-89a8-9fecb4fa4c2f/report.json`。

## 用户实例与完整目标边界

本次只读公开状态核对显示，用户仍运行 `pure-mcp-preview-20261202-native-tools`；App 自有连接已启用、Runtime 可用、项目／会话已绑定且空闲。没有启动 OAuth、切换工作区、导出凭据或新提交生成。状态快照不能单独当作 OAuth 全流程或上传回执验收。

已请求一次保存退出确认，但尚无新的明确保存退出答复，故未关闭、重载、热改或替换当前窗口。一般“已授权”不代替“已保存并退出”。

既有真实任务 **2263369** 的 AI＋完整 Seedance20＋双图方案到 MCP 正式回执成功事实不变，本轮没有重投或轮询成片。完整旧会话／收藏映射、联网开启／均衡关闭的有效请求证据、最新包全入口真实手势及故障、当前源码 Mac 构建与实机仍未完成，详见 [完整验收审查](PURE_MCP_ACCEPTANCE_AUDIT_20261203.md)。目标保持未完成。

`docs/USER_GUIDE.md` 未修改，SHA-256 仍为 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。
