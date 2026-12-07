# 官方上传 Runtime：进程归属与退出保护

2026-11-30，本地源码增量。当前正在运行的 `.11` 和已打包但未安装的 `.12` 都不包含本次修复。未关闭或覆盖当前 APP，未提交、推送或发布。

01:32补充：本增量已另打入本地`.13`并通过同包隔离验证，尚未安装。实际包内宿主和Runtime排空已执行，不能和官方原生程序／真实上传混为一项。路径与摘要见 [本地体验版.13](AI_CLIENT_LOCAL_PREVIEW_R13.md)。

## 已定位的问题

原实现超时或输出超限时，结束启动器后便立即拒绝 Promise；这不能证明 Windows 上真正上传的原生子进程也已结束。它可能提前释放任务忙碌状态和退出／更新门禁。

第一版只等待启动器 `close`。真实 Windows Electron 子进程探针仍失败：启动器已 `close`，其下层合成进程仍活着。因此没有把“直接子进程关闭”缩减为验收标准。失败记录保留在 `test-results/official-runtime-process-653e1362-ecb5-4786-bb74-086d43368ff8/attempt.json`；探针的失败清理只释放本次合成进程，没有结束用户进程。

## 当前实现

- Pro 自有 Node 宿主加载原官方 npm 启动脚本，原包的版本／原生文件校验逻辑不变。只修正宿主 `argv`，不另写上传协议或改用 CLI 身份。
- 宿主登记该启动脚本通过 `spawn/exec/execFile/fork` 启动的异步子进程，等待各自 `close`。重复观察同一子进程只计一次；重复停止消息对每个子进程最多请求结束一次。
- 超时、输出超限或管道失败，只通过 IPC 请求宿主停止，不直接结束启动器后声称上传结束。IPC 失效或子进程不关闭时，不提前假定安全。
- 宿主关闭前只发送 `{type, started, closed, stopped}` 数值／布尔关闭证明。父进程必须同时收到有效证明及宿主 `close`，才能结束等待；完整输出和 `exit` 本身都不够。
- npm 等可信脚本主动调用 `process.exit()` 时也必须先排空已登记子进程及发送证明。尚有活子进程时属于停止运行，不能返回成功。
- 正常成功仍要求未停止、退出码0、无信号，且输出受2MiB实际UTF-8字节上限约束。超时后迟到的素材ID不转为成功。原生 stderr 不进入用户错误或日志；lease 只走 stdin。
- 已启动宿主却缺少有效证明，记录 `OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN`。同一 Runtime 实例不再启动新操作，退出和更新交接也拒绝视为安全。没有通过强退、重试或重提费用请求清除此状态。
- Runtime 记录所有在途操作；生产退出组合根在既有 worker／IPC 等排空后，额外等待官方 Runtime，再关闭 SQLite。可用性检查并发合并，成功缓存；失败后只能由后续显式检查重新发起，不无限重试。

## 已执行的证据

- `tests/official-runtime-process.test.ts`：IPC启动参数、lease隔离、输出与exit不足以成功、证明加close、超时及IPC失效、UTF-8超限、管道／启动异常、非法证明、未知归属持久门禁、可用性合并；同跑官方 Runtime／service、退出和更新测试，共5文件132项通过（最终稳定全量另见台账）。
- `npm run typecheck` 和 `npm run build` 通过。构建仍有既有 renderer 大于500kB的体积警告，无编译错误。
- 稳定最终源码全量回归：224文件／3,829项通过，0失败、0跳过，`test-results/official-runtime-owned-host-regression-20261130.json`，SHA-256 `e71c7dc4d3dc98a88851f8615eeb8defd315b08a7b715a86f3aa940b8db2209f`。更早跨源码修改期间运行的3,815项报告保留，但不当作本次最终源码证据。
- `node scripts/verify-official-runtime-process.mjs`：实际编译后的宿主／runner／退出协调器，真实 Windows Electron Node 子进程。模拟“官方启动脚本 → 原生上传进程”拓扑，无信号转发帮助。验证超时后宿主证明 `started=closed=1, stopped=true`、子进程PID真正消失、宿主关闭之后才完成退出协调；没有预先使用放行文件。另验证UTF-8分段、stderr不泄露、显式exit证明及0次自动重放。
- 最终探针：`test-results/official-runtime-process-4ede6085-934e-46ea-be3f-6ba8d2fc81c5/report.json`，包含源码与编译摘要。更早一次成功探针保留，但其 `runtime.ts` 摘要早于未知状态禁止启动增量，不能冒充最终源码证据。
- 编译后启动组合根三种隔离场景再次通过：`test-results/ai-startup-isolation.json`。它没有启动真实 Electron main、访问真实外部 Codex 配置或调用平台。

## 边界和未完成项

这是对已检查官方 npm 启动器异步原生子进程拓扑的归属保护，不是 Windows Job Object，不证明任意原生程序私自创建的更深层进程树也被完整跟踪。同步调用、系统强杀、崩溃和断电也不能以此宣称无损恢复；证明缺失时保持未知。

本轮没有运行官方原生程序、真实上传、模型API或付费生成。没有重新检查或解决官方原绑定 `active_context:null`，没有新建／切换官方上下文或借用外部身份。当前安装器与本机APP、macOS、完整官方生成闭环及真实省Token／耗时基准均不因此通过。

实际窗口只读核对仍能看到陶瓷杯方案v4、素材顺序和提示词；展开工作区的 Computer Use 动作因 `coordinate input geometry is unavailable` 在重新选窗后仍失败，已停止输入，没有因此声称重新查看了权限面板或改变了权限。此前已有权限验收不作为本轮重做。
