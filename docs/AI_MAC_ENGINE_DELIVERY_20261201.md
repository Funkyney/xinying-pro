# Mac 私有 Codex 引擎：双架构打包收尾

## 开发与验收分开

2026-12-01，用户要求继续完成开发，最终再自行关闭外部 Codex、单独使用 Pro。G1 独立最终场景因此留待用户体验，不再作为本轮开发的前置条件；没有把它记成已通过。G2 完整同条件性能对照、G3 Mac 实机也仍未通过。

本机安装版保持 **0.5.0-local.ai-client.63**，没有关闭、安装或改动其数据。本轮新增的是 Mac 打包及引擎定位源码；当前源码／编译树不再等于此前冻结的 .63 包，不能用旧的 425 文件摘要证明新增代码。未推送或发布。

## 实际缺口与改动

原 `bundledCodexBinary()` 在所有平台依赖当前安装的 `@openai/codex-<platform>-<arch>`。这些是按 CPU／OS 过滤的 npm optional dependencies。当前 release 的 Mac Intel runner 执行普通 `npm ci`，而 electron-builder 对已有 node_modules 只做 rebuild；没有显式取得另一个 CPU 的 Codex 发行包，也没有为该引擎做双架构完整性门禁。不能因 Electron 主应用是 universal，就假定另一个 CPU 的私有引擎也存在。

现在：

- `prepare:ai-engine-mac` 从现有 package-lock 的精确版本／npm URL／SHA-512 取得 **x64 和 arm64** 两份原始归档。不改版本，不运行 npm 安装脚本，不修改 node_modules、系统 PATH 或外部 Codex。
- 有界读取 tar，不使用通用解压器写入路径；拒绝路径穿越、链接、设备、重复／大小写冲突、错误包身份、特殊权限、文件父目录和超限数据。核对 codex、Code Mode Host、rg 的实际 Mach-O CPU 头。
- 完整保留每个官方包的资源、README 和原始许可文件，不只摘取一个可执行文件。仅已核验原始归档在本进程形成的计划能写入；已有输出只校验，不覆盖或自动修复。
- 双架构资源放到 `Contents/Resources/ai-engine/darwin-{x64,arm64}`。排除 ASAR 内重复的 Mac optional 包，保留两种明确架构的资源，不强行 lipo 上游引擎。
- universal 合并例外只覆盖这两棵引擎树和原有 SQLite 例外；没有放开其他 Mach-O。打包前和每个 slice／最终 universal 的签名前，逐字节核对复制后的真实资源。
- Mac 安装版按 `process.arch` 只定位自己的随包引擎；资源路径缺失不借用 PATH 或另一份 Codex。Windows 仍走原有随包依赖路径。
- 本地 `pack:mac` 和 release 工作流源码已接入准备。`pack:mac` 显式 `--publish never`；本轮没有运行远端工作流。

代码签名会合理改变 Mach-O 字节，所以上述完整性门禁位于签名前；运行期依赖安装资源及 OS 完整性，不把原始字节摘要误当签名后的摘要。

## 本轮验证

### 后续衔接检查（2026-12-01 21:17，北京时间）

此前是归档读取／展开辅助函数验证。本轮把真实生产 `prepare.mjs` 和固定依赖元数据复制到 D: 的全新代码镜像，使用已下载原始归档，子进程不继承密钥或模型设置，独立 preload 明确拒绝任何 fetch。生产准备入口实际连续运行两次，第二次逐文件 inode／大小／mtime 均保持，没有重解压或覆盖。

随后执行实际 engine beforePack，经 electron-builder 自己的 `getFileMatchers`／`copyFiles` 按当前 extraResources 配置复制，最后执行实际 engine afterPack 并再次核对两份完整资源。实际依赖收集器的 Mac optional 包排除规则也通过隔离用例验证，不只检查一段 glob 字符串。所有二进制仍未执行，没有构建 Electron Mac 主程序、签名或安装。

扩展后 **7 个定向文件／186 项通过，0 失败／待定**，三套类型检查通过。证据为 `test-results/ai-engine-packaging-handoff-20261201.json` 以及更新后的 `test-results/ai-engine-mac-static-20261201.json`（schema 2）；后者的不可变 attempt 副本在 `D:/XinyingPro-LocalBuilds/ai-engine-mac-static-20261201-2112/codex-dual-arch-1xH0fe/report.json`。初版 180 项报告保留，不冒称重新跑了整个应用回归。本机仍 .63，未打包安装新 Windows 版、未推送发布。此检查消除了“只验证辅助函数，未验证真实准备／复制入口”的证据缺口；不是 G3 Mac 实机验收。

### 首轮源码检查

- 三套 TypeScript 类型检查、完整 main／renderer 构建通过。既有 renderer 大于 500 kB 的 chunk 提醒保留。
- 6 个定向测试文件 **180 项通过，0 失败／待定**，包含新资源门禁、私有引擎多轮／流式／中断、提交防重和 IPC。证据：`test-results/ai-engine-mac-resource-regression-20261201.json`。不是重新运行全量 5,455 项。
- 实际读取 npm 锁定的两份原始归档，在 D: 的全新代码制品目录内展开并逐字节复核，**未执行任意 Mac 二进制**：

| 架构 | 原始压缩字节 | 保留文件 | 展开字节 |
| --- | ---: | ---: | ---: |
| Intel x64 | 170,474,941 | 43 | 427,390,886 |
| Apple Silicon arm64 | 160,466,396 | 43 | 400,544,462 |

证据：`test-results/ai-engine-mac-static-20261201.json`。报告明确 `macExecuted:false`、`macAppPackaged:false`、`signingVerified:false`、`nativeInstallationVerified:false`；不把 Windows 静态探针当作 Mac 已可安装／运行。源码更新后须重做对应摘要。

## 构建入口及剩余边界

在具备 Mac 构建环境时：`npm run pack:mac`。准备脚本使用构建目录，不读 Pro 配置或凭据；两架构归档及资源合计约 1.16 GB，此外仍需 Electron／媒体／Python 和安装器构建空间。

当前主功能链已有 Windows 分段实测：本地文件／完整 Seedance20／固定模型对话／方案／真实生图和三条视频／结果、重编辑与批量原片。视频保留已确认参数时仍可能明确使用网页兼容，并不等于已实现所有参数的官方 MCP 视频直连。G1／G2／G3 不因本轮源码收尾而变成已验收；本轮没有模型 API、平台上传、授权、生成或下载成片。

内置引擎路线仍依据 [OpenAI Docs：Codex App Server](https://developers.openai.com/codex/app-server/)。本轮实际读取官方页面确认 stdio JSON-RPC 与独立客户端用途，保留固定 `gpt-6.1-sol`，未更换协议或模型。
