# Skill 脚本运行依赖

完整导入、更新事务、损坏隔离与备份恢复入口见 [Skill 管理](SKILL_MANAGEMENT.md)。导入管理与正在确认或运行的脚本互斥；下文运行时验证不替代真实模型创作验收。

## 当前范围

Windows x64 已加入 Pro 自管的 CPython 3.14.10。使用 python.org 官方 embeddable ZIP，
不全局安装、不修改注册表或系统 PATH，不读取其他应用的 Python／虚拟环境。
macOS 自管 Python 已接后台准备／取消退出等待及脚本原生确认前后校验，并组装本地随包归档／源码资源候选、接入打包前后门禁，但没有完整 Mac 安装包或实机执行验收，不能据此宣称同事的 Mac 已无需准备 Python。
已完成两种Mac架构原始归档、私有准备原语及对应源码／许可交付的静态验证与最小真实ASAR路径探针；完整Mac打包、签名公证和缓存管理仍未完成。安装资源缺失时明确报错，不借用开发vendor或系统 PATH。
实际完整构建元数据及Mach-O均确认readline模块使用系统libedit，不是GNU Readline静态依赖；Tcl／Tk则是真正随包库。
详见 [Mac候选与边界](MAC_PYTHON_CANDIDATE.md)，不要把候选目录当作可发布运行时。
普通 Node.js 脚本继续使用 Pro 自己的进程可执行文件。

Skill 导入仅复制文件、检查关联及展示依赖。导入成功不代表脚本已执行，也不代表所有
第三方 Python／npm 包可用。依赖清单仅作静态检查，不自动运行 pip、npm 或安装脚本。

后续源码已能在折叠详情中解析npm／requirements／pyproject的包名、分组及解释器版本约束。requirements只跟随包清单内txt／in引用，其他格式／动态条件／超限明确提示未核验；版本符合不等于第三方依赖就绪。

已安装Skill另可明确选择具体脚本后进行“本机依赖定位”：真实Pro Node分别查询包内require／import入口，真实选定Python检查脚本相邻目录及隔离sys.path内的分发包元数据。Python用标准库AST解析所选脚本的静态绝对导入，显示顶层候选／缺失与行号、条件／延迟标记；相对／疑似动态导入只计数，不将模块名当pip包名。

Node另用Pro固定的`@babel/parser@7.29.8`静态解析字面量import／export／require及简单resolve调用，无清单也检查。仅在原辅助进程加载Pro自己的解析器，不加载Skill的同名包；按完整包名／子路径及源码出现的require／import模式分别定位。相对／计算式／自定义查找及不支持的URL／绝对路径／别名只计数，不返回其内容；变量绑定／加载别名不作分析。Node包元数据单文件256KB、合计2MiB，超限明确不完整。

两类均限制单脚本256KB／50000节点／100模块／每模块8处行号，语法错误与超限明确未分析，非零依赖证明。辅助程序只用解释器标准库和Pro自己的固定解析器，不执行Skill或其依赖、site hook或安装命令，不联网、不扫描外部虚拟环境；没有自动下载或运行环境切换。缺失、未知、检查失败分别展示，停止／离页等待子进程退出，技能树变化拒绝旧回执。对支持的静态范围另比较实际包元数据版本：npm使用semver含预发布规则，Python限常见正式发行约束；环境条件、地址依赖及复杂版本保持未核验。这不是导入测试，不证明Node语法、导出成员／子模块／传递依赖、ABI／外部工具或包来源身份可用；详情及验证入口见[Skill管理](SKILL_MANAGEMENT.md)。

### 实际运行与失败反馈（后续本地源码）

实际导入继续走已有的“本轮完整读取脚本 → 完全访问 → 独立原生确认 → 持久回执”路径；没有在依赖设置里新增自动执行／安装入口。运行后的标准输出、错误输出、退出码与请求编号仍保存到原记录。

真实进程非零退出后，已识别的 Node／Python 错误输出另有三类辅助提示：模块或相对文件缺失、原生模块加载失败、模块接口／加载方式不匹配。`failureHint.basis=stderr-hint` 明确表示来自不可信的错误输出，不是已证明的根因、包来源或重试许可；错误也可能由脚本自行打印。模块名不一定是 pip／npm 包名，原生加载失败不能直接认定 ABI 不符。普通异常或被截掉的错误不猜测；退出0、取消、停止、超时和未知状态不作失败导入诊断。不自动安装、下载、换环境、改脚本、换模型或重跑，旧请求只回读原记录。

Windows x64 隔离验证：

    npm run verify:ai-skill-runtime

此命令只运行新建合成 Skill，不读取用户安装资料、外部 Codex 配置或真实密钥。真实编译 Skill 管理器、只读定位器、受控 MCP、确认执行器和 SQLite 在 Electron RunAsNode 及 Pro 自管 Python 中参与；确认处理器是测试替身，不代表真实用户点击。

九次实际确认执行覆盖 CJS／ESM 相邻依赖、资源读取、Python 相邻模块、原生 SQLite／SSL，以及间接依赖缺失、导出接口错误和损坏 Node／Python 原生文件。另复制本仓库既有 `better-sqlite3@13.0.3` 的库／当前架构原生文件／元数据／许可证，在两种 Node 模块模式下真实执行内存 SQL；不执行 npm、pip、构建或安装 hook，不下载组件。只读定位能找到直接依赖，但它们的间接导入或原生加载仍可能失败；复制包声明的开发／构建依赖缺失也如实保留，不因当前脚本未使用而自动安装或隐藏。

同一探针在执行前静态定位五个Node脚本和两个Python脚本：Node的`broken.cjs`／`native.cjs`／`interface.mjs`可定位直接入口，后续实际执行仍分别遇到传递模块缺失、原生加载和导出成员错误；Python的`broken.py`／`native.py`有顶层候选，后续仍分别遇到间接模块缺失和原生加载失败。七次只读定位和九次脚本执行共16个子进程分别保留真实close回执；静态分析本身仍不执行技能或父包。这验证“有候选仍可能失败”的区别，不是真实ABI版本不匹配、任意包可用或模型创作验收。

通过的报告为 `test-results/ai-skill-runtime.json`，含独立 attempt、源码／测试／构建及原生文件摘要和每个子进程实际 close 回执。验证原件与导入树不变、同请求不重跑、当前轮全文读取与云端许可门禁、草稿保持及 SQLite 关闭重开。保留所有成功／失败合成目录；损坏原生文件只证明加载器失败，不是真实 ABI 不匹配实验。此证据不覆盖任意第三方依赖、外部工具连接、Mac、真实 Seedance20 创作或官方生成；历史 `.3` 安装器未包含此增量。

## 来源与完整性

- 官方发布页：https://www.python.org/downloads/release/python-31410/
- 官方 Windows x64 ZIP：https://www.python.org/ftp/python/3.14.10/python-3.14.10-embed-amd64.zip
- ZIP SHA-256：90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159
- 受版本管理的配方：src/shared/python-runtime.json。
- 构建缓存：.python-build/；开发资源：vendor/python-runtime/win32-x64/，均不进入 Git。
- 打包资源：resources/python-runtime/win32-x64/，不放入 ASAR。

37 份上游文件不作修改，逐文件大小和 SHA-256 固定在应用配方中，而不是信任组件目录
自己填写的摘要。包含标准库 ZIP、隔离配置、DLL／PYD、Python 原有许可证及第三方声明。
Pro 只增加固定 NOTICE、配方副本和版本清单。未知文件、链接、版本不符及损坏均拒绝。
安装环境不回退系统 PATH，不自动下载或更换解释器。

Windows 打包保留 Python 官方已签名 EXE 的原始字节，通过 signExts 的精确文件名排除
python.exe／pythonw.exe 再签名；不关闭主程序或安装包签名。打包前后同时保留既有媒体
组件门禁，并在实际打包 EXE 的独立探针中再次验证最终 Python 文件。
再分发须保留 LICENSE.txt 及其中 Microsoft Distributable Code 等条款，不构成法律意见。

## 运行边界

- 必须先开启完全访问；AI 工具还需单独的云端分析许可。
- AI 必须在当前轮次完整读取脚本，使用读取版本提交。
- 独立原生确认展示源摘要、解释器、参数、工作目录和非沙箱风险；默认取消且风险勾选默认关闭。
- 确认后再次校验授权、源文件、解释器和整个自管发行文件；变化则不启动。
- -I/-S/-B/-u/-X utf8；保留标准库并插入已批准脚本的相邻目录，支持相对资源和导入。
- 不自动加载系统／用户 site-packages 或 sitecustomize，不安装依赖；显式相邻依赖仍可导入。
- 子进程显式清空 PATH。Windows/libuv 在键缺失时可能补回父进程 PATH，因此不能只省略该键。
- 不传 Pro 的 API／MCP 凭据、代理配置或外部配置目录；使用私有 profile／temp。
- 这些措施不是 OS 文件或网络沙箱。批准的任意代码仍拥有当前 OS 用户的权限，
  可以自行访问文件、联网或启动其他程序；安装 Skill 不等于批准其脚本。
- 请求 UUID、回执和输出持久保存；重试查询原请求，不自动重跑。
- 退出码 0 仅证明脚本正常退出，不证明上传、审核或生成成功。

## 构建与隔离验证

Windows：

    npm run build:python
    npm run verify:python-bundle

可选的真实完整 Seedance20 副本验证（路径须由用户选定）：

    npm run verify:python-bundle -- --skill <完整技能绝对路径>

仅执行已检查并固定 SHA-256 的 scripts/prompt_lint.py，绝不运行
install_codex_skill.py。通过 Pro 实际 Skill 导入、受控 MCP 的 read_file／run_script、
完整源码版本与独立确认后执行，前后核对所有文件，不修改源技能或外部 Codex 配置。
这不代表所有脚本、外部依赖或真实模型创作均已验收。

## 完整 Seedance20 离线脚本验证

在已构建主进程及 Windows 自管 Python／媒体组件后，可显式运行：

    npm run verify:seedance-runtime -- --skill <完整技能绝对路径>

对实际 Windows unpacked 包执行同一套验证：

    node scripts/python/verify-seedance.mjs --skill <完整技能绝对路径> --packaged <win-unpacked目录>

验证器先逐项核对 `scripts/python/seedance-script-hashes.json` 固定的14份已检查脚本，
再通过实际 Skill 管理器完整导入202份文件。每份脚本都经受控 MCP 全文读取、版本校验、
独立确认处理器和自管 Python 执行；同一请求重复调用不再次运行。确认响应是隔离 fixture，
不代表真实用户已经点击过原生确认窗口。源 Skill 与导入资源前后的完整清单／摘要不变。

`read_file` 完整读完 `.py/.js/.mjs/.cjs` 源码后返回 `scriptRuntime`，提供 Pro 自管
FFmpeg／FFprobe 的绝对路径、JPEG／PNG／PCM WAV 输出限制及依赖状态。部分读取及非脚本文件
不增加这份信息。没有查找其他应用的 PATH、不展开模型传入的环境占位符，不授予执行权限；
组件缺失或不完整时明确不可用。`run_script` 仍保留完全访问、当前轮全文读取及独立原生确认。

2026-11-28 的实际 Windows 源码运行时及新 unpacked 包结果：

- 14份离线检查都实际执行，13份通过；`source_registry_check.py` 正常运行但报告
  `source-registry.md` 的 `last_verified: 2026-06-20` 已过161天。因此
  `runtimeVerificationPassed: true` 与 `offlineChecksPassed: false` 同时成立，
  不能把进程 exit 0 说成 Skill 的所有内容检查通过。没有重写日期或关闭检查来消除失败。
- `eval_run.py` 只运行 `--self-test`。上游在线分支默认使用 Anthropic
  `claude-sonnet-4-6`／`ANTHROPIC_API_KEY`，不符合本产品固定 `gpt-6.1-sol` 的目标；
  从未执行该分支、传入真实凭据或替换模型。后续源码另有Pro自有的显式固定模型
  作答／评审适配，不执行或修改原脚本；原生单独批准内容云端分析及模型费用后才运行。
  隔离链路与本地来源预览不替代真实模型评分、动态技能激活或连续创作验收；
  详见 [Seedance20评测](SEEDANCE_EVALUATION.md)。
- 额外对自制320×180视频运行上游 `extract_last_frame.py --first-frame --emit-record`，
  显式传入自管 `--ffmpeg`，使用原脚本默认 `.mp4.first.png`，实际解码 PNG 并检查观察记录。
  再对末尾变色的合成视频执行原脚本默认末帧分支，复现其近尾帧与最终帧不同。共16次独立确认／
  执行，重试均不重放；不调用模型、平台、安装器或生产 main。
- 媒体组件已增加固定来源的 zlib 与真实 PNG 编码。上游默认 PNG 输出可用，但原脚本的
  末帧分支有 `-frames:v 1`，不能保证真正最终帧；测试中近尾约 `[201,0,0]`，实际末帧约
  `[0,89,0]`。不修改技能原件或导入副本，而是使用 Pro 的受控 `view_video_endpoint`
  工具完整解码到 EOF；经真实 MCP 图片块、Sharp 和完整解码参考验证匹配。
  长片超时明确失败，不用附近画面兜底；此工具不是无损帧导出，不证明声音／运动已理解或影片已审核。

此前 `test-results/ai-seedance-verified-unpacked/win-unpacked` 包只验证了显式 JPEG 首帧，
不包含新的官方项目选择、PNG 或 Pro 首尾帧工具。新配方须独立重建 unpacked 包并运行上面的
打包探针，不能使用旧包替代证据。它们仍不是已交付或安装的完整体验版；真实 API 创作、
额外依赖、Mac、安装更新及完整目标不能据此判定完成。

2026-11-28 已另行构建 `test-results/ai-png-endpoint-verified-unpacked/win-unpacked`，
同一新包的媒体、Python、完整 Seedance 离线探针均 exit 0；默认 PNG 及 Pro 最终帧工具
通过真实打包 EXE／ASAR／SQLite／Sharp 和空 PATH 验证。来源过期内容检查仍为失败，
没有因为运行时通过而改写它；未安装、未启动生产 main、未使用真实 API 或付费生成。

Linux CI 可显式交叉检查 Windows 文件来源，但不能报告 Linux／Mac 运行通过：

    npm run build:python -- --target win32-x64
    npm run verify:python-bundle -- --target win32-x64

Windows 实际 unpacked 包（不启动生产 main）：

    npm run verify:python-packaged -- <win-unpacked目录> --skill <完整技能绝对路径>

探针使用打包 EXE 的 ELECTRON_RUN_AS_NODE 模式，加载包内 ASAR 业务代码／原生 SQLite、
复制到隔离目录的 Skill 和干净 PATH；不读取用户数据库、不调用模型或心影、不付费生成。
构建和探针不等于完成安装器、系统签名、退出更新或 Mac 验收。

## Mac 对应源码与许可交付候选

    npm run build:python-darwin-sources
    npm run verify:python-darwin-sources

前者只从固定来源准备 `.python-build/darwin-source-candidate`，后者不联网、不改候选，重新从固定摘要的原始文件推导并核对全部交付字节。
网络环境需要代理时可显式使用Node标准 `--use-env-proxy` 运行 `scripts/python/build-darwin-sources.mjs`；不打印代理或凭据。
222文件、109,964,938字节的实际候选包括13份原始依赖归档、固定构建源码与补丁、双架构PYTHON.json、实际链接表及完整原始许可。
包含Tcl随包itcl／thread的实际对应源码；原始pip wheel和未修改运行时保留Python源码及vendor数据／许可证。
源码候选构建没有运行Python、pip、包hook或任意Mac二进制；后续已把相同原件组装为Mac资源候选并配置extraResources，现用Windows安装器不变。
这只是可复核的来源／源码／许可交付证据，不是Mac执行、法律意见、签名公证或完成版验收。

## Mac 后台运行时编排（有资源候选，未完整打包／实机验收）

    npm run verify:python-darwin-runtime

该命令不下载、不执行 Python 或 Skill；使用两种固定原始归档在 Node 和隔离 Electron 进程实际准备、完整复核、拒绝篡改、在写盘期间取消并等待线程退出。开发探针显式使用构建缓存；产品仅识别随包固定资源，不扫描 PATH。
脚本在等待准备前已保存唯一请求及 `preparing-runtime` 状态，原生确认前后复查权限／源码／目录／当前轮和整个运行环境。准备不是执行批准；关闭或取消会等待后台结束，旧请求不自动重跑。
脚本列表可见“准备运行环境”和停止入口；依赖显示“Pro 私有运行环境”不等同于随包就绪或 Mac 已验证。
当前 Windows 的真实准备／取消证据见 `test-results/ai-darwin-python-runtime.json`，Mac 执行、完整随包应用、签名公证与安装更新仍须单独验收。

    npm run build:python-darwin-bundle
    npm run verify:python-darwin-bundle
    npm run verify:python-darwin-asar

以上资源构建／复核不联网，要求之前固定源码准备已完成；226文件／164,002,698字节含两架构原始归档及222份精确源码／元数据／许可。Mac before／after-pack校验整个资源树，不以其recipe/index自行证明完整性。
资源为跨账号可读的普通文档／归档，不把私有缓存0400权限直接带给同事；安装版只读安装资源，开发版只读固定vendor目录。
ASAR探针使用生产Worker默认路径和实际Python打包钩子，在隔离Electron内验证 `.app/Contents/Resources` 布局、原件不变；不是完整Mac APP或Mac执行测试。证据见 `test-results/ai-darwin-python-asar.json`。

### 可重建缓存的显式维护

设置 → 内置 AI 导演 →“本地 Python 环境与缓存”按需查看私有缓存占用和未完成暂存。只统计元数据，不等同于运行时完整性验证；Windows 不提供删除随包 Python 的按钮。

“移入回收站，下次重建”只作用于 Pro 自有 `python-runtime-cache`，经过本机默认取消的独立确认、前后元数据令牌核对及最终路径身份复查。AI、脚本或环境准备忙碌时拒绝维护；维护期间也不能开始脚本。模型没有此工具，不能自行同意或传入清理路径。

只执行一次系统回收，不永久删除、不在原地修复、不自动重试未知结果。完成后仍需用户重新发起脚本，才从随包固定原件准备环境；旧请求不会自动重放，回收站可能仍占空间。异常后请刷新核对，不要连续提交回收请求。

当前证据为元数据／硬链接／重定向／生命周期反例、隔离生产界面，以及真实原始归档在 Node／Electron 中的重建探针；回收用隔离重命名替身。真实 Mac Trash、解释器执行、签名公证、完整安装更新仍未验收。该入口不清理附件、脚本历史、Skill 原件或用户创作文件。
