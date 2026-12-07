# 本地准备和人物审核入队：跨进程原子性

日期：2026-12-02。纯官方 MCP 迁移的稳定性阶段；版本保持1.0.0。仅修改仓库并使用隔离数据验证，不关闭或热改用户窗口、不访问安装版profile／凭据、不切换官方身份／项目／会话、不上传或付费生成、不推送发布。

## 本次实际复现

上一阶段已持久绑定入队前的原方案身份，但该绑定不是准备锁。本次在两个独立SQLite handle的文件复制边界交错执行，新增回归在修正前实际出现：

1. 同素材导入触发 `shared_media_assets.sha256` 唯一约束。
2. 参考授权路径和直接审核路径分别各产生两条 `portrait-review` 任务，而不是一条。
3. 首入口等待readiness时，另一入口已经入队／受理原批次；首入口醒来仍再次准备，覆盖后来的工作台草稿。

报告：`test-results/pure-mcp-preparation-race-before-detail.json`，11通过／4失败；最初三场景报告也保留。未使用真实审核或扣费任务制造重复。

## 修正

- `prepareDirectorRun`、`authorizeReference`、`submitPortraitReview` 在读取共享准备／审核队列状态之前取得SQLite writer reservation；同步检查、素材导入、角色关联、审核任务创建位于同一事务。
- 通过零行UPDATE保留writer，不新增持久锁记录、不修改用户setting。嵌套AI deferred事务／savepoint也会在读取状态前获得writer，而不是仅依赖deferred BEGIN。
- writer被其他进程占用且超过既有busy_timeout时，返回具体的 `LOCAL_PREPARATION_BUSY`，不猜测登录过期或直接生成新批次；不会在未取得writer时拷贝文件。
- 只覆盖同步本地操作；readiness、路由、平台上传、审核等待与生成回执等待均不持有数据库锁。不是跨网络的分布式租约或官方服务端exactly-once承诺。
- 导演在readiness、审核等待、同步等待之后重新读取原批次；并在真正取得writer后、任何准备修改前再次核对，关闭异步检查到同步写入之间的空隙。已有原批次只观察原任务，不调用onPrepared或覆盖后来草稿；即使当前readiness失败也可观察已入队批次。
- 新增内部受信 `beforePreparation` guard，在writer内检查原批次和当前批准状态；不是从外部manifest接受可执行回调。

## 文件回滚边界

将准备操作放入外层事务后，同步审计发现旧 `removeReference` 会在外层回滚前删除原本地拷贝，导致SQLite回滚后记录指向缺失文件。新增两个测试先失败（`pure-mcp-preparation-rollback-before.json`），再修正：

- 退休参考素材的本地副本只在最外层commit后删除；回滚不删除。
- 同一事务若恢复该参考记录，不删除该文件；`preserveFile`行为保留。
- 用户原始源文件不删除；仅处理既有应用管理的参考拷贝。数据库commit后清理异常不能把已提交事务误报为失败。

本阶段并未覆盖磁盘故障、进程被强杀时所有新拷贝孤立文件的回收，不据此宣称完整故障验收。

## 验证

- 类型检查与完整构建通过；保留既有前端chunk大小提示。
- 最终七文件 **266项通过**：`test-results/pure-mcp-preparation-race-atomic-targeted.json`。覆盖双handle交错、嵌套事务、writer占用时零拷贝、文件回滚／提交、AI提交／IPC、作业通知和既有批次恢复。
- `scripts/verify-pure-mcp-preparation-concurrency.mjs` 使用编译后的生产core、实际SQLite和8个独立Electron Node进程，非同进程mock。受控复制边界停留使第二进程真实地在第一进程writer持有期间发起调用，三个场景均通过：素材只一份、参考授权复用同一job、直接重复审核拒绝。报告 `test-results/pure-mcp-preparation-processes.json`；本次临时环境 `xinying-preparation-processes-hqmxbF`。
- 独立进程探针最终正好两条预期审核任务（两个独立场景各一条）、两份项目引用，无生成任务，源文件字节不变。未启动production main、官方上传Runtime或远程传输；不算App自身OAuth或真实审核验收。
- CLI `director submit` 同样在writer内重新读取原批次。新增真实编译CLI预加载故障注入，在“初次查无批次”与“正式prepare”之间由第二SQLite handle入队原批次并编辑草稿；修正前恢复标志缺失，修正后返回原批次、preparation为null且草稿不变。`scripts/verify-pure-mcp-director-cli.mjs` **16次独立CLI进程通过**，`test-results/pure-mcp-director-cli.json`；不是官方实连。
- CLI最后补充之前的独立全量 **6,204通过／0失败／7跳过**（324文件、6,211项、218.79秒），`test-results/pure-mcp-preparation-race-full.json`。CLI源码补充后的类型检查／完整构建／16进程探针通过，随后又启动独立完整回归；最终结果和打包情况以本轮后续记录为准，不把前一源码全量混成最新版全量。
- 最后CLI补充后的独立完整回归同样 **6,204通过／0失败／7跳过**（324文件、6,211项、180.47秒），`test-results/pure-mcp-preparation-race-cli-final-full.json`。该会话以exit0结束后才启动新包原生依赖重建，没有回归／重建重叠。

## 未完成边界

本阶段新包已经生成并通过五类包内检查：

- 目录：`test-results/pure-mcp-preview-20261202-preparation-concurrency/win-unpacked/心影Pro MCP 体验版.exe`。
- EXE SHA-256：`6415459680f6ee0cad2c0aab6005dea9d4772b4dc3e97112579833a72114d566`。
- ASAR SHA-256：`d7166903779e38a2edde6aaf4ffa4cbe8d37b34e4830d3b386fe35e0fe3063cd`。
- 静态逐字节核对482个当前编译文件＋3个随包Skill，worker浏览器调用0。
- 本包真实生产main的隔离双启动、renderer／preload／IPC／SQLite、原生退出、动态browser UUID、包内CLI／MCP、手动／导演批次恢复、未入队身份跨重启保留通过，`test-results/pure-mcp-preview-startup.json`持有本包指纹。
- 本包媒体8.1.3、Python3.14.10、真实私有Codex引擎＋合成模型／Skill／平台创作探针通过；引擎attempt `ef53d0f3-c1d5-4a11-a5a2-d9d9bd56c395`。这些不是实际AI API、完整Seedance20创作质量或真实下载／生成验收。

新源码未进入当前用户仍运行的 `runtime-confirmation` 窗口。没有强退、重启或热改用户进程，也未读取用户交互profile或复制授权。已发出一次保存并退出旧体验版的异步请求，以便之后切换新版做App原绑定实连；在确认之前不强退。正式版无需退出。

新包真实云端结果库恢复、完整AI／Seedance20真实模型创作、GUI重排／替换全链路、原片批量下载、全入口断网／授权过期、未验证高级选项及macOS实机仍需完成。整个纯MCP目标保持active。
