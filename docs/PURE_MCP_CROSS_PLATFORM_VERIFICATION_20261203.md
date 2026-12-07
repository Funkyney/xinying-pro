# 纯 MCP：Windows／Mac 共用的本地包验收入口

后续修正：Mac夹具子进程的HOME、Electron appData、CLI／MCP隔离路径已统一，并改为显式保护真实宿主目录；64项相关与全量6,533通过。应用MCP也改用共用数据目录解析，**没有改默认路径或迁移数据**。新的Windows包四次启动通过，尚未切换用户实例；当前源码仍无Mac原生执行证明。见[后续数据目录报告](PURE_MCP_PROFILE_CONSISTENCY_20261203.md)。以下“只改工具／没有重编”仅对应原阶段。

日期：2026-12-03。只改开发验收工具与测试，应用版本仍为 **1.0.0**。没有重编应用、重建原生依赖、安装、切换用户窗口、推送、发布或调用付费生成。

## 解决的交付缺口

此前纯 MCP 包静态检查与生产主进程重启探针硬编码 `win-unpacked`、`.exe`、`resources` 和 Windows 环境路径，因此不能对 Mac 本地体验包执行同一项验收。现共用 `scripts/packaging/pure-mcp-preview-layout.mjs`：

- 按当前原生主机核对 Windows 或 Mac 包路径，读取 ASAR 内的确切体验版身份及 1.0.0 版本，不把普通正式包或另一份 checkout 当作测试对象。
- 仅接受仓库 `test-results/pure-mcp-preview-*` 下的 Windows 目录包，或 `mac[-universal/-arm64/-x64]/心影Pro MCP 体验版.app`；资源、归档、可执行文件不允许重定向到外部路径。
- 在自己的临时目录复制原生宿主，核对原可执行文件字节，不复制原 app 资源或任何用户 profile。Mac 保留原 Frameworks 的内部相对链接，拒绝绝对链接、路径越界、实际解析越界和特殊文件。
- 继续由隔离 bootstrap 载入**原包的生产 ASAR main／preload／renderer**。禁止远端网络、外部 profile、额外子进程、OAuth 与浏览器自动化加载；不以替身 main 或 mock IPC 代替产品。
- 增加真实包 `ai.status().operationInProgress:false` 与本地切换空闲预检的衔接断言。它不是退出授权，也没有关闭用户窗口。

这不是 macOS 签名、公证、普通双击启动、真实 OAuth／API 或平台故障测试；这些仍须分别验收。

## 本轮实际验证

- `tests/pure-mcp-package-layout.test.ts` 与已有切换预检合计 **22 通过、0 失败、0 跳过**，`test-results/pure-mcp-cross-platform-tooling-targeted.json`。
- 测试在 Windows 上构造两种**惰性合成包布局**，不运行伪 Mac 二进制。覆盖身份／版本、仓库边界、Mac 包名、无覆盖复制、排除 app 资源及框架链接边界。
- 首轮两项测试因 Windows ASAR 已打开目录的 rename 返回 EPERM；改为在临时目录建立独立副本来验证同样的拒绝条件，不放宽断言。原失败报告保留 `pure-mcp-cross-platform-tooling-first-failed.json`。
- 两个脚本语法检查与本轮 diff 空白检查通过。应用本轮没有源码或编译产物变更，因此不把先前全量6,517项写成本轮重新执行的结果。
- 使用改后的正式脚本，再核对既有 `pure-mcp-preview-20261203-ai-plan-alias` 包，494 编译文件＋3随包Skill一致。随后该包真实 EXE／生产 main 在临时 AppData 四次正常启动退出，renderer／preload／IPC／SQLite、包内 CLI／MCP、手动／导演批次防重、已受理恢复、未知不重投及取消不复活均通过。四次网络／外部 profile 访问／浏览器自动化加载为0；新版 AI 空闲信号实际返回并通过预检。

该包 EXE `9fd8530cbb4eb008c2b5679109cdb86fdd5725bb924e2907bbbc1256946a98c2`、ASAR `3f9de61b54eab0e4829b93405f494c17c3b8057f0e44a2c28411bcdcc917cacf`，未因工具变更而改变。

固定证据位于该包目录上一级：

- `cross-platform-static-evidence.json`，SHA-256 `733556cc8896adc3fd38c23a8bfa00b681b4bdeace7d48b7cc7305b2ef804158`。
- `cross-platform-windows-final-evidence.json`，SHA-256 `4dfb5e3acb834b777adad5a209936166511141496dabc5640326806088d87c48`。报告明确 `hostPlatform:win32`、`hostArch:x64`，不冒称 Mac 已通过。
- 定向测试报告 SHA-256 `126f0cc77a81102c46a52b4df47f3a069dbe5bdf4d3c29e157f90b084464a751`。

## 在真实 Mac 上的待执行门禁

须先在 Mac 构建**当前源码的隔离体验包**，输出到当前仓库拥有的 `test-results/pure-mcp-preview-<批次>/mac-universal/心影Pro MCP 体验版.app`。不能拿旧正式版或 v1.0.0 标签产物冒充当前未提交的源码；本轮没有触发远端工作流，也没有取得 Mac 构建机。

在该 Mac 仓库执行，不会安装或连接平台：

```sh
node scripts/verify-pure-mcp-package.mjs "test-results/pure-mcp-preview-<批次>/mac-universal/心影Pro MCP 体验版.app"
node scripts/verify-pure-mcp-preview-startup.mjs "test-results/pure-mcp-preview-<批次>/mac-universal/心影Pro MCP 体验版.app" --accepted-restart
```

同一 universal 原包应分别在 Apple Silicon 与 Intel 原生主机执行，并保留各自 hostArch、EXE／ASAR指纹及报告。任一平台失败不能用 Windows 或另一架构结果替代。即便这些探针通过，普通安装、签名／公证、本人授权和真实生成的验收也尚未完成。

## 当前用户实例

本轮进程只读检查确认用户仍运行 `pure-mcp-preview-20261202-native-tools`，没有新保存退出确认，故未触碰。已发出一次必要的保存退出请求；收到确认前不重启、不重载、不热改，不重复请求原生生成批准或原任务。
