# Pro 私有的官方上传 Runtime（2026-12-01）

本增量移除系统 Node/npm 和共享 `.ideaswork/npx` 安装前提，不改变官方账号、项目、会话、上传协议、审核、素材顺序或生成参数。
按 IdeasWork Capability 的身份边界，只使用 Pro 自己取得的显式 endpoint/lease；不回退 CLI OAuth。
这不是对原会话权限或真实生成闭环的修复，也没有证明生成提速倍数。

## 具体实现

- `OfficialMcpService` 将现有 `service.paths.dataDir` 交给 Runtime，不再从用户主目录发现共享 CLI。
- 用户在现有设置入口确认安装后，下载官方原样可执行文件到
  `<Pro数据目录>/official-runtime/2026.1125.151229/<系统>-<架构>/ideaswork[.exe]`。
  不捆绑／重新分发 UNLICENSED 的 npm 包，不执行 npm、安装脚本或 CLI 安装向导，不改 PATH 和外部插件。
- 应用自己的配方固定官方包版本、release 渠道、各平台 URL、大小、SHA-256 和源 manifest 摘要。
  URL 限制为官方制品域名和固定版本路径；重定向不能换域名、明文传输或携带凭据。
- HTTPS 下载有字节上限和超时；失败不重试、不换下载源。独占临时文件、安装锁及独占目标发布保护已有文件。
  原组件损坏时停止，不覆盖修复、不扫描外部组件。崩溃后残留锁仍须先核对，不能静默删除。
- 安装前保持至少 4 GiB 余量；路径祖先拒绝符号链接／junction。下载前后和执行前核对原字节。
- 原生程序的版本必须同时匹配 `version`、`runtime=native-go`、`auth_mode=oauth_or_runtime_lease`、
  `build_channel=release`，上传帮助必须声明 `--runtime-endpoint` 和 `--runtime-lease-stdin`。
- Pro 自有宿主仍登记子进程并要求关闭证明。新增包装器只允许两项无凭据探针和精确显式 lease 上传；
  `login`、上下文、任意脚本、Skill push 等不能通过这个入口。lease 仍只走 stdin，继承的 lease/endpoint 被移除，
  原生进程始终设置 `IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION=1`。
- 并发安装合并；安装、下载、版本探针均纳入原 Runtime 退出排空门禁，不提前释放忙碌状态。
- 既有上传缓存命中逻辑不变：确认素材复用不要求安装 Runtime。新上传仍遵守服务端和模型限制，
  没有 Runtime 不等于可以重传、重新生成或关闭审核。

这是同用户完整性与误配置防护，不是对拥有同等系统权限的恶意进程的安全沙箱。

## 反例与验证

1. 修改前隔离测试证实构造时传入 Pro 目录仍读取 `.ideaswork`，失败报告保留在
   `test-results/official-runtime-isolation-before-20261201.json`。
2. 第一轮新实现 93 项中 7 项失败，暴露 `autoClose:false` 写入流使 pipeline 等待关闭的问题。
   修复的是下载关闭逻辑，不增加测试超时；原报告
   `test-results/official-runtime-managed-first-20261201.json` 保留。
3. 后续定向 7 文件／283 项全部通过；下载完整性、短包、超量、错误摘要、断流、同名文件、安装锁、
   4GiB 余量、探针失败／改写、发布竞争、junction、命令准入、身份字段、安装合并和退出等待均覆盖。
   `test-results/official-runtime-managed-third-20261201.json`。单测制品为明确合成字节。
4. 编译后的真实 Windows 验证另外从公共 npm registry 获取精确版本 metadata/tgz，验证 SHA-512，
   仅流式读取 `package/artifacts.json` 而不解包安装；其 SHA-256 和六项平台配方与应用固定值完全一致。
   使用 Electron 自带 Node、空 PATH、隔离目录，实际下载 Windows 官方程序一次并运行版本／上传帮助四次。
   有效复用不重复下载；CLI login 和损坏文件两项在原生进程启动前被拒绝。六个宿主全部关闭。
   第一次编译探针记录在
   `test-results/official-runtime-managed-88546813-f70c-4889-833b-314359681f19/report.json`；
   它是当时源码的证据，后续包必须另行核对，不冒充实际安装验收。

上述真实程序仅运行版本和帮助，不获取 lease、不上传、不调用模型、不执行平台业务。
网络不是零：公共 npm metadata/tgz 和官方制品下载确实发生。官方可执行文件内部的系统调用没有被 OS 级逐项跟踪，
不能把环境隔离与命令约束说成已证明它从未访问任何系统路径。

## 交付边界

本增量拟纳入 `.49` 功能包，包内验证与实际安装状态以独立本地交付记录为准。
截至本记录初稿，实际运行仍为 `.47`，没有强退、安装或发布新版本；`.48` 制品与历史证据保持原样。

10:07 补充：已纳入 [`.49` 本地功能包](AI_CLIENT_LOCAL_PREVIEW_R49.md)，八步全新构建、稳定 274 文件／5,253 项、
1,208 冻结输入／412 编译内容 ASAR 核对及独立 finalizer 通过；新管理组件另以实际交付 EXE／ASAR 验证。
首轮 ASAR 分隔符错误属于 QA 驱动，失败保留；只修正补充驱动路径，不改产品／包／冻结 QA，
四成功组明确复用、只补测管理组件组。实际运行与生产组件仍未覆盖，不等于完成新上传或真实生成验收。

macOS Intel／Apple Silicon 只有来源配方已核对，没有在 Mac 上下载执行、安装、签名或公证验收。
原项目／会话三条目标保真仍为 0/3；原始任务和回执没有被修改或重新提交。
完整七阶段目标约 70% 的真实验收估计不因本增量或测试数量增加。
