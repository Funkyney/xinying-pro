# macOS 自管 Python：来源与准备候选

这是七阶段目标中 macOS 运行依赖的准备工作。已接入后台准备／退出及脚本确认前后校验，并组装本地随包资源、配置资源复制与构建前后门禁；**尚未实际构建并验收 Mac 安装器，未执行 Mac Python、未实机或签名公证验收，也没有推送／触发发布**。
当前 Windows 自管 Python 与已交付本地预览包不变。不能把本页的静态检查说成 Mac 已可运行。

## 已取得的实际证据

配方独立保存在 `src/shared/python-runtime-darwin.json`，没有更改 Windows 配方及其摘要，避免使既有Windows发行文件失效。
使用 Astral python-build-standalone 的固定20261124版本 CPython3.14.10 `install_only_stripped` 原始归档：

| 目标 | 压缩字节 | SHA-256 | 实际条目 |
| --- | ---: | --- | ---: |
| darwin-arm64 | 26,957,069 | 81fca81fcc8a715288fd12286b66bbdaaf4a0db6818bc91826ddbcffae2ac2cf | 1736 |
| darwin-x64 | 27,077,714 | 8198777467d9d3900417dc1cfd9d512956deaebabe293d08aea5cfa5c70d6957 | 1733 |

已实际下载并核对官方Release API所列大小与摘要，读取原始归档，检查主解释器Mach-O CPU标识。
未执行任意Mac二进制、安装器、pip或Skill脚本。没有修改用户的系统Python、PATH、授权或外部应用目录。

## 准备原语

`src/main/ai/darwin-python-archive.ts` 使用固定版本tar解析器读取，不调用其通用解压命令。
压缩包先通过固定源摘要，才允许创建本进程私有、不可伪造的准备凭据；从JSON恢复或手工拼出的“清单”不能授权写入。

- 路径检查同时覆盖原始tar头和平台正规化后的名字；禁止绝对路径、路径穿越、反斜线重解释、设备名、替代数据流、大小写冲突。
- 拒绝特殊设备、硬链接、setuid／setgid权限、链接链、目录链接、重复条目、父路径为文件、缺失目标、损坏gzip／tar以及展开超限。
- 只接受同目录普通文件别名；实际9份别名物化为字节相同的独立文件，不在私有树中创建符号链接。
- 所有文件和隐含目录都来自已核验的原始归档。主解释器、标准库、第三方包与许可证一并逐字节核对；不信任缓存自行提供的hash。
- 私有目录仅在全新的staging中创建，文件只读或读／执行，最终复核后才重命名；现有候选只验证，不覆盖、不合并、不自动修复。
- 被修改的缓存、额外文件／目录、硬链接或重定向目录会失败。失败的暂存可能保留用于排查，不自动递归清理。

这是应用层准备原语，不是抵抗同OS账户恶意代码的文件系统沙箱。
现已由下述可取消后台任务承接，在非界面线程展开／校验；原生脚本批准后必须再做一次完整校验，不以解释器单文件的时间戳代替。

## 后台准备、脚本接入与退出生命周期

- `AiDarwinPythonRuntime` 构造不做 IO，不运行解释器或联网。Darwin 的 `AiDirectorService` 注入其只读状态解析器及异步准备钩子；Windows 保留原自管运行时路径和同步行为。
- 安装版只从 `resources/python-runtime-darwin/archives/<target>-20261124.tar.gz` 读取固定原始归档；开发版使用 `vendor/python-runtime-darwin/darwin-universal/archives`。安装资源缺失不借用开发目录或 PATH；显式开发探针也可指定原始构建缓存，不影响现用 APP。
- 每次准备都创建固定的可信 Worker，空环境、无继承启动选项，不调用 Python、pip、Skill 或包 hook。不同请求串行，避免共享缓存的并发写入；原始归档摘要与整个缓存逐次复核，不相信自填清单。
- 只在 Pro 私有的 `python-runtime-cache/20261124/<target>` 准备；根目录及父级身份、POSIX 私有权限、文件字节及权限都检查。普通文件工具默认排除这个缓存，完整访问脚本依然不是 OS 沙箱。
- `SharedArrayBuffer` 原子标记在归档条目／文件边界检查取消；取消不强制终止写盘线程，不把一次成功消息、错误或超时当作完成。请求及服务退出均等到真实 Worker exit；失败／取消的 staging 可能保留，不自动覆盖、修复或递归清理。
- Python 脚本先持久记录 `preparing-runtime` 并登记所有权，再等待后台准备。准备后复查源码、目录、权限、所属轮及确认处理器，才显示独立原生确认；批准后重新校验整个发行环境并再复查，之后才允许执行。重复 UUID 只返回原记录，重启中的准备归为未执行／取消，不自动继续。
- UI 沿用现有折叠脚本记录，新增“准备运行环境”和停止入口；Skill 依赖区区分“Pro 私有运行环境”与“Pro 内置／开发 PATH”，不把缓存存在说成 Mac 实机验收。

固定来源探针（须先显式下载两种原始归档，不联网补齐）：

```powershell
npm run verify:python-darwin-runtime
```

真实验证两种归档在当前 Windows 的 Node 和隔离 `ELECTRON_RUN_AS_NODE=1` 进程中准备、重新核验、篡改标准库拒绝及实际写入 staging 期间取消；主事件循环保持活动，等待线程实际退出后才清理自建临时目录。
证据 `test-results/ai-darwin-python-runtime.json` 中 `pythonExecuted:false`、`macDeviceVerified:false`、`packagedAssetsAvailable:false`、`distributionReady:false`。
这些不是 Mac 的执行时间，也不能据此声称 Mac 签名／公证或整个产品已完成。

## 私有缓存检查与显式重建

设置页的“本地 Python 环境与缓存”默认折叠，展开才检查占用；仅查看文件元数据，不读取缓存载荷，不把占用统计当作完整性检查或 Mac 执行证据。

- 目标固定为 Pro 自有状态目录下的 `python-runtime-cache`，不接受界面或模型传入删除路径。只识别日期版本、两架构环境和已知 staging；链接／挂载重定向、硬链接、特殊文件、未知布局、超限及非私有 POSIX 目录均拒绝。
- “移入回收站，下次重建”要求本机原生确认，默认取消。确认前后重新扫描并核对元数据预览令牌；实际回收前再次同步检查父级与根身份。路径或内容元数据改变时停止，必须刷新后重试。
- 服务同时持有 AI 空闲、脚本空闲及运行时维护门禁，准备／运行／等待脚本确认时不能清理；清理期间不能开始新脚本或准备。取消／退出会等待实际维护回调和系统回收操作结束。
- 只调用一次 `shell.trashItem`，不使用永久删除兜底，不自动重试未知结果。取消、系统未确认或路径仍存在时保留明确错误；界面清除旧令牌，要求重新检查。
- 成功后下次显式运行脚本才从随包固定原件全新准备；不修补旧环境，也不自动重跑旧脚本。回收站未清空时可能仍占磁盘空间。Windows 的安装资源不在此清理范围。

`verify:python-darwin-runtime` 已在当前 Windows 的 Node 和隔离 Electron 中，对两种真实固定归档验证“篡改拒绝 → 显式回收替身 → 新环境重建并完整复核”，并在实际 staging 写入取消、线程退出后回收未完成暂存。回收替身仅在探针私有目录内重命名，`nativeTrashVerified:false`、`pythonExecuted:false`、`macDeviceVerified:false`，不冒充真实 macOS 回收或执行。

`test-results/ai-python-cache-ui.json` 使用生产 renderer／preload／可信 IPC／service 与真实缓存管理器，缓存字节及原生确认／回收仍为隔离 fixture。记录默认折叠、取消不动文件、刷新后批准、原素材保留及两尺寸明暗布局，未使用模型 API 或心影。

## 为什么使用原始归档随包

macOS签名可能改变直接放在app中的Mach-O字节，不能简单沿用Windows的原始文件摘要并假设签名后仍一致。
当前接法为：应用内保留原始压缩归档，在Pro私有位置校验并准备，再执行已确认脚本；具体签名、公证、Gatekeeper、可执行权限及退出行为仍需Mac实测。
没有关闭代码签名、移除quarantine或修改安全策略来让测试通过。

两份实际归档的 `_sysconfigdata` 中 `LOCALMODLIBS` 虽都包含 `-lreadline`，但这不能证明实际链接了GNU Readline。
后续取得固定同版本完整构建与实际Mach-O证据，纠正了先前台账的“静态readline”推断，详见下节。
即使如此，也不能仅保留PSF许可就宣称完成再分发；已补充源码／许可技术交付，但仍不提供法律保证。
此处不推断整套Electron产品的许可证，也不把上游包含的每项通用许可都当作本选定架构的实际依赖。
原始展开候选仍在忽略的开发构建目录；双架构原始归档与对应源码已组装进忽略的 `vendor/python-runtime-darwin/darwin-universal`，并配置 Mac `extraResources`，**不是已经构建或发布的 Mac 安装包**。

## 随包资源与实际 ASAR 路径验证

按顺序显式准备（第一步可能下载固定来源；其余不联网）：

```powershell
npm run build:python-darwin-sources
npm run build:python-darwin-bundle
npm run verify:python-darwin-bundle
npm run verify:python-darwin-asar
```

资源结构：

```text
python-runtime-darwin/
  archives/                 两种架构的原始 .tar.gz，不解压、不改签名
  source-delivery/           222 份精确对应源码归档／构建元数据／原始许可
  runtime-recipe.json        当前固定配方副本，不是信任根
  NOTICE.txt
```

- 实际226文件／164,002,698字节，其中原始运行时归档54,034,783字节。安装资源不含松散 Mach-O，不通过关闭主 APP 签名来保留二进制摘要。
- 构建／校验计划只能从本进程已核对固定原件的私有凭据产生，不接受复制或自行填写的 plan／index。原始归档、完整对应源码及许可全部逐字节比较；缺失、额外文件、改收据、硬链接或重定向路径使门禁失败，现有资源不修复、不合并。
- 随包资源与私有运行缓存分开：随包文档／归档为跨账号可读、不可执行的普通文件，目录可遍历；私有缓存仍为0700／0400或0500。共享读取模式显式设置权限，不靠构建用户的umask。Windows静态测试不能代替Mac权限验收。
- Mac打包前验证 vendor，复制后验证真实 `.app/Contents/Resources/python-runtime-darwin`；Mac本地打包命令和发布工作流源码已接入固定来源准备与验证步骤。Windows 原有 Python、媒体、签名设置保持不变；没有实际启动发布。
- ASAR探针创建最小真实 `app.asar`，仅包含生产运行时／Worker／归档代码、固定配方和已安装锁定tar依赖及许可；复制真实资源并调用实际Python before／after-pack钩子。隔离Electron从ASAR加载业务模块，未覆盖默认Worker路径，实际准备并复核两架构，ASAR与随包原件均不变。
- 初次探针失败位于其容器hash读取：Electron的fs把ASAR解释为虚拟目录。改为仅用 `original-fs` 读取容器原始字节后通过；没有关闭ASAR、移动整个工程或绕过业务验证。

证据分别为 `test-results/ai-darwin-python-bundle.json` 和 `test-results/ai-darwin-python-asar.json`。后者明确为Windows上的最小ASAR＋资源布局探针，不是实际Mac APP构建；未执行Mac Python、未生产main、无模型／平台／付费请求、未实机、不可发行。

## 实际构建、链接与对应源码

新增独立配方 `src/shared/python-runtime-darwin-sources.json`，固定构建来源tar.gz及downloads.json的大小／SHA-256；所有依赖URL、版本和摘要只能来自这份精确目录，不能改用生成清单自己声明的来源。
双架构的完整 `pgo+lto-full.tar.zst` 也固定在Mac配方，大小63,956,835／63,428,467字节、原始JSON摘要分别为
`ce559e0b6df7710e4337fa8017f4dac9571a17d37a2826eee78b7edb47d8f0de`、
`707520ea818d551cd2d485e5308b887c782a3d679fab19665f9984b4ebbef9da`。
全归档与JSON分别校验；没有执行构建脚本或Mac程序。

- 两架构各10份非别名Mach-O的实际依赖与CPU标识均已读取，readline模块链接 `/usr/lib/libedit.3.dylib`，元数据声明BSD-3-Clause系统libedit，不是GNU Readline静态库。
- Tcl／Tk虽被上游链接元数据标记system，但实际依赖是随包的 `@rpath/libtcl9.0.dylib`／`libtcl9tk9.0.dylib`，按bundled-dynamic记录，不能误当作OS已经提供。Tcl源归档实际包含随包itcl4.3.8及thread3.0.6。
- 实际静态依赖映射到bzip2、expat、libffi、mpdecimal、OpenSSL、SQLite、Tcl／Tk stub、uuid、xz／liblzma和zstd的原始归档；同交付还包含CPython源、pip原始wheel及构建源码／补丁。
- 原始上游20份通用许可按架构保留，另保留实际运行时的pip／vendor许可及源归档的许可／NOTICE；通用集合不冒充实际依赖集合。这个OpenSSL版本实际上没有单独NOTICE，保留实际LICENSE.txt而非制造不存在的文档。
- 所有归档保持原字节、不解压执行源码；只读取受限大小的文字许可。候选包括222文件、109,964,938字节。原始pip wheel及运行时保留其Python源和vendor数据。
- 验证器重新读取固定摘要的builder、目录、13份依赖、两种完整构建及两种安装归档，再推导所有预期字节；不信任候选自己的SOURCE-INDEX.json或报告。伪造进程凭据、改许可／收据、额外文件、硬链接和目录联接均拒绝；已有候选不覆盖、不合并、不自动修复。

可重放命令：

```powershell
npm run inspect:python-darwin-build
npm run build:python-darwin-sources
npm run verify:python-darwin-sources
```

最后一条只读复核来源及候选、不联网、不改候选内容。下载若需要本机标准代理支持，可在build:main后显式使用：

```powershell
node --use-env-proxy scripts/python/build-darwin-sources.mjs
```

实际源码证据：`test-results/ai-darwin-python-sources.json`。
报告的 `sourceBytesVerified:true`、`noticesPreserved:true` 仅表示技术交付检查；
`pythonExecuted:false`、`macDeviceVerified:false`、`runtimeIntegrated:false`、`distributionReady:false` 保持不变。
未增加自动安装依赖、修改签名／系统安全检查，未覆盖本机安装版。

## 可重放命令与证据

```powershell
npm run inspect:python-darwin
npm run verify:python-darwin-candidates
```

第一条仅从固定URL下载到 `.python-build/downloads` 并检查清单与许可文件；不接受任意URL或输出路径。
第二条只准备并复核 `.python-build/darwin-candidates`，没有执行Python。输出报告：`test-results/ai-darwin-python-candidates.json`。
报告明确保持 `pythonExecuted:false`、`macDeviceVerified:false`、`sourceComplianceVerified:false`、`distributionReady:false`。

安全单元测试还检查伪造／复制凭据、变更后的缓存、额外条目、真实文件硬链接、根目录junction／符号链接及损坏归档。
真实原始归档的测试只有在已显式下载的构建缓存存在时才运行；缺失时跳过，不伪造通过或在测试里偷偷下载。

## 尚未完成

1. 在真实Mac构建完整APP并验收已接入的原始归档／源码门禁、资源权限与签名；发行及许可评审不能由静态资源或最小ASAR探针替代。
2. 私有缓存占用与显式回收／重建已接入；仍需真实 Mac 系统回收、磁盘空间、退出、权限撤销和失败恢复验收。附件／其他缓存管理不在本功能范围。
3. Apple Silicon与Intel实机运行、标准库／原生模块、完整Seedance20脚本及资源相对路径验证。
4. macOS签名／公证、Gatekeeper、安装与升级过程；不能以Windows静态准备代替。

上游来源：https://github.com/astral-sh/python-build-standalone/releases/tag/20261124 。
构建来源提交：`48d61fcd7d85d7013b95576f62f779008c316a63`；原始许可说明：该提交的 `python-licenses.rst`。
