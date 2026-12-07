# 纯 MCP：授权响应安全与业务发送边界

日期：2026-12-02，版本保持 1.0.0。源码接续 `generation-readback` 阶段；不安装、不切换用户正在运行的体验版、不推送发布。整个迁移目标仍未完成。

## 当前源码确认的问题

1. OAuth 成功响应直接执行 `response.json()`，无响应大小／对象类型边界；损坏 JSON 的解析异常或流异常可能包含上游原文。无效 URL 也可能以原生异常带出输入。
2. 刷新端点明确返回 `HTTP 400 + error: invalid_grant` 时，与普通未知拒绝混为一类，worker 不能明确显示重新连接。
3. 生成／人像注册在调用传输前先保存发送意图，这是防止重复写入的必要步骤。但传输随后若在获取 access token 或 initialize 时就失败，业务 `tools/call` 实际尚未发出，仍留下“可能已发送”的不可重放检查点。

以上为源码及合成回归确认的缺口，不是认定某条用户真实任务被重复扣费或泄露凭据。

## 生产修正

- OAuth 元数据／token 响应使用 64 KiB 有界流式对象解析；未知 HTML、数组、标量、损坏 JSON、流中断均返回固定脱敏错误。取消流不等待远端 teardown，成功或失败都不输出响应正文。
- 仅刷新 token 端点的明确 `HTTP 400 + 根级 error == invalid_grant` 归为 `OFFICIAL_AUTH_REQUIRED`。不根据描述文本、嵌套对象或 429／5xx 猜测登录过期；不删除原加密授权、不自动打开浏览器或改工作区。
- `OfficialMcpTransport` 为每次调用单独记录业务请求是否已交给 HTTP 客户端。失败发生在此之前，才用进程内私有错误类型提供“未发送”证据；上游 JSON、错误详情或反序列化记录不能伪造该证据。
- 生成与独立人像注册共用 `dispatchJobCreate`。只有取得上述证据且原任务仍在 submitting、原意图／pending 编号完全未变、没有任何正式回执时，才在事务中清除该次虚假发送检查点并记事件 `OFFICIAL_CREATE_NOT_DISPATCHED`。
- 保留任务 UUID、提示词、素材、原目标和已确认上传记录。用户修好连接后可显式恢复原任务；不会自动重试。
- 请求已交给 HTTP 后的错误、HTTP 401、断线或回执未知仍保留原意图，重启和显式恢复都不能触发第二次 CREATE。不能把“授权错误”本身当作未发送证据。

## 本阶段验证

- OAuth 红基线 `test-results/pure-mcp-oauth-boundary-before.json`：31 项，18 通过／13 失败。涵盖损坏 URL、坏 JSON／响应类型、超限流、明确撤销、流中断和伪 PKCE 方法列表；不是官方实连。
- 修正后 OAuth／传输／只读重试 78 项通过，`test-results/pure-mcp-oauth-dispatch-targeted.json`。
- 五个相关文件 **291 项通过／0 失败**，`test-results/pure-mcp-auth-dispatch-integration.json`；三套类型检查及完整构建通过，原有 Vite chunk 大小提醒保留。
- 六项 worker／真实 OAuth 与 MCP 传输实现／SQLite 重开场景：生成的撤销、坏 token 响应、发送后 HTTP 401、发送后断线，以及人像注册发送前撤销／发送后断线。响应、凭据存储和平台均为合成替身，不是实际官方 OAuth、GUI、上传或付费生成。
- 发送前失败：重开后无自动操作，显式恢复仅产生一条合成正式回执；人像继续复用已确认素材，上传总计一次。发送后不确定：重开和恢复不重发。所有场景零网页调用、零浏览器登录、零清除原授权，事件不含测试私密正文。

本轮尝试 `npm rebuild better-sqlite3 --runtime=node --target=24.18.1` 因构建变量 `enable_thin_lto` 缺失失败（退出 1），没有将它当作成功。随后检查当前依赖为 N-API 10 预编译入口，实际 Node 24.17.0 内存 SQLite 查询成功，相关集成全部通过；不需要替换该预编译文件。没有在任何回归运行中重建原生依赖。

完整回归 **6,358 通过／0 失败／7 原有跳过**（328 文件、6,365 项、180.567 秒），`test-results/pure-mcp-auth-dispatch-full.json`。句柄 75630 已 exit 0，之后才开始打包原生依赖重建；没有改断言／超时／跳过或让回归与重建重叠。

当前编译生产解析器另对四条既有真实回执离线重放通过，`test-results/pure-mcp-generation-readback-evidence-1796212462386.json`。没有新上传、CREATE、结果轮询或新增高级参数映射。

## 本阶段本地目录包

`test-results/pure-mcp-preview-20261202-auth-dispatch/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。打包句柄 94106 终态 exit 0；只生成目录包，未安装或运行到用户 profile。

- EXE SHA-256：`7aab191c05d2a118372a0522e7a5e5be7b13b904812a2bf139c163e500b2f18e`。
- ASAR SHA-256：`24b8c5fae30f8967ed7cf88c2f7543edc56acf25def8bc10b77277cb9ca6b95b`。
- 静态核对 486 编译文件＋3 随包 Skill 逐字节一致；worker 浏览器调用 0、独立 appId／profile、禁用更新及外部 Codex 配置写入不变。
- 实际生产 main 的临时 AppData bootstrap 双启动、真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、正常原生退出和持久手动／导演恢复通过。`test-results/pure-mcp-preview-startup.json` 绑定本包指纹；不是用户普通双击或实际 OAuth 证明。
- 包内媒体 8.1.3、Python 3.14.10 及真实私有引擎探针通过，全部子进程 exit 0。引擎 attempt `6c8dd022-fe3a-47e4-aff1-f705aa7d98b3`，独占报告 `test-results/ai-packaged-conversation-6c8dd022-fe3a-47e4-aff1-f705aa7d98b3/report.json`。其模型、Skill、平台和确认界面均为替身，真实 API／完整 Seedance20／真实生成未由这些探针验收。
- 汇总工具终态及各探针原输出：`test-results/pure-mcp-auth-dispatch-package-probes.json`。不能将本阶段离线检查当作真实官方授权过期／断网验收。

## 未覆盖的完整目标

本阶段没有新官方生成或重放任何已受理任务，没有读取／复制正式版或宿主凭据，也没有改变运行中的 `preparation-concurrency` 包。19:51 北京时间公开只读检查仍确认该实例官方连接／Runtime 可用且空闲、AI 未配置、Skill 数 0；报告 `test-results/pure-mcp-preview-20261202-preparation-concurrency/pure-mcp-live-readiness-1796212294738.json`。真实 AI＋完整 Seedance20 到正式回执、全入口实际断网／授权过期恢复、未核实高级参数／旧云端能力及 macOS 实机仍需分别完成。测试替身不代替这些验收。
